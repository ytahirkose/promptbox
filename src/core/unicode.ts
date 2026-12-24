// Character classes for untrusted text (MCP metadata, attachment names).

/** Bidi controls (LRM/RLM/ALM, embeddings/overrides, isolates). */
export function isBidiControl(code: number): boolean {
  return (
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/** Zero-width characters that can hide text (ZWSP, ZWNJ, ZWJ, WJ, BOM). */
function isZeroWidth(code: number): boolean {
  return (code >= 0x200b && code <= 0x200d) || code === 0x2060 || code === 0xfeff;
}

const DEFAULT_IGNORABLE_RE = /\p{Default_Ignorable_Code_Point}/u;

/**
 * Invisible characters that can hide text: zero-width characters plus every other
 * default-ignorable code point (soft hyphen, CGJ, invisible operators, variation
 * selectors, Hangul fillers, Unicode tag characters U+E0000–E007F, …). `ch` is one code point.
 */
export function isInvisible(code: number, ch: string): boolean {
  return isZeroWidth(code) || (code > 0x7f && DEFAULT_IGNORABLE_RE.test(ch));
}

/** Joiners and emoji presentation selectors kept in titles/descriptions (never in names/URIs). */
export const KEPT_IN_DISPLAY_TEXT: ReadonlySet<number> = new Set([0x200c, 0x200d, 0xfe0e, 0xfe0f]);

/** C0/DEL/C1 controls. */
export function isControlCode(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/**
 * Single-line label for prompt text (placeholders, `<file name>`, titles): C0/DEL/C1 and bidi
 * controls and the Unicode line/paragraph separators become one space (a name such as
 * `invoice\u202Egpj.exe` must not display as `invoiceexe.jpg`); other invisible characters are
 * removed, except joiners and emoji presentation selectors.
 */
export function cleanLabel(text: string): string {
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

/** Attachment name as it is displayed or leaves the library (never empty). */
export function attachmentLabel(name: string): string {
  return cleanLabel(name) || "attachment";
}

/** `text.slice(0, end)` that never ends with half a surrogate pair. */
export function sliceCodePoints(text: string, end: number): string {
  const cut = text.slice(0, end);
  const last = cut.charCodeAt(cut.length - 1);
  return cut.length < text.length && last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}
