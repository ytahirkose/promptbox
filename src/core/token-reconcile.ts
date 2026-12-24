import type { PromptToken, TokenCursor } from "../types.js";
import {
  createTextToken,
  getCursorFromTextOffset,
  getDisplayText,
  getTokenSerializedText,
  getTokenSpans,
  normalizeTokens,
  serializeTokens,
} from "./tokens.js";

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
    const maxSuffix = Math.min(minLen - prefixLen, nextDisplayText.length - clampedSel);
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
    insertedText = nextDisplayText.slice(prefixLen, nextDisplayText.length - suffixLen);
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
          span.token.text.slice(0, localPos) + insertedText + span.token.text.slice(localPos);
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
        editStart > span.start ? span.token.text.slice(0, editStart - span.start) : "";
      const keepAfter = editEnd < span.end ? span.token.text.slice(editEnd - span.start) : "";
      if (keepBefore) next.push(createTextToken(keepBefore));
      pushInserted();
      if (keepAfter) next.push(createTextToken(keepAfter));
    } else {
      // Partial or full replacement across an atomic token drops the chip while keeping any surviving literal slice
      const keepBefore =
        editStart > span.start ? span.display.slice(0, editStart - span.start) : "";
      const keepAfter = editEnd < span.end ? span.display.slice(editEnd - span.start) : "";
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
  const inserted = nextSerializedText.slice(prefixLen, nextSerializedText.length - suffixLen);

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
