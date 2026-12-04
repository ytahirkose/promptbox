import type {
  CommandToken,
  MentionToken,
  PasteToken,
  PromptAttachment,
  PromptBoxOptions,
  PromptEngineState,
  PromptSubmitPayload,
  PromptToken,
  TokenCursor,
  TriggerItem,
  TriggerMatch,
} from "../types.js";
import { PromptHistory, UndoStack } from "./history.js";
import { analyzePaste } from "./paste.js";
import {
  createId,
  createTextToken,
  deleteBackward,
  expandPasteToken,
  getCursorFromTextOffset,
  getCursorTextOffset,
  getDisplayText,
  getTokenSpans,
  insertText,
  insertToken,
  isCursorAfterAtomicToken,
  normalizeTokens,
  reconcileTextChange,
  removeToken,
  serializeTokens,
} from "./tokens.js";
import { detectActiveTrigger, fuzzyFilterItems } from "./triggers.js";

interface EditorSnapshot {
  tokens: PromptToken[];
  cursor: TokenCursor;
}

function isPromiseLike<T>(val: T | Promise<T>): val is Promise<T> {
  return (
    typeof val === "object" &&
    val !== null &&
    "then" in val &&
    typeof (val as Promise<T>).then === "function"
  );
}

/**
 * Framework-agnostic prompt composer engine coordinating the linear token stream,
 * smart paste-collapse, boundary-safe triggers, async stale-guarded search,
 * undo/redo snapshots, terminal prompt history, and file attachments.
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

  private readonly undoStack: UndoStack<EditorSnapshot>;
  private readonly promptHistory: PromptHistory;
  private readonly listeners = new Set<() => void>();

  private searchSeq = 0;
  private abortController: AbortController | null = null;
  private lastTextEditTime = 0;
  private snapshot: PromptEngineState;

  constructor(options: PromptBoxOptions = {}) {
    this.options = { ...options };
    this.undoStack = new UndoStack<EditorSnapshot>(options.maxUndoStack ?? 100);
    this.promptHistory = new PromptHistory(
      options.maxHistory ?? 50,
      options.initialHistory,
    );

    if (options.initialTokens && options.initialTokens.length > 0) {
      this.tokens = normalizeTokens(options.initialTokens);
    } else if (options.initialValue && options.initialValue.length > 0) {
      this.tokens = [createTextToken(options.initialValue)];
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

  /** Update engine options without resetting editor state. */
  updateOptions(nextOptions: Partial<PromptBoxOptions>): void {
    const prevTriggers = this.options.triggers;
    this.options = { ...this.options, ...nextOptions };

    if (nextOptions.maxUndoStack !== undefined) {
      this.undoStack.setMaxSize(nextOptions.maxUndoStack);
    }
    if (nextOptions.maxHistory !== undefined) {
      this.promptHistory.setMaxSize(nextOptions.maxHistory);
    }
    if (nextOptions.triggers !== undefined && nextOptions.triggers !== prevTriggers) {
      this.evaluateTrigger(true);
      this.commit();
    }
  }

  /** Reconcile a full display-text change (e.g. from a controlled `<textarea>`). */
  setText(nextDisplayText: string, selectionOffset = nextDisplayText.length): void {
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

  /** Insert plain text at the current cursor position. */
  insertText(text: string): void {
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
    this.pushUndoSnapshot();
    const fullToken: PromptToken =
      "id" in token && token.id
        ? token
        : ({ ...token, id: createId(token.kind) } as PromptToken);
    const result = insertToken(this.tokens, this.cursor, fullToken, options);
    this.tokens = result.tokens;
    this.cursor = result.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
  }

  /** Insert a trigger character at the cursor (adding a separating space if needed). */
  openTrigger(char: string): void {
    const offset = getCursorTextOffset(this.tokens, this.cursor);
    const before = getDisplayText(this.tokens).slice(0, offset);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    this.suppressedTriggerKey = null;
    this.insertText(needsSpace ? ` ${char}` : char);
  }

  /** Replace the active trigger query with a selected `TriggerItem` chip. */
  selectTriggerItem(item: TriggerItem): void {
    const match = this.activeTrigger;
    if (!match) return;

    this.pushUndoSnapshot();
    const display = getDisplayText(this.tokens);
    const withoutTrigger =
      display.slice(0, match.startOffset) + display.slice(match.endOffset);
    const cleaned = reconcileTextChange(
      this.tokens,
      withoutTrigger,
      match.startOffset,
    );

    const kind =
      item.kind ??
      match.trigger.tokenKind ??
      (match.char === "/" ? "command" : "mention");

    const token: MentionToken | CommandToken = {
      id: createId(kind === "command" ? "cmd" : "men"),
      kind,
      trigger: match.char,
      value: item.value,
      label: item.label,
      meta: item.meta,
    };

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

  /** Delete one character or one entire atomic chip token backward. */
  deleteBackward(): boolean {
    if (
      this.tokens.length === 0 ||
      getCursorTextOffset(this.tokens, this.cursor) === 0
    ) {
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

  /** Remove an atomic token by its `id`. */
  removeToken(tokenId: string): void {
    const next = removeToken(this.tokens, tokenId);
    if (next.length === this.tokens.length && next.every((t, i) => t === this.tokens[i])) {
      return;
    }
    this.pushUndoSnapshot();
    const prevOffset = getCursorTextOffset(this.tokens, this.cursor);
    this.tokens = next;
    this.cursor = getCursorFromTextOffset(
      next,
      Math.min(prevOffset, getDisplayText(next).length),
    );
    this.evaluateTrigger();
    this.commit(true);
  }

  /** Expand a collapsed `PasteToken` back into editable plain text. */
  expandPaste(tokenId: string): void {
    const target = this.tokens.find((t) => t.kind === "paste" && t.id === tokenId);
    if (!target) return;

    this.pushUndoSnapshot();
    this.tokens = expandPasteToken(this.tokens, tokenId);
    this.cursor = { tokenIndex: this.tokens.length, offset: 0 };
    this.evaluateTrigger();
    this.commit(true);
  }

  /**
   * Process pasted plain text through Smart Paste-Collapse, replacing any
   * active selection range if provided.
   */
  paste(
    rawText: string,
    selectionRange?: { start: number; end: number },
  ): { collapsed: boolean; token?: PasteToken } {
    const analysis = analyzePaste(rawText, {
      collapsePaste: this.options.collapsePaste,
      collapsePasteLines: this.options.collapsePasteLines,
      collapsePasteChars: this.options.collapsePasteChars,
    });

    if (analysis.text.length === 0) {
      return { collapsed: false };
    }

    this.pushUndoSnapshot();

    if (selectionRange && selectionRange.start !== selectionRange.end) {
      const display = getDisplayText(this.tokens);
      const start = Math.max(0, Math.min(selectionRange.start, display.length));
      const end = Math.max(start, Math.min(selectionRange.end, display.length));
      const cleared = display.slice(0, start) + display.slice(end);
      const reconciled = reconcileTextChange(this.tokens, cleared, start);
      this.tokens = reconciled.tokens;
      this.cursor = reconciled.cursor;
    } else if (selectionRange) {
      this.cursor = getCursorFromTextOffset(this.tokens, selectionRange.start);
    }

    if (analysis.shouldCollapse && analysis.token) {
      const inserted = insertToken(this.tokens, this.cursor, analysis.token);
      this.tokens = inserted.tokens;
      this.cursor = inserted.cursor;
      this.promptHistory.resetNavigation();
      this.evaluateTrigger();
      this.commit(true);
      return { collapsed: true, token: analysis.token };
    }

    const inserted = insertText(this.tokens, this.cursor, analysis.text);
    this.tokens = inserted.tokens;
    this.cursor = inserted.cursor;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger();
    this.commit(true);
    return { collapsed: false };
  }

  /** Add file or image attachments to the composer. */
  addAttachments(items: readonly PromptAttachment[]): void {
    if (items.length === 0) return;
    this.attachments = [...this.attachments, ...items];
    this.commit();
    this.options.onFilesAdded?.([...items]);
  }

  /** Remove an attachment by `id` (revoking any created blob preview URL). */
  removeAttachment(id: string): void {
    const target = this.attachments.find((a) => a.id === id);
    if (!target) return;
    if (
      target.previewUrl &&
      typeof URL !== "undefined" &&
      typeof URL.revokeObjectURL === "function"
    ) {
      URL.revokeObjectURL(target.previewUrl);
    }
    this.attachments = this.attachments.filter((a) => a.id !== id);
    this.commit();
  }

  /** Undo the most recent edit, restoring deleted chips or collapsed pastes. */
  undo(): boolean {
    const prev = this.undoStack.undo({
      tokens: this.tokens,
      cursor: this.cursor,
    });
    if (!prev) return false;
    this.tokens = prev.tokens;
    this.cursor = prev.cursor;
    this.evaluateTrigger();
    this.commit(true);
    return true;
  }

  /** Redo a previously undone edit. */
  redo(): boolean {
    const next = this.undoStack.redo({
      tokens: this.tokens,
      cursor: this.cursor,
    });
    if (!next) return false;
    this.tokens = next.tokens;
    this.cursor = next.cursor;
    this.evaluateTrigger();
    this.commit(true);
    return true;
  }

  /** Navigate backward through submitted prompt history (preserving current draft). */
  historyUp(): boolean {
    const current = getDisplayText(this.tokens);
    const entry = this.promptHistory.navigateUp(current);
    if (entry === null) return false;
    this.tokens = entry.length > 0 ? [createTextToken(entry)] : [];
    this.cursor = { tokenIndex: this.tokens.length, offset: 0 };
    this.evaluateTrigger(true);
    this.commit(true);
    return true;
  }

  /** Navigate forward through submitted prompt history, restoring draft at the bottom. */
  historyDown(): boolean {
    const entry = this.promptHistory.navigateDown();
    if (entry === null) return false;
    this.tokens = entry.length > 0 ? [createTextToken(entry)] : [];
    this.cursor = { tokenIndex: this.tokens.length, offset: 0 };
    this.evaluateTrigger(true);
    this.commit(true);
    return true;
  }

  /** Clear tokens (and optionally attachments). */
  clear(options?: { clearAttachments?: boolean }): void {
    if (this.tokens.length > 0) {
      this.pushUndoSnapshot();
    }
    this.tokens = [];
    this.cursor = { tokenIndex: 0, offset: 0 };
    if (options?.clearAttachments) {
      this.attachments = [];
    }
    this.suppressedTriggerKey = null;
    this.promptHistory.resetNavigation();
    this.evaluateTrigger(true);
    this.commit(true);
  }

  /** Build the structured submission payload without mutating editor state. */
  getSubmitPayload(): PromptSubmitPayload {
    const tokens = [...this.tokens];
    return {
      text: serializeTokens(tokens),
      displayText: getDisplayText(tokens),
      tokens,
      mentions: tokens.filter((t): t is MentionToken => t.kind === "mention"),
      commands: tokens.filter((t): t is CommandToken => t.kind === "command"),
      pastes: tokens.filter((t): t is PasteToken => t.kind === "paste"),
      attachments: [...this.attachments],
    };
  }

  /**
   * Submit the current prompt, record it in terminal history, clear the composer,
   * and invoke `options.onSubmit`. Returns `null` if empty and `allowEmptySubmit` is false.
   */
  submit(): PromptSubmitPayload | null {
    const payload = this.getSubmitPayload();
    if (
      !this.options.allowEmptySubmit &&
      payload.text.trim().length === 0 &&
      payload.attachments.length === 0
    ) {
      return null;
    }

    if (payload.text.trim().length > 0) {
      this.promptHistory.add(payload.text);
    } else {
      this.promptHistory.resetNavigation();
    }

    this.tokens = [];
    this.cursor = { tokenIndex: 0, offset: 0 };
    this.attachments = [];
    this.undoStack.clear();
    this.suppressedTriggerKey = null;
    this.evaluateTrigger(true);
    this.commit(true);

    void this.options.onSubmit?.(payload);
    return payload;
  }

  /** Release pending async trigger searches and object URLs. */
  destroy(): void {
    this.abortSearch();
    this.listeners.clear();
  }

  private detectTriggerInTextTokens(
    triggers: readonly NonNullable<PromptBoxOptions["triggers"]>[number][],
  ): TriggerMatch | null {
    if (triggers.length === 0 || this.tokens.length === 0) return null;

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
    if (!span || span.token.kind !== "text") return null;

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

  private pushUndoSnapshot(): void {
    this.undoStack.push({
      tokens: [...this.tokens],
      cursor: { ...this.cursor },
    });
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
    const maxResults = match.trigger.maxResults ?? 8;

    if (Array.isArray(match.trigger.items)) {
      this.abortSearch();
      this.triggerItems = fuzzyFilterItems(
        match.trigger.items,
        match.query,
        maxResults,
      );
      this.triggerLoading = false;
      return;
    }

    this.abortSearch();
    const seq = this.searchSeq;
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    this.abortController = controller;

    try {
      const result = match.trigger.items(match.query, controller?.signal);
      if (isPromiseLike(result)) {
        this.triggerLoading = true;
        result.then(
          (items) => {
            if (seq !== this.searchSeq) return;
            this.triggerItems = items.slice(0, maxResults);
            this.triggerLoading = false;
            this.activeItemIndex = 0;
            this.commit();
          },
          () => {
            if (seq !== this.searchSeq) return;
            this.triggerItems = [];
            this.triggerLoading = false;
            this.commit();
          },
        );
      } else {
        this.triggerItems = result.slice(0, maxResults);
        this.triggerLoading = false;
      }
    } catch {
      this.triggerItems = [];
      this.triggerLoading = false;
    }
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
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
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
