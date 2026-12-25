import type {
  ClipboardEvent,
  CompositionEvent,
  DragEvent,
  FocusEvent,
  HTMLAttributes,
  KeyboardEvent,
  MouseEvent,
  RefObject,
  SyntheticEvent,
  TextareaHTMLAttributes,
} from "react";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import {
  estimatePromptTokens,
  type TokenEstimate,
  type TokenEstimateOptions,
} from "../core/budget.js";
import { getCaretCoordinates as measureCaretCoordinates } from "../core/caret.js";
import type { PromptEngine } from "../core/engine.js";
import { createPromptEngine } from "../core/engine.js";
import {
  extractFilesFromClipboard,
  markEngineOwned,
  shouldSkipSyntheticFilenamePaste,
} from "../core/paste.js";
import { getTokenSpans, snapOffsetOutsideAtomicToken } from "../core/tokens.js";
import type {
  ActivePreviewToken,
  AtomicToken,
  CaretCoordinates,
  PromptBoxOptions,
  PromptEngineState,
  PromptSubmitPayload,
  TokenPreviewRect,
  TriggerItem,
} from "../types.js";
import { hasClipboardType } from "./clipboard.js";
import { handleComposerKeyDown } from "./keyboard.js";
import { copyRect, findTokenRect } from "./token-rect.js";
import { hasFocus, useIsomorphicLayoutEffect } from "./utils.js";

export interface UsePromptBoxOptions extends PromptBoxOptions {
  /**
   * Externally managed `PromptEngine`. It keeps its own options: set `onSubmit`, `triggers`, etc.
   * in `createPromptEngine()` (or `engine.updateOptions()`), because the option props are ignored.
   */
  engine?: PromptEngine;
  /** Optional callback fired when an inline atomic token chip is clicked in `HighlightOverlay`. */
  onTokenClick?: (token: AtomicToken, event: MouseEvent<HTMLElement>) => void;
  /** Optional callback fired when an inline atomic token chip is hovered or left in `HighlightOverlay`. */
  onTokenHover?: (token: AtomicToken | null, event?: MouseEvent<HTMLElement>) => void;
}

type InputRefProp =
  | ((instance: HTMLTextAreaElement | null) => void)
  | RefObject<HTMLTextAreaElement | null>
  | null
  | undefined;

/** Scroll the input so that its caret is visible, as the browser does for typed and pasted text. */
function revealCaret(el: HTMLTextAreaElement, offset: number): void {
  if (el.scrollHeight <= el.clientHeight) return;
  const { top, height } = measureCaretCoordinates(el, offset);
  const bottom = top + height - el.clientTop;
  if (top < el.clientTop) el.scrollTop += top - el.clientTop;
  else if (bottom > el.clientHeight) el.scrollTop += bottom - el.clientHeight;
}

/**
 * The chip that a deletion of one character at `at` cut into. Android keyboards report no key for
 * Backspace, so the browser has already removed the last character of the chip.
 */
function findCutChip(
  tokens: PromptEngineState["tokens"],
  prev: string,
  next: string,
  at: number,
): AtomicToken | null {
  const removed = prev.length - next.length;
  if (removed < 1 || removed > 2) return null;
  if (prev.slice(0, at) + prev.slice(at + removed) !== next) return null;
  for (const { token, start, end } of getTokenSpans(tokens)) {
    if (token.kind !== "text" && at >= start && at + removed <= end) return token;
  }
  return null;
}

export interface UsePromptBoxReturn {
  engine: PromptEngine;
  state: PromptEngineState;
  /**
   * Options resolved for the current render (the props passed to `usePromptBox` /
   * `<PromptBox>`, or `engine.getOptions()` for an external `engine`). Read this in
   * custom controls instead of `engine.getOptions()`, which is synced after render.
   */
  options: Readonly<PromptBoxOptions>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  listboxId: string;
  getOptionId: (index: number) => string;
  isDragging: boolean;
  getCaretCoordinates: (offset?: number) => CaretCoordinates | null;
  getTokenEstimate: (options?: TokenEstimateOptions) => TokenEstimate;
  getRootProps: <T extends HTMLAttributes<HTMLDivElement>>(
    props?: T,
  ) => T & {
    "data-empty": "true" | "false";
    "data-open": "true" | "false";
    "data-dragging": "true" | "false";
    "data-disabled": "true" | "false";
    "data-readonly": "true" | "false";
    "data-submitting": "true" | "false";
    "data-streaming": "true" | "false";
  };
  getInputProps: <T extends TextareaHTMLAttributes<HTMLTextAreaElement>>(
    props?: T & { ref?: InputRefProp },
  ) => T & {
    ref: (node: HTMLTextAreaElement | null) => void;
    value: string;
  };
  submit: () => PromptSubmitPayload | null;
  stop: () => boolean;
  /** Validate and add browser `File`s (file picker, custom drop zone). */
  addFiles: (files: Iterable<File> | ArrayLike<File> | null | undefined) => void;
  /** Focus the bound `<textarea>` (no-op before mount / during SSR). */
  focus: () => void;
  clear: (options?: { clearAttachments?: boolean }) => void;
  undo: () => boolean;
  redo: () => boolean;
  recallPreviousPrompt: () => boolean;
  recallNextPrompt: () => boolean;
  getSentHistory: () => readonly string[];
  removeToken: (tokenId: string) => void;
  expandPaste: (tokenId: string) => void;
  removeAttachment: (id: string) => void;
  selectTriggerItem: (item: TriggerItem) => void;
  openTrigger: (char: string) => void;
  activePreviewToken: ActivePreviewToken | null;
  inspectToken: (token: AtomicToken, rect?: TokenPreviewRect) => void;
  dismissTokenPreview: () => void;
  onTokenClick: (token: AtomicToken, event: MouseEvent<HTMLElement>) => void;
  onTokenHover: (token: AtomicToken | null, event?: MouseEvent<HTMLElement>) => void;
}

/**
 * Headless React 18/19 hook connecting a `<textarea>` and custom UI primitives
 * to a `PromptEngine` with full IME/CJK composition safety, ARIA combobox
 * semantics, atomic cursor navigation, smart paste-collapse, drag/drop
 * validation, and `<StrictMode>` + SSR safety.
 */
export function usePromptBox(options: UsePromptBoxOptions = {}): UsePromptBoxReturn {
  const {
    engine: externalEngine,
    onTokenClick: userOnTokenClick,
    onTokenHover: userOnTokenHover,
    ...engineOptions
  } = options;

  const onTokenClickRef = useRef(userOnTokenClick);
  const onTokenHoverRef = useRef(userOnTokenHover);
  useIsomorphicLayoutEffect(() => {
    onTokenClickRef.current = userOnTokenClick;
    onTokenHoverRef.current = userOnTokenHover;
  });

  const [ownedEngine] = useState<PromptEngine | null>(() =>
    externalEngine ? null : createPromptEngine(engineOptions),
  );
  const fallbackEngineRef = useRef<PromptEngine | null>(null);
  if (!externalEngine && !ownedEngine && !fallbackEngineRef.current) {
    fallbackEngineRef.current = createPromptEngine(engineOptions);
  }
  const engine = externalEngine ?? ownedEngine ?? fallbackEngineRef.current!;
  const resolvedOptions: Readonly<PromptBoxOptions> = externalEngine
    ? externalEngine.getOptions()
    : engineOptions;

  // Sync options before paint so a controlled `value` never lags a commit.
  // `updateOptions` is cheap and bails out when nothing relevant changed.
  useIsomorphicLayoutEffect(() => {
    if (!externalEngine) {
      engine.updateOptions(engineOptions);
    }
  });

  const cleanedUpRef = useRef(false);
  useEffect(() => {
    if (cleanedUpRef.current && !externalEngine) {
      cleanedUpRef.current = false;
      engine.resume();
    }
    return () => {
      if (!externalEngine) {
        cleanedUpRef.current = true;
        engine.destroy();
      }
      engine.setComposing(false);
    };
  }, [externalEngine, engine]);

  const state = useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);
  /** The range the user has selected, and the text it was selected in. */
  const rangeRef = useRef<{ start: number; end: number; text: string } | null>(null);
  /** Text and caret of the last sync; `typedRef` is the text the browser itself produced. */
  const syncedRef = useRef({ text: "", caret: 0 });
  const typedRef = useRef<string | null>(null);
  const compositionEndAtRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [activePreviewToken, setActivePreviewToken] = useState<ActivePreviewToken | null>(null);

  useEffect(() => {
    if (!activePreviewToken) return;
    const stillExists = state.tokens.some((t) => t.id === activePreviewToken.token.id);
    if (!stillExists) {
      setActivePreviewToken(null);
    }
  }, [activePreviewToken, state.tokens]);

  const userRefCacheRef = useRef<{
    userRef: InputRefProp;
    merged: (node: HTMLTextAreaElement | null) => void;
  } | null>(null);

  const defaultMergedRef = useCallback((node: HTMLTextAreaElement | null) => {
    inputRef.current = node;
  }, []);

  const getMergedInputRef = useCallback(
    (userRef: InputRefProp): ((node: HTMLTextAreaElement | null) => void) => {
      if (!userRef) {
        return defaultMergedRef;
      }
      if (userRefCacheRef.current?.userRef === userRef) {
        return userRefCacheRef.current.merged;
      }
      const merged = (node: HTMLTextAreaElement | null) => {
        inputRef.current = node;
        if (typeof userRef === "function") {
          userRef(node);
        } else {
          userRef.current = node;
        }
      };
      userRefCacheRef.current = { userRef, merged };
      return merged;
    },
    [defaultMergedRef],
  );

  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const getOptionId = useCallback((index: number) => `${baseId}-option-${index}`, [baseId]);

  // Sync programmatic cursor updates (chip insertion, atomic deletion, undo, history)
  useIsomorphicLayoutEffect(() => {
    const el = inputRef.current;
    const { displayText, cursorOffset } = state;
    const last = syncedRef.current;
    const typed = typedRef.current;
    syncedRef.current = { text: displayText, caret: cursorOffset };
    typedRef.current = null;
    if (!el || isComposingRef.current || !hasFocus(el)) return;
    // Text added at the end from outside (an agent, dictation) makes the browser drop the
    // user's selection: put it back. The user's own edits move the caret or change the start.
    const range = rangeRef.current;
    if (
      range &&
      state.cursorOffset === range.start &&
      state.displayText.length > range.text.length &&
      state.displayText.startsWith(range.text)
    ) {
      el.setSelectionRange(range.start, range.end);
      range.text = state.displayText;
      return;
    }
    // The engine only tracks a caret. Never collapse a range the user is selecting
    // (Shift+Arrow, Cmd/Ctrl+A, double-click, drag).
    if (el.selectionStart !== el.selectionEnd) return;
    if (el.selectionStart !== cursorOffset) {
      el.setSelectionRange(cursorOffset, cursorOffset);
    }
    // The browser scrolls to text it inserted itself, not to a paste, undo or chip from here.
    const isEdit = displayText !== last.text && displayText !== typed;
    if (isEdit && cursorOffset !== last.caret) revealCaret(el, cursorOffset);
  }, [state.displayText, state.cursorOffset]);

  const snapTextareaSelection = useCallback(
    (el: HTMLTextAreaElement) => {
      if (isComposingRef.current) return;
      const selStart = el.selectionStart ?? 0;
      const selEnd = el.selectionEnd ?? selStart;
      if (selStart !== selEnd) {
        rangeRef.current = { start: selStart, end: selEnd, text: el.value };
        engine.setCursorOffset(selStart);
        return;
      }
      rangeRef.current = null;
      const snapped = snapOffsetOutsideAtomicToken(
        engine.getSnapshot().tokens,
        selStart,
        "nearest",
      );
      if (snapped !== selStart) {
        el.setSelectionRange(snapped, snapped);
      }
      engine.setCursorOffset(snapped);
    },
    [engine],
  );

  const isImeComposing = useCallback((e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isComposingRef.current) return true;
    const native = e.nativeEvent as globalThis.KeyboardEvent | undefined;
    if (native?.isComposing) return true;
    if (e.keyCode === 229 || native?.keyCode === 229) return true;
    if (e.key === "Enter" && Date.now() - compositionEndAtRef.current < 50) {
      return true;
    }
    return false;
  }, []);

  const getCaretCoordinates = useCallback(
    (offset?: number): CaretCoordinates | null => {
      const el = inputRef.current;
      if (!el) return null;
      const snap = engine.getSnapshot();
      const targetOffset = offset ?? snap.activeTrigger?.startOffset ?? snap.cursorOffset;
      return measureCaretCoordinates(el, targetOffset);
    },
    [engine],
  );

  const getTokenEstimate = useCallback(
    (estimateOptions?: TokenEstimateOptions): TokenEstimate => {
      return estimatePromptTokens(engine.getSnapshot(), estimateOptions);
    },
    [engine],
  );

  const getRootProps = useCallback(
    <T extends HTMLAttributes<HTMLDivElement>>(userProps?: T) => {
      const merged = {
        ...userProps,
        "data-empty": (state.isEmpty ? "true" : "false") as "true" | "false",
        "data-open": (state.activeTrigger ? "true" : "false") as "true" | "false",
        "data-dragging": (isDragging ? "true" : "false") as "true" | "false",
        "data-disabled": (state.disabled ? "true" : "false") as "true" | "false",
        "data-readonly": (state.readOnly ? "true" : "false") as "true" | "false",
        "data-submitting": (state.isSubmitting ? "true" : "false") as "true" | "false",
        "data-streaming": (state.isStreaming ? "true" : "false") as "true" | "false",
        "aria-disabled": state.disabled || userProps?.["aria-disabled"],
        onDragOver: (e: DragEvent<HTMLDivElement>) => {
          const types = e.dataTransfer?.types;
          const hasFiles = types
            ? typeof types.includes === "function"
              ? types.includes("Files")
              : Array.from(types).includes("Files")
            : false;
          if (hasFiles) {
            // Also when no files can be added: the browser would open a dropped file in this tab.
            e.preventDefault();
            if (state.disabled || state.readOnly) e.dataTransfer.dropEffect = "none";
            else setIsDragging(true);
          }
          userProps?.onDragOver?.(e);
        },
        onDragLeave: (e: DragEvent<HTMLDivElement>) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDragging(false);
          }
          userProps?.onDragLeave?.(e);
        },
        onDrop: (e: DragEvent<HTMLDivElement>) => {
          setIsDragging(false);
          if (!state.disabled && !state.readOnly) {
            const files = extractFilesFromClipboard(e.dataTransfer, {
              inferMimeType: engine.getOptions().inferMimeType !== false,
            });
            if (files.length > 0) {
              e.preventDefault();
              // These preview URLs are created here, not by the app.
              markEngineOwned(files);
              engine.addAttachments(files);
            }
          }
          userProps?.onDrop?.(e);
        },
      };
      return merged as T & {
        "data-empty": "true" | "false";
        "data-open": "true" | "false";
        "data-dragging": "true" | "false";
        "data-disabled": "true" | "false";
        "data-readonly": "true" | "false";
        "data-submitting": "true" | "false";
        "data-streaming": "true" | "false";
      };
    },
    [
      engine,
      isDragging,
      state.activeTrigger,
      state.disabled,
      state.isEmpty,
      state.isStreaming,
      state.isSubmitting,
      state.readOnly,
    ],
  );

  const getInputProps = useCallback(
    <T extends TextareaHTMLAttributes<HTMLTextAreaElement>>(
      userProps?: T & { ref?: InputRefProp },
    ) => {
      const hasOptions = Boolean(state.activeTrigger) && state.triggerItems.length > 0;

      const userRef = userProps?.ref;
      const isDisabled = userProps?.disabled ?? state.disabled;
      const isReadOnly = userProps?.readOnly ?? state.readOnly;

      return {
        role: "combobox",
        "aria-autocomplete": "list",
        "aria-haspopup": "listbox",
        "aria-expanded": hasOptions,
        "aria-controls": hasOptions ? listboxId : undefined,
        "aria-activedescendant": hasOptions ? getOptionId(state.activeItemIndex) : undefined,
        ...userProps,
        disabled: isDisabled || undefined,
        readOnly: isReadOnly || undefined,
        "aria-disabled": isDisabled || undefined,
        "aria-readonly": isReadOnly || undefined,
        ref: getMergedInputRef(userRef),
        value: state.displayText,
        onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
          const hadRange = rangeRef.current !== null;
          rangeRef.current = null;
          if (!isDisabled && !isReadOnly) {
            const nextVal = e.currentTarget.value;
            const sel = e.currentTarget.selectionStart ?? nextVal.length;
            const { inputType } = e.nativeEvent as InputEvent;
            const { tokens, displayText } = engine.getSnapshot();
            const cutChip =
              !hadRange &&
              (inputType === "deleteContentBackward" || inputType === "deleteContentForward")
                ? findCutChip(tokens, displayText, nextVal, sel)
                : null;
            typedRef.current = nextVal;
            if (cutChip) engine.removeToken(cutChip.id);
            else engine.setText(nextVal, sel);
          }
          userProps?.onChange?.(e);
        },
        onClick: (e: MouseEvent<HTMLTextAreaElement>) => {
          snapTextareaSelection(e.currentTarget);
          userProps?.onClick?.(e);
        },
        onSelect: (e: SyntheticEvent<HTMLTextAreaElement>) => {
          snapTextareaSelection(e.currentTarget);
          userProps?.onSelect?.(e);
        },
        onBlur: (e: FocusEvent<HTMLTextAreaElement>) => {
          // Some keyboard layouts (dead keys) and IMEs can drop `compositionend`
          // on blur; never let a stale composing flag swallow later key presses.
          isComposingRef.current = false;
          engine.setComposing(false);
          userProps?.onBlur?.(e);
        },
        onCompositionStart: (e: CompositionEvent<HTMLTextAreaElement>) => {
          isComposingRef.current = true;
          engine.setComposing(true);
          userProps?.onCompositionStart?.(e);
        },
        onCompositionEnd: (e: CompositionEvent<HTMLTextAreaElement>) => {
          isComposingRef.current = false;
          compositionEndAtRef.current = Date.now();
          if (!isDisabled && !isReadOnly) {
            const val = e.currentTarget.value;
            const sel = e.currentTarget.selectionStart ?? val.length;
            engine.setText(val, sel);
          }
          engine.setComposing(false); // after the text: it belongs to the same undo step
          userProps?.onCompositionEnd?.(e);
        },
        onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => {
          userProps?.onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (isImeComposing(e)) return;

          if (isDisabled) return;
          handleComposerKeyDown(e, {
            engine,
            state: {
              activeItemIndex: state.activeItemIndex,
              activeTrigger: state.activeTrigger,
              displayText: state.displayText,
              isStreaming: state.isStreaming,
              tokens: state.tokens,
              triggerItems: state.triggerItems,
            },
            isReadOnly,
            isTokenPreviewOpen: activePreviewToken !== null,
            closeTokenPreview: () => setActivePreviewToken(null),
          });
        },
        onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => {
          userProps?.onPaste?.(e);
          if (e.defaultPrevented) return;
          if (isDisabled || isReadOnly) {
            e.preventDefault();
            return;
          }

          const currentOptions = engine.getOptions();
          const plainText = e.clipboardData?.getData("text/plain") ?? "";
          // Office apps / spreadsheets put a rendered image next to the copied
          // text + HTML; `"prefer-text"` keeps only the text in that case.
          const dropFilesForText =
            currentOptions.pasteFilesWithText === "prefer-text" &&
            plainText.trim().length > 0 &&
            hasClipboardType(e.clipboardData, "text/html");
          const files = dropFilesForText
            ? []
            : extractFilesFromClipboard(e.clipboardData, {
                inferMimeType: currentOptions.inferMimeType !== false,
              });
          if (files.length > 0) {
            // These preview URLs are created here, not by the app.
            markEngineOwned(files);
            engine.addAttachments(files);
          }

          if (plainText.length > 0) {
            if (shouldSkipSyntheticFilenamePaste(plainText, files)) {
              e.preventDefault();
              return;
            }
            e.preventDefault();
            const start = e.currentTarget.selectionStart ?? state.cursorOffset;
            const end = e.currentTarget.selectionEnd ?? start;
            engine.paste(plainText, { start, end });
          } else if (files.length > 0) {
            e.preventDefault();
          }
        },
      } as T & {
        ref: (node: HTMLTextAreaElement | null) => void;
        value: string;
      };
    },
    [
      activePreviewToken,
      engine,
      getMergedInputRef,
      getOptionId,
      isImeComposing,
      listboxId,
      snapTextareaSelection,
      state.activeItemIndex,
      state.activeTrigger,
      state.cursorOffset,
      state.disabled,
      state.displayText,
      state.isStreaming,
      state.readOnly,
      state.tokens,
      state.triggerItems,
    ],
  );

  const submit = useCallback(() => engine.submit(), [engine]);
  const stop = useCallback(() => engine.stop(), [engine]);
  const addFiles = useCallback(
    (files: Iterable<File> | ArrayLike<File> | null | undefined) => engine.addFiles(files),
    [engine],
  );
  const focus = useCallback(() => {
    inputRef.current?.focus();
  }, []);
  const clear = useCallback(
    (opts?: { clearAttachments?: boolean }) => engine.clear(opts),
    [engine],
  );
  const undo = useCallback(() => engine.undo(), [engine]);
  const redo = useCallback(() => engine.redo(), [engine]);
  const recallPreviousPrompt = useCallback(() => engine.recallPreviousPrompt(), [engine]);
  const recallNextPrompt = useCallback(() => engine.recallNextPrompt(), [engine]);
  const getSentHistory = useCallback(() => engine.getSentHistory(), [engine]);
  const removeToken = useCallback((id: string) => engine.removeToken(id), [engine]);
  const expandPaste = useCallback((id: string) => engine.expandPaste(id), [engine]);
  const removeAttachment = useCallback((id: string) => engine.removeAttachment(id), [engine]);
  const selectTriggerItem = useCallback(
    (item: TriggerItem) => {
      engine.selectTriggerItem(item);
      inputRef.current?.focus();
    },
    [engine],
  );
  const openTrigger = useCallback(
    (char: string) => {
      engine.openTrigger(char);
      inputRef.current?.focus();
    },
    [engine],
  );

  const inspectToken = useCallback(
    (token: AtomicToken, rect?: TokenPreviewRect) => {
      let resolvedRect: TokenPreviewRect;
      const domRect = rect ?? findTokenRect(inputRef.current, token.id);
      if (domRect) {
        resolvedRect = copyRect(domRect);
      } else {
        const coords = getCaretCoordinates();
        const top = coords?.viewportTop ?? 0;
        const left = coords?.viewportLeft ?? 0;
        const height = coords?.height ?? 20;
        resolvedRect = {
          top,
          left,
          bottom: top + height,
          right: left + 80,
          width: 80,
          height,
        };
      }
      setActivePreviewToken({ token, rect: resolvedRect });
    },
    [getCaretCoordinates],
  );

  const dismissTokenPreview = useCallback(() => {
    setActivePreviewToken(null);
  }, []);

  const onTokenClick = useCallback((token: AtomicToken, event: MouseEvent<HTMLElement>) => {
    onTokenClickRef.current?.(token, event);
  }, []);

  const onTokenHover = useCallback((token: AtomicToken | null, event?: MouseEvent<HTMLElement>) => {
    onTokenHoverRef.current?.(token, event);
  }, []);

  return {
    engine,
    state,
    options: resolvedOptions,
    inputRef,
    listboxId,
    getOptionId,
    isDragging,
    getCaretCoordinates,
    getTokenEstimate,
    getRootProps,
    getInputProps,
    submit,
    stop,
    addFiles,
    focus,
    clear,
    undo,
    redo,
    recallPreviousPrompt,
    recallNextPrompt,
    getSentHistory,
    removeToken,
    expandPaste,
    removeAttachment,
    selectTriggerItem,
    openTrigger,
    activePreviewToken,
    inspectToken,
    dismissTokenPreview,
    onTokenClick,
    onTokenHover,
  };
}
