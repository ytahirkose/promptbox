import type { FileAttachment } from "../../types.js";
import { attachmentLabel } from "../unicode.js";
import { sanitizeUrl, stripSchemeObfuscation } from "../url.js";
import type { PromptSerializerOptions } from "./types.js";

export type ResolvedUrlResult =
  | { status: "ok"; url: string; isImage: boolean }
  | { status: "unsafe"; rawUrl: string }
  | { status: "missing" }
  | { status: "blob_disallowed" };

export function fileLabel(file: FileAttachment): string {
  return attachmentLabel(file.name);
}

/** `type/subtype`, or a wildcard / top-level type (`image/*`, `image`) as the AI SDK accepts. */
const MEDIA_TYPE_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}(?:\/[a-z0-9*][a-z0-9!#$&^_.+-]{0,126})?$/;

/** Media type without parameters (`text/plain;charset=utf-8` -> `text/plain`). */
export function getFileMimeType(file: FileAttachment): string {
  const mime = (file.type || "").split(";", 1)[0]!.trim().toLowerCase();
  return MEDIA_TYPE_RE.test(mime) ? mime : "application/octet-stream";
}

function isImageAttachment(file: FileAttachment): boolean {
  const mime = getFileMimeType(file);
  return mime.startsWith("image/") && mime !== "image/svg+xml";
}

/**
 * Scheme check on a bounded prefix only: data URLs can be many megabytes and
 * must not be copied in full just to look at their first characters.
 */
function isBlobUrl(raw: string): boolean {
  return stripSchemeObfuscation(raw.trimStart().slice(0, 64)).toLowerCase().startsWith("blob:");
}

export function isHttpUrlPrefix(raw: string): boolean {
  const lower = stripSchemeObfuscation(raw.trimStart().slice(0, 64)).toLowerCase();
  return lower.startsWith("https://") || lower.startsWith("http://");
}

export function resolveFileUrl(
  file: FileAttachment,
  options: PromptSerializerOptions,
): ResolvedUrlResult {
  const allowBlob = options.allowBlobUrls ?? false;
  const metaUrl = typeof file.meta?.url === "string" ? file.meta.url : undefined;
  // A hosted `meta.url` (e.g. from `uploadAttachments`) wins over a browser-local
  // blob: preview, even when blob URLs are allowed.
  const previewIsBlob = typeof file.previewUrl === "string" && isBlobUrl(file.previewUrl);
  const candidates =
    metaUrl && metaUrl.trim().length > 0 && previewIsBlob
      ? [options.resolveAttachmentUrl?.(file), file.dataUrl, metaUrl, file.previewUrl]
      : [options.resolveAttachmentUrl?.(file), file.dataUrl, file.previewUrl, metaUrl];

  let sawBlob = false;
  let candidate: string | undefined;
  for (const raw of candidates) {
    if (typeof raw !== "string" || raw.trim().length === 0) continue;
    // A browser-local blob: preview must not shadow a later usable URL
    // (e.g. an uploaded `meta.url`) when blobs are not allowed.
    if (!allowBlob && isBlobUrl(raw)) {
      sawBlob = true;
      continue;
    }
    candidate = raw;
    break;
  }

  if (candidate === undefined) {
    return sawBlob ? { status: "blob_disallowed" } : { status: "missing" };
  }

  const trimmed = candidate.trim();
  const isImage = isImageAttachment(file);
  const safe = sanitizeUrl(trimmed, {
    allowBlob,
    imageOnlyData: isImage,
  });

  if (!safe) {
    return { status: "unsafe", rawUrl: trimmed };
  }

  return { status: "ok", url: safe, isImage };
}
