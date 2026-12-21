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
      return token.label.startsWith(token.trigger)
        ? token.label
        : `${token.trigger}${token.label}`;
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
      return token.value.startsWith(token.trigger)
        ? token.value
        : `${token.trigger}${token.value}`;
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
export function createTextToken(text: string, id = createId("txt")): TextToken {
  return { id, kind: "text", text };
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
export function getCursorTextOffset(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
): number {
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

function spliceTokenAtCursor(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
  inserted: PromptToken[],
): { tokens: PromptToken[]; cursorOffset: number } {
  const spans = getTokenSpans(tokens);
  const baseOffset = getCursorTextOffset(tokens, cursor);
  const insertedLen = inserted.reduce(
    (sum, t) => sum + getTokenDisplayText(t).length,
    0,
  );

  if (tokens.length === 0) {
    return {
      tokens: normalizeTokens(inserted),
      cursorOffset: insertedLen,
    };
  }

  const next: PromptToken[] = [];
  let done = false;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (!done && i === cursor.tokenIndex) {
      done = true;
      if (token.kind === "text") {
        const off = Math.max(0, Math.min(cursor.offset, token.text.length));
        const before = token.text.slice(0, off);
        const after = token.text.slice(off);
        if (before) next.push({ ...token, text: before });
        next.push(...inserted);
        if (after) next.push(createTextToken(after));
        continue;
      }
      if (cursor.offset <= 0) {
        next.push(...inserted, token);
      } else {
        next.push(token, ...inserted);
      }
      continue;
    }
    next.push(token);
  }

  if (!done) {
    next.push(...inserted);
  }

  const normalized = normalizeTokens(next);
  const maxOffset = spans.length > 0 ? spans[spans.length - 1]!.end : 0;
  const clampedBase = Math.min(baseOffset, maxOffset);
  return {
    tokens: normalized,
    cursorOffset: clampedBase + insertedLen,
  };
}

/** Insert plain text at `cursor` and return updated immutable tokens + cursor. */
export function insertText(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
  text: string,
): { tokens: PromptToken[]; cursor: TokenCursor } {
  if (text.length === 0) {
    return { tokens: [...tokens], cursor };
  }
  const { tokens: nextTokens, cursorOffset } = spliceTokenAtCursor(
    tokens,
    cursor,
    [createTextToken(text)],
  );
  return {
    tokens: nextTokens,
    cursor: getCursorFromTextOffset(nextTokens, cursorOffset),
  };
}

/** Insert an atomic token (mention, command, or paste) at `cursor`. */
export function insertToken(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
  token: PromptToken,
  options?: { trailingSpace?: boolean },
): { tokens: PromptToken[]; cursor: TokenCursor } {
  const inserted: PromptToken[] = [token];
  if (options?.trailingSpace) {
    inserted.push(createTextToken(" "));
  }
  const { tokens: nextTokens, cursorOffset } = spliceTokenAtCursor(
    tokens,
    cursor,
    inserted,
  );
  return {
    tokens: nextTokens,
    cursor: getCursorFromTextOffset(nextTokens, cursorOffset),
  };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function clampDiffPrefix(prev: string, prefixLen: number): number {
  if (
    prefixLen > 0 &&
    prefixLen < prev.length &&
    isHighSurrogate(prev.charCodeAt(prefixLen - 1)) &&
    isLowSurrogate(prev.charCodeAt(prefixLen))
  ) {
    return prefixLen - 1;
  }
  return prefixLen;
}

function clampDiffSuffix(prev: string, suffixLen: number): number {
  const idx = prev.length - suffixLen;
  if (
    suffixLen > 0 &&
    idx > 0 &&
    idx < prev.length &&
    isHighSurrogate(prev.charCodeAt(idx - 1)) &&
    isLowSurrogate(prev.charCodeAt(idx))
  ) {
    return suffixLen - 1;
  }
  return suffixLen;
}

/** Remove the trailing UTF-16 character or surrogate pair before `offset`. */
function deleteCharBefore(text: string, offset: number): { text: string; removedLen: number } {
  if (offset <= 0) return { text, removedLen: 0 };
  const lastCode = text.charCodeAt(offset - 1);
  let removedLen = 1;
  if (offset >= 2 && lastCode >= 0xdc00 && lastCode <= 0xdfff) {
    const prevCode = text.charCodeAt(offset - 2);
    if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
      removedLen = 2;
    }
  }
  return {
    text: text.slice(0, offset - removedLen) + text.slice(offset),
    removedLen,
  };
}

/** Remove the leading UTF-16 character or surrogate pair at `offset`. */
function deleteCharAfter(text: string, offset: number): string {
  if (offset < 0 || offset >= text.length) return text;
  const firstCode = text.charCodeAt(offset);
  let removedLen = 1;
  if (offset + 1 < text.length && firstCode >= 0xd800 && firstCode <= 0xdbff) {
    const nextCode = text.charCodeAt(offset + 1);
    if (nextCode >= 0xdc00 && nextCode <= 0xdfff) {
      removedLen = 2;
    }
  }
  return text.slice(0, offset) + text.slice(offset + removedLen);
}

/**
 * Delete backward by one character inside a TextToken, or delete an entire
 * atomic chip token (`mention`, `command`, `paste`) as a single indivisible unit.
 */
export function deleteBackward(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
): { tokens: PromptToken[]; cursor: TokenCursor; deleted?: PromptToken } {
  const spans = getTokenSpans(tokens);
  const totalOffset = getCursorTextOffset(tokens, cursor);
  if (tokens.length === 0 || totalOffset === 0) {
    return { tokens: [...tokens], cursor: { tokenIndex: 0, offset: 0 } };
  }

  let targetIndex = -1;
  let insideTextOffset = -1;

  if (cursor.tokenIndex < tokens.length) {
    const tok = tokens[cursor.tokenIndex]!;
    if (tok.kind === "text" && cursor.offset > 0) {
      targetIndex = cursor.tokenIndex;
      insideTextOffset = Math.min(cursor.offset, tok.text.length);
    } else if (tok.kind !== "text" && cursor.offset > 0) {
      targetIndex = cursor.tokenIndex;
    } else if (cursor.tokenIndex > 0) {
      targetIndex = cursor.tokenIndex - 1;
    }
  } else {
    targetIndex = tokens.length - 1;
  }

  if (targetIndex < 0) {
    return { tokens: [...tokens], cursor: { tokenIndex: 0, offset: 0 } };
  }

  const targetToken = tokens[targetIndex]!;
  const targetSpan = spans[targetIndex]!;

  if (targetToken.kind === "text") {
    const pos = insideTextOffset >= 0 ? insideTextOffset : targetToken.text.length;
    const { text: updatedText, removedLen } = deleteCharBefore(targetToken.text, pos);
    const next = tokens.map((t, i) =>
      i === targetIndex ? { ...targetToken, text: updatedText } : t,
    );
    const normalized = normalizeTokens(next);
    const newOffset = targetSpan.start + pos - removedLen;
    return {
      tokens: normalized,
      cursor: getCursorFromTextOffset(normalized, newOffset),
    };
  }

  const next = tokens.filter((_, i) => i !== targetIndex);
  const normalized = normalizeTokens(next);
  return {
    tokens: normalized,
    cursor: getCursorFromTextOffset(normalized, targetSpan.start),
    deleted: targetToken,
  };
}

/**
 * Delete forward by one character inside a TextToken, or delete an entire
 * atomic chip token (`mention`, `command`, `paste`) immediately after `cursorOrOffset`.
 */
export function deleteForward(
  tokens: readonly PromptToken[],
  cursorOrOffset: TokenCursor | number,
): { tokens: PromptToken[]; cursor: TokenCursor; deleted?: PromptToken } {
  const cursor =
    typeof cursorOrOffset === "number"
      ? getCursorFromTextOffset(tokens, cursorOrOffset)
      : cursorOrOffset;
  const spans = getTokenSpans(tokens);
  const totalEnd = spans.length > 0 ? spans[spans.length - 1]!.end : 0;
  const totalOffset = getCursorTextOffset(tokens, cursor);

  if (tokens.length === 0 || totalOffset >= totalEnd) {
    return {
      tokens: [...tokens],
      cursor: { tokenIndex: tokens.length, offset: 0 },
    };
  }

  let targetIndex = -1;
  let insideTextOffset = 0;

  if (cursor.tokenIndex < tokens.length) {
    const tok = tokens[cursor.tokenIndex]!;
    if (tok.kind === "text") {
      if (cursor.offset < tok.text.length) {
        targetIndex = cursor.tokenIndex;
        insideTextOffset = Math.max(0, cursor.offset);
      } else if (cursor.tokenIndex + 1 < tokens.length) {
        targetIndex = cursor.tokenIndex + 1;
        insideTextOffset = 0;
      }
    } else if (cursor.offset <= 0) {
      targetIndex = cursor.tokenIndex;
    } else if (cursor.tokenIndex + 1 < tokens.length) {
      targetIndex = cursor.tokenIndex + 1;
      insideTextOffset = 0;
    }
  }

  if (targetIndex < 0 || targetIndex >= tokens.length) {
    return {
      tokens: [...tokens],
      cursor: { tokenIndex: tokens.length, offset: 0 },
    };
  }

  const targetToken = tokens[targetIndex]!;
  const targetSpan = spans[targetIndex]!;

  if (targetToken.kind === "text") {
    const updatedText = deleteCharAfter(targetToken.text, insideTextOffset);
    const next = tokens.map((t, i) =>
      i === targetIndex ? { ...targetToken, text: updatedText } : t,
    );
    const normalized = normalizeTokens(next);
    return {
      tokens: normalized,
      cursor: getCursorFromTextOffset(normalized, targetSpan.start + insideTextOffset),
    };
  }

  const next = tokens.filter((_, i) => i !== targetIndex);
  const normalized = normalizeTokens(next);
  return {
    tokens: normalized,
    cursor: getCursorFromTextOffset(normalized, targetSpan.start),
    deleted: targetToken,
  };
}

/** Remove a token by `tokenId` and normalize adjacent TextTokens. */
export function removeToken(
  tokens: readonly PromptToken[],
  tokenId: string,
): PromptToken[] {
  return normalizeTokens(tokens.filter((t) => t.id !== tokenId));
}

/** Expand a collapsed `PasteToken` back into a plain editable `TextToken`. */
export function expandPasteToken(
  tokens: readonly PromptToken[],
  tokenId: string,
): PromptToken[] {
  const next = tokens.map((token) =>
    token.kind === "paste" && token.id === tokenId
      ? createTextToken(token.text)
      : token,
  );
  return normalizeTokens(next);
}

/**
 * Reconcile a raw display-text edit (e.g. from a `<textarea>` `onChange` event)
 * against the existing token stream while anchoring ambiguity to `selectionOffset`
 * and preserving untouched atomic chips.
 */
export function reconcileTextChange(
  prevTokens: readonly PromptToken[],
  nextDisplayText: string,
  selectionOffset: number,
): { tokens: PromptToken[]; cursor: TokenCursor } {
  const prevDisplay = getDisplayText(prevTokens);
  const clampedSel = Math.max(0, Math.min(selectionOffset, nextDisplayText.length));

  if (prevDisplay === nextDisplayText) {
    return {
      tokens: [...prevTokens],
      cursor: getCursorFromTextOffset(prevTokens, clampedSel),
    };
  }

  let editStart = -1;
  let editEnd = -1;
  let insertedText = "";

  const delta = nextDisplayText.length - prevDisplay.length;

  // Fast, exact caret-anchored path for single insertions or deletions.
  // Prevents prefix greedy matching from teleporting repeated characters (e.g. @@app.ts).
  if (delta >= 0) {
    const preLen = clampedSel - delta;
    if (
      preLen >= 0 &&
      prevDisplay.slice(0, preLen) === nextDisplayText.slice(0, preLen) &&
      prevDisplay.slice(preLen) === nextDisplayText.slice(clampedSel)
    ) {
      editStart = preLen;
      editEnd = preLen;
      insertedText = nextDisplayText.slice(preLen, clampedSel);
    }
  } else {
    const delCount = -delta;
    if (
      clampedSel + delCount <= prevDisplay.length &&
      prevDisplay.slice(0, clampedSel) === nextDisplayText.slice(0, clampedSel) &&
      prevDisplay.slice(clampedSel + delCount) === nextDisplayText.slice(clampedSel)
    ) {
      editStart = clampedSel;
      editEnd = clampedSel + delCount;
      insertedText = "";
    }
  }

  // Fallback caret-clamped prefix/suffix diff for range replacements and IME commits.
  if (editStart === -1) {
    const minLen = Math.min(prevDisplay.length, nextDisplayText.length);
    const maxPrefix = Math.min(minLen, clampedSel);
    let prefixLen = 0;
    while (
      prefixLen < maxPrefix &&
      prevDisplay.charCodeAt(prefixLen) === nextDisplayText.charCodeAt(prefixLen)
    ) {
      prefixLen++;
    }
    prefixLen = clampDiffPrefix(prevDisplay, prefixLen);

    let suffixLen = 0;
    const maxSuffix = Math.min(
      minLen - prefixLen,
      nextDisplayText.length - clampedSel,
    );
    while (
      suffixLen < maxSuffix &&
      prevDisplay.charCodeAt(prevDisplay.length - 1 - suffixLen) ===
        nextDisplayText.charCodeAt(nextDisplayText.length - 1 - suffixLen)
    ) {
      suffixLen++;
    }
    suffixLen = clampDiffSuffix(prevDisplay, suffixLen);

    editStart = prefixLen;
    editEnd = prevDisplay.length - suffixLen;
    insertedText = nextDisplayText.slice(
      prefixLen,
      nextDisplayText.length - suffixLen,
    );
  }

  const spans = getTokenSpans(prevTokens);
  const next: PromptToken[] = [];
  let insertedDone = false;

  const pushInserted = () => {
    if (!insertedDone && insertedText.length > 0) {
      next.push(createTextToken(insertedText));
    }
    insertedDone = true;
  };

  for (const span of spans) {
    if (span.end < editStart || (span.end === editStart && editStart < editEnd)) {
      next.push(span.token);
      continue;
    }

    if (span.start > editEnd || (span.start === editEnd && editStart < editEnd)) {
      pushInserted();
      next.push(span.token);
      continue;
    }

    // Pure insertion point (editStart === editEnd)
    if (editStart === editEnd) {
      if (span.token.kind === "text") {
        const localPos = editStart - span.start;
        const updated =
          span.token.text.slice(0, localPos) +
          insertedText +
          span.token.text.slice(localPos);
        next.push({ ...span.token, text: updated });
        insertedDone = true;
      } else if (editStart <= span.start) {
        pushInserted();
        next.push(span.token);
      } else if (editStart >= span.end) {
        next.push(span.token);
      } else {
        // Direct typing inside an atomic token span: place text right after it
        next.push(span.token);
        pushInserted();
      }
      continue;
    }

    // Replacement range overlaps this span
    if (span.token.kind === "text") {
      const keepBefore =
        editStart > span.start
          ? span.token.text.slice(0, editStart - span.start)
          : "";
      const keepAfter =
        editEnd < span.end ? span.token.text.slice(editEnd - span.start) : "";
      if (keepBefore) next.push(createTextToken(keepBefore));
      pushInserted();
      if (keepAfter) next.push(createTextToken(keepAfter));
    } else {
      // Partial or full replacement across an atomic token drops the chip while keeping any surviving literal slice
      const keepBefore =
        editStart > span.start
          ? span.display.slice(0, editStart - span.start)
          : "";
      const keepAfter =
        editEnd < span.end ? span.display.slice(editEnd - span.start) : "";
      if (keepBefore) next.push(createTextToken(keepBefore));
      pushInserted();
      if (keepAfter) next.push(createTextToken(keepAfter));
    }
  }

  pushInserted();
  const normalized = normalizeTokens(next);
  return {
    tokens: normalized,
    cursor: getCursorFromTextOffset(normalized, clampedSel),
  };
}

/**
 * Reconcile an external change expressed in **serialized** text space (e.g. a
 * controlled `value` prop) against an existing token stream.
 *
 * Computes the common serialized prefix/suffix and only rewrites the changed
 * middle region: atomic chips fully outside the edited range are preserved,
 * chips the edit touches degrade to their literal serialized text, and the
 * inserted text becomes a plain `TextToken`. The returned cursor sits at the end
 * of the inserted region.
 */
export function reconcileSerializedChange(
  prevTokens: readonly PromptToken[],
  nextSerializedText: string,
): { tokens: PromptToken[]; cursor: TokenCursor } {
  const prevSerialized = serializeTokens(prevTokens);
  if (prevSerialized === nextSerializedText) {
    const tokens = [...prevTokens];
    return { tokens, cursor: { tokenIndex: tokens.length, offset: 0 } };
  }

  const minLen = Math.min(prevSerialized.length, nextSerializedText.length);
  let prefixLen = 0;
  while (
    prefixLen < minLen &&
    prevSerialized.charCodeAt(prefixLen) === nextSerializedText.charCodeAt(prefixLen)
  ) {
    prefixLen++;
  }
  prefixLen = clampDiffPrefix(prevSerialized, prefixLen);
  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    prevSerialized.charCodeAt(prevSerialized.length - 1 - suffixLen) ===
      nextSerializedText.charCodeAt(nextSerializedText.length - 1 - suffixLen)
  ) {
    suffixLen++;
  }
  suffixLen = clampDiffSuffix(prevSerialized, suffixLen);

  const editStart = prefixLen;
  const editEnd = prevSerialized.length - suffixLen;
  const inserted = nextSerializedText.slice(
    prefixLen,
    nextSerializedText.length - suffixLen,
  );

  const before: PromptToken[] = [];
  const after: PromptToken[] = [];
  let pos = 0;
  for (const token of prevTokens) {
    const serialized = getTokenSerializedText(token);
    const start = pos;
    const end = start + serialized.length;
    pos = end;

    const strictlyInside = start < editStart && editStart < end;
    if (end <= editStart && !strictlyInside) {
      before.push(token);
      continue;
    }
    if (start >= editEnd && !(start < editStart)) {
      after.push(token);
      continue;
    }

    // Token overlaps the edited range: keep its untouched literal slices.
    const keepBefore = editStart > start ? serialized.slice(0, editStart - start) : "";
    const keepAfter = editEnd < end ? serialized.slice(Math.max(0, editEnd - start)) : "";
    if (token.kind === "text") {
      if (keepBefore) before.push({ ...token, text: keepBefore });
      if (keepAfter) after.push(createTextToken(keepAfter));
    } else {
      if (keepBefore) before.push(createTextToken(keepBefore));
      if (keepAfter) after.push(createTextToken(keepAfter));
    }
  }

  const head = normalizeTokens(
    inserted.length > 0 ? [...before, createTextToken(inserted)] : before,
  );
  const tokens = normalizeTokens([...head, ...after]);
  const cursorOffset = getDisplayText(head).length;
  return { tokens, cursor: getCursorFromTextOffset(tokens, cursorOffset) };
}
