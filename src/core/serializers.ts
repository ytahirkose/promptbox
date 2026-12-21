import type {
  CommandToken,
  FileAttachment,
  MentionToken,
  PasteAttachment,
  PasteToken,
  PromptAttachment,
  PromptSubmitPayload,
  PromptToken,
} from "../types.js";
import { isFileAttachment, isPasteAttachment } from "./paste.js";
import {
  parseBase64DataUrl,
  sanitizeUrl,
  stripSchemeObfuscation,
} from "./url.js";

/** Input shape accepted by multimodal prompt serializers. */
export type PromptSerializerInput =
  | PromptSubmitPayload
  | {
      text: string;
      tokens?: readonly PromptToken[];
      mentions?: readonly MentionToken[];
      commands?: readonly CommandToken[];
      pastes?: readonly PasteToken[];
      attachments?: readonly PromptAttachment[];
    };

/** Shared options for Vercel AI SDK, OpenAI, and Anthropic prompt serializers. */
export interface PromptSerializerOptions {
  /** Role emitted by `toVercelAIMessage` (default: `"user"`). */
  role?: "user" | "assistant" | "system";
  /**
   * Append structured context summarizing `@mentions` and `/commands` (default: `false`).
   * Canonical values are already embedded in `prompt.text`.
   */
  includeContext?: boolean | ((prompt: PromptSerializerInput) => string | null | undefined);
  /**
   * Custom URL or data-URI resolver for a `FileAttachment`.
   * Defaults to `file.dataUrl` (see `readAttachmentsAsDataUrls`), then
   * `file.previewUrl`, then string `file.meta?.url`.
   */
  resolveAttachmentUrl?: (file: FileAttachment) => string | undefined;
  /**
   * Allow browser-local `blob:` URLs in serialized output (default: `false` because
   * remote LLM APIs cannot fetch browser-local `blob:` URLs).
   */
  allowBlobUrls?: boolean;
  /**
   * Behavior when a file attachment provides a URL that fails safety validation
   * (e.g. `javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`):
   * - `"omit"` (default): drop the unsafe attachment cleanly
   * - `"placeholder"`: emit a plain-text omission notice
   * - `"throw"`: throw a `TypeError`
   */
  onUnsafeUrl?: "omit" | "placeholder" | "throw";
  /**
   * Emit a plain-text reference (e.g. `[Attached file: report.csv (text/csv)]`) for
   * file attachments that have no URL or an unsupported URL format (default: `true`).
   */
  includeFilePlaceholders?: boolean;
  /** Image detail level passed through by `toOpenAIContentParts`. */
  imageDetail?: "auto" | "low" | "high";
  /**
   * Emit tray `PasteAttachment` entries as separate content blocks/parts (default: `false`,
   * because `PromptEngine.getSubmitPayload()` already expands tray pastes into `prompt.text`).
   */
  includeSeparatePastes?: boolean;
}

/** Text part for Vercel AI SDK messages. */
export interface VercelAITextPart {
  type: "text";
  text: string;
}

/** Image part for Vercel AI SDK messages. */
export interface VercelAIImagePart {
  type: "image";
  image: string;
  /** IANA media type (AI SDK 5+ field name). */
  mediaType?: string;
  /** Same value as `mediaType`, kept for AI SDK 4 (`mimeType`) compatibility. */
  mimeType?: string;
}

/** File part for Vercel AI SDK messages. */
export interface VercelAIFilePart {
  type: "file";
  data: string;
  /** IANA media type (required by AI SDK 5+). */
  mediaType: string;
  /** Same value as `mediaType`, kept for AI SDK 4 (`mimeType`) compatibility. */
  mimeType: string;
  filename?: string;
}

/** Union of Vercel AI SDK content parts emitted by `toVercelAIMessage`. */
export type VercelAIContentPart =
  | VercelAITextPart
  | VercelAIImagePart
  | VercelAIFilePart;

/** Vercel AI SDK-compatible multimodal message object. */
export interface VercelAIMessage {
  role: "user" | "assistant" | "system";
  content: VercelAIContentPart[];
}

/** Text content part for OpenAI Chat Completions API. */
export interface OpenAITextContentPart {
  type: "text";
  text: string;
}

/** Image URL content part for OpenAI Chat Completions API. */
export interface OpenAIImageUrlContentPart {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
}

/** File content part for OpenAI Chat Completions API. */
export interface OpenAIFileContentPart {
  type: "file";
  file: {
    filename: string;
    file_data: string;
  };
}

/** Union of OpenAI Chat Completions content parts emitted by `toOpenAIContentParts`. */
export type OpenAIContentPart =
  | OpenAITextContentPart
  | OpenAIImageUrlContentPart
  | OpenAIFileContentPart;

/** Text block for Anthropic Messages API. */
export interface AnthropicTextBlock {
  type: "text";
  text: string;
}

/** Image block for Anthropic Messages API. */
export interface AnthropicImageBlock {
  type: "image";
  source:
    | { type: "url"; url: string }
    | {
        type: "base64";
        media_type: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
        data: string;
      };
}

/** Document block for Anthropic Messages API. */
export interface AnthropicDocumentBlock {
  type: "document";
  source:
    | { type: "url"; url: string }
    | { type: "base64"; media_type: "application/pdf"; data: string }
    | { type: "text"; media_type: "text/plain"; data: string };
  title?: string;
}

/** Union of Anthropic Messages API content blocks emitted by `toAnthropicContentBlocks`. */
export type AnthropicContentBlock =
  | AnthropicTextBlock
  | AnthropicImageBlock
  | AnthropicDocumentBlock;

type ResolvedUrlResult =
  | { status: "ok"; url: string; isImage: boolean }
  | { status: "unsafe"; rawUrl: string }
  | { status: "missing" }
  | { status: "blob_disallowed" };

const ANTHROPIC_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

function cleanLabel(text: string): string {
  let out = "";
  let prevSpace = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (!prevSpace) {
        out += " ";
        prevSpace = true;
      }
    } else {
      out += text[i]!;
      prevSpace = false;
    }
  }
  return out.trim();
}

function getFileMimeType(file: FileAttachment): string {
  return (file.type || "application/octet-stream").trim().toLowerCase();
}

function isImageAttachment(file: FileAttachment): boolean {
  const mime = getFileMimeType(file);
  return mime.startsWith("image/") && mime !== "image/svg+xml";
}

function resolveFileUrl(
  file: FileAttachment,
  options: PromptSerializerOptions,
): ResolvedUrlResult {
  const candidate =
    options.resolveAttachmentUrl?.(file) ??
    file.dataUrl ??
    file.previewUrl ??
    (typeof file.meta?.url === "string" ? file.meta.url : undefined);

  if (candidate === undefined || candidate.trim().length === 0) {
    return { status: "missing" };
  }

  const trimmed = candidate.trim();
  const isImage = isImageAttachment(file);
  const safe = sanitizeUrl(trimmed, {
    allowBlob: options.allowBlobUrls ?? false,
    imageOnlyData: isImage,
  });

  if (!safe) {
    if (
      !(options.allowBlobUrls ?? false) &&
      stripSchemeObfuscation(trimmed).toLowerCase().startsWith("blob:")
    ) {
      return { status: "blob_disallowed" };
    }
    return { status: "unsafe", rawUrl: trimmed };
  }

  return { status: "ok", url: safe, isImage };
}

function buildContextSummary(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions,
): string | null {
  const cfg = options.includeContext;
  if (!cfg) return null;
  if (typeof cfg === "function") {
    const custom = cfg(prompt);
    return custom && custom.trim().length > 0 ? custom : null;
  }

  const mentions = prompt.mentions ?? [];
  const commands = prompt.commands ?? [];
  const lines: string[] = [];

  for (const cmd of commands) {
    const display = cmd.value.startsWith(cmd.trigger)
      ? cmd.value
      : `${cmd.trigger}${cmd.value}`;
    lines.push(`Command: ${display}`);
  }
  for (const mention of mentions) {
    const display = mention.value.startsWith(mention.trigger)
      ? mention.value
      : `${mention.trigger}${mention.value}`;
    lines.push(`Context (${mention.label}): ${display}`);
  }

  return lines.length > 0 ? lines.join("\n") : null;
}

function formatFilePlaceholder(file: FileAttachment): string {
  const name = cleanLabel(file.name) || "attachment";
  const mime = getFileMimeType(file);
  return `[Attached file: ${name} (${mime})]`;
}

function handleUnsafeUrl(
  file: FileAttachment,
  options: PromptSerializerOptions,
): string | null {
  const mode = options.onUnsafeUrl ?? "omit";
  const name = cleanLabel(file.name) || "attachment";
  if (mode === "throw") {
    throw new TypeError(`Rejected unsafe attachment URL for "${name}".`);
  }
  if (mode === "placeholder") {
    return `[Attachment omitted: ${name}]`;
  }
  return null;
}

function getSeparatePastes(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions,
): PasteAttachment[] {
  if (!options.includeSeparatePastes) return [];
  const attachments = prompt.attachments ?? [];
  return attachments.filter(isPasteAttachment);
}

/**
 * Serialize a `PromptSubmitPayload` into a Vercel AI SDK **model** message
 * (`ModelMessage` / `CoreMessage`, for `streamText({ messages })` on the server)
 * without mutating the input object. Unsafe URLs (`javascript:`, `vbscript:`,
 * `data:text/html`, `data:image/svg+xml`) are rejected cleanly.
 */
export function toVercelAIMessage(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): VercelAIMessage {
  const content: VercelAIContentPart[] = [];

  if (typeof prompt.text === "string" && prompt.text.length > 0) {
    content.push({ type: "text", text: prompt.text });
  }

  const contextSummary = buildContextSummary(prompt, options);
  if (contextSummary) {
    content.push({ type: "text", text: contextSummary });
  }

  for (const paste of getSeparatePastes(prompt, options)) {
    content.push({ type: "text", text: paste.content });
  }

  const includePlaceholders = options.includeFilePlaceholders ?? true;
  for (const att of prompt.attachments ?? []) {
    if (!isFileAttachment(att)) continue;
    const resolved = resolveFileUrl(att, options);
    if (resolved.status === "unsafe") {
      const notice = handleUnsafeUrl(att, options);
      if (notice) content.push({ type: "text", text: notice });
      continue;
    }
    if (resolved.status !== "ok") {
      if (includePlaceholders) {
        content.push({ type: "text", text: formatFilePlaceholder(att) });
      }
      continue;
    }

    const mediaType = getFileMimeType(att);
    if (resolved.isImage) {
      content.push({
        type: "image",
        image: resolved.url,
        ...(att.type ? { mediaType, mimeType: mediaType } : {}),
      });
    } else {
      content.push({
        type: "file",
        data: resolved.url,
        mediaType,
        mimeType: mediaType,
        filename: att.name,
      });
    }
  }

  return {
    role: options.role ?? "user",
    content,
  };
}

/**
 * Serialize a `PromptSubmitPayload` into OpenAI Chat Completions multimodal
 * content parts without mutating the input object. Unsafe URLs are rejected cleanly.
 */
export function toOpenAIContentParts(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): OpenAIContentPart[] {
  const parts: OpenAIContentPart[] = [];

  if (typeof prompt.text === "string" && prompt.text.length > 0) {
    parts.push({ type: "text", text: prompt.text });
  }

  const contextSummary = buildContextSummary(prompt, options);
  if (contextSummary) {
    parts.push({ type: "text", text: contextSummary });
  }

  for (const paste of getSeparatePastes(prompt, options)) {
    parts.push({ type: "text", text: paste.content });
  }

  const includePlaceholders = options.includeFilePlaceholders ?? true;
  for (const att of prompt.attachments ?? []) {
    if (!isFileAttachment(att)) continue;
    const resolved = resolveFileUrl(att, options);
    if (resolved.status === "unsafe") {
      const notice = handleUnsafeUrl(att, options);
      if (notice) parts.push({ type: "text", text: notice });
      continue;
    }
    if (resolved.status !== "ok") {
      if (includePlaceholders) {
        parts.push({ type: "text", text: formatFilePlaceholder(att) });
      }
      continue;
    }

    if (resolved.isImage) {
      parts.push({
        type: "image_url",
        image_url: {
          url: resolved.url,
          ...(options.imageDetail ? { detail: options.imageDetail } : {}),
        },
      });
    } else if (resolved.url.toLowerCase().startsWith("data:")) {
      parts.push({
        type: "file",
        file: {
          filename: att.name,
          file_data: resolved.url,
        },
      });
    } else if (includePlaceholders) {
      const name = cleanLabel(att.name) || "attachment";
      const mime = getFileMimeType(att);
      parts.push({
        type: "text",
        text: `[Attached file: ${name} (${mime}): ${resolved.url}]`,
      });
    }
  }

  return parts;
}

/**
 * Serialize a `PromptSubmitPayload` into Anthropic Messages API content blocks
 * without mutating the input object. Unsafe URLs are rejected cleanly.
 */
export function toAnthropicContentBlocks(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): AnthropicContentBlock[] {
  const blocks: AnthropicContentBlock[] = [];

  if (typeof prompt.text === "string" && prompt.text.length > 0) {
    blocks.push({ type: "text", text: prompt.text });
  }

  const contextSummary = buildContextSummary(prompt, options);
  if (contextSummary) {
    blocks.push({ type: "text", text: contextSummary });
  }

  for (const paste of getSeparatePastes(prompt, options)) {
    blocks.push({
      type: "document",
      source: {
        type: "text",
        media_type: "text/plain",
        data: paste.content,
      },
      title: paste.label,
    });
  }

  const includePlaceholders = options.includeFilePlaceholders ?? true;
  for (const att of prompt.attachments ?? []) {
    if (!isFileAttachment(att)) continue;
    const resolved = resolveFileUrl(att, options);
    if (resolved.status === "unsafe") {
      const notice = handleUnsafeUrl(att, options);
      if (notice) blocks.push({ type: "text", text: notice });
      continue;
    }
    if (resolved.status !== "ok") {
      if (includePlaceholders) {
        blocks.push({ type: "text", text: formatFilePlaceholder(att) });
      }
      continue;
    }

    const mime = getFileMimeType(att);
    const lowerUrl = resolved.url.toLowerCase();

    if (resolved.isImage) {
      if (lowerUrl.startsWith("https://") || lowerUrl.startsWith("http://")) {
        blocks.push({
          type: "image",
          source: { type: "url", url: resolved.url },
        });
        continue;
      }
      const parsed = parseBase64DataUrl(resolved.url);
      const normalizedMime =
        parsed?.mimeType === "image/jpg" ? "image/jpeg" : parsed?.mimeType;
      if (parsed && normalizedMime && ANTHROPIC_IMAGE_TYPES.has(normalizedMime)) {
        blocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: normalizedMime as
              | "image/jpeg"
              | "image/png"
              | "image/gif"
              | "image/webp",
            data: parsed.data,
          },
        });
        continue;
      }
      if (includePlaceholders) {
        blocks.push({ type: "text", text: formatFilePlaceholder(att) });
      }
      continue;
    }

    if (mime === "application/pdf") {
      if (lowerUrl.startsWith("https://") || lowerUrl.startsWith("http://")) {
        blocks.push({
          type: "document",
          source: { type: "url", url: resolved.url },
          title: att.name,
        });
        continue;
      }
      const parsed = parseBase64DataUrl(resolved.url);
      if (parsed && parsed.mimeType === "application/pdf") {
        blocks.push({
          type: "document",
          source: {
            type: "base64",
            media_type: "application/pdf",
            data: parsed.data,
          },
          title: att.name,
        });
        continue;
      }
    }

    if (includePlaceholders) {
      blocks.push({ type: "text", text: formatFilePlaceholder(att) });
    }
  }

  return blocks;
}

/** Text part of a Vercel AI SDK UI message (`UIMessage["parts"]`). */
export interface VercelAIUITextPart {
  type: "text";
  text: string;
}

/** File part of a Vercel AI SDK UI message (`FileUIPart`: `url` is an `https:` or `data:` URL). */
export interface VercelAIUIFilePart {
  type: "file";
  mediaType: string;
  filename?: string;
  url: string;
}

/** Union of UI message parts emitted by `toVercelAIUIMessage`. */
export type VercelAIUIMessagePart = VercelAIUITextPart | VercelAIUIFilePart;

/**
 * Vercel AI SDK 5+ UI message shape (`CreateUIMessage`) accepted by
 * `useChat().sendMessage(message)`.
 */
export interface VercelAIUIMessage {
  role: "user" | "assistant" | "system";
  parts: VercelAIUIMessagePart[];
}

/**
 * Serialize a `PromptSubmitPayload` into a Vercel AI SDK 5+ **UI** message for
 * `useChat().sendMessage()`. Text (with collapsed pastes expanded) becomes a
 * `text` part; file attachments with a safe `https:`/`data:` URL become
 * `FileUIPart`s (`{ type: "file", mediaType, filename, url }`).
 *
 * Browser-local `blob:` previews cannot be fetched by your server, so call
 * `readAttachmentsAsDataUrls(payload)` first to inline the file bytes.
 *
 * @example
 * ```tsx
 * const { sendMessage } = useChat();
 * <PromptBox onSubmit={async (p) => sendMessage(toVercelAIUIMessage(await readAttachmentsAsDataUrls(p)))} />
 * ```
 */
export function toVercelAIUIMessage(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): VercelAIUIMessage {
  const parts: VercelAIUIMessagePart[] = [];

  if (typeof prompt.text === "string" && prompt.text.length > 0) {
    parts.push({ type: "text", text: prompt.text });
  }

  const contextSummary = buildContextSummary(prompt, options);
  if (contextSummary) {
    parts.push({ type: "text", text: contextSummary });
  }

  for (const paste of getSeparatePastes(prompt, options)) {
    parts.push({ type: "text", text: paste.content });
  }

  const includePlaceholders = options.includeFilePlaceholders ?? true;
  for (const att of prompt.attachments ?? []) {
    if (!isFileAttachment(att)) continue;
    const resolved = resolveFileUrl(att, options);
    if (resolved.status === "unsafe") {
      const notice = handleUnsafeUrl(att, options);
      if (notice) parts.push({ type: "text", text: notice });
      continue;
    }
    if (resolved.status !== "ok") {
      if (includePlaceholders) {
        parts.push({ type: "text", text: formatFilePlaceholder(att) });
      }
      continue;
    }
    parts.push({
      type: "file",
      mediaType: getFileMimeType(att),
      ...(att.name ? { filename: att.name } : {}),
      url: resolved.url,
    });
  }

  return { role: options.role ?? "user", parts };
}

/** Options for `readAttachmentsAsDataUrls`. */
export interface ReadAttachmentsAsDataUrlsOptions {
  /** Skip files larger than this many bytes (default: `20 * 1024 * 1024`, i.e. 20 MiB). */
  maxBytes?: number;
  /**
   * Decide which attachments are inlined. Defaults to MIME types the serializers
   * can emit as real content: raster images, PDF, JSON, plain text, Markdown, CSV.
   */
  filter?: (file: FileAttachment) => boolean;
}

const INLINEABLE_MIME_RE =
  /^(?:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|tiff)|application\/(?:pdf|json)|text\/(?:plain|markdown|csv))$/;

function isInlineableAttachment(file: FileAttachment): boolean {
  return INLINEABLE_MIME_RE.test(getFileMimeType(file));
}

function bytesToBase64(bytes: Uint8Array): string {
  const maybeBuffer = (globalThis as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } }).Buffer;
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
  const maxBytes = options.maxBytes ?? 20 * 1024 * 1024;
  const filter = options.filter ?? isInlineableAttachment;
  const attachments = prompt.attachments ?? [];
  const next = await Promise.all(
    attachments.map(async (att): Promise<PromptAttachment> => {
      if (!isFileAttachment(att) || !att.file || att.dataUrl) return att;
      if (att.file.size > maxBytes || !filter(att)) return att;
      try {
        return { ...att, dataUrl: await readFileAsDataUrl(att.file, getFileMimeType(att)) };
      } catch {
        return att;
      }
    }),
  );
  return { ...prompt, attachments: next };
}
