import type { PromptToken, TokenCursor } from "../types.js";
import {
  createTextToken,
  getCursorFromTextOffset,
  getCursorTextOffset,
  getTokenDisplayText,
  getTokenSpans,
  normalizeTokens,
} from "./tokens.js";

function spliceTokenAtCursor(
  tokens: readonly PromptToken[],
  cursor: TokenCursor,
  inserted: PromptToken[],
): { tokens: PromptToken[]; cursorOffset: number } {
  const spans = getTokenSpans(tokens);
  const baseOffset = getCursorTextOffset(tokens, cursor);
  const insertedLen = inserted.reduce((sum, t) => sum + getTokenDisplayText(t).length, 0);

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
  const { tokens: nextTokens, cursorOffset } = spliceTokenAtCursor(tokens, cursor, [
    createTextToken(text),
  ]);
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
  const { tokens: nextTokens, cursorOffset } = spliceTokenAtCursor(tokens, cursor, inserted);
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
export function removeToken(tokens: readonly PromptToken[], tokenId: string): PromptToken[] {
  return normalizeTokens(tokens.filter((t) => t.id !== tokenId));
}

/** Expand a collapsed `PasteToken` back into a plain editable `TextToken`. */
export function expandPasteToken(tokens: readonly PromptToken[], tokenId: string): PromptToken[] {
  const next = tokens.map((token) =>
    token.kind === "paste" && token.id === tokenId ? createTextToken(token.text) : token,
  );
  return normalizeTokens(next);
}
