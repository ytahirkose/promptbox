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
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** Whether the element's window reports a coarse (touch) primary pointer. */
function isCoarsePointer(el: Element): boolean {
  const view = el.ownerDocument?.defaultView;
  if (!view || typeof view.matchMedia !== "function") return false;
  try {
    return view.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

function hasClipboardType(data: DataTransfer | null | undefined, type: string): boolean {
  if (!data) return false;
  const types = data.types;
  if (types) {
    const list = typeof types.includes === "function" ? types : Array.from(types);
    if (list.includes(type)) return true;
  }
  try {
    return (data.getData(type) ?? "").length > 0;
  } catch {
    return false;
  }
}

export interface UsePromptBoxOptions extends PromptBoxOptions {
  /** Optional externally managed `PromptEngine` instance. */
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

/** False when a soft-wrapped line puts the two offsets on different rows of the textarea. */
function isOnSameVisualRow(el: HTMLTextAreaElement, a: number, b: number): boolean {
  if (a === b) return true;
  const rowA = measureCaretCoordinates(el, a);
  const rowB = measureCaretCoordinates(el, b);
  return Math.abs(rowA.top - rowB.top) < rowA.height / 2;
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
    if (!el || isComposingRef.current) return;
    if (el.ownerDocument.activeElement !== el) return;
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
    if (el.selectionStart !== state.cursorOffset) {
      el.setSelectionRange(state.cursorOffset, state.cursorOffset);
    }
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
          if (!state.disabled && !state.readOnly && hasFiles) {
            e.preventDefault();
            setIsDragging(true);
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
      const hasOpenPopover = Boolean(state.activeTrigger);
      const activeOption =
        hasOpenPopover && state.triggerItems.length > 0
          ? getOptionId(state.activeItemIndex)
          : undefined;

      const userRef = userProps?.ref;
      const isDisabled = userProps?.disabled ?? state.disabled;
      const isReadOnly = userProps?.readOnly ?? state.readOnly;

      return {
        role: "combobox",
        "aria-autocomplete": "list",
        "aria-haspopup": "listbox",
        "aria-expanded": hasOpenPopover,
        "aria-controls": hasOpenPopover ? listboxId : undefined,
        "aria-activedescendant": activeOption,
        ...userProps,
        disabled: isDisabled || undefined,
        readOnly: isReadOnly || undefined,
        "aria-disabled": isDisabled || undefined,
        "aria-readonly": isReadOnly || undefined,
        ref: getMergedInputRef(userRef),
        value: state.displayText,
        onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
          rangeRef.current = null;
          if (!isDisabled && !isReadOnly) {
            const nextVal = e.currentTarget.value;
            const sel = e.currentTarget.selectionStart ?? nextVal.length;
            engine.setText(nextVal, sel);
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
          engine.setComposing(false);
          compositionEndAtRef.current = Date.now();
          if (!isDisabled && !isReadOnly) {
            const val = e.currentTarget.value;
            const sel = e.currentTarget.selectionStart ?? val.length;
            engine.setText(val, sel);
          }
          userProps?.onCompositionEnd?.(e);
        },
        onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => {
          userProps?.onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (isImeComposing(e)) return;

          if (isDisabled) return;

          const el = e.currentTarget;
          const selStart = el.selectionStart ?? 0;
          const selEnd = el.selectionEnd ?? selStart;
          const mod = e.metaKey || e.ctrlKey;
          const submitMode = engine.getSubmitMode();
          const isSubmitCombo =
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.altKey &&
            ((submitMode === "enter" &&
              (mod || !engine.getOptions().newlineOnTouchEnter || !isCoarsePointer(el))) ||
              (submitMode === "mod-enter" && mod));

          // Atomic horizontal cursor navigation across mention/command/paste chips
          if (!mod && !e.shiftKey && !e.altKey && selStart === selEnd) {
            // Arrow keys move visually: in right-to-left text ArrowLeft goes forward.
            const isArrow = e.key === "ArrowLeft" || e.key === "ArrowRight";
            const isRtl =
              isArrow && el.ownerDocument.defaultView?.getComputedStyle(el).direction === "rtl";
            const backwardKey = isRtl ? "ArrowRight" : "ArrowLeft";
            if (isArrow && e.key === backwardKey && selStart > 0) {
              const spans = getTokenSpans(state.tokens);
              const atomicSpan = spans.find(
                (s) => s.token.kind !== "text" && selStart > s.start && selStart <= s.end,
              );
              if (atomicSpan) {
                e.preventDefault();
                el.setSelectionRange(atomicSpan.start, atomicSpan.start);
                engine.setCursorOffset(atomicSpan.start);
                return;
              }
            }
            if (isArrow && e.key !== backwardKey && selStart < state.displayText.length) {
              const spans = getTokenSpans(state.tokens);
              const atomicSpan = spans.find(
                (s) => s.token.kind !== "text" && selStart >= s.start && selStart < s.end,
              );
              if (atomicSpan) {
                e.preventDefault();
                el.setSelectionRange(atomicSpan.end, atomicSpan.end);
                engine.setCursorOffset(atomicSpan.end);
                return;
              }
            }
          }

          if (isReadOnly) {
            return;
          }

          if (mod && !e.altKey && e.key.toLowerCase() === "z") {
            e.preventDefault();
            if (e.shiftKey) {
              engine.redo();
            } else {
              engine.undo();
            }
            return;
          }
          if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "y") {
            e.preventDefault();
            engine.redo();
            return;
          }

          if (state.activeTrigger) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              engine.moveActiveItem(1);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              engine.moveActiveItem(-1);
              return;
            }
            if ((e.key === "Enter" || e.key === "Tab") && state.triggerItems.length > 0) {
              const selected = state.triggerItems[state.activeItemIndex];
              if (selected) {
                e.preventDefault();
                engine.selectTriggerItem(selected);
                return;
              }
            }
            // Popover open but nothing selectable (loading or no matches): the
            // first Enter dismisses the trigger instead of submitting the raw
            // `@query`; a subsequent Enter submits normally.
            if (isSubmitCombo) {
              e.preventDefault();
              engine.dismissTrigger();
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              engine.dismissTrigger();
              return;
            }
          } else if (e.key === "Escape" && activePreviewToken) {
            e.preventDefault();
            setActivePreviewToken(null);
            return;
          } else if (e.key === "Escape" && state.isStreaming) {
            if (engine.stop()) {
              e.preventDefault();
              return;
            }
          }

          if (isSubmitCombo) {
            e.preventDefault();
            engine.submit();
            return;
          }

          if (!state.activeTrigger && !mod && !e.shiftKey && !e.altKey && selStart === selEnd) {
            if (e.key === "ArrowUp") {
              const before = state.displayText.slice(0, selStart);
              if (
                !/[\r\n]/.test(before) &&
                isOnSameVisualRow(e.currentTarget, selStart, 0) &&
                engine.recallPreviousPrompt()
              ) {
                e.preventDefault();
                return;
              }
            }
            if (e.key === "ArrowDown") {
              const after = state.displayText.slice(selEnd);
              if (
                !/[\r\n]/.test(after) &&
                isOnSameVisualRow(e.currentTarget, selEnd, state.displayText.length) &&
                engine.recallNextPrompt()
              ) {
                e.preventDefault();
                return;
              }
            }
          }

          if (e.key === "Backspace" && !mod && !e.altKey && selStart === selEnd) {
            engine.setCursorOffset(selStart);
            if (engine.isAtAtomicBoundary()) {
              e.preventDefault();
              engine.deleteBackward();
            }
            return;
          }

          if (e.key === "Delete" && !mod && !e.altKey && selStart === selEnd) {
            engine.setCursorOffset(selStart);
            if (engine.isBeforeAtomicBoundary()) {
              e.preventDefault();
              engine.deleteForward();
            }
          }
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
      if (rect) {
        resolvedRect = {
          top: rect.top,
          left: rect.left,
          bottom: rect.bottom,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        };
      } else {
        let domRect: DOMRect | undefined;
        const ownerDoc =
          inputRef.current?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
        if (ownerDoc) {
          if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
            domRect = ownerDoc
              .querySelector(`[data-promptbox-token-id="${CSS.escape(token.id)}"]`)
              ?.getBoundingClientRect();
          } else {
            const matched = Array.from(ownerDoc.querySelectorAll("[data-promptbox-token-id]")).find(
              (el) => el.getAttribute("data-promptbox-token-id") === token.id,
            );
            domRect = matched?.getBoundingClientRect();
          }
        }
        if (domRect) {
          resolvedRect = {
            top: domRect.top,
            left: domRect.left,
            bottom: domRect.bottom,
            right: domRect.right,
            width: domRect.width,
            height: domRect.height,
          };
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
