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
export const KEPT_IN_DISPLAY_TEXT = new Set([0x200c, 0x200d, 0xfe0e, 0xfe0f]);

/** C0/DEL/C1 controls. */
export function isControlCode(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}
