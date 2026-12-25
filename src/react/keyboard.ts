import type { KeyboardEvent } from "react";
import { getCaretCoordinates } from "../core/caret.js";
import type { PromptEngine } from "../core/engine.js";
import { getTokenSpans } from "../core/tokens.js";
import type { PromptEngineState } from "../types.js";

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

/** False when a soft-wrapped line puts the two offsets on different rows of the textarea. */
function isOnSameVisualRow(el: HTMLTextAreaElement, a: number, b: number): boolean {
  if (a === b) return true;
  const rowA = getCaretCoordinates(el, a);
  const rowB = getCaretCoordinates(el, b);
  return Math.abs(rowA.top - rowB.top) < rowA.height / 2;
}

/** Letter of a shortcut. Layouts without Latin letters (Cyrillic, Greek, …) go by key position. */
function shortcutLetter(e: KeyboardEvent): string {
  const isLatin = e.key.charCodeAt(0) < 0x80;
  return (isLatin ? e.key : (e.code ?? "").replace(/^Key/, "")).toLowerCase();
}

/** What a key press in the composer can act on. */
export interface ComposerKeyContext {
  engine: PromptEngine;
  /** State of the render that the handler belongs to. */
  state: Pick<
    PromptEngineState,
    "activeItemIndex" | "activeTrigger" | "displayText" | "isStreaming" | "tokens" | "triggerItems"
  >;
  isReadOnly: boolean;
  isTokenPreviewOpen: boolean;
  closeTokenPreview: () => void;
}

/**
 * Keyboard behaviour of the composer: chip navigation and deletion, undo/redo, the trigger
 * popover, `Escape`, submit and prompt history. The caller has already filtered out IME key
 * presses, events the app handled itself, and a disabled composer.
 */
export function handleComposerKeyDown(
  e: KeyboardEvent<HTMLTextAreaElement>,
  { engine, state, isReadOnly, isTokenPreviewOpen, closeTokenPreview }: ComposerKeyContext,
): void {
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
    const isRtl = isArrow && el.ownerDocument.defaultView?.getComputedStyle(el).direction === "rtl";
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

  if (mod && !e.altKey && shortcutLetter(e) === "z") {
    e.preventDefault();
    if (e.shiftKey) {
      engine.redo();
    } else {
      engine.undo();
    }
    return;
  }
  if (e.ctrlKey && !e.metaKey && !e.altKey && shortcutLetter(e) === "y") {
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
    if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) && state.triggerItems.length > 0) {
      const selected = state.triggerItems[state.activeItemIndex];
      if (selected) {
        e.preventDefault();
        engine.selectTriggerItem(selected);
        return;
      }
    }
    if (e.key === "Tab") {
      // Focus leaves the input: do not leave the popover open behind it.
      engine.dismissTrigger();
      return;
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
  } else if (e.key === "Escape" && isTokenPreviewOpen) {
    e.preventDefault();
    closeTokenPreview();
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
}
