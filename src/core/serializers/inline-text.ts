import type { FileAttachment } from "../../types.js";
import { normalizeLimit } from "../limits.js";
import { fileLabel, getFileMimeType } from "./file-info.js";
import type { PromptSerializerOptions } from "./types.js";

const TEXT_LIKE_MIME_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
]);

const DEFAULT_MAX_INLINE_TEXT_CHARS = 100_000;

/** Decoded content of a text-like attachment. */
export interface InlineText {
  body: string;
  name: string;
  mime: string;
}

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
const ANSI_ESCAPE_RE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences start with a control character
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
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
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
export function resolveInlineText(
  att: FileAttachment,
  url: string,
  options: PromptSerializerOptions,
): ({ kind: "text" } & InlineText) | { kind: "placeholder" } | null {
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

export function wrapInlineText(inline: InlineText): string {
  return `<file name="${escapeAttr(inline.name)}" type="${escapeAttr(inline.mime)}">\n${neutralizeFileTags(inline.body)}\n</file>`;
}
