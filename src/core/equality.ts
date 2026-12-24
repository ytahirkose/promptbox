import type { PromptEngineState, TriggerConfig, TriggerItem, TriggerMatch } from "../types.js";

function areStringArraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function areRecordsShallowEqual(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.hasOwn(b, key) || !Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

function areTriggerItemsEquivalent(a: readonly TriggerItem[], b: readonly TriggerItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ia = a[i]!;
    const ib = b[i]!;
    if (
      ia.id !== ib.id ||
      ia.label !== ib.label ||
      ia.value !== ib.value ||
      ia.description !== ib.description ||
      ia.kind !== ib.kind ||
      ia.icon !== ib.icon ||
      !areStringArraysEqual(ia.keywords, ib.keywords) ||
      !areRecordsShallowEqual(ia.meta, ib.meta) ||
      !areRecordsShallowEqual(ia.data, ib.data)
    ) {
      return false;
    }
  }
  return true;
}

export function areTriggersEquivalent(
  prev: readonly TriggerConfig[] | undefined,
  next: readonly TriggerConfig[] | undefined,
): boolean {
  if (prev === next) return true;
  const a = prev ?? [];
  const b = next ?? [];
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ta = a[i]!;
    const tb = b[i]!;
    if (
      ta.char !== tb.char ||
      ta.tokenKind !== tb.tokenKind ||
      Boolean(ta.allowSpaces) !== Boolean(tb.allowSpaces) ||
      (ta.minQueryLength ?? 0) !== (tb.minQueryLength ?? 0) ||
      (ta.maxResults ?? 8) !== (tb.maxResults ?? 8) ||
      (ta.insertTrailingSpace ?? true) !== (tb.insertTrailingSpace ?? true)
    ) {
      return false;
    }
    const aIsArray = Array.isArray(ta.items);
    const bIsArray = Array.isArray(tb.items);
    if (aIsArray !== bIsArray) return false;
    if (aIsArray && bIsArray) {
      if (
        !areTriggerItemsEquivalent(
          ta.items as readonly TriggerItem[],
          tb.items as readonly TriggerItem[],
        )
      ) {
        return false;
      }
    }
    // Inline item provider functions are treated as equivalent by config shape
    // so re-renders never trigger infinite update loops.
  }
  return true;
}

function areTriggersMatchEqual(a: TriggerMatch | null, b: TriggerMatch | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.char === b.char &&
    a.query === b.query &&
    a.startOffset === b.startOffset &&
    a.endOffset === b.endOffset &&
    a.trigger.char === b.trigger.char
  );
}

export function areSnapshotsEqual(a: PromptEngineState, b: PromptEngineState): boolean {
  if (
    a.displayText !== b.displayText ||
    a.serializedText !== b.serializedText ||
    a.cursorOffset !== b.cursorOffset ||
    a.cursor.tokenIndex !== b.cursor.tokenIndex ||
    a.cursor.offset !== b.cursor.offset ||
    a.isEmpty !== b.isEmpty ||
    a.isSubmitting !== b.isSubmitting ||
    a.isStreaming !== b.isStreaming ||
    a.canSubmit !== b.canSubmit ||
    a.canStop !== b.canStop ||
    a.disabled !== b.disabled ||
    a.readOnly !== b.readOnly ||
    a.triggerLoading !== b.triggerLoading ||
    a.activeItemIndex !== b.activeItemIndex ||
    a.canUndo !== b.canUndo ||
    a.canRedo !== b.canRedo ||
    a.historyIndex !== b.historyIndex
  ) {
    return false;
  }
  if (!areTriggersMatchEqual(a.activeTrigger, b.activeTrigger)) {
    return false;
  }
  if (a.tokens.length !== b.tokens.length) return false;
  for (let i = 0; i < a.tokens.length; i++) {
    if (a.tokens[i] !== b.tokens[i]) return false;
  }
  if (a.triggerItems.length !== b.triggerItems.length) return false;
  for (let i = 0; i < a.triggerItems.length; i++) {
    if (a.triggerItems[i] !== b.triggerItems[i]) return false;
  }
  if (a.attachments.length !== b.attachments.length) return false;
  for (let i = 0; i < a.attachments.length; i++) {
    if (a.attachments[i] !== b.attachments[i]) return false;
  }
  return true;
}
