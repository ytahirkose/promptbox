const SAFE_IMAGE_DATA_RE =
  /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|tiff)(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*(?:;base64)?,/i;

const SAFE_FILE_DATA_RE =
  /^data:(?:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|tiff)|application\/(?:pdf|json)|text\/(?:plain|markdown|csv|tab-separated-values))(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*(?:;base64)?,/i;

// `/\\host` is normalised to `//host` (protocol-relative) by browsers, so a
// backslash anywhere in a "relative" URL is rejected.
const SAFE_RELATIVE_URL_RE = /^(?:\/(?![/\\])|\.{1,2}\/)/;

/** Returns `true` when `value` contains any ASCII control character (`0x00..0x1f` or `0x7f`). */
export function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** Strip ASCII control characters and space (`0x00..0x20`, `0x7f`) for scheme inspection. */
export function stripSchemeObfuscation(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) continue;
    out += value[i]!;
  }
  return out;
}

export interface SanitizeUrlOptions {
  /** Allow browser-local `blob:` URLs (default: `false`). */
  allowBlob?: boolean;
  /** Restrict `data:` URLs strictly to safe raster image MIME types (default: `false`). */
  imageOnlyData?: boolean;
  /** Allow single-slash or dot-relative URLs (default: `false`). */
  allowRelative?: boolean;
}

/**
 * Validate a URL string against an explicit allowlist of safe protocols and MIME types.
 * Returns the trimmed URL if safe, or `null` when unsafe or empty.
 *
 * Explicitly rejects `javascript:`, `vbscript:`, `file:`, `data:text/html`,
 * `data:image/svg+xml`, `data:application/xhtml+xml`, and control-character obfuscation.
 */
export function sanitizeUrl(
  rawUrl: string | null | undefined,
  options: SanitizeUrlOptions = {},
): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return null;

  // Scheme inspection only needs a short prefix. Scanning the whole string would copy a
  // multi-megabyte data URL character by character. A truncated prefix can only make fewer
  // branches match, and an unmatched URL is rejected below.
  const lower = stripSchemeObfuscation(trimmed.slice(0, 256)).toLowerCase();
  const hasControl = hasAsciiControlChars(trimmed);

  if (lower.startsWith("https://") || lower.startsWith("http://")) {
    // Reject URLs containing raw ASCII control characters in the authority/path
    if (hasControl) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return null;
      }
      return trimmed;
    } catch {
      return null;
    }
  }

  if (lower.startsWith("blob:")) {
    // The scheme must be literal: `b lob:x` is not a blob URL (browsers parse it as a
    // relative path), and the decision must not depend on how much padding precedes it.
    if (!options.allowBlob || hasControl || trimmed.slice(0, 5).toLowerCase() !== "blob:")
      return null;
    const inner = stripSchemeObfuscation(trimmed.slice(5)).toLowerCase();
    if (inner.length === 0) return null;
    if (/^(?:https?:\/\/|null\/)/.test(inner)) {
      try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "blob:" ? trimmed : null;
      } catch {
        return null;
      }
    }
    // Reject spoofed nested schemes (e.g. blob:javascript:, blob:data:, blob:file:, blob:blob:)
    // while keeping synthetic blob:<id> test mocks (e.g. blob:thumb-1) working.
    if (inner.includes(":")) return null;
    return trimmed;
  }

  if (lower.startsWith("data:")) {
    if (hasControl) return null;
    const matcher = options.imageOnlyData ? SAFE_IMAGE_DATA_RE : SAFE_FILE_DATA_RE;
    return matcher.test(trimmed) ? trimmed : null;
  }

  if (options.allowRelative && SAFE_RELATIVE_URL_RE.test(trimmed)) {
    if (hasControl || trimmed.includes("\\")) return null;
    return trimmed;
  }

  return null;
}

/**
 * Parse a validated base64 `data:` URI into its lowercase MIME type and payload.
 * Returns `null` for non-base64 or invalid inputs.
 */
export function parseBase64DataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  if (typeof dataUrl !== "string" || dataUrl.slice(0, 5).toLowerCase() !== "data:") {
    return null;
  }
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(5, commaIdx);
  if (!/;\s*base64$/i.test(header)) return null;
  const mimeType = header.split(";")[0]?.trim().toLowerCase() ?? "";
  const data = dataUrl.slice(commaIdx + 1).trim();
  if (!mimeType || !data) return null;
  return { mimeType, data };
}
