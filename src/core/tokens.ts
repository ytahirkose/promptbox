import type { PromptToken, TextToken, TokenCursor } from "../types.js";

let idCounter = 0;

/** Generate an SSR-safe unique token/attachment identifier. */
export function createId(prefix = "tok"): string {
  idCounter = (idCounter + 1) % 1_000_000_000;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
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

/** Convert a `TokenCursor` into a UTF-16 character offset within `getDisplayText(tokens)`. */
export function getCursorTextOffset(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
): number {
  const spans = getTokenSpans(tokens);
  if (spans.length === 0 || cursor.tokenIndex <= 0) {
    if (spans.length === 0) return 0;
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
  if (spans.length === 0 || textOffset <= 0) {
    return { tokenIndex: 0, offset: 0 };
  }
  for (const span of spans) {
    if (textOffset <= span.end) {
      if (span.token.kind === "text") {
        return {
          tokenIndex: span.index,
          offset: Math.max(0, textOffset - span.start),
        };
      }
      return {
        tokenIndex: span.index,
        offset: textOffset <= span.start ? 0 : 1,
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
 * against the existing token stream while preserving untouched atomic chips.
 */
export function reconcileTextChange(
  prevTokens: readonly PromptToken[],
  nextDisplayText: string,
  selectionOffset: number,
): { tokens: PromptToken[]; cursor: TokenCursor } {
  const prevDisplay = getDisplayText(prevTokens);
  if (prevDisplay === nextDisplayText) {
    return {
      tokens: [...prevTokens],
      cursor: getCursorFromTextOffset(prevTokens, selectionOffset),
    };
  }

  let prefixLen = 0;
  const minLen = Math.min(prevDisplay.length, nextDisplayText.length);
  while (
    prefixLen < minLen &&
    prevDisplay.charCodeAt(prefixLen) === nextDisplayText.charCodeAt(prefixLen)
  ) {
    prefixLen++;
  }

  let suffixLen = 0;
  const maxSuffix = minLen - prefixLen;
  while (
    suffixLen < maxSuffix &&
    prevDisplay.charCodeAt(prevDisplay.length - 1 - suffixLen) ===
      nextDisplayText.charCodeAt(nextDisplayText.length - 1 - suffixLen)
  ) {
    suffixLen++;
  }

  const editStart = prefixLen;
  const editEnd = prevDisplay.length - suffixLen;
  const insertedText = nextDisplayText.slice(
    prefixLen,
    nextDisplayText.length - suffixLen,
  );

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
        // User typed directly inside an atomic token span: place text right after it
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
      // Overlapped atomic token is removed by the range edit
      pushInserted();
    }
  }

  pushInserted();
  const normalized = normalizeTokens(next);
  return {
    tokens: normalized,
    cursor: getCursorFromTextOffset(normalized, selectionOffset),
  };
}
