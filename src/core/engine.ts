import type {
  CommandToken,
  FileAttachment,
  MentionToken,
  PasteAttachment,
  PasteToken,
  PromptAttachment,
  PromptBoxOptions,
  PromptEngineState,
  PromptSubmitFailure,
  PromptSubmitPayload,
  PromptToken,
  SubmitMode,
  TokenCursor,
  TriggerConfig,
  TriggerItem,
  TriggerMatch,
} from "../types.js";
import { deserializeDraft, type SerializedPromptDraft, validateDraftObject } from "./draft.js";
import { PromptHistory, UndoStack } from "./history.js";
import {
  analyzePaste,
  checkAttachments,
  createFileAttachments,
  isEngineOwned,
  isFileAttachment,
  isPasteAttachment,
  markEngineOwned,
  pasteAttachmentToToken,
  releaseEngineOwnership,
  releaseRefusedPreviews,
  revokeAttachmentPreviewUrl,
} from "./paste.js";
import {
  cloneToken,
  cloneTokens,
  createId,
  createTextToken,
  deleteBackward,
  deleteForward,
  expandPasteToken,
  getCursorFromTextOffset,
  getCursorTextOffset,
  getDisplayText,
  getTokenSpans,
  insertText,
  insertToken,
  isCursorAfterAtomicToken,
  isCursorBeforeAtomicToken,
  normalizeTokens,
  reconcileSerializedChange,
  reconcileTextChange,
  removeToken,
  serializeTokens,
} from "./tokens.js";
import { detectActiveTrigger, fuzzyFilterItems } from "./triggers.js";

interface EditorSnapshot {
  tokens: PromptToken[];
  cursor: TokenCursor;
  pasteAttachments: PasteAttachment[];
  /** Ids of all attachments (files and pastes) in their original order. */
  attachmentOrder: string[];
}

/**
 * Merge the current file attachments with snapshot paste attachments while
 * preserving the original interleaved order recorded in the snapshot.
 */
function mergeAttachmentsForSnapshot(
  current: readonly PromptAttachment[],
  snap: EditorSnapshot,
): PromptAttachment[] {
  const files = current.filter(isFileAttachment);
  const filesById = new Map(files.map((f) => [f.id, f]));
  const pastesById = new Map(snap.pasteAttachments.map((p) => [p.id, p]));
  const result: PromptAttachment[] = [];
  const used = new Set<string>();
  for (const id of snap.attachmentOrder) {
    if (used.has(id)) continue;
    const paste = pastesById.get(id);
    if (paste) {
      result.push({ ...paste });
      used.add(id);
      continue;
    }
    const file = filesById.get(id);
    if (file) {
      result.push(file);
      used.add(id);
    }
  }
  // Pastes missing from the order list (defensive) and files added after the snapshot.
  for (const paste of snap.pasteAttachments) {
    if (!used.has(paste.id)) {
      result.push({ ...paste });
      used.add(paste.id);
    }
  }
  for (const file of files) {
    if (!used.has(file.id)) {
      result.push(file);
      used.add(file.id);
    }
  }
  return result;
}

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

function isPromiseLike<T>(val: T | Promise<T>): val is Promise<T> {
  return (
    (typeof val === "object" || typeof val === "function") &&
    val !== null &&
    "then" in val &&
    typeof (val as Promise<T>).then === "function"
  );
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

function areTriggersEquivalent(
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

function areSnapshotsEqual(a: PromptEngineState, b: PromptEngineState): boolean {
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

function cloneEditorSnapshot(snap: EditorSnapshot): EditorSnapshot {
  return {
    tokens: cloneTokens(snap.tokens),
    cursor: { ...snap.cursor },
    pasteAttachments: snap.pasteAttachments.map((p) => ({ ...p })),
    attachmentOrder: [...snap.attachmentOrder],
  };
}

/**
 * Framework-agnostic prompt composer engine coordinating the linear token stream,
 * smart paste-collapse (tray or inline), boundary-safe triggers, async stale-guarded
 * search, undo/redo snapshots, structured token prompt history, and validated file attachments.
 */
export class PromptEngine {
  private options: PromptBoxOptions;
  private tokens: PromptToken[];
  private cursor: TokenCursor;
  private attachments: PromptAttachment[] = [];
  private activeTrigger: TriggerMatch | null = null;
  private triggerItems: TriggerItem[] = [];
  private triggerLoading = false;
  private activeItemIndex = 0;
  private suppressedTriggerKey: string | null = null;
  private pendingSubmits = 0;
  /** Attachments of async submits that have not settled (their previews may come back). */
  private pendingSubmitAttachments = new Set<readonly PromptAttachment[]>();
  /** Removed from the composer while a pending submit's payload still used their preview URL */
  private deferredReleases: FileAttachment[] = [];
  private abortedWhileActive = false;
  private previewsRevoked = false;
  /** Between `destroy()` and `resume()`. */
  private destroyed = false;
  /** Monotonic counter bumped whenever tokens or attachments change. */
  private editVersion = 0;

  private readonly undoStack: UndoStack<EditorSnapshot>;
  private readonly promptHistory: PromptHistory;
  private readonly listeners = new Set<() => void>();

  private searchSeq = 0;
  private abortController: AbortController | null = null;
  private lastTextEditTime = 0;
  private snapshot: PromptEngineState;

  private composing = false;

  constructor(options: PromptBoxOptions = {}) {
    this.options = { ...options };
    this.undoStack = new UndoStack<EditorSnapshot>(options.maxUndoStack ?? 100);
    this.promptHistory = new PromptHistory(
      options.maxSentHistory ?? options.maxHistory ?? 50,
      options.initialHistory,
    );

    const seedValue =
      options.value !== undefined ? options.value : (options.initialValue ?? options.defaultValue);

    if (options.initialTokens && options.initialTokens.length > 0) {
      this.tokens = normalizeTokens(options.initialTokens);
    } else if (seedValue && seedValue.length > 0) {
      this.tokens = [createTextToken(seedValue)];
    } else {
      this.tokens = [];
    }

    this.cursor = { tokenIndex: this.tokens.length, offset: 0 };
    this.snapshot = this.buildSnapshot();
    this.evaluateTrigger(true);
    this.snapshot = this.buildSnapshot();
  }

  /** Subscribe to state updates (compatible with React `useSyncExternalStore`). */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Return the current cached immutable state snapshot (`useSyncExternalStore` compatible). */
  getSnapshot = (): PromptEngineState => {
    return this.snapshot;
  };

  /** Return current options (used by React bindings). */
  getOptions(): PromptBoxOptions {
    return this.options;
  }

  /** Update engine options without resetting editor state or causing spurious commits. */
  updateOptions(nextOptions: Partial<PromptBoxOptions>): void {
    const prevTriggers = this.options.triggers;
    const prevDisabled = Boolean(this.options.disabled);
    const prevReadOnly = Boolean(this.options.readOnly);
    const prevStreaming = Boolean(this.options.isStreaming);
    const prevAllowEmpty = this.options.allowEmptySubmit;
    const prevHasStop = Boolean(this.options.onStop);
    const prevAllowConcurrent = this.options.allowConcurrentSubmit;

    this.options = { ...this.options, ...nextOptions };

    if (nextOptions.maxUndoStack !== undefined) {
      this.undoStack.setMaxSize(nextOptions.maxUndoStack);
    }
    if (nextOptions.maxSentHistory !== undefined || nextOptions.maxHistory !== undefined) {
      this.promptHistory.setMaxSize(this.options.maxSentHistory ?? this.options.maxHistory ?? 50);
    }

    let needsEvaluate = false;
    let needsCommit = false;

    if (nextOptions.value !== undefined) {
      const currentSerialized = serializeTokens(this.tokens);
      const currentDisplay = getDisplayText(this.tokens);
      if (nextOptions.value !== currentSerialized && nextOptions.value !== currentDisplay) {
        // Diff in serialized space so chips outside the changed region survive.
        const reconciled = reconcileSerializedChange(this.tokens, nextOptions.value);
        this.tokens = reconciled.tokens;
        this.cursor = reconciled.cursor;
        needsEvaluate = true;
        needsCommit = true;
      }
    }

    const nextDisabled = Boolean(this.options.disabled);
    const nextReadOnly = Boolean(this.options.readOnly);
    const nextStreaming = Boolean(this.options.isStreaming);
    if (nextDisabled !== prevDisabled || nextReadOnly !== prevReadOnly) {
      // Read-only/disabled composers never show the (unusable) trigger popover;
      // re-enabling re-detects a trigger at the caret.
      needsEvaluate = true;
      needsCommit = true;
    }
    if (
      nextStreaming !== prevStreaming ||
      Boolean(this.options.onStop) !== prevHasStop ||
      // Compare normalised booleans: React bindings pass `undefined` when a prop
      // is removed, which must flip `canSubmit` back just like `false` does.
      Boolean(this.options.allowEmptySubmit) !== Boolean(prevAllowEmpty) ||
      Boolean(this.options.allowConcurrentSubmit) !== Boolean(prevAllowConcurrent)
    ) {
      needsCommit = true;
    }

    if (
      nextOptions.triggers !== undefined &&
      !areTriggersEquivalent(prevTriggers, nextOptions.triggers)
    ) {
      needsEvaluate = true;
      needsCommit = true;
    } else if (this.activeTrigger && nextOptions.triggers) {
      // Keep activeTrigger's config reference fresh without forcing re-evaluation
      const matching = nextOptions.triggers.find((t) => t.char === this.activeTrigger?.char);
      if (matching) {
        this.activeTrigger = { ...this.activeTrigger, trigger: matching };
      }
    }

    if (needsEvaluate) {
      this.evaluateTrigger(true);
    }
    if (needsCommit) {
      this.commit();
    }
  }

  /** Reconcile a full display-text change (e.g. from a controlled `<textarea>`). */
  setText(nextDisplayText: string, selectionOffset = nextDisplayText.length): void {
    if (this.options.disabled || this.options.readOnly) return;

    const prevDisplay = getDisplayText(this.tokens);
    if (prevDisplay === nextDisplayText) {
      this.setCursorOffset(selectionOffset);
      return;
    }

    const now = Date.now();
    const isSimpleDelta = Math.abs(nextDisplayText.length - prevDisplay.length) === 1;
    if (!isSimpleDelta || now - this.lastTextEditTime > 600) {
      this.pushUndoSnapshot();
    }
    this.lastTextEditTime = now;

    const result = reconcileTextChange(this.tokens, nextDisplayText, selectionOffset);
    this.tokens = result.tokens;
    this.cursor = result.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
  }

  /**
   * Whether the user is composing text with an input method (IME). Changing the text from
   * outside now would corrupt the composition.
   */
  isComposing(): boolean {
    return this.composing;
  }

  /** Called by the UI binding when a composition starts or ends (`usePromptBox` does this). */
  setComposing(composing: boolean): void {
    this.composing = composing;
  }

  /** Move cursor to a UTF-16 character offset in display text. */
  setCursorOffset(offset: number): void {
    const nextCursor = getCursorFromTextOffset(this.tokens, offset);
    if (
      nextCursor.tokenIndex === this.cursor.tokenIndex &&
      nextCursor.offset === this.cursor.offset
    ) {
      return;
    }
    this.cursor = nextCursor;
    this.evaluateTrigger();
    this.commit();
  }

  /** Check whether the cursor currently sits immediately after or inside an atomic token. */
  isAtAtomicBoundary(): boolean {
    return isCursorAfterAtomicToken(this.tokens, this.cursor);
  }

  /** Check whether the cursor currently sits immediately before an atomic token. */
  isBeforeAtomicBoundary(): boolean {
    return isCursorBeforeAtomicToken(this.tokens, this.cursor);
  }

  /** Insert plain text at the current cursor position. */
  insertText(text: string): void {
    if (this.options.disabled || this.options.readOnly) return;
    if (text.length === 0) return;
    this.pushUndoSnapshot();
    const result = insertText(this.tokens, this.cursor, text);
    this.tokens = result.tokens;
    this.cursor = result.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
  }

  /** Insert a mention, command, or paste token at the current cursor position. */
  insertToken(
    token:
      | Omit<MentionToken, "id">
      | Omit<CommandToken, "id">
      | MentionToken
      | CommandToken
      | PasteToken,
    options?: { trailingSpace?: boolean },
  ): void {
    if (this.options.disabled || this.options.readOnly) return;
    this.pushUndoSnapshot();
    // Clone so later mutation of the caller's object never leaks into editor state.
    const fullToken: PromptToken = cloneToken(
      "id" in token && token.id ? token : ({ ...token, id: createId(token.kind) } as PromptToken),
    );
    const result = insertToken(this.tokens, this.cursor, fullToken, options);
    this.tokens = result.tokens;
    this.cursor = result.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
  }

  /** Insert a trigger character at the cursor (adding a separating space if needed). */
  openTrigger(char: string): void {
    if (this.options.disabled || this.options.readOnly) return;
    const offset = getCursorTextOffset(this.tokens, this.cursor);
    const before = getDisplayText(this.tokens).slice(0, offset);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    this.suppressedTriggerKey = null;
    this.insertText(needsSpace ? ` ${char}` : char);
  }

  /** Replace the active trigger query with a selected `TriggerItem` chip. */
  selectTriggerItem(item: TriggerItem): void {
    if (this.options.disabled || this.options.readOnly) return;
    const match = this.activeTrigger;
    if (!match) return;

    this.pushUndoSnapshot();
    const display = getDisplayText(this.tokens);
    const withoutTrigger = display.slice(0, match.startOffset) + display.slice(match.endOffset);
    const cleaned = reconcileTextChange(this.tokens, withoutTrigger, match.startOffset);

    const kind =
      item.kind ?? match.trigger.tokenKind ?? (match.char === "/" ? "command" : "mention");

    // Cloned so editing token metadata never mutates the trigger item config.
    const token = cloneToken({
      id: createId(kind === "command" ? "cmd" : "men"),
      kind,
      trigger: match.char,
      value: item.value,
      label: item.label,
      ...(item.meta ? { meta: item.meta } : {}),
      ...(item.data ? { data: item.data } : {}),
    } as MentionToken | CommandToken);

    const trailingSpace = match.trigger.insertTrailingSpace ?? true;
    const inserted = insertToken(cleaned.tokens, cleaned.cursor, token, {
      trailingSpace,
    });

    this.tokens = inserted.tokens;
    this.cursor = inserted.cursor;
    this.suppressedTriggerKey = null;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger(true);
    this.commit(true);
  }

  /** Dismiss the active trigger popover until the user moves or edits. */
  dismissTrigger(): void {
    if (!this.activeTrigger) return;
    this.suppressedTriggerKey = `${this.activeTrigger.startOffset}:${this.activeTrigger.query}`;
    this.abortSearch();
    this.activeTrigger = null;
    this.triggerItems = [];
    this.triggerLoading = false;
    this.activeItemIndex = 0;
    this.commit();
  }

  /** Move the highlighted popover item up or down with wrap-around. */
  moveActiveItem(delta: number): void {
    if (this.triggerItems.length === 0) return;
    const len = this.triggerItems.length;
    this.activeItemIndex = (((this.activeItemIndex + delta) % len) + len) % len;
    this.commit();
  }

  /** Directly set the highlighted popover item index (e.g. on pointer hover). */
  setActiveItemIndex(index: number): void {
    if (this.triggerItems.length === 0) return;
    const clamped = Math.max(0, Math.min(index, this.triggerItems.length - 1));
    if (clamped === this.activeItemIndex) return;
    this.activeItemIndex = clamped;
    this.commit();
  }

  /** Delete one character or one entire atomic chip token backward. */
  deleteBackward(): boolean {
    if (this.options.disabled || this.options.readOnly) return false;
    if (this.tokens.length === 0 || getCursorTextOffset(this.tokens, this.cursor) === 0) {
      return false;
    }

    this.pushUndoSnapshot();
    const result = deleteBackward(this.tokens, this.cursor);
    this.tokens = result.tokens;
    this.cursor = result.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
    return true;
  }

  /** Delete one character or one entire atomic chip token forward. */
  deleteForward(): boolean {
    if (this.options.disabled || this.options.readOnly) return false;
    const totalLen = getDisplayText(this.tokens).length;
    if (this.tokens.length === 0 || getCursorTextOffset(this.tokens, this.cursor) >= totalLen) {
      return false;
    }

    this.pushUndoSnapshot();
    const result = deleteForward(this.tokens, this.cursor);
    this.tokens = result.tokens;
    this.cursor = result.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
    return true;
  }

  /** Remove an atomic token by its `id`. */
  removeToken(tokenId: string): void {
    if (this.options.disabled || this.options.readOnly) return;
    const next = removeToken(this.tokens, tokenId);
    if (next.length === this.tokens.length && next.every((t, i) => t === this.tokens[i])) {
      return;
    }
    this.pushUndoSnapshot();
    const prevOffset = getCursorTextOffset(this.tokens, this.cursor);
    // Keep the caret on the same text: discount removed characters that were before it.
    let offset = prevOffset;
    for (const span of getTokenSpans(this.tokens)) {
      if (span.token.id === tokenId && span.token.kind !== "text" && span.start < prevOffset) {
        offset -= Math.min(span.end, prevOffset) - span.start;
      }
    }
    this.tokens = next;
    this.cursor = getCursorFromTextOffset(next, Math.min(offset, getDisplayText(next).length));
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
  }

  /**
   * Expand a collapsed `PasteToken` (inline mode) or `PasteAttachment` (tray mode)
   * back into editable plain text inside the editor.
   */
  expandPaste(id: string): void {
    if (this.options.disabled || this.options.readOnly) return;

    const inlineTarget = this.tokens.find((t) => t.kind === "paste" && t.id === id);
    if (inlineTarget) {
      this.pushUndoSnapshot();
      this.tokens = expandPasteToken(this.tokens, id);
      this.cursor = { tokenIndex: this.tokens.length, offset: 0 };
      this.promptHistory.resetNavigation();
      this.evaluateTrigger();
      this.commit(true);
      return;
    }

    const trayTarget = this.attachments.find(
      (a): a is PasteAttachment => isPasteAttachment(a) && a.id === id,
    );
    if (!trayTarget) return;

    this.pushUndoSnapshot();
    this.attachments = this.attachments.filter((a) => a.id !== id);
    const inserted = insertText(this.tokens, this.cursor, trayTarget.content);
    this.tokens = inserted.tokens;
    this.cursor = inserted.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
  }

  /**
   * Process pasted plain text through Smart Paste-Collapse, replacing any
   * active selection range if provided. In default `"tray"` mode, large pastes
   * become `PasteAttachment` entries; in `"inline"` mode, they become `PasteToken` chips.
   */
  paste(
    rawText: string,
    selectionRange?: { start: number; end: number },
  ): { collapsed: boolean; token?: PasteToken; attachment?: PasteAttachment } {
    if (this.options.disabled || this.options.readOnly) {
      return { collapsed: false };
    }

    const analysis = analyzePaste(rawText, {
      collapsePaste: this.options.collapsePaste,
      collapsePasteLines: this.options.collapsePasteLines,
      collapsePasteChars: this.options.collapsePasteChars,
    });

    if (analysis.text.length === 0) {
      return { collapsed: false };
    }

    this.pushUndoSnapshot();

    let rangeModified = false;
    if (selectionRange && selectionRange.start !== selectionRange.end) {
      const display = getDisplayText(this.tokens);
      const rawStart = Math.min(selectionRange.start, selectionRange.end);
      const rawEnd = Math.max(selectionRange.start, selectionRange.end);
      const start = Math.max(0, Math.min(rawStart, display.length));
      const end = Math.max(start, Math.min(rawEnd, display.length));
      const cleared = display.slice(0, start) + display.slice(end);
      const reconciled = reconcileTextChange(this.tokens, cleared, start);
      this.tokens = reconciled.tokens;
      this.cursor = reconciled.cursor;
      rangeModified = true;
    } else if (selectionRange) {
      this.cursor = getCursorFromTextOffset(this.tokens, selectionRange.start);
    }

    if (analysis.shouldCollapse && analysis.token && analysis.attachment) {
      const mode = this.options.pasteMode ?? "tray";
      if (mode === "tray") {
        this.attachments = [...this.attachments, analysis.attachment];
        this.promptHistory.resetNavigation();
        this.evaluateTrigger();
        this.commit(rangeModified);
        return {
          collapsed: true,
          token: analysis.token,
          attachment: analysis.attachment,
        };
      }

      const inserted = insertToken(this.tokens, this.cursor, analysis.token);
      this.tokens = inserted.tokens;
      this.cursor = inserted.cursor;
      this.promptHistory.resetNavigation();
      this.evaluateTrigger();
      this.commit(true);
      return {
        collapsed: true,
        token: analysis.token,
        attachment: analysis.attachment,
      };
    }

    const inserted = insertText(this.tokens, this.cursor, analysis.text);
    this.tokens = inserted.tokens;
    this.cursor = inserted.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
    return { collapsed: false };
  }

  /**
   * Validate and add file or paste attachments to the composer. Rejected items, and
   * every item while the composer is disabled or read-only, have their `blob:`
   * previews revoked, unless that URL is still used by an attachment in the composer
   * or in a pending submit. With `revokePreviewUrlsOnSubmit: false` only URLs that
   * promptbox created itself (`addFiles`, the React paste/drop handlers) are revoked.
   */
  addAttachments(items: readonly PromptAttachment[]): void {
    if (this.options.disabled || this.options.readOnly) {
      // Refused items are released like rejected ones, so `blob:` previews do not leak.
      this.releaseRefused(items, this.attachments);
      return;
    }
    if (items.length === 0) return;

    const { accepted, rejected } = checkAttachments(items, this.attachments, {
      maxFiles: this.options.maxFiles,
      maxFileSize: this.options.maxFileSize,
      accept: this.options.accept,
    });
    this.releaseRefused(
      rejected.map((r) => r.file),
      [...this.attachments, ...accepted],
    );

    if (accepted.length > 0) {
      this.attachments = [...this.attachments, ...accepted];
      this.commit();
      const acceptedFiles = accepted.filter(isFileAttachment);
      if (acceptedFiles.length > 0) {
        this.options.onFilesAdded?.(acceptedFiles);
      }
    }

    if (rejected.length > 0) {
      this.options.onFileRejected?.(rejected);
    }
  }

  /**
   * Add browser `File`s (e.g. from `<input type="file">`, `showOpenFilePicker`, or a
   * custom drop zone). Files are validated against `accept`, `maxFileSize`, and
   * `maxFiles` exactly like pasted/dropped files.
   */
  addFiles(files: Iterable<File> | ArrayLike<File> | null | undefined): void {
    if (this.options.disabled || this.options.readOnly) return;
    const attachments = createFileAttachments(files, {
      inferMimeType: this.options.inferMimeType !== false,
    });
    markEngineOwned(attachments);
    if (attachments.length > 0) this.addAttachments(attachments);
  }

  /** Resolved keyboard submit mode (`submitMode`, falling back to `submitOnEnter`). */
  getSubmitMode(): SubmitMode {
    return this.options.submitMode ?? (this.options.submitOnEnter === false ? "none" : "enter");
  }

  /** Remove an attachment by `id` (revoking any created `blob:` preview URL). */
  removeAttachment(id: string): void {
    if (this.options.disabled || this.options.readOnly) return;
    const target = this.attachments.find((a) => a.id === id);
    if (!target) return;

    if (isPasteAttachment(target)) {
      this.pushUndoSnapshot();
    } else {
      this.releaseRemoved(
        [target],
        this.attachments.filter((a) => a.id !== id),
      );
    }

    this.attachments = this.attachments.filter((a) => a.id !== id);
    this.commit();
  }

  /**
   * Revoke previews of attachments taken out of the composer. A URL that a pending submit's
   * payload still uses is released when that submit succeeds (`releaseDeferred`).
   */
  private releaseRemoved(
    removed: readonly PromptAttachment[],
    kept: readonly PromptAttachment[],
  ): void {
    const pending = this.pendingAttachments();
    releaseRefusedPreviews(removed, [...kept, ...pending]);
    if (pending.length > 0) this.deferredReleases.push(...removed.filter(isFileAttachment));
  }

  /** After a submit settled: release what `releaseRemoved` deferred for it. */
  private releaseDeferred(succeeded: boolean): void {
    if (this.deferredReleases.length === 0) return;
    const pending = this.pendingAttachments();
    const settled: FileAttachment[] = [];
    const waiting: FileAttachment[] = [];
    for (const item of this.deferredReleases) {
      const used = pending.some((p) => isFileAttachment(p) && p.previewUrl === item.previewUrl);
      (used ? waiting : settled).push(item);
    }
    this.deferredReleases = waiting;
    // After a failure, or when the app owns preview URLs, the payload's URLs are left to the app.
    if (succeeded && this.options.revokePreviewUrlsOnSubmit !== false) {
      releaseRefusedPreviews(settled, this.attachments);
    }
  }

  /** Attachments of every submit that has not settled yet. */
  private pendingAttachments(): PromptAttachment[] {
    const pending: PromptAttachment[] = [];
    for (const list of this.pendingSubmitAttachments) pending.push(...list);
    return pending;
  }

  /**
   * Revoke previews of refused attachments unless the URL is still used (composer,
   * accepted items, pending submits). With `revokePreviewUrlsOnSubmit: false` only
   * previews promptbox created itself are revoked; app-owned URLs are left alone.
   */
  private releaseRefused(
    refused: readonly PromptAttachment[],
    kept: readonly PromptAttachment[],
  ): void {
    const appOwnsPreviews = this.options.revokePreviewUrlsOnSubmit === false;
    releaseRefusedPreviews(
      refused,
      [...kept, ...this.pendingAttachments()],
      (item) => !appOwnsPreviews || isEngineOwned(item),
    );
  }

  /** Undo the most recent edit, restoring deleted chips or collapsed pastes. */
  undo(): boolean {
    if (this.options.disabled || this.options.readOnly) return false;
    const prev = this.undoStack.undo(this.captureEditorSnapshot());
    if (!prev) return false;
    this.tokens = cloneTokens(prev.tokens);
    this.cursor = { ...prev.cursor };
    this.attachments = mergeAttachmentsForSnapshot(this.attachments, prev);
    this.lastTextEditTime = 0;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
    return true;
  }

  /** Redo a previously undone edit. */
  redo(): boolean {
    if (this.options.disabled || this.options.readOnly) return false;
    const next = this.undoStack.redo(this.captureEditorSnapshot());
    if (!next) return false;
    this.tokens = cloneTokens(next.tokens);
    this.cursor = { ...next.cursor };
    this.attachments = mergeAttachmentsForSnapshot(this.attachments, next);
    this.lastTextEditTime = 0;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
    return true;
  }

  /** Navigate backward through submitted prompt history (preserving current structured draft). */
  historyUp(): boolean {
    if (this.options.disabled || this.options.readOnly) return false;
    const leavesDraft = this.promptHistory.getIndex() === -1;
    const entry = this.promptHistory.navigateUpTokens(this.tokens);
    if (entry === null) return false;
    if (leavesDraft) {
      // Editing the recalled prompt drops the saved draft: keep it reachable through undo.
      this.pushUndoSnapshot();
      this.lastTextEditTime = 0;
    }
    this.tokens = entry;
    this.cursor = { tokenIndex: this.tokens.length, offset: 0 };
    this.evaluateTrigger(true);
    this.commit(true);
    return true;
  }

  /** Navigate forward through submitted prompt history, restoring structured draft at the bottom. */
  historyDown(): boolean {
    if (this.options.disabled || this.options.readOnly) return false;
    const entry = this.promptHistory.navigateDownTokens();
    if (entry === null) return false;
    this.tokens = entry;
    this.cursor = { tokenIndex: this.tokens.length, offset: 0 };
    this.evaluateTrigger(true);
    this.commit(true);
    return true;
  }

  /**
   * Shell-style alias for `historyUp()`: recall the previous sent prompt while
   * preserving the current unsent draft until stepping back past the newest entry.
   */
  recallPreviousPrompt(): boolean {
    return this.historyUp();
  }

  /**
   * Shell-style alias for `historyDown()`: step forward through sent prompts,
   * restoring the preserved unsent draft when stepping past the newest entry.
   */
  recallNextPrompt(): boolean {
    return this.historyDown();
  }

  /** Return a copy of recorded sent-prompt history entries (oldest to newest). */
  getSentHistory(): readonly string[] {
    return this.promptHistory.getEntries();
  }

  /**
   * Invoke `options.onStop()` when `isStreaming` is `true`.
   * Returns `true` when `onStop` was called, `false` otherwise.
   */
  stop(): boolean {
    if (!this.options.isStreaming || !this.options.onStop) {
      return false;
    }
    this.options.onStop();
    return true;
  }

  /** Clear tokens (and optionally attachments, revoking any `blob:` URLs). */
  clear(options?: { clearAttachments?: boolean }): void {
    const hasPasteAtts = this.attachments.some(isPasteAttachment);
    if (this.tokens.length > 0 || hasPasteAtts) {
      this.pushUndoSnapshot();
    }
    this.tokens = [];
    this.cursor = { tokenIndex: 0, offset: 0 };
    if (options?.clearAttachments) {
      this.releaseRemoved(this.attachments, []);
      this.attachments = [];
    }
    this.suppressedTriggerKey = null;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger(true);
    this.commit(true);
  }

  /** Build the structured submission payload without mutating editor state. */
  getSubmitPayload(): PromptSubmitPayload {
    const tokens = cloneTokens(this.tokens);
    const editorText = serializeTokens(tokens);
    const inlinePastes = tokens.filter((t): t is PasteToken => t.kind === "paste");
    const trayPastes = this.attachments.filter(isPasteAttachment);
    const trayPasteTokens = trayPastes.map(pasteAttachmentToToken);

    let fullText = editorText;
    if (trayPastes.length > 0) {
      const trayBlock = trayPastes.map((p) => p.content).join("\n\n");
      if (editorText.length === 0) {
        fullText = trayBlock;
      } else if (/\s$/.test(editorText)) {
        fullText = `${editorText}${trayBlock}`;
      } else {
        fullText = `${editorText}\n\n${trayBlock}`;
      }
    }

    return {
      text: fullText,
      displayText: getDisplayText(tokens),
      tokens,
      mentions: tokens.filter((t): t is MentionToken => t.kind === "mention"),
      commands: tokens.filter((t): t is CommandToken => t.kind === "command"),
      pastes: [...inlinePastes, ...trayPasteTokens],
      attachments: [...this.attachments],
    };
  }

  /**
   * Submit the current prompt, record it in terminal history, clear the composer,
   * and invoke `options.onSubmit`.
   *
   * Guards against double submits while an async `onSubmit` is pending (unless
   * `allowConcurrentSubmit` is `true`). If `onSubmit` throws or returns/resolves
   * to `false` (unless `clearOnSubmit === "always"`), the exact pre-submit tokens,
   * attachments, and undo stack are restored — **unless** the user already edited
   * the composer while an async submit was pending, in which case the new input is
   * kept and the failed payload is reported via `onSubmitError` (and stays
   * reachable via `ArrowUp` prompt history).
   *
   * Errors thrown/rejected by `onSubmit` are reported to `onSubmitError`, or logged
   * with `console.error` when no handler is provided; they are never rethrown.
   * `blob:` preview URLs of submitted attachments are revoked once `onSubmit`
   * settles successfully (opt out with `revokePreviewUrlsOnSubmit: false`).
   */
  submit(): PromptSubmitPayload | null {
    if (this.options.disabled) return null;
    if (
      (this.pendingSubmits > 0 || this.options.isStreaming) &&
      !this.options.allowConcurrentSubmit
    ) {
      return null;
    }

    const payload = this.getSubmitPayload();
    if (
      !this.options.allowEmptySubmit &&
      payload.text.trim().length === 0 &&
      payload.attachments.length === 0
    ) {
      return null;
    }

    const savedTokens = cloneTokens(this.tokens);
    const savedCursor = { ...this.cursor };
    const savedAttachments = [...this.attachments];
    const savedUndo = this.undoStack.clone(cloneEditorSnapshot);
    const savedHistory = this.promptHistory.cloneState();

    const shouldClear = this.options.clearOnSubmit !== false;
    const forceClear = this.options.clearOnSubmit === "always";

    let recorded: readonly PromptToken[] | null = null;
    const recordHistory = () => {
      if (savedTokens.length > 0 && serializeTokens(savedTokens).trim().length > 0) {
        if (this.promptHistory.add(savedTokens)) recorded = savedTokens;
      } else if (payload.pastes.length > 0) {
        if (this.promptHistory.add(payload.pastes)) recorded = payload.pastes;
      } else {
        this.promptHistory.resetNavigation();
      }
    };

    const restorePreSubmit = () => {
      this.tokens = savedTokens;
      this.cursor = savedCursor;
      this.attachments = savedAttachments;
      this.undoStack.restore(savedUndo);
      if (this.options.allowConcurrentSubmit) {
        // Other prompts may have been sent since: take out this one only
        if (recorded) this.promptHistory.remove(recorded);
      } else {
        this.promptHistory.restoreState(savedHistory);
      }
      this.suppressedTriggerKey = null;
      this.evaluateTrigger(true);
    };

    const revokeSubmittedPreviews = () => {
      if (!shouldClear || this.options.revokePreviewUrlsOnSubmit === false) return;
      // Never revoke a URL that is still used by the composer (also through a copy of the
      // attachment) or by another pending submit.
      releaseRefusedPreviews(savedAttachments, [...this.attachments, ...this.pendingAttachments()]);
    };

    const reportFailure = (failure: PromptSubmitFailure) => {
      // Not restored: the failed payload is the only holder, so its previews belong to the app.
      if (shouldClear && !failure.restored) releaseEngineOwnership(savedAttachments);
      const handler = this.options.onSubmitError;
      if (handler) {
        handler(failure);
      } else if (failure.reason === "error" && typeof console !== "undefined") {
        console.error("[promptbox] onSubmit failed:", failure.error);
      }
    };

    if (shouldClear) {
      this.tokens = [];
      this.cursor = { tokenIndex: 0, offset: 0 };
      this.attachments = [];
      this.undoStack.clear();
      this.suppressedTriggerKey = null;
      this.evaluateTrigger(true);
    }

    let result: unknown;
    try {
      result = this.options.onSubmit?.(payload);
    } catch (error) {
      const restored = shouldClear && !forceClear;
      if (restored) {
        restorePreSubmit();
      }
      this.commit(forceClear);
      reportFailure({ reason: "error", error, payload, restored });
      return null;
    }

    if (isPromiseLike(result)) {
      this.pendingSubmits++;
      this.pendingSubmitAttachments.add(savedAttachments);
      recordHistory();
      this.commit(shouldClear);
      const clearedVersion = this.editVersion;

      const settleFailure = (reason: PromptSubmitFailure["reason"], error: unknown) => {
        this.pendingSubmits = Math.max(0, this.pendingSubmits - 1);
        this.pendingSubmitAttachments.delete(savedAttachments);
        let restored = false;
        if (shouldClear && !forceClear) {
          const untouched =
            this.editVersion === clearedVersion ||
            (this.tokens.length === 0 && this.attachments.length === 0);
          if (untouched) {
            restorePreSubmit();
            restored = true;
            // Failed after an unmount: nobody else will release the restored previews
            if (this.destroyed) this.releaseOwnPreviews();
            this.commit(true);
          } else {
            // The user typed while the submit was pending: keep their new input.
            // The failed prompt stays in history so ArrowUp can recover it.
            this.commit(false);
          }
        } else {
          if (!this.options.allowConcurrentSubmit) {
            this.promptHistory.restoreState(savedHistory);
          }
          this.commit(false);
        }
        this.releaseDeferred(false);
        reportFailure({ reason, error, payload, restored });
      };

      result.then(
        (resolved) => {
          if (resolved === false) {
            settleFailure("cancelled", undefined);
            return;
          }
          this.pendingSubmits = Math.max(0, this.pendingSubmits - 1);
          this.pendingSubmitAttachments.delete(savedAttachments);
          // Submitted attachments now belong to the app.
          releaseEngineOwnership(savedAttachments);
          revokeSubmittedPreviews();
          this.releaseDeferred(true);
          this.commit(false);
        },
        (error: unknown) => {
          settleFailure("error", error);
        },
      );

      return payload;
    }

    if (result === false) {
      const restored = shouldClear && !forceClear;
      if (restored) {
        restorePreSubmit();
        this.commit(false);
      } else {
        this.promptHistory.restoreState(savedHistory);
        this.commit(shouldClear);
      }
      reportFailure({ reason: "cancelled", error: undefined, payload, restored });
      return null;
    }

    recordHistory();
    // Submitted attachments now belong to the app.
    releaseEngineOwnership(savedAttachments);
    revokeSubmittedPreviews();
    this.commit(shouldClear);
    return payload;
  }

  /**
   * Replace the editor content with structured tokens (e.g. a restored draft).
   * File attachments are kept; tray paste attachments are replaced when
   * `options.pasteAttachments` is provided. The change is undoable and fires `onChange`.
   */
  setTokens(
    tokens: readonly PromptToken[],
    options?: { pasteAttachments?: readonly PasteAttachment[]; cursorOffset?: number },
  ): void {
    this.pushUndoSnapshot();
    this.tokens = normalizeTokens(cloneTokens(tokens));
    if (options?.pasteAttachments) {
      const pastes = options.pasteAttachments.map((p) => ({ ...p }));
      this.attachments = [...this.attachments.filter(isFileAttachment), ...pastes];
    }
    const total = getDisplayText(this.tokens).length;
    this.cursor =
      options?.cursorOffset !== undefined
        ? getCursorFromTextOffset(this.tokens, Math.max(0, Math.min(options.cursorOffset, total)))
        : { tokenIndex: this.tokens.length, offset: 0 };
    this.suppressedTriggerKey = null;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger(true);
    this.commit(true);
  }

  /**
   * Restore a persisted draft (a `SerializedPromptDraft` or its JSON string, e.g.
   * from `createStorageDraftAdapter(...).load()`). Returns `false` when the draft
   * is missing or invalid. Tray paste attachments in the draft replace current ones.
   */
  loadDraft(draft: SerializedPromptDraft | string | null | undefined): boolean {
    const parsed = typeof draft === "string" ? deserializeDraft(draft) : (draft ?? null);
    if (!parsed || !Array.isArray(parsed.tokens)) return false;
    // A draft object skips `deserializeDraft`: drop malformed entries and bound its depth here.
    const { tokens, pasteAttachments } =
      typeof draft === "string" ? parsed : validateDraftObject(parsed);
    this.setTokens(tokens, { pasteAttachments });
    return true;
  }

  /** Abort in-flight async trigger searches without clearing React listeners. */
  abortPendingSearches(): void {
    this.abortedWhileActive = Boolean(this.activeTrigger && this.triggerLoading);
    this.abortSearch();
    this.triggerLoading = false;
  }

  /**
   * Resume after `destroy()` / `<StrictMode>` or `<Activity>` remount: restarts an
   * aborted async search and recreates `blob:` previews revoked by `destroy()`.
   */
  resume(): void {
    let changed = false;
    this.destroyed = false;
    if (this.previewsRevoked) {
      this.previewsRevoked = false;
      const canCreate = typeof URL !== "undefined" && typeof URL.createObjectURL === "function";
      if (canCreate) {
        this.attachments = this.attachments.map((att) => {
          if (isFileAttachment(att) && att.file && att.previewUrl?.startsWith("blob:")) {
            changed = true;
            const recreated = { ...att, previewUrl: URL.createObjectURL(att.file) };
            markEngineOwned([recreated]);
            return recreated;
          }
          return att;
        });
      }
    }
    if (this.abortedWhileActive) {
      this.abortedWhileActive = false;
      if (this.activeTrigger) {
        this.evaluateTrigger(true);
        changed = true;
      }
    }
    if (changed) {
      this.commit();
    }
  }

  /** Release pending async trigger searches and revoke `blob:` attachment URLs. */
  destroy(): void {
    this.abortPendingSearches();
    this.destroyed = true;
    this.releaseOwnPreviews();
  }

  /** Revoke the composer's previews; `resume()` recreates them from their files. */
  private releaseOwnPreviews(): void {
    for (const att of this.attachments) {
      revokeAttachmentPreviewUrl(att);
    }
    this.previewsRevoked = this.attachments.some(
      (att) => isFileAttachment(att) && Boolean(att.previewUrl),
    );
  }

  /** Alias for `destroy()` matching standard disposable conventions. */
  dispose(): void {
    this.destroy();
  }

  private detectTriggerInTextTokens(
    triggers: readonly NonNullable<PromptBoxOptions["triggers"]>[number][],
  ): TriggerMatch | null {
    if (
      this.options.disabled ||
      this.options.readOnly ||
      triggers.length === 0 ||
      this.tokens.length === 0
    ) {
      return null;
    }

    const { tokenIndex, offset } = this.cursor;
    let activeTextTokenIdx = -1;
    let localOffset = 0;

    if (tokenIndex < this.tokens.length) {
      const tok = this.tokens[tokenIndex]!;
      if (tok.kind === "text" && offset > 0) {
        activeTextTokenIdx = tokenIndex;
        localOffset = Math.min(offset, tok.text.length);
      } else if (offset === 0 && tokenIndex > 0) {
        const prev = this.tokens[tokenIndex - 1]!;
        if (prev.kind === "text") {
          activeTextTokenIdx = tokenIndex - 1;
          localOffset = prev.text.length;
        }
      }
    } else {
      const last = this.tokens[this.tokens.length - 1];
      if (last && last.kind === "text") {
        activeTextTokenIdx = this.tokens.length - 1;
        localOffset = last.text.length;
      }
    }

    if (activeTextTokenIdx === -1 || localOffset === 0) {
      return null;
    }

    const spans = getTokenSpans(this.tokens);
    const span = spans[activeTextTokenIdx];
    if (span?.token.kind !== "text") return null;

    const localBefore = span.token.text.slice(0, localOffset);
    const hasPrefixSentinel = activeTextTokenIdx > 0;
    const probe = hasPrefixSentinel ? `\u0000${localBefore}` : localBefore;
    const rawMatch = detectActiveTrigger(probe, triggers);
    if (!rawMatch) return null;

    const shift = span.start - (hasPrefixSentinel ? 1 : 0);
    return {
      ...rawMatch,
      startOffset: rawMatch.startOffset + shift,
      endOffset: rawMatch.endOffset + shift,
    };
  }

  private captureEditorSnapshot(): EditorSnapshot {
    return {
      tokens: cloneTokens(this.tokens),
      cursor: { ...this.cursor },
      pasteAttachments: this.attachments.filter(isPasteAttachment).map((p) => ({ ...p })),
      attachmentOrder: this.attachments.map((a) => a.id),
    };
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push(this.captureEditorSnapshot());
  }

  private abortSearch(): void {
    this.searchSeq++;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  private evaluateTrigger(forceRefresh = false): void {
    const triggers = this.options.triggers ?? [];
    const match = this.detectTriggerInTextTokens(triggers);

    if (!match) {
      this.suppressedTriggerKey = null;
      this.abortSearch();
      this.activeTrigger = null;
      this.triggerItems = [];
      this.triggerLoading = false;
      this.activeItemIndex = 0;
      return;
    }

    const key = `${match.startOffset}:${match.query}`;
    if (this.suppressedTriggerKey === key) {
      this.activeTrigger = null;
      this.triggerItems = [];
      this.triggerLoading = false;
      this.activeItemIndex = 0;
      return;
    }
    this.suppressedTriggerKey = null;

    if (
      !forceRefresh &&
      this.activeTrigger &&
      this.activeTrigger.char === match.char &&
      this.activeTrigger.query === match.query &&
      this.activeTrigger.startOffset === match.startOffset
    ) {
      this.activeTrigger = match;
      return;
    }

    this.activeTrigger = match;
    this.activeItemIndex = 0;
    const maxResults = Math.max(0, match.trigger.maxResults ?? 8);

    if (Array.isArray(match.trigger.items)) {
      this.abortSearch();
      this.triggerItems = fuzzyFilterItems(match.trigger.items, match.query, maxResults);
      this.triggerLoading = false;
      return;
    }

    this.abortSearch();
    const seq = this.searchSeq;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.abortController = controller;

    try {
      const result = match.trigger.items(match.query, controller?.signal);
      if (isPromiseLike(result)) {
        this.triggerLoading = true;
        result.then(
          (items) => {
            if (seq !== this.searchSeq) return;
            this.abortController = null;
            this.triggerItems = Array.isArray(items) ? items.slice(0, maxResults) : [];
            this.triggerLoading = false;
            this.activeItemIndex = 0;
            this.commit();
          },
          () => {
            if (seq !== this.searchSeq) return;
            this.abortController = null;
            this.triggerItems = [];
            this.triggerLoading = false;
            this.commit();
          },
        );
      } else {
        this.abortController = null;
        this.triggerItems = Array.isArray(result) ? result.slice(0, maxResults) : [];
        this.triggerLoading = false;
      }
    } catch {
      this.abortController = null;
      this.triggerItems = [];
      this.triggerLoading = false;
    }
  }

  private computeCanSubmit(serializedText: string): boolean {
    // `readOnly` blocks UI submission only; programmatic `submit()` still works.
    if (this.options.disabled || this.options.readOnly) return false;
    if (
      (this.pendingSubmits > 0 || this.options.isStreaming) &&
      !this.options.allowConcurrentSubmit
    ) {
      return false;
    }
    if (this.options.allowEmptySubmit) return true;
    return serializedText.trim().length > 0 || this.attachments.length > 0;
  }

  private buildSnapshot(): PromptEngineState {
    const displayText = getDisplayText(this.tokens);
    const serializedText = serializeTokens(this.tokens);
    const cursorOffset = getCursorTextOffset(this.tokens, this.cursor);
    return {
      tokens: this.tokens,
      cursor: this.cursor,
      displayText,
      serializedText,
      cursorOffset,
      isEmpty: this.tokens.length === 0 && this.attachments.length === 0,
      isSubmitting: this.pendingSubmits > 0,
      isStreaming: Boolean(this.options.isStreaming),
      canSubmit: this.computeCanSubmit(serializedText),
      canStop: Boolean(this.options.isStreaming && this.options.onStop),
      disabled: Boolean(this.options.disabled),
      readOnly: Boolean(this.options.readOnly),
      activeTrigger: this.activeTrigger,
      triggerItems: this.triggerItems,
      triggerLoading: this.triggerLoading,
      activeItemIndex: this.activeItemIndex,
      attachments: this.attachments,
      canUndo: this.undoStack.canUndo(),
      canRedo: this.undoStack.canRedo(),
      historyIndex: this.promptHistory.getIndex(),
    };
  }

  private commit(notifyChange = false): void {
    const nextSnapshot = this.buildSnapshot();
    if (
      nextSnapshot.tokens !== this.snapshot.tokens ||
      nextSnapshot.attachments !== this.snapshot.attachments
    ) {
      this.editVersion++;
    }
    const changed = !areSnapshotsEqual(this.snapshot, nextSnapshot);
    if (!changed && !notifyChange) {
      return;
    }
    if (changed) {
      this.snapshot = nextSnapshot;
      for (const listener of this.listeners) {
        listener();
      }
    }
    if (notifyChange) {
      this.options.onChange?.(this.snapshot.serializedText, this.tokens);
    }
  }
}

/** Create a new headless `PromptEngine` instance. */
export function createPromptEngine(options?: PromptBoxOptions): PromptEngine {
  return new PromptEngine(options);
}
