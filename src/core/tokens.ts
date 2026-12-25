import type { PromptToken, TextToken, TokenCursor } from "../types.js";

let idCounter = 0;

/** Generate an SSR-safe unique token/attachment identifier. */
export function createId(prefix = "tok"): string {
  idCounter = (idCounter + 1) % 1_000_000_000;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

const UNSAFE_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function clonePlainValue<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return seen.get(value) as T;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (const item of value) {
      out.push(clonePlainValue(item, seen));
    }
    return out as unknown as T;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }
  const out: Record<string, unknown> = {};
  seen.set(value, out);
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (UNSAFE_PROTO_KEYS.has(k)) continue;
    out[k] = clonePlainValue(v, seen);
  }
  return out as T;
}

/** Deep-clone a single `PromptToken` so snapshot mutations never alias history. */
export function cloneToken(token: PromptToken): PromptToken {
  if (token.kind === "text") {
    return { ...token };
  }
  if (token.kind === "paste") {
    return {
      ...token,
      ...(token.data ? { data: clonePlainValue(token.data) } : {}),
    };
  }
  return {
    ...token,
    ...(token.meta ? { meta: clonePlainValue(token.meta) } : {}),
    ...(token.data ? { data: clonePlainValue(token.data) } : {}),
  };
}

/** Deep-clone an array of `PromptToken` items. */
export function cloneTokens(tokens: readonly PromptToken[]): PromptToken[] {
  return tokens.map(cloneToken);
}

/** Return the compact display string rendered inside the editor for a token. */
export function getTokenDisplayText(token: PromptToken): string {
  switch (token.kind) {
    case "text":
      return token.text;
    case "mention":
    case "command":
      return token.label.startsWith(token.trigger) ? token.label : `${token.trigger}${token.label}`;
    case "paste":
      return `[${token.label}]`;
  }
}

/** Return the canonical serialized string submitted to an AI model for a token. */
export function getTokenSerializedText(token: PromptToken): string {
  switch (token.kind) {
    case "text":
      return token.text;
    case "mention":
    case "command":
      return token.value.startsWith(token.trigger) ? token.value : `${token.trigger}${token.value}`;
    case "paste":
      return token.text;
  }
}

export interface TokenSpan {
  token: PromptToken;
  index: number;
  start: number;
  end: number;
  display: string;
}

/** Compute half-open display-text `[start, end)` spans for every token. */
export function getTokenSpans(tokens: readonly PromptToken[]): TokenSpan[] {
  const spans: TokenSpan[] = [];
  let pos = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const display = getTokenDisplayText(token);
    const start = pos;
    const end = start + display.length;
    spans.push({ token, index: i, start, end, display });
    pos = end;
  }
  return spans;
}

/** Normalize a token array by dropping empty TextTokens and merging adjacent TextTokens. */
export function normalizeTokens(tokens: readonly PromptToken[]): PromptToken[] {
  const result: PromptToken[] = [];
  for (const token of tokens) {
    if (token.kind === "text") {
      if (token.text.length === 0) continue;
      const prev = result[result.length - 1];
      if (prev && prev.kind === "text") {
        result[result.length - 1] = {
          ...prev,
          text: prev.text + token.text,
        };
      } else {
        result.push(token);
      }
    } else {
      result.push(token);
    }
  }
  return result;
}

/** Create a TextToken helper. */
export function createTextToken(text: string, id: string = createId("txt")): TextToken {
  return { id, kind: "text", text };
}

/**
 * Line breaks as `<textarea>` reports them: `\r\n` and `\r` become `\n`. Text that keeps its
 * `\r` has other offsets than the textarea, so edits and the caret would hit the wrong place.
 *
 * @internal
 */
export function toLineFeeds(text: string): string {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}

/** `toLineFeeds` for the text and pasted content of tokens. @internal */
export function toLineFeedTokens(tokens: readonly PromptToken[]): PromptToken[] {
  return tokens.map((token) =>
    (token.kind === "text" || token.kind === "paste") && token.text.includes("\r")
      ? { ...token, text: toLineFeeds(token.text) }
      : token,
  );
}

/** Concatenate all tokens into the editor's compact display text. */
export function getDisplayText(tokens: readonly PromptToken[]): string {
  let out = "";
  for (const token of tokens) {
    out += getTokenDisplayText(token);
  }
  return out;
}

/** Serialize tokens into the full prompt text sent on submission. */
export function serializeTokens(tokens: readonly PromptToken[]): string {
  let out = "";
  for (const token of tokens) {
    out += getTokenSerializedText(token);
  }
  return out;
}

/** Count lines in text (`0` for empty string, otherwise number of newline-delimited lines). */
export function countLines(text: string): number {
  if (text.length === 0) return 0;
  return text.split(/\r\n|\r|\n/).length;
}

/**
 * Snap a display-text caret offset outside of any atomic chip span so the
 * cursor never gets trapped inside an `@mention`, `/command`, or inline paste.
 */
export function snapOffsetOutsideAtomicToken(
  tokens: readonly PromptToken[],
  offset: number,
  bias: "nearest" | "left" | "right" = "nearest",
): number {
  const spans = getTokenSpans(tokens);
  const totalLen = spans.length > 0 ? spans[spans.length - 1]!.end : 0;
  const clamped = Math.max(0, Math.min(offset, totalLen));

  for (const span of spans) {
    if (span.token.kind !== "text" && clamped > span.start && clamped < span.end) {
      if (bias === "left") return span.start;
      if (bias === "right") return span.end;
      return clamped - span.start <= span.end - clamped ? span.start : span.end;
    }
  }
  return clamped;
}

/** Convert a `TokenCursor` into a UTF-16 character offset within `getDisplayText(tokens)`. */
export function getCursorTextOffset(tokens: readonly PromptToken[], cursor: TokenCursor): number {
  const spans = getTokenSpans(tokens);
  if (spans.length === 0 || cursor.tokenIndex < 0) {
    return 0;
  }
  if (cursor.tokenIndex >= spans.length) {
    const last = spans[spans.length - 1];
    return last ? last.end : 0;
  }
  const span = spans[cursor.tokenIndex]!;
  if (span.token.kind === "text") {
    const clamped = Math.max(0, Math.min(cursor.offset, span.token.text.length));
    return span.start + clamped;
  }
  return cursor.offset > 0 ? span.end : span.start;
}

/** Map a UTF-16 character offset in display text back to a normalized `TokenCursor`. */
export function getCursorFromTextOffset(
  tokens: readonly PromptToken[],
  textOffset: number,
): TokenCursor {
  const spans = getTokenSpans(tokens);
  const safeOffset = Number.isFinite(textOffset) ? textOffset : 0;
  if (spans.length === 0 || safeOffset <= 0) {
    return { tokenIndex: 0, offset: 0 };
  }
  for (const span of spans) {
    if (safeOffset <= span.end) {
      if (span.token.kind === "text") {
        return {
          tokenIndex: span.index,
          offset: Math.max(0, safeOffset - span.start),
        };
      }
      if (safeOffset <= span.start) {
        return { tokenIndex: span.index, offset: 0 };
      }
      if (safeOffset >= span.end) {
        return { tokenIndex: span.index, offset: 1 };
      }
      const distLeft = safeOffset - span.start;
      const distRight = span.end - safeOffset;
      return {
        tokenIndex: span.index,
        offset: distLeft <= distRight ? 0 : 1,
      };
    }
  }
  return { tokenIndex: spans.length, offset: 0 };
}

/** Check whether pressing Backspace at `cursor` targets an atomic chip token. */
export function isCursorAfterAtomicToken(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
): boolean {
  if (tokens.length === 0) return false;
  const { tokenIndex, offset } = cursor;
  if (tokenIndex < tokens.length) {
    const current = tokens[tokenIndex]!;
    if (current.kind !== "text" && offset > 0) {
      return true;
    }
  }
  if ((tokenIndex >= tokens.length || offset === 0) && tokenIndex > 0) {
    const prev = tokens[tokenIndex - 1];
    return Boolean(prev && prev.kind !== "text");
  }
  return false;
}

/** Check whether pressing Delete at `cursor` targets an atomic chip token. */
export function isCursorBeforeAtomicToken(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
): boolean {
  if (tokens.length === 0) return false;
  const { tokenIndex, offset } = cursor;
  if (tokenIndex >= tokens.length) return false;

  const current = tokens[tokenIndex]!;
  if (current.kind !== "text") {
    if (offset === 0) return true;
    const next = tokens[tokenIndex + 1];
    return Boolean(next && next.kind !== "text");
  }

  if (offset >= current.text.length && tokenIndex + 1 < tokens.length) {
    return tokens[tokenIndex + 1]!.kind !== "text";
  }
  return false;
}
