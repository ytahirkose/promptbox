import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  ClipboardEvent,
  CompositionEvent,
  DragEvent,
  HTMLAttributes,
  KeyboardEvent,
  RefObject,
  SyntheticEvent,
  TextareaHTMLAttributes,
} from "react";
import { createPromptEngine } from "../core/engine.js";
import type { PromptEngine } from "../core/engine.js";
import { extractFilesFromClipboard } from "../core/paste.js";
import type {
  PromptBoxOptions,
  PromptEngineState,
  PromptSubmitPayload,
  TriggerItem,
} from "../types.js";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface UsePromptBoxOptions extends PromptBoxOptions {
  /** Optional externally managed `PromptEngine` instance. */
  engine?: PromptEngine;
}

export interface UsePromptBoxReturn {
  engine: PromptEngine;
  state: PromptEngineState;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  listboxId: string;
  getOptionId: (index: number) => string;
  isDragging: boolean;
  getRootProps: <T extends HTMLAttributes<HTMLDivElement>>(props?: T) => T & {
    "data-empty": "true" | "false";
    "data-open": "true" | "false";
    "data-dragging": "true" | "false";
  };
  getInputProps: <T extends TextareaHTMLAttributes<HTMLTextAreaElement>>(
    props?: T,
  ) => T & {
    ref: (node: HTMLTextAreaElement | null) => void;
    value: string;
  };
  submit: () => PromptSubmitPayload | null;
  clear: (options?: { clearAttachments?: boolean }) => void;
  undo: () => boolean;
  redo: () => boolean;
  removeToken: (tokenId: string) => void;
  expandPaste: (tokenId: string) => void;
  removeAttachment: (id: string) => void;
  selectTriggerItem: (item: TriggerItem) => void;
  openTrigger: (char: string) => void;
}

function mergeRefs<T>(
  refA: RefObject<T | null>,
  refB?: ((instance: T | null) => void) | RefObject<T | null> | null,
): (node: T | null) => void {
  return (node: T | null) => {
    refA.current = node;
    if (!refB) return;
    if (typeof refB === "function") {
      refB(node);
    } else {
      refB.current = node;
    }
  };
}

/**
 * Headless React 18/19 hook connecting a `<textarea>` and custom UI primitives
 * to a `PromptEngine` with full IME/CJK composition safety, ARIA combobox
 * semantics, smart paste-collapse, drag/drop attachments, and SSR safety.
 */
export function usePromptBox(
  options: UsePromptBoxOptions = {},
): UsePromptBoxReturn {
  const { engine: externalEngine, ...engineOptions } = options;

  const internalEngineRef = useRef<PromptEngine | null>(null);
  if (!externalEngine && !internalEngineRef.current) {
    internalEngineRef.current = createPromptEngine(engineOptions);
  }
  const engine = externalEngine ?? internalEngineRef.current!;

  useEffect(() => {
    if (!externalEngine) {
      engine.updateOptions(engineOptions);
    }
  });

  useEffect(() => {
    return () => {
      if (!externalEngine && internalEngineRef.current) {
        internalEngineRef.current.destroy();
        internalEngineRef.current = null;
      }
    };
  }, [externalEngine]);

  const state = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    engine.getSnapshot,
  );

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);
  const compositionEndAtRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const getOptionId = useCallback(
    (index: number) => `${baseId}-option-${index}`,
    [baseId],
  );

  // Sync programmatic cursor updates (chip insertion, atomic backspace, undo, history)
  useIsomorphicLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || isComposingRef.current) return;
    if (typeof document !== "undefined" && document.activeElement !== el) return;
    if (
      el.selectionStart !== state.cursorOffset ||
      el.selectionEnd !== state.cursorOffset
    ) {
      el.setSelectionRange(state.cursorOffset, state.cursorOffset);
    }
  }, [state.displayText, state.cursorOffset]);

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

  const getRootProps = useCallback(
    <T extends HTMLAttributes<HTMLDivElement>>(userProps?: T) => {
      const merged = {
        ...userProps,
        "data-empty": (state.isEmpty ? "true" : "false") as "true" | "false",
        "data-open": (state.activeTrigger ? "true" : "false") as
          | "true"
          | "false",
        "data-dragging": (isDragging ? "true" : "false") as "true" | "false",
        onDragOver: (e: DragEvent<HTMLDivElement>) => {
          if (e.dataTransfer?.types?.includes("Files")) {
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
          const files = extractFilesFromClipboard(e.dataTransfer);
          if (files.length > 0) {
            e.preventDefault();
            engine.addAttachments(files);
          }
          userProps?.onDrop?.(e);
        },
      };
      return merged as T & {
        "data-empty": "true" | "false";
        "data-open": "true" | "false";
        "data-dragging": "true" | "false";
      };
    },
    [engine, isDragging, state.activeTrigger, state.isEmpty],
  );

  const getInputProps = useCallback(
    <T extends TextareaHTMLAttributes<HTMLTextAreaElement>>(userProps?: T) => {
      const hasOpenPopover = Boolean(state.activeTrigger);
      const activeOption =
        hasOpenPopover && state.triggerItems.length > 0
          ? getOptionId(state.activeItemIndex)
          : undefined;

      const userRef = (
        userProps as { ref?: RefObject<HTMLTextAreaElement | null> } | undefined
      )?.ref;

      return {
        role: "combobox",
        "aria-autocomplete": "list",
        "aria-haspopup": "listbox",
        "aria-expanded": hasOpenPopover,
        "aria-controls": hasOpenPopover ? listboxId : undefined,
        "aria-activedescendant": activeOption,
        ...userProps,
        ref: mergeRefs(inputRef, userRef),
        value: state.displayText,
        onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
          const nextVal = e.currentTarget.value;
          const sel = e.currentTarget.selectionStart ?? nextVal.length;
          engine.setText(nextVal, sel);
          userProps?.onChange?.(e);
        },
        onSelect: (e: SyntheticEvent<HTMLTextAreaElement>) => {
          if (!isComposingRef.current) {
            const sel = e.currentTarget.selectionStart ?? 0;
            engine.setCursorOffset(sel);
          }
          userProps?.onSelect?.(e);
        },
        onCompositionStart: (e: CompositionEvent<HTMLTextAreaElement>) => {
          isComposingRef.current = true;
          userProps?.onCompositionStart?.(e);
        },
        onCompositionEnd: (e: CompositionEvent<HTMLTextAreaElement>) => {
          isComposingRef.current = false;
          compositionEndAtRef.current = Date.now();
          const val = e.currentTarget.value;
          const sel = e.currentTarget.selectionStart ?? val.length;
          engine.setText(val, sel);
          userProps?.onCompositionEnd?.(e);
        },
        onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => {
          userProps?.onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (isImeComposing(e)) return;

          const mod = e.metaKey || e.ctrlKey;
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
            if (
              (e.key === "Enter" || e.key === "Tab") &&
              state.triggerItems.length > 0
            ) {
              const selected = state.triggerItems[state.activeItemIndex];
              if (selected) {
                e.preventDefault();
                engine.selectTriggerItem(selected);
                return;
              }
            }
            if (e.key === "Escape") {
              e.preventDefault();
              engine.dismissTrigger();
              return;
            }
          }

          if (
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.altKey &&
            !mod &&
            engine.getOptions().submitOnEnter !== false
          ) {
            e.preventDefault();
            engine.submit();
            return;
          }

          const el = e.currentTarget;
          const selStart = el.selectionStart ?? 0;
          const selEnd = el.selectionEnd ?? selStart;

          if (
            !state.activeTrigger &&
            !mod &&
            !e.shiftKey &&
            !e.altKey &&
            selStart === selEnd
          ) {
            if (e.key === "ArrowUp") {
              const before = state.displayText.slice(0, selStart);
              if (!before.includes("\n") && engine.historyUp()) {
                e.preventDefault();
                return;
              }
            }
            if (e.key === "ArrowDown") {
              const after = state.displayText.slice(selEnd);
              if (!after.includes("\n") && engine.historyDown()) {
                e.preventDefault();
                return;
              }
            }
          }

          if (
            e.key === "Backspace" &&
            !mod &&
            !e.altKey &&
            selStart === selEnd
          ) {
            engine.setCursorOffset(selStart);
            if (engine.isAtAtomicBoundary()) {
              e.preventDefault();
              engine.deleteBackward();
            }
          }
        },
        onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => {
          userProps?.onPaste?.(e);
          if (e.defaultPrevented) return;

          const files = extractFilesFromClipboard(e.clipboardData);
          if (files.length > 0) {
            engine.addAttachments(files);
          }

          const plainText = e.clipboardData?.getData("text/plain") ?? "";
          if (plainText.length > 0) {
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
      engine,
      getOptionId,
      isImeComposing,
      listboxId,
      state.activeItemIndex,
      state.activeTrigger,
      state.cursorOffset,
      state.displayText,
      state.triggerItems,
    ],
  );

  const submit = useCallback(() => engine.submit(), [engine]);
  const clear = useCallback(
    (opts?: { clearAttachments?: boolean }) => engine.clear(opts),
    [engine],
  );
  const undo = useCallback(() => engine.undo(), [engine]);
  const redo = useCallback(() => engine.redo(), [engine]);
  const removeToken = useCallback((id: string) => engine.removeToken(id), [engine]);
  const expandPaste = useCallback((id: string) => engine.expandPaste(id), [engine]);
  const removeAttachment = useCallback(
    (id: string) => engine.removeAttachment(id),
    [engine],
  );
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

  return {
    engine,
    state,
    inputRef,
    listboxId,
    getOptionId,
    isDragging,
    getRootProps,
    getInputProps,
    submit,
    clear,
    undo,
    redo,
    removeToken,
    expandPaste,
    removeAttachment,
    selectTriggerItem,
    openTrigger,
  };
}
