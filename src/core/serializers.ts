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
import { normalizeLimit } from "./limits.js";
import { isFileAttachment, isPasteAttachment } from "./paste.js";
import { isBidiControl, isControlCode, isInvisible, KEPT_IN_DISPLAY_TEXT } from "./unicode.js";
import { parseBase64DataUrl, sanitizeUrl, stripSchemeObfuscation } from "./url.js";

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
  /**
   * How text-like file attachments (`text/plain`, `text/markdown`, `text/csv`,
   * `text/tab-separated-values`, `application/json`) that carry an inline `data:` URL are sent (default: `"inline"`):
   * - `"inline"`: decode the bytes (UTF-8, or the URL's `charset`) and send them as a
   *   text part wrapped in `<file name="…" type="…">…</file>` (Anthropic: a plain-text
   *   `document` block). Works with every provider: the OpenAI APIs and the AI SDK
   *   OpenAI provider reject `text/plain` file parts. Content longer than
   *   `maxInlineTextChars` is truncated with a visible marker; bytes that are not
   *   valid text fall back to the `[Attached file: …]` placeholder.
   * - `"file"`: keep them as file parts (pre-1.6 behaviour).
   *
   * Treat file contents as untrusted user input (prompt injection) on the server.
   * The wrapper is framing, not a security boundary (`</file` inside the content is
   * rewritten to `<\/file`).
   */
  textAttachments?: "inline" | "file";
  /** Maximum characters of an inlined text attachment (default: `100_000`; `NaN`, negative or `Infinity` use the default). */
  maxInlineTextChars?: number;
  /**
   * Image part shape emitted by `toVercelAIMessage` (default: `"image"`):
   * `"image"` -> `{ type: "image", image, mediaType }`; `"file"` ->
   * `{ type: "file", data, mediaType }`, the AI SDK 7 replacement for the deprecated
   * `image` part.
   */
  imagePart?: "image" | "file";
}

/** Options for `toVercelAIUIMessage`. */
export interface VercelAIUIMessageOptions extends PromptSerializerOptions {
  /** Message id (needed by server-side `validateUIMessages`; `sendMessage` generates one when omitted). */
  id?: string;
  /** Message metadata (`UIMessage["metadata"]`). */
  metadata?: unknown;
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
export type VercelAIContentPart = VercelAITextPart | VercelAIImagePart | VercelAIFilePart;

/** Vercel AI SDK-compatible multimodal message object. */
export interface VercelAIMessage {
  role: "user" | "assistant" | "system";
  content: VercelAIContentPart[];
}

/**
 * `VercelAIMessage` with `role: "user"`, returned by `toVercelAIMessage()` when no
 * role (or `"user"`) is requested. Assignable to the AI SDK `ModelMessage` /
 * `UserModelMessage` types, so `streamText({ messages: [msg] })` type-checks.
 */
export interface VercelAIUserMessage extends VercelAIMessage {
  role: "user";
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
  OpenAITextContentPart | OpenAIImageUrlContentPart | OpenAIFileContentPart;

/** Text input part for the OpenAI Responses API. */
export interface OpenAIResponsesInputText {
  type: "input_text";
  text: string;
}

/** Image input part for the OpenAI Responses API. */
export interface OpenAIResponsesInputImage {
  type: "input_image";
  image_url: string;
  detail: "auto" | "low" | "high";
}

/** File input part for the OpenAI Responses API (`file_data` data URL or `file_url`). */
export type OpenAIResponsesInputFile =
  | { type: "input_file"; filename: string; file_data: string }
  | { type: "input_file"; file_url: string };

/** Union of OpenAI Responses API input content parts emitted by `toOpenAIResponsesContent`. */
export type OpenAIResponsesContentPart =
  OpenAIResponsesInputText | OpenAIResponsesInputImage | OpenAIResponsesInputFile;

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
  AnthropicTextBlock | AnthropicImageBlock | AnthropicDocumentBlock;

type ResolvedUrlResult =
  | { status: "ok"; url: string; isImage: boolean }
  | { status: "unsafe"; rawUrl: string }
  | { status: "missing" }
  | { status: "blob_disallowed" };

const ANTHROPIC_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/** Label for bracketed placeholders: brackets in a name cannot close the placeholder early. */
function placeholderLabel(name: string): string {
  return name.replace(/\[/g, "(").replace(/\]/g, ")");
}

/**
 * Single-line label for prompt text (placeholders, `<file name>`, titles): C0/DEL/C1 and bidi
 * controls and the Unicode line/paragraph separators become one space (a name such as
 * `invoice\u202Egpj.exe` must not display as `invoiceexe.jpg`); other invisible characters are
 * removed, except joiners and emoji presentation selectors.
 */
function cleanLabel(text: string): string {
  let out = "";
  let prevSpace = false;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (isControlCode(code) || isBidiControl(code) || code === 0x2028 || code === 0x2029) {
      if (!prevSpace) {
        out += " ";
        prevSpace = true;
      }
    } else if (KEPT_IN_DISPLAY_TEXT.has(code) || !isInvisible(code, ch)) {
      out += ch;
      prevSpace = false;
    }
  }
  return out.trim();
}

/** Attachment name as it leaves the library (placeholders, wrappers, titles, `filename` fields). */
function fileLabel(file: FileAttachment): string {
  return cleanLabel(file.name) || "attachment";
}

function getFileMimeType(file: FileAttachment): string {
  return (file.type || "application/octet-stream").trim().toLowerCase();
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

function isHttpUrlPrefix(raw: string): boolean {
  const lower = stripSchemeObfuscation(raw.trimStart().slice(0, 64)).toLowerCase();
  return lower.startsWith("https://") || lower.startsWith("http://");
}

function resolveFileUrl(file: FileAttachment, options: PromptSerializerOptions): ResolvedUrlResult {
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

const TEXT_LIKE_MIME_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
]);

const DEFAULT_MAX_INLINE_TEXT_CHARS = 100_000;

type InlineTextResult =
  | { status: "text"; text: string; truncated: boolean }
  | { status: "invalid" }
  | { status: "not_text" };

function getDataUrlHeader(
  url: string,
): { mime: string; params: string[]; base64: boolean; payload: string } | null {
  if (url.slice(0, 5).toLowerCase() !== "data:") return null;
  const comma = url.indexOf(",");
  if (comma === -1) return null;
  const parts = url
    .slice(5, comma)
    .split(";")
    .map((p) => p.trim());
  const mime = (parts.shift() || "text/plain").toLowerCase();
  const base64 = parts.length > 0 && parts[parts.length - 1]!.toLowerCase() === "base64";
  if (base64) parts.pop();
  return { mime, params: parts, base64, payload: url.slice(comma + 1) };
}

function base64ToBytes(b64: string): Uint8Array | null {
  const clean = b64.replace(/[\s]/g, "");
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) return null;
  const normalized = clean.replace(/-/g, "+").replace(/_/g, "/");
  const maybeBuffer = (globalThis as { Buffer?: { from(s: string, enc: string): Uint8Array } })
    .Buffer;
  try {
    if (maybeBuffer) return new Uint8Array(maybeBuffer.from(normalized, "base64"));
    const binary = atob(normalized);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Strip 7-bit ANSI/VT escape sequences (colour codes in `.log` files, terminal output). */
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE =
  /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;

/**
 * C1 control characters (U+0080–009F). In decoded text they are invisible noise, most
 * often from UTF-8 that was double-encoded through Latin-1 (`“` → `â€œ`, `ś` → `Å\u009b`),
 * so 8-bit CSI/OSC sequences are NOT parsed (that would delete the user's text): only
 * the C1 characters themselves are removed. Removing them also means they cannot hide
 * a closing `</file` tag.
 */
const C1_CONTROL_RE = /[\u0080-\u009f]/g;

/** Share of stray control characters (or decoder replacement characters) tolerated before a file counts as binary. */
const MAX_CONTROL_CHAR_RATIO = 0.02;

/**
 * Make decoded text safe to inline, or return `null` when it looks binary.
 * NUL always means binary. Other stray C0 controls (and U+FFFD when the decoder
 * was not in fatal mode) are tolerated up to a small ratio and then removed;
 * 7-bit ANSI escape sequences and C1 control characters are stripped first.
 */
function cleanDecodedText(text: string, replacementMeansInvalid: boolean): string | null {
  if (text.indexOf("\u0000") !== -1) return null;
  const withoutEscapes = text.indexOf("\u001b") === -1 ? text : text.replace(ANSI_ESCAPE_RE, "");
  const withoutAnsi = /[\u0080-\u009f]/.test(withoutEscapes)
    ? withoutEscapes.replace(C1_CONTROL_RE, "")
    : withoutEscapes;
  let bad = 0;
  for (let i = 0; i < withoutAnsi.length; i++) {
    const code = withoutAnsi.charCodeAt(i);
    if (
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d && code !== 0x0c) ||
      code === 0x7f ||
      (replacementMeansInvalid && code === 0xfffd)
    ) {
      bad++;
    }
  }
  if (bad === 0) return withoutAnsi;
  if (bad / Math.max(1, withoutAnsi.length) > MAX_CONTROL_CHAR_RATIO) return null;
  // eslint-disable-next-line no-control-regex
  return withoutAnsi.replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, "");
}

/** Percent-decode a data URL payload to bytes (non-ASCII literals are UTF-8 encoded; a stray `%` is kept). */
function percentPayloadToBytes(payload: string): Uint8Array {
  const out: number[] = [];
  const encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    if (ch === 0x25 && /^[0-9a-f]{2}$/i.test(payload.slice(i + 1, i + 3))) {
      out.push(parseInt(payload.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (ch < 0x80) {
      out.push(ch);
    } else {
      // Non-ASCII literal: encode the full code point as UTF-8.
      const cp = payload.codePointAt(i)!;
      const chunk = String.fromCodePoint(cp);
      if (encoder) for (const b of encoder.encode(chunk)) out.push(b);
      if (cp > 0xffff) i++;
    }
  }
  return Uint8Array.from(out);
}

/** Cut `text` to `limit` UTF-16 units without leaving a lone high surrogate. */
function sliceWithoutSplittingSurrogates(text: string, limit: number): string {
  let cut = text.slice(0, limit);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

/**
 * Decode a text-like `data:` URL into a bounded string. Only a prefix of the
 * payload sized for `maxChars` is copied and decoded, so huge payloads never
 * allocate huge strings. Honours the URL's `charset` (base64 and
 * percent-encoded) and strips a BOM.
 */
function decodeTextDataUrl(url: string, maxChars: number): InlineTextResult {
  const header = getDataUrlHeader(url);
  if (!header || !TEXT_LIKE_MIME_TYPES.has(header.mime)) return { status: "not_text" };
  const charsetParam = header.params.find((p) => p.toLowerCase().startsWith("charset="));
  const charset = charsetParam
    ? charsetParam.slice(8).replace(/"/g, "").trim().toLowerCase()
    : "utf-8";
  const limit = maxChars;
  if (typeof TextDecoder === "undefined") return { status: "invalid" };

  let text: string;
  let truncated = false;
  let fatal = true;
  try {
    let bytes: Uint8Array | null;
    if (header.base64) {
      // Decode at most limit * 4 bytes (UTF-8 worst case) + a little to detect truncation.
      const byteBudget = limit * 4 + 4;
      const b64Budget = Math.ceil(byteBudget / 3) * 4;
      // Slice before removing whitespace (with headroom for line-wrapped base64),
      // so a huge payload is never copied in full.
      const rawPrefix =
        header.payload.length > b64Budget * 2 + 64
          ? header.payload.slice(0, b64Budget * 2 + 64)
          : header.payload;
      let clean = rawPrefix.replace(/\s/g, "");
      if (rawPrefix.length < header.payload.length || clean.length > b64Budget) {
        truncated = true;
        clean = clean.slice(0, Math.min(b64Budget, clean.length - (clean.length % 4)));
      }
      bytes = base64ToBytes(clean);
    } else {
      const rawPayload =
        header.payload.length > limit * 9 + 9
          ? header.payload.slice(0, limit * 9 + 9)
          : header.payload;
      if (rawPayload.length < header.payload.length) truncated = true;
      // Drop a trailing partial %XX escape introduced by slicing.
      bytes = percentPayloadToBytes(
        truncated ? rawPayload.replace(/%[0-9a-f]?$/i, "") : rawPayload,
      );
    }
    if (!bytes) return { status: "invalid" };
    // A sliced payload may end mid-character: decode leniently and stream so
    // the partial trailing sequence is held back instead of failing.
    fatal = !truncated;
    const decoder = new TextDecoder(charset, { fatal });
    text = decoder.decode(bytes, { stream: truncated });
  } catch {
    return { status: "invalid" };
  }

  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // With fatal decoding, U+FFFD in the output is a real character of the file.
  const cleaned = cleanDecodedText(text, !fatal);
  if (cleaned === null) return { status: "invalid" };
  text = cleaned;
  if (text.length > limit) {
    text = sliceWithoutSplittingSurrogates(text, limit);
    truncated = true;
  }
  return { status: "text", text, truncated };
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatTruncationMarker(maxChars: number): string {
  return `\n[… truncated after ${maxChars} characters]`;
}

/**
 * Resolve a text-like data URL attachment into inline text when
 * `textAttachments` is `"inline"` (default). Returns `null` when the attachment
 * should go through the normal file path.
 */
function resolveInlineText(
  att: FileAttachment,
  url: string,
  options: PromptSerializerOptions,
): { kind: "text"; body: string; name: string; mime: string } | { kind: "placeholder" } | null {
  if ((options.textAttachments ?? "inline") !== "inline") return null;
  if (url.slice(0, 5).toLowerCase() !== "data:") return null;
  // NaN, negative or Infinity (e.g. a bad parseInt from config) must not disable the cap.
  const maxChars = normalizeLimit(options.maxInlineTextChars, DEFAULT_MAX_INLINE_TEXT_CHARS);
  const decoded = decodeTextDataUrl(url, maxChars);
  if (decoded.status === "not_text") return null;
  if (decoded.status === "invalid") return { kind: "placeholder" };
  const body = decoded.truncated
    ? `${decoded.text}${formatTruncationMarker(maxChars)}`
    : decoded.text;
  return {
    kind: "text",
    body,
    name: fileLabel(att),
    mime: getDataUrlHeader(url)?.mime ?? getFileMimeType(att),
  };
}

// `<` (or fullwidth/small `＜` `﹤`), then `/` (or `／` `⁄` `∕` `⧸`), then `file` (any case,
// ASCII or fullwidth). Whitespace, C1 controls (U+0080–009F, kept by the text decoder) and
// default-ignorable code points (zero-width, bidi, soft hyphen, variation selectors, tag
// characters, fillers, …) are allowed around the slash and inside the word. Every
// quantified run is bounded by the next literal, so the scan is linear.
const CLOSING_FILE_TAG_RE =
  /([<\uFF1C\uFE64])([\s\u0080-\u009F\p{Default_Ignorable_Code_Point}]*)([/\uFF0F\u2044\u2215\u29F8])([\s\u0080-\u009F\p{Default_Ignorable_Code_Point}]*)([f\uFF46][\u0080-\u009F\p{Default_Ignorable_Code_Point}]*[i\uFF49][\u0080-\u009F\p{Default_Ignorable_Code_Point}]*[l\uFF4C][\u0080-\u009F\p{Default_Ignorable_Code_Point}]*[e\uFF45])/giu;

/**
 * Neutralise closing `</file` tags inside an inlined body, so file content cannot close
 * the wrapper and fake another attachment: any case, ASCII or fullwidth `<` `/` `file`,
 * with whitespace, C1 controls or invisible (default-ignorable) characters around the slash or inside
 * the word (`< / file`, `<\u200B/file`, `<\u202E/file`, `</fi\u00ADle`, `＜／ｆｉｌｅ`).
 * HTML entities such as `&lt;/file&gt;` are left alone: the wrapper is plain text, not
 * markup, so an entity is not a closing tag. They are rewritten to the visibly escaped `<\/file`.
 * The wrapper is framing for the model, not a security boundary.
 */
function neutralizeFileTags(body: string): string {
  return body.replace(CLOSING_FILE_TAG_RE, "$1$2\\$3$4$5");
}

function wrapInlineText(inline: { body: string; name: string; mime: string }): string {
  return `<file name="${escapeAttr(inline.name)}" type="${escapeAttr(inline.mime)}">\n${neutralizeFileTags(inline.body)}\n</file>`;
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
    const display = cmd.value.startsWith(cmd.trigger) ? cmd.value : `${cmd.trigger}${cmd.value}`;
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

// RFC 6838 type/subtype tokens (parameters are not shown in placeholders).
const MIME_TOKEN_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

/** MIME type shown in placeholder text: `type` can be set programmatically, so it must not add lines or brackets. */
function placeholderMime(file: FileAttachment): string {
  const rawMime = getFileMimeType(file);
  return MIME_TOKEN_RE.test(rawMime) ? rawMime : "application/octet-stream";
}

function formatFilePlaceholder(file: FileAttachment): string {
  return `[Attached file: ${placeholderLabel(fileLabel(file))} (${placeholderMime(file)})]`;
}

function handleUnsafeUrl(file: FileAttachment, options: PromptSerializerOptions): string | null {
  const mode = options.onUnsafeUrl ?? "omit";
  const name = cleanLabel(file.name) || "attachment";
  if (mode === "throw") {
    throw new TypeError(`Rejected unsafe attachment URL for "${name}".`);
  }
  if (mode === "placeholder") {
    return `[Attachment omitted: ${placeholderLabel(name)}]`;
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
  options?: PromptSerializerOptions & { role?: "user" },
): VercelAIUserMessage;
export function toVercelAIMessage(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions,
): VercelAIMessage;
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

    const inline = resolveInlineText(att, resolved.url, options);
    if (inline) {
      if (inline.kind === "text") {
        content.push({ type: "text", text: wrapInlineText(inline) });
      } else if (includePlaceholders) {
        content.push({ type: "text", text: formatFilePlaceholder(att) });
      }
      continue;
    }

    const mediaType = getFileMimeType(att);
    if (resolved.isImage && options.imagePart === "file") {
      content.push({
        type: "file",
        data: resolved.url,
        mediaType,
        mimeType: mediaType,
        ...(att.name ? { filename: fileLabel(att) } : {}),
      });
    } else if (resolved.isImage) {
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
        filename: fileLabel(att),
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

    const inline = resolveInlineText(att, resolved.url, options);
    if (inline) {
      if (inline.kind === "text") {
        parts.push({ type: "text", text: wrapInlineText(inline) });
      } else if (includePlaceholders) {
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
    } else if (resolved.url.slice(0, 5).toLowerCase() === "data:") {
      parts.push({
        type: "file",
        file: {
          filename: fileLabel(att),
          file_data: resolved.url,
        },
      });
    } else if (includePlaceholders) {
      const name = placeholderLabel(fileLabel(att));
      const mime = placeholderMime(att);
      parts.push({
        type: "text",
        text: `[Attached file: ${name} (${mime}): ${resolved.url}]`,
      });
    }
  }

  return parts;
}

/**
 * Serialize a `PromptSubmitPayload` into OpenAI **Responses API** input content
 * (`input_text`, `input_image`, `input_file`) without mutating the input object.
 * Use it for `client.responses.create({ input: [{ role: "user", content }] })`;
 * `toOpenAIContentParts` targets Chat Completions (which only accepts PDF files).
 * Text attachments are inlined as text by default (`textAttachments: "inline"`);
 * with `textAttachments: "file"` they are sent as `input_file` (the Responses API
 * accepts text/Markdown/CSV/JSON files). Non-image `https:` URLs become `file_url`.
 */
export function toOpenAIResponsesContent(
  prompt: PromptSerializerInput,
  options: PromptSerializerOptions = {},
): OpenAIResponsesContentPart[] {
  const parts: OpenAIResponsesContentPart[] = [];

  if (typeof prompt.text === "string" && prompt.text.length > 0) {
    parts.push({ type: "input_text", text: prompt.text });
  }

  const contextSummary = buildContextSummary(prompt, options);
  if (contextSummary) {
    parts.push({ type: "input_text", text: contextSummary });
  }

  for (const paste of getSeparatePastes(prompt, options)) {
    parts.push({ type: "input_text", text: paste.content });
  }

  const includePlaceholders = options.includeFilePlaceholders ?? true;
  for (const att of prompt.attachments ?? []) {
    if (!isFileAttachment(att)) continue;
    const resolved = resolveFileUrl(att, options);
    if (resolved.status === "unsafe") {
      const notice = handleUnsafeUrl(att, options);
      if (notice) parts.push({ type: "input_text", text: notice });
      continue;
    }
    if (resolved.status !== "ok") {
      if (includePlaceholders) {
        parts.push({ type: "input_text", text: formatFilePlaceholder(att) });
      }
      continue;
    }

    const inline = resolveInlineText(att, resolved.url, options);
    if (inline) {
      if (inline.kind === "text") {
        parts.push({ type: "input_text", text: wrapInlineText(inline) });
      } else if (includePlaceholders) {
        parts.push({ type: "input_text", text: formatFilePlaceholder(att) });
      }
      continue;
    }

    if (resolved.isImage) {
      parts.push({
        type: "input_image",
        image_url: resolved.url,
        detail: options.imageDetail ?? "auto",
      });
    } else if (resolved.url.slice(0, 5).toLowerCase() === "data:") {
      parts.push({
        type: "input_file",
        filename: fileLabel(att),
        file_data: resolved.url,
      });
    } else {
      parts.push({ type: "input_file", file_url: resolved.url });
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
      title: cleanLabel(paste.label),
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

    const inline = resolveInlineText(att, resolved.url, options);
    if (inline) {
      if (inline.kind === "text") {
        blocks.push({
          type: "document",
          source: { type: "text", media_type: "text/plain", data: inline.body },
          title: inline.name,
        });
      } else if (includePlaceholders) {
        blocks.push({ type: "text", text: formatFilePlaceholder(att) });
      }
      continue;
    }

    const mime = getFileMimeType(att);
    const lowerUrl = resolved.url.slice(0, 16).toLowerCase(); // scheme prefix only: never copy a large data URL

    if (resolved.isImage) {
      if (lowerUrl.startsWith("https://") || lowerUrl.startsWith("http://")) {
        blocks.push({
          type: "image",
          source: { type: "url", url: resolved.url },
        });
        continue;
      }
      const parsed = parseBase64DataUrl(resolved.url);
      const normalizedMime = parsed?.mimeType === "image/jpg" ? "image/jpeg" : parsed?.mimeType;
      if (parsed && normalizedMime && ANTHROPIC_IMAGE_TYPES.has(normalizedMime)) {
        blocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: normalizedMime as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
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
          title: fileLabel(att),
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
          title: fileLabel(att),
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
  /** Set when `options.id` is given. */
  id?: string;
  role: "user" | "assistant" | "system";
  parts: VercelAIUIMessagePart[];
  /** Set when `options.metadata` is given. */
  metadata?: unknown;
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
  options: VercelAIUIMessageOptions = {},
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
    const inline = resolveInlineText(att, resolved.url, options);
    if (inline) {
      if (inline.kind === "text") {
        parts.push({ type: "text", text: wrapInlineText(inline) });
      } else if (includePlaceholders) {
        parts.push({ type: "text", text: formatFilePlaceholder(att) });
      }
      continue;
    }
    parts.push({
      type: "file",
      mediaType: getFileMimeType(att),
      ...(att.name ? { filename: fileLabel(att) } : {}),
      url: resolved.url,
    });
  }

  return {
    ...(options.id !== undefined ? { id: options.id } : {}),
    role: options.role ?? "user",
    parts,
    ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
  };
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
            new TypeError(`Upload returned no safe http(s) URL for "${att.name}".`),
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
