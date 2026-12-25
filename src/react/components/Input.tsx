import type {
  ForwardRefExoticComponent,
  RefAttributes,
  RefObject,
  TextareaHTMLAttributes,
} from "react";
import { forwardRef, useCallback, useEffect, useRef } from "react";
import { usePromptBoxContext } from "../context.js";
import { useIsomorphicLayoutEffect } from "../utils.js";

export interface PromptBoxInputProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Automatically grow/shrink height between `minRows` and `maxRows` (default: `true`). */
  autoResize?: boolean;
  /** Minimum visible rows when `autoResize` is enabled (default: `rows ?? 1`). */
  minRows?: number;
  /** Maximum visible rows before vertical scrolling begins (default: `8`). */
  maxRows?: number;
}

export const PromptBoxInput: ForwardRefExoticComponent<
  PromptBoxInputProps & RefAttributes<HTMLTextAreaElement>
> = forwardRef<HTMLTextAreaElement, PromptBoxInputProps>(function PromptBoxInput(
  { autoResize = true, minRows, maxRows, rows, ...rest },
  ref,
) {
  const ctx = usePromptBoxContext();
  const effectiveMinRows = Math.max(1, minRows ?? rows ?? 1);
  const effectiveMaxRows = Math.max(effectiveMinRows, maxRows ?? 8);

  const fittedWidthRef = useRef(0);

  const fitHeight = useCallback(() => {
    if (!autoResize || typeof window === "undefined") return;
    const el = ctx.inputRef.current;
    if (!el) return;

    fittedWidthRef.current = el.offsetWidth;
    const cs = (el.ownerDocument.defaultView ?? window).getComputedStyle(el);
    const fontSize = parseFloat(cs.fontSize) || 16;
    const lineHeight = parseFloat(cs.lineHeight) || Math.round(fontSize * 1.4);
    const paddingY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const borderY =
      cs.boxSizing === "border-box"
        ? (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
        : 0;

    const minHeight = effectiveMinRows * lineHeight + paddingY + borderY;
    const maxHeight = effectiveMaxRows * lineHeight + paddingY + borderY;

    el.style.height = "auto";
    const rawScroll = el.scrollHeight;
    const contentHeight = rawScroll > 0 ? rawScroll + borderY : minHeight;
    const clamped = Math.min(Math.max(contentHeight, minHeight), maxHeight);
    el.style.height = `${Math.ceil(clamped)}px`;
    el.style.overflowY = contentHeight > maxHeight ? "auto" : "hidden";
    el.dispatchEvent(new Event("promptbox:layout"));
  }, [autoResize, ctx.inputRef, effectiveMaxRows, effectiveMinRows]);

  // The height also depends on the text.
  useIsomorphicLayoutEffect(fitHeight, [fitHeight, ctx.state.displayText]);

  // Another width wraps the text differently (window resize, rotation, a tab that becomes visible).
  useEffect(() => {
    const el = ctx.inputRef.current;
    if (!autoResize || !el || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === fittedWidthRef.current) return;
      // Not in the callback itself: that would resize the observed element ("ResizeObserver loop").
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitHeight);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [autoResize, ctx.inputRef, fitHeight]);

  const inputProps = ctx.getInputProps({
    rows: effectiveMinRows,
    ...rest,
    ref: ref as RefObject<HTMLTextAreaElement | null>,
  });

  return <textarea data-empty={ctx.state.isEmpty ? "true" : "false"} {...inputProps} />;
});
