import type { FileAttachment, PromptAttachment } from "../../types.js";
import { normalizeLimit } from "../limits.js";
import { isFileAttachment } from "../paste.js";
import { sanitizeUrl } from "../url.js";
import { fileLabel, getFileMimeType, isHttpUrlPrefix } from "./file-info.js";
import type { PromptSerializerInput } from "./types.js";

/** Options for `readAttachmentsAsDataUrls`. */
export interface ReadAttachmentsAsDataUrlsOptions {
  /** Skip files larger than this many bytes (default: `20 * 1024 * 1024`, i.e. 20 MiB). */
  maxBytes?: number;
  /**
   * Decide which attachments are inlined. Defaults to MIME types the serializers
   * can emit as real content: raster images, PDF, JSON, plain text, Markdown, CSV.
   */
  filter?: (file: FileAttachment) => boolean;
  /**
   * Stop inlining once the inlined files would exceed this many bytes in total
   * (default: unlimited). Files are considered in attachment order; a file that
   * does not fit is skipped (left unchanged) and smaller later files may still fit.
   */
  maxTotalBytes?: number;
  /** Maximum number of files read in parallel (default: `4`). */
  concurrency?: number;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const size = normalizeLimit(limit, 1, { min: 1, allowInfinity: true });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return results;
}

const DEFAULT_MAX_READ_BYTES = 20 * 1024 * 1024;

const INLINEABLE_MIME_RE =
  /^(?:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|tiff)|application\/(?:pdf|json)|text\/(?:plain|markdown|csv|tab-separated-values))$/;

function isInlineableAttachment(file: FileAttachment): boolean {
  return INLINEABLE_MIME_RE.test(getFileMimeType(file));
}

function bytesToBase64(bytes: Uint8Array): string {
  const maybeBuffer = (
    globalThis as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } }
  ).Buffer;
  if (maybeBuffer) return maybeBuffer.from(bytes).toString("base64");
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Read a `Blob`/`File` into a base64 `data:` URL (uses `FileReader` in browsers,
 * `arrayBuffer()` elsewhere). The MIME type falls back to `application/octet-stream`.
 */
export async function readFileAsDataUrl(blob: Blob, mediaType?: string): Promise<string> {
  const type = (mediaType || blob.type || "application/octet-stream").toLowerCase();
  if (typeof blob.arrayBuffer === "function") {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return `data:${type};base64,${bytesToBase64(bytes)}`;
  }
  if (typeof FileReader !== "undefined") {
    const raw = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read file."));
      reader.readAsDataURL(blob);
    });
    const comma = raw.indexOf(",");
    return comma === -1 ? raw : `data:${type};base64,${raw.slice(comma + 1)}`;
  }
  throw new TypeError("No Blob reading API is available in this environment.");
}

/**
 * Return a copy of `prompt` whose file attachments carry an inline `dataUrl`
 * (read from `attachment.file`) so `toVercelAIUIMessage`, `toVercelAIMessage`,
 * `toOpenAIContentParts`, and `toAnthropicContentBlocks` can send the bytes to a
 * remote model. Never mutates the input. Attachments without a `File`, already
 * holding a `dataUrl`, over `maxBytes`, rejected by `filter`, or failing to read
 * are returned unchanged (serializers then emit a text placeholder).
 */
export async function readAttachmentsAsDataUrls<T extends PromptSerializerInput>(
  prompt: T,
  options: ReadAttachmentsAsDataUrlsOptions = {},
): Promise<T> {
  const maxBytes = normalizeLimit(options.maxBytes, DEFAULT_MAX_READ_BYTES, {
    allowInfinity: true,
  });
  const maxTotalBytes = normalizeLimit(options.maxTotalBytes, Number.POSITIVE_INFINITY, {
    allowInfinity: true,
  });
  const filter = options.filter ?? isInlineableAttachment;
  const attachments = prompt.attachments ?? [];

  // Decide up front (in attachment order) which files are read, so the total
  // budget is deterministic regardless of read timing.
  let budget = maxTotalBytes;
  const selected = attachments.map((att) => {
    if (!isFileAttachment(att) || !att.file || att.dataUrl) return false;
    if (!(att.file.size <= maxBytes) || !filter(att)) return false;
    if (att.file.size > budget) return false;
    budget -= att.file.size;
    return true;
  });

  const next = await mapWithConcurrency(
    attachments,
    normalizeLimit(options.concurrency, 4, { min: 1, allowInfinity: true }),
    async (att, index): Promise<PromptAttachment> => {
      if (!selected[index] || !isFileAttachment(att) || !att.file) return att;
      try {
        return { ...att, dataUrl: await readFileAsDataUrl(att.file, getFileMimeType(att)) };
      } catch {
        return att;
      }
    },
  );
  return { ...prompt, attachments: next };
}

/**
 * Result accepted from an `uploadAttachments` uploader: a URL string or `{ url }`.
 * `null`/`undefined` means "not uploaded": the attachment is kept unchanged and
 * `onError` is not called.
 */
export type AttachmentUploadResult = string | { url: string } | null | undefined;

/** Options for `uploadAttachments`. */
export interface UploadAttachmentsOptions {
  /** Maximum number of uploads in flight (default: `3`). */
  concurrency?: number;
  /**
   * Decide which attachments are uploaded. Defaults to file attachments with a
   * `File` that do not already carry a `dataUrl` or string `meta.url`.
   */
  filter?: (file: FileAttachment) => boolean;
  /** Called when an upload throws or returns an unsafe/invalid URL (the attachment is left unchanged). Not called for `null`/`undefined` results. */
  onError?: (file: FileAttachment, error: unknown) => void;
}

/**
 * Upload attachments with your own function (S3 presigned URL, Vercel Blob, etc.)
 * and return a copy of `prompt` whose uploaded files carry the hosted URL in
 * `meta.url`, which every serializer sends instead of a browser-local `blob:`
 * preview. Returned URLs must be `https:`/`http:` (validated with `sanitizeUrl`);
 * anything else is reported to `onError` and ignored. Never mutates the input.
 *
 * @example
 * ```ts
 * const ready = await uploadAttachments(payload, async (att) => (await putBlob(att.file!)).url);
 * sendMessage(toVercelAIUIMessage(ready));
 * ```
 */
export async function uploadAttachments<T extends PromptSerializerInput>(
  prompt: T,
  upload: (
    file: FileAttachment & { file: File },
  ) => Promise<AttachmentUploadResult> | AttachmentUploadResult,
  options: UploadAttachmentsOptions = {},
): Promise<T> {
  const filter =
    options.filter ??
    ((file: FileAttachment) => !file.dataUrl && typeof file.meta?.url !== "string");
  const attachments = prompt.attachments ?? [];
  const next = await mapWithConcurrency(
    attachments,
    normalizeLimit(options.concurrency, 3, { min: 1, allowInfinity: true }),
    async (att): Promise<PromptAttachment> => {
      if (!isFileAttachment(att) || !att.file || !filter(att)) return att;
      try {
        const result = await upload(att as FileAttachment & { file: File });
        // null/undefined means "not uploaded": keep the attachment, no error.
        if (result === null || result === undefined) return att;
        const raw = typeof result === "string" ? result : result?.url;
        const safe = typeof raw === "string" && isHttpUrlPrefix(raw) ? sanitizeUrl(raw) : null;
        if (!safe) {
          options.onError?.(
            att,
            new TypeError(`Upload returned no safe http(s) URL for "${fileLabel(att)}".`),
          );
          return att;
        }
        return { ...att, meta: { ...(att.meta ?? {}), url: safe } };
      } catch (error) {
        options.onError?.(att, error);
        return att;
      }
    },
  );
  return { ...prompt, attachments: next };
}
