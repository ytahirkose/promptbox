import type {
  CSSProperties,
  ForwardRefExoticComponent,
  HTMLAttributes,
  MouseEvent as ReactMouseEvent,
  RefAttributes,
} from "react";
import { forwardRef, useCallback, useEffect, useRef } from "react";
import { getMirrorWidth } from "../../core/caret.js";
import { getTokenSpans } from "../../core/tokens.js";
import type { AtomicToken } from "../../types.js";
import { usePromptBoxContext } from "../context.js";
import { assignRef, useIsomorphicLayoutEffect } from "../utils.js";

export interface PromptBoxHighlightOverlayProps extends HTMLAttributes<HTMLDivElement> {
  /** Class name (or resolver) applied to inline `mention`, `command`, or `paste` highlight chips. */
  tokenClassName?: string | ((token: AtomicToken) => string);
  /** Disable minimal default pill background colors so custom CSS/Tailwind styles apply cleanly. */
  unstyled?: boolean;
  /** Callback fired when a rendered inline token `<span>` chip is clicked. */
  onTokenClick?: (token: AtomicToken, event: ReactMouseEvent<HTMLElement>) => void;
  /** Callback fired when hovering or leaving a rendered inline token `<span>` chip. */
  onTokenHover?: (token: AtomicToken | null, event?: ReactMouseEvent<HTMLElement>) => void;
  /**
   * Detect clicks/hovers over inline chips (default: `true`). The overlay itself is
   * always `pointer-events: none`; chip hits are resolved by hit-testing pointer
   * events received by the `<textarea>`, so text selection and caret placement
   * are never blocked.
   */
  interactiveTokens?: boolean;
}

const DEFAULT_TOKEN_MARK_STYLES: Record<AtomicToken["kind"], CSSProperties> = {
  mention: {
    backgroundColor: "rgba(59, 130, 246, 0.16)",
    color: "transparent",
    borderRadius: "4px",
    boxDecorationBreak: "clone",
    WebkitBoxDecorationBreak: "clone",
  },
  command: {
    backgroundColor: "rgba(168, 85, 247, 0.16)",
    color: "transparent",
    borderRadius: "4px",
    boxDecorationBreak: "clone",
    WebkitBoxDecorationBreak: "clone",
  },
  paste: {
    backgroundColor: "rgba(245, 158, 11, 0.18)",
    color: "transparent",
    borderRadius: "4px",
    boxDecorationBreak: "clone",
    WebkitBoxDecorationBreak: "clone",
  },
};

const SYNCED_MIRROR_STYLES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "tabSize",
  "textAlign",
  "textIndent",
  "textTransform",
  "whiteSpace",
  "wordBreak",
  "overflowWrap",
  "boxSizing",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

export const PromptBoxHighlightOverlay: ForwardRefExoticComponent<
  PromptBoxHighlightOverlayProps & RefAttributes<HTMLDivElement>
> = forwardRef<HTMLDivElement, PromptBoxHighlightOverlayProps>(function PromptBoxHighlightOverlay(
  {
    tokenClassName,
    unstyled = false,
    onTokenClick,
    onTokenHover,
    interactiveTokens = true,
    style,
    ...rest
  },
  forwardedRef,
) {
  const ctx = usePromptBoxContext();
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const borderYRef = useRef(0);
  const syncedTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const onTokenClickPropRef = useRef(onTokenClick);
  const onTokenHoverPropRef = useRef(onTokenHover);
  const ctxRef = useRef(ctx);
  useIsomorphicLayoutEffect(() => {
    onTokenClickPropRef.current = onTokenClick;
    onTokenHoverPropRef.current = onTokenHover;
    ctxRef.current = ctx;
  });

  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      overlayRef.current = node;
      assignRef(forwardedRef, node);
    },
    [forwardedRef],
  );

  const syncScrollOnly = useCallback(() => {
    const textarea = ctx.inputRef.current;
    const overlay = overlayRef.current;
    if (!textarea || !overlay) return;
    overlay.scrollTop = textarea.scrollTop;
    overlay.scrollLeft = textarea.scrollLeft;
  }, [ctx.inputRef]);

  const syncGeometryAndScroll = useCallback(() => {
    if (typeof window === "undefined") return;
    const textarea = ctx.inputRef.current;
    const overlay = overlayRef.current;
    if (!textarea || !overlay) return;
    const cs = (textarea.ownerDocument.defaultView ?? window).getComputedStyle(textarea);
    const width = getMirrorWidth(textarea, cs);
    if (width !== null) {
      overlay.style.boxSizing = "border-box";
      overlay.style.width = `${width}px`;
    }
    if (textarea.clientHeight > 0) {
      overlay.style.height = `${textarea.clientHeight + borderYRef.current}px`;
    }
    overlay.scrollTop = textarea.scrollTop;
    overlay.scrollLeft = textarea.scrollLeft;
  }, [ctx.inputRef]);

  const syncMetricsAndScroll = useCallback(() => {
    if (typeof window === "undefined") return;
    const textarea = ctx.inputRef.current;
    const overlay = overlayRef.current;
    if (!textarea || !overlay) return;

    syncedTextareaRef.current = textarea;
    const cs = (textarea.ownerDocument.defaultView ?? window).getComputedStyle(textarea);
    for (const prop of SYNCED_MIRROR_STYLES) {
      const value = cs[prop];
      if (value) {
        overlay.style[prop] = value;
      }
    }
    borderYRef.current =
      (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    const width = getMirrorWidth(textarea, cs);
    if (width !== null) {
      overlay.style.boxSizing = "border-box";
      overlay.style.width = `${width}px`;
    }
    if (textarea.clientHeight > 0) {
      overlay.style.height = `${textarea.clientHeight + borderYRef.current}px`;
    }
    overlay.scrollTop = textarea.scrollTop;
    overlay.scrollLeft = textarea.scrollLeft;
  }, [ctx.inputRef]);

  useIsomorphicLayoutEffect(() => {
    syncMetricsAndScroll();
  }, [syncMetricsAndScroll]);

  useIsomorphicLayoutEffect(() => {
    if (syncedTextareaRef.current !== ctx.inputRef.current) {
      syncMetricsAndScroll();
    } else {
      syncScrollOnly();
    }
  }, [ctx.inputRef, syncMetricsAndScroll, syncScrollOnly, ctx.state.displayText, ctx.state.tokens]);

  useEffect(() => {
    const textarea = ctx.inputRef.current;
    if (!textarea || typeof window === "undefined") return;

    syncMetricsAndScroll();

    const onScroll = () => syncScrollOnly();
    const onLayout = () => syncGeometryAndScroll();

    textarea.addEventListener("scroll", onScroll, { passive: true });
    textarea.addEventListener("promptbox:layout", onLayout);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => syncMetricsAndScroll());
      resizeObserver.observe(textarea);
    }

    return () => {
      textarea.removeEventListener("scroll", onScroll);
      textarea.removeEventListener("promptbox:layout", onLayout);
      resizeObserver?.disconnect();
    };
  }, [ctx.inputRef, syncGeometryAndScroll, syncMetricsAndScroll, syncScrollOnly]);

  // Resolve chip clicks/hovers by hit-testing native pointer events that reach
  // the textarea (the overlay never intercepts the pointer).
  useEffect(() => {
    const textarea = ctx.inputRef.current;
    if (!interactiveTokens || !textarea) return;

    let hovered: HTMLElement | null = null;
    let downAt: { x: number; y: number } | null = null;

    const hitTest = (x: number, y: number): HTMLElement | null => {
      const overlay = overlayRef.current;
      if (!overlay) return null;
      const chips = overlay.querySelectorAll<HTMLElement>("[data-promptbox-token-id]");
      for (const chip of Array.from(chips)) {
        const rects =
          typeof chip.getClientRects === "function" ? Array.from(chip.getClientRects()) : [];
        const candidates = rects.length > 0 ? rects : [chip.getBoundingClientRect()];
        for (const r of candidates) {
          if (r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            return chip;
          }
        }
      }
      return null;
    };

    const findToken = (chip: HTMLElement): AtomicToken | null => {
      const id = chip.getAttribute("data-promptbox-token-id");
      const tok = ctxRef.current.state.tokens.find((t) => t.id === id);
      return tok && tok.kind !== "text" ? tok : null;
    };

    // Synthesize a React-like event object so existing callback signatures keep working.
    const asReactEvent = (native: MouseEvent, chip: HTMLElement) => {
      let prevented = false;
      return {
        nativeEvent: native,
        currentTarget: chip,
        target: chip,
        clientX: native.clientX,
        clientY: native.clientY,
        type: native.type,
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {},
        isDefaultPrevented: () => prevented,
        get defaultPrevented() {
          return prevented;
        },
      } as unknown as ReactMouseEvent<HTMLElement>;
    };

    const baseCursor = textarea.style.cursor;
    const setHovered = (chip: HTMLElement | null, native: MouseEvent) => {
      const nextToken = chip ? findToken(chip) : null;
      const nextChip = nextToken ? chip : null;
      if (nextChip === hovered) return;
      const prev = hovered;
      hovered = nextChip;
      textarea.style.cursor = nextChip ? "pointer" : baseCursor;
      if (prev) {
        prev.removeAttribute("data-hovered");
        const ev = asReactEvent(native, prev);
        onTokenHoverPropRef.current?.(null, ev);
        ctxRef.current.onTokenHover(null, ev);
      }
      if (nextChip && nextToken) {
        nextChip.setAttribute("data-hovered", "true");
        const ev = asReactEvent(native, nextChip);
        onTokenHoverPropRef.current?.(nextToken, ev);
        ctxRef.current.onTokenHover(nextToken, ev);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (e.buttons !== 0) return; // dragging a selection
      setHovered(hitTest(e.clientX, e.clientY), e);
    };
    const onMouseLeave = (e: MouseEvent) => setHovered(null, e);
    const onMouseDown = (e: MouseEvent) => {
      downAt = { x: e.clientX, y: e.clientY };
    };
    const onClick = (e: MouseEvent) => {
      const start = downAt;
      downAt = null;
      // Ignore drags (text selection) and clicks that produced a selection range.
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) return;
      if (textarea.selectionStart !== textarea.selectionEnd) return;
      const chip = hitTest(e.clientX, e.clientY);
      if (!chip) return;
      const tok = findToken(chip);
      if (!tok) return;
      const ev = asReactEvent(e, chip);
      onTokenClickPropRef.current?.(tok, ev);
      ctxRef.current.onTokenClick(tok, ev);
      if (!ev.defaultPrevented) {
        const rect = chip.getBoundingClientRect();
        ctxRef.current.inspectToken(tok, {
          top: rect.top,
          left: rect.left,
          bottom: rect.bottom,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        });
      }
    };

    textarea.addEventListener("mousemove", onMouseMove);
    textarea.addEventListener("mouseleave", onMouseLeave);
    textarea.addEventListener("mousedown", onMouseDown);
    textarea.addEventListener("click", onClick);
    return () => {
      textarea.removeEventListener("mousemove", onMouseMove);
      textarea.removeEventListener("mouseleave", onMouseLeave);
      textarea.removeEventListener("mousedown", onMouseDown);
      textarea.removeEventListener("click", onClick);
      hovered?.removeAttribute("data-hovered");
      hovered = null;
      textarea.style.cursor = baseCursor;
    };
  }, [ctx.inputRef, interactiveTokens]);

  const spans = getTokenSpans(ctx.state.tokens);

  return (
    <div
      ref={setRefs}
      aria-hidden="true"
      data-highlight-overlay="true"
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 20,
        pointerEvents: "none",
        overflow: "hidden",
        whiteSpace: "pre-wrap",
        wordWrap: "break-word",
        overflowWrap: "break-word",
        color: "transparent",
        borderStyle: "solid",
        borderColor: "transparent",
        ...style,
      }}
      {...rest}
    >
      {spans.map((span) => {
        if (span.token.kind === "text") {
          return (
            <span
              key={span.token.id}
              data-token-kind="text"
              style={{ color: "transparent", pointerEvents: "none" }}
            >
              {span.display}
            </span>
          );
        }
        const token = span.token;
        const resolvedClass =
          typeof tokenClassName === "function" ? tokenClassName(token) : tokenClassName;
        return (
          <span
            key={token.id}
            data-token-kind={token.kind}
            data-token-id={token.id}
            data-promptbox-token-id={token.id}
            className={resolvedClass}
            style={{
              ...(unstyled
                ? { backgroundColor: "transparent", color: "transparent" }
                : DEFAULT_TOKEN_MARK_STYLES[token.kind]),
              pointerEvents: "none",
            }}
          >
            {span.display}
          </span>
        );
      })}
      {ctx.state.displayText.endsWith("\n") ? "\u200b" : null}
    </div>
  );
});
