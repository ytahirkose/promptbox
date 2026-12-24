import type {
  ButtonHTMLAttributes,
  CSSProperties,
  HTMLAttributes,
  InputHTMLAttributes,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  Ref,
  RefObject,
  TextareaHTMLAttributes,
} from "react";
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import {
  createWebSpeechDictation,
  type DictationAdapter,
  type DictationError,
  type DictationState,
  isWebSpeechSupported,
} from "../core/dictation.js";
import { isPasteAttachment } from "../core/paste.js";
import { getTokenDisplayText, getTokenSpans } from "../core/tokens.js";
import { attachmentLabel } from "../core/unicode.js";
import { sanitizeUrl } from "../core/url.js";
import type {
  AtomicToken,
  CaretCoordinates,
  PromptAttachment,
  TokenPreviewRect,
  TriggerItem,
} from "../types.js";
import type { UsePromptBoxOptions, UsePromptBoxReturn } from "./usePromptBox.js";
import { usePromptBox } from "./usePromptBox.js";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const PromptBoxContext = createContext<UsePromptBoxReturn | null>(null);

const POPOVER_GAP = 4;

function areCaretsEqual(a: CaretCoordinates | null, b: CaretCoordinates | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.height === b.height &&
    a.viewportTop === b.viewportTop &&
    a.viewportLeft === b.viewportLeft
  );
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as { current: T | null }).current = value;
  }
}

const EMPTY_SUBSCRIBE = () => () => {};

function getServerDictationSupported(): boolean {
  return false;
}

function getClientWebSpeechSupported(): boolean {
  return isWebSpeechSupported();
}

function safeFormatMetaValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Access the nearest `<PromptBox>` context value. */
export function usePromptBoxContext(): UsePromptBoxReturn {
  const ctx = useContext(PromptBoxContext);
  if (!ctx) {
    throw new Error("PromptBox compound components must be rendered inside <PromptBox>.");
  }
  return ctx;
}

export interface PromptBoxProps
  extends UsePromptBoxOptions,
    Omit<HTMLAttributes<HTMLDivElement>, "children" | "onChange" | "onSubmit" | "defaultValue"> {
  children?: ReactNode | ((ctx: UsePromptBoxReturn) => ReactNode);
}

const PromptBoxRoot = forwardRef<HTMLDivElement, PromptBoxProps>(
  function PromptBoxRoot(props, ref) {
    const {
      children,
      engine,
      value,
      defaultValue,
      initialValue,
      initialTokens,
      triggers,
      pasteMode,
      collapsePasteLines,
      collapsePasteChars,
      collapsePaste,
      maxUndoStack,
      maxHistory,
      maxSentHistory,
      initialHistory,
      allowEmptySubmit,
      submitOnEnter,
      submitMode,
      newlineOnTouchEnter,
      pasteFilesWithText,
      inferMimeType,
      clearOnSubmit,
      allowConcurrentSubmit,
      isStreaming,
      onStop,
      disabled,
      readOnly,
      maxFiles,
      maxFileSize,
      accept,
      onSubmit,
      onSubmitError,
      revokePreviewUrlsOnSubmit,
      onChange,
      onFilesAdded,
      onFileRejected,
      onTokenClick,
      onTokenHover,
      ...divProps
    } = props;

    const ctx = usePromptBox({
      engine,
      value,
      defaultValue,
      initialValue,
      initialTokens,
      triggers,
      pasteMode,
      collapsePasteLines,
      collapsePasteChars,
      collapsePaste,
      maxUndoStack,
      maxHistory,
      maxSentHistory,
      initialHistory,
      allowEmptySubmit,
      submitOnEnter,
      submitMode,
      newlineOnTouchEnter,
      pasteFilesWithText,
      inferMimeType,
      clearOnSubmit,
      allowConcurrentSubmit,
      isStreaming,
      onStop,
      disabled,
      readOnly,
      maxFiles,
      maxFileSize,
      accept,
      onSubmit,
      onSubmitError,
      revokePreviewUrlsOnSubmit,
      onChange,
      onFilesAdded,
      onFileRejected,
      onTokenClick,
      onTokenHover,
    });

    const content = typeof children === "function" ? children(ctx) : children;

    return (
      <PromptBoxContext.Provider value={ctx}>
        <div ref={ref} {...ctx.getRootProps(divProps)}>
          {content}
        </div>
      </PromptBoxContext.Provider>
    );
  },
);

export interface PromptBoxInputProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Automatically grow/shrink height between `minRows` and `maxRows` (default: `true`). */
  autoResize?: boolean;
  /** Minimum visible rows when `autoResize` is enabled (default: `rows ?? 1`). */
  minRows?: number;
  /** Maximum visible rows before vertical scrolling begins (default: `8`). */
  maxRows?: number;
}

const PromptBoxInput = forwardRef<HTMLTextAreaElement, PromptBoxInputProps>(function PromptBoxInput(
  { autoResize = true, minRows, maxRows, rows, ...rest },
  ref,
) {
  const ctx = usePromptBoxContext();
  const effectiveMinRows = Math.max(1, minRows ?? rows ?? 1);
  const effectiveMaxRows = Math.max(effectiveMinRows, maxRows ?? 8);

  useIsomorphicLayoutEffect(() => {
    if (!autoResize || typeof window === "undefined") return;
    const el = ctx.inputRef.current;
    if (!el) return;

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
  }, [autoResize, ctx.inputRef, ctx.state.displayText, effectiveMaxRows, effectiveMinRows]);

  const inputProps = ctx.getInputProps({
    rows: effectiveMinRows,
    ...rest,
    ref: ref as RefObject<HTMLTextAreaElement | null>,
  });

  return <textarea data-empty={ctx.state.isEmpty ? "true" : "false"} {...inputProps} />;
});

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

const PromptBoxHighlightOverlay = forwardRef<HTMLDivElement, PromptBoxHighlightOverlayProps>(
  function PromptBoxHighlightOverlay(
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

    const syncMetricsAndScroll = useCallback(() => {
      if (typeof window === "undefined") return;
      const textarea = ctx.inputRef.current;
      const overlay = overlayRef.current;
      if (!textarea || !overlay) return;

      const cs = (textarea.ownerDocument.defaultView ?? window).getComputedStyle(textarea);
      for (const prop of SYNCED_MIRROR_STYLES) {
        const value = cs[prop];
        if (value) {
          overlay.style[prop] = value;
        }
      }
      if (textarea.clientWidth > 0) {
        const borderX =
          cs.boxSizing === "border-box"
            ? (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0)
            : 0;
        overlay.style.width = `${textarea.clientWidth + borderX}px`;
      }
      if (textarea.clientHeight > 0) {
        const borderY =
          cs.boxSizing === "border-box"
            ? (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
            : 0;
        overlay.style.height = `${textarea.clientHeight + borderY}px`;
      }
      overlay.scrollTop = textarea.scrollTop;
      overlay.scrollLeft = textarea.scrollLeft;
    }, [ctx.inputRef]);

    useIsomorphicLayoutEffect(() => {
      syncMetricsAndScroll();
    }, [syncMetricsAndScroll, ctx.state.displayText, ctx.state.tokens]);

    useEffect(() => {
      const textarea = ctx.inputRef.current;
      if (!textarea || typeof window === "undefined") return;

      const onScroll = () => {
        const overlay = overlayRef.current;
        if (!overlay) return;
        overlay.scrollTop = textarea.scrollTop;
        overlay.scrollLeft = textarea.scrollLeft;
      };

      textarea.addEventListener("scroll", onScroll, { passive: true });
      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => syncMetricsAndScroll());
        resizeObserver.observe(textarea);
      }

      return () => {
        textarea.removeEventListener("scroll", onScroll);
        resizeObserver?.disconnect();
      };
    }, [ctx.inputRef, syncMetricsAndScroll]);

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
  },
);

export interface PromptBoxTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Trigger character inserted when clicked (default: `"@"`). */
  char?: string;
}

const PromptBoxTrigger = forwardRef<HTMLButtonElement, PromptBoxTriggerProps>(
  function PromptBoxTrigger({ char = "@", onClick, disabled, children, ...rest }, ref) {
    const ctx = usePromptBoxContext();
    const isActive = ctx.state.activeTrigger?.char === char;
    const isDisabled = disabled ?? (ctx.state.disabled || ctx.state.readOnly);

    return (
      <button
        ref={ref}
        type="button"
        disabled={isDisabled}
        data-promptbox-trigger="true"
        data-active={isActive ? "true" : "false"}
        aria-pressed={isActive}
        onClick={(e) => {
          if (!isDisabled) {
            ctx.openTrigger(char);
          }
          onClick?.(e);
        }}
        {...rest}
      >
        {children ?? char}
      </button>
    );
  },
);

export interface PromptBoxPopoverRenderProps {
  items: TriggerItem[];
  activeIndex: number;
  loading: boolean;
  query: string;
  char: string;
  caret: CaretCoordinates | null;
  selectItem: (item: TriggerItem) => void;
  getOptionProps: (
    item: TriggerItem,
    index: number,
  ) => ButtonHTMLAttributes<HTMLButtonElement> & {
    role: "option";
    id: string;
    "aria-selected": boolean;
    "data-active": "true" | "false";
  };
}

export interface PromptBoxPopoverProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Keep the popover mounted in the DOM even when closed. */
  keepMounted?: boolean;
  /** Content shown when no items match and not loading. */
  emptyContent?: ReactNode;
  /** Content shown while an async trigger provider is loading (default: `"Loading..."`). */
  loadingContent?: ReactNode;
  /** Render the popover into `document.body` (`true`) or a specific DOM element via React portal. */
  portal?: boolean | HTMLElement;
  /** Automatically position popover using caret coordinates (enabled automatically for `portal`). */
  followCaret?: boolean;
  children?: ReactNode | ((props: PromptBoxPopoverRenderProps) => ReactNode);
}

const PromptBoxPopover = forwardRef<HTMLDivElement, PromptBoxPopoverProps>(
  function PromptBoxPopover(
    {
      keepMounted = false,
      emptyContent = "No matches",
      loadingContent = "Loading...",
      portal = false,
      followCaret,
      style,
      children,
      ...rest
    },
    forwardedRef,
  ) {
    const ctx = usePromptBoxContext();
    const { activeTrigger, triggerItems, activeItemIndex, triggerLoading } = ctx.state;
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const [caret, setCaret] = useState<CaretCoordinates | null>(null);
    // Height of the popover when flipped above the caret (`null` = placed below).
    const [flipHeight, setFlipHeight] = useState<number | null>(null);
    const shouldFollowCaret = followCaret ?? Boolean(portal);

    const setRefs = useCallback(
      (node: HTMLDivElement | null) => {
        popoverRef.current = node;
        assignRef(forwardedRef, node);
      },
      [forwardedRef],
    );

    const isOpen = Boolean(activeTrigger);

    const startOffset = activeTrigger?.startOffset;
    const measure = useCallback(() => {
      if (!isOpen) {
        setCaret(null);
        setFlipHeight(null);
        return;
      }
      const next = ctx.getCaretCoordinates(startOffset);
      setCaret((prev) => (areCaretsEqual(prev, next) ? prev : next));

      // Flip above the caret when there is not enough room below but enough above.
      let nextFlip: number | null = null;
      const el = popoverRef.current;
      const view = ctx.inputRef.current?.ownerDocument.defaultView;
      if (shouldFollowCaret && next && el && view) {
        const height = el.offsetHeight;
        const viewportHeight = view.innerHeight;
        if (height > 0 && viewportHeight > 0) {
          const fitsBelow = next.viewportTop + next.height + POPOVER_GAP + height <= viewportHeight;
          const fitsAbove = next.viewportTop - POPOVER_GAP - height >= 0;
          if (!fitsBelow && fitsAbove) {
            nextFlip = height;
          }
        }
      }
      setFlipHeight(nextFlip);
    }, [isOpen, startOffset, shouldFollowCaret, ctx.getCaretCoordinates, ctx.inputRef]);

    // Measure caret position whenever trigger opens, query/content updates, or results resize
    useIsomorphicLayoutEffect(() => {
      measure();
    }, [measure, activeTrigger?.query, ctx.state.displayText, triggerItems.length, triggerLoading]);

    // Re-measure on scroll (any scroll container, via capture) and window resize
    useEffect(() => {
      if (!isOpen) return;
      const view =
        ctx.inputRef.current?.ownerDocument.defaultView ??
        (typeof window !== "undefined" ? window : null);
      if (!view) return;
      let frame = 0;
      const schedule = () => {
        if (typeof view.requestAnimationFrame !== "function") {
          measure();
          return;
        }
        if (frame) return;
        frame = view.requestAnimationFrame(() => {
          frame = 0;
          measure();
        });
      };
      view.addEventListener("scroll", schedule, { capture: true, passive: true });
      view.addEventListener("resize", schedule);
      return () => {
        view.removeEventListener("scroll", schedule, { capture: true });
        view.removeEventListener("resize", schedule);
        if (frame && typeof view.cancelAnimationFrame === "function") {
          view.cancelAnimationFrame(frame);
        }
      };
    }, [isOpen, measure, ctx.inputRef]);

    // Dismiss on outside click
    useEffect(() => {
      const ownerDoc =
        ctx.inputRef.current?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
      if (!isOpen || !ownerDoc) return;
      const handleOutsidePointer = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (!target) return;
        if (popoverRef.current?.contains(target)) return;
        if (ctx.inputRef.current?.contains(target)) return;
        if (target instanceof Element && target.closest('[data-promptbox-trigger="true"]')) {
          return;
        }
        ctx.engine.dismissTrigger();
      };
      ownerDoc.addEventListener("mousedown", handleOutsidePointer);
      return () => {
        ownerDoc.removeEventListener("mousedown", handleOutsidePointer);
      };
    }, [isOpen, ctx.engine, ctx.inputRef]);

    // Ensure keyboard-selected option stays scrolled into view
    useEffect(() => {
      if (!isOpen || triggerItems.length === 0) return;
      const container = popoverRef.current;
      const activeId = ctx.getOptionId(activeItemIndex);
      const ownerDoc =
        ctx.inputRef.current?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
      const optionEl =
        container?.querySelector<HTMLElement>(`[id="${activeId}"]`) ??
        ownerDoc?.getElementById(activeId) ??
        null;
      if (optionEl && typeof optionEl.scrollIntoView === "function") {
        optionEl.scrollIntoView({ block: "nearest" });
      }
    }, [isOpen, activeItemIndex, triggerItems.length, ctx]);

    if (!isOpen && !keepMounted) {
      return null;
    }

    const getOptionProps = (item: TriggerItem, index: number) => {
      const active = index === activeItemIndex;
      return {
        type: "button" as const,
        role: "option" as const,
        id: ctx.getOptionId(index),
        "aria-selected": active,
        "data-active": (active ? "true" : "false") as "true" | "false",
        onMouseMove: () => {
          ctx.engine.setActiveItemIndex(index);
        },
        onMouseDown: (e: ReactMouseEvent<HTMLButtonElement>) => {
          // Keep textarea focus intact so selection works smoothly
          e.preventDefault();
        },
        onClick: () => ctx.selectTriggerItem(item),
      };
    };

    let body: ReactNode;
    if (typeof children === "function") {
      body = children({
        items: triggerItems,
        activeIndex: activeItemIndex,
        loading: triggerLoading,
        query: activeTrigger?.query ?? "",
        char: activeTrigger?.char ?? "",
        caret,
        selectItem: ctx.selectTriggerItem,
        getOptionProps,
      });
    } else if (children !== undefined) {
      body = children;
    } else if (triggerLoading) {
      body = <div data-loading="true">{loadingContent}</div>;
    } else if (triggerItems.length === 0) {
      body = emptyContent;
    } else {
      body = triggerItems.map((item, idx) => (
        <button key={item.id} {...getOptionProps(item, idx)}>
          {/* The space keeps label and description apart, also in the accessible name. */}
          <span>{item.label}</span>
          {item.description ? (
            <>
              {" "}
              <span>{item.description}</span>
            </>
          ) : null}
        </button>
      ));
    }

    const computedPositionStyle: CSSProperties = {};
    if (caret) {
      (computedPositionStyle as Record<string, string>)["--promptbox-caret-top"] = `${caret.top}px`;
      (computedPositionStyle as Record<string, string>)["--promptbox-caret-left"] =
        `${caret.left}px`;
      (computedPositionStyle as Record<string, string>)["--promptbox-caret-height"] =
        `${caret.height}px`;

      if (shouldFollowCaret) {
        const baseTop = portal ? caret.viewportTop : caret.top;
        computedPositionStyle.position = portal ? "fixed" : "absolute";
        computedPositionStyle.top =
          flipHeight !== null
            ? baseTop - POPOVER_GAP - flipHeight
            : baseTop + caret.height + POPOVER_GAP;
        computedPositionStyle.left = portal ? caret.viewportLeft : caret.left;
      }
    }

    const popoverEl = (
      <div
        ref={setRefs}
        id={ctx.listboxId}
        role="listbox"
        hidden={!isOpen}
        data-open={isOpen ? "true" : "false"}
        data-loading={triggerLoading ? "true" : "false"}
        data-placement={flipHeight !== null ? "top" : "bottom"}
        style={{ ...computedPositionStyle, ...style }}
        {...rest}
      >
        {body}
      </div>
    );

    if (portal && typeof document !== "undefined") {
      const container =
        portal === true ? (ctx.inputRef.current?.ownerDocument.body ?? document.body) : portal;
      return createPortal(popoverEl, container);
    }

    return popoverEl;
  },
);

export interface PromptBoxChipProps extends HTMLAttributes<HTMLSpanElement> {
  token: AtomicToken;
  onRemove?: (tokenId: string) => void;
  onExpand?: (tokenId: string) => void;
}

const PromptBoxChip = forwardRef<HTMLSpanElement, PromptBoxChipProps>(function PromptBoxChip(
  { token, onRemove, onExpand, children, ...rest },
  ref,
) {
  const label = getTokenDisplayText(token);
  return (
    <span ref={ref} data-token-kind={token.kind} {...rest}>
      {children ?? (
        <>
          <span>{label}</span>
          {token.kind === "paste" && onExpand ? (
            <button
              type="button"
              aria-label={`Expand ${token.label}`}
              onClick={() => onExpand(token.id)}
            >
              Expand
            </button>
          ) : null}
          {onRemove ? (
            <button type="button" aria-label={`Remove ${label}`} onClick={() => onRemove(token.id)}>
              ×
            </button>
          ) : null}
        </>
      )}
    </span>
  );
});

export interface PromptBoxAttachmentsRenderProps {
  tokens: AtomicToken[];
  attachments: PromptAttachment[];
  removeToken: (id: string) => void;
  expandPaste: (id: string) => void;
  removeAttachment: (id: string) => void;
}

export interface PromptBoxAttachmentsProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Render non-text inline tokens (`mention`, `command`, `paste`) alongside tray items (default: `true`). */
  showTokens?: boolean;
  children?: ReactNode | ((props: PromptBoxAttachmentsRenderProps) => ReactNode);
}

const PromptBoxAttachments = forwardRef<HTMLDivElement, PromptBoxAttachmentsProps>(
  function PromptBoxAttachments({ showTokens = true, children, ...rest }, ref) {
    const ctx = usePromptBoxContext();
    const [previewIds, setPreviewIds] = useState<Record<string, boolean>>({});
    const atomicTokens = ctx.state.tokens.filter((t): t is AtomicToken => t.kind !== "text");
    const { attachments } = ctx.state;

    const togglePreview = useCallback((id: string) => {
      setPreviewIds((prev) => ({ ...prev, [id]: !prev[id] }));
    }, []);

    if (typeof children === "function") {
      return (
        <div ref={ref} {...rest}>
          {children({
            tokens: atomicTokens,
            attachments,
            removeToken: ctx.removeToken,
            expandPaste: ctx.expandPaste,
            removeAttachment: ctx.removeAttachment,
          })}
        </div>
      );
    }

    const visibleTokens = showTokens ? atomicTokens : [];
    if (visibleTokens.length === 0 && attachments.length === 0 && !children) {
      return null;
    }

    return (
      <div ref={ref} {...rest}>
        {visibleTokens.map((token) => (
          <PromptBoxChip
            key={token.id}
            token={token}
            onRemove={ctx.removeToken}
            onExpand={token.kind === "paste" ? ctx.expandPaste : undefined}
          />
        ))}
        {attachments.map((att) => {
          if (isPasteAttachment(att)) {
            const isPreviewOpen = Boolean(previewIds[att.id]);
            return (
              <span key={att.id} data-token-kind="paste" data-paste-kind={att.pasteKind}>
                <span>{att.label}</span>
                <button
                  type="button"
                  aria-label={`Preview ${att.label}`}
                  aria-expanded={isPreviewOpen}
                  onClick={() => togglePreview(att.id)}
                >
                  {isPreviewOpen ? "Hide" : "Preview"}
                </button>
                <button
                  type="button"
                  aria-label={`Expand ${att.label}`}
                  onClick={() => ctx.expandPaste(att.id)}
                >
                  Expand
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${att.label}`}
                  onClick={() => ctx.removeAttachment(att.id)}
                >
                  ×
                </button>
                {isPreviewOpen ? <pre data-paste-preview="true">{att.content}</pre> : null}
              </span>
            );
          }

          const name = attachmentLabel(att.name);
          const safePreviewUrl = sanitizeUrl(att.previewUrl, {
            allowBlob: true,
            imageOnlyData: true,
            allowRelative: true,
          });
          return (
            <span key={att.id} data-token-kind="attachment">
              {safePreviewUrl ? (
                <img src={safePreviewUrl} alt={name} data-attachment-preview="true" />
              ) : null}
              <span>{name}</span>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => ctx.removeAttachment(att.id)}
              >
                ×
              </button>
            </span>
          );
        })}
        {children}
      </div>
    );
  },
);

export interface PromptBoxTokenPreviewHelpers {
  remove: () => void;
  close: () => void;
  rect: TokenPreviewRect;
}

export interface PromptBoxTokenPreviewProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Custom renderer invoked when an inline token is inspected. */
  renderToken?: (
    token: AtomicToken,
    helpers: { remove: () => void; close: () => void },
  ) => ReactNode;
  /** Render the floating preview card via React portal into `document.body` or a specific container. */
  portal?: boolean | HTMLElement;
  /** Disable minimal default card styles so custom CSS/Tailwind classes control appearance. */
  unstyled?: boolean;
  /** Optional custom children or render function. */
  children?:
    | ReactNode
    | ((token: AtomicToken, helpers: { remove: () => void; close: () => void }) => ReactNode);
}

function getTokenMetadata(token: AtomicToken): Record<string, unknown> | undefined {
  if (token.data && Object.keys(token.data).length > 0) {
    return token.data;
  }
  if ("meta" in token && token.meta && Object.keys(token.meta).length > 0) {
    return token.meta;
  }
  return undefined;
}

export const PromptBoxTokenPreview = forwardRef<HTMLDivElement, PromptBoxTokenPreviewProps>(
  function PromptBoxTokenPreview(
    { renderToken, portal = false, unstyled = false, style, children, ...rest },
    forwardedRef,
  ) {
    const ctx = usePromptBoxContext();
    const previewRef = useRef<HTMLDivElement | null>(null);
    const activePreview = ctx.activePreviewToken;
    const isPortaled = Boolean(portal) && typeof document !== "undefined";
    // Offset-parent-relative position used when the card is NOT portaled.
    const [inlinePos, setInlinePos] = useState<{ top: number; left: number } | null>(null);

    useIsomorphicLayoutEffect(() => {
      const el = previewRef.current;
      if (!activePreview || isPortaled || !el) {
        setInlinePos(null);
        return;
      }
      const { rect } = activePreview;
      const top = (rect.bottom || rect.top + rect.height) + 8;
      const left = Math.max(8, rect.left);
      const doc = el.ownerDocument;
      const view = doc.defaultView;
      const parent = el.offsetParent as HTMLElement | null;
      let next: { top: number; left: number };
      const parentIsRoot =
        !parent ||
        parent === doc.documentElement ||
        (parent === doc.body &&
          (view?.getComputedStyle(doc.body).position ?? "static") === "static");
      if (parentIsRoot) {
        next = { top: top + (view?.scrollY ?? 0), left: left + (view?.scrollX ?? 0) };
      } else {
        const pr = parent.getBoundingClientRect();
        next = {
          top: top - pr.top - parent.clientTop + parent.scrollTop,
          left: left - pr.left - parent.clientLeft + parent.scrollLeft,
        };
      }
      setInlinePos((prev) =>
        prev && prev.top === next.top && prev.left === next.left ? prev : next,
      );
    }, [activePreview, isPortaled]);

    const setRefs = useCallback(
      (node: HTMLDivElement | null) => {
        previewRef.current = node;
        assignRef(forwardedRef, node);
      },
      [forwardedRef],
    );

    useEffect(() => {
      const ownerDoc =
        ctx.inputRef.current?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
      if (!activePreview || !ownerDoc) return;

      const handleKeyDown = (e: globalThis.KeyboardEvent) => {
        if (e.key === "Escape") {
          ctx.dismissTokenPreview();
        }
      };

      const handlePointerDown = (e: globalThis.MouseEvent) => {
        const target = e.target as Node | null;
        if (!target) return;
        if (previewRef.current?.contains(target)) return;
        if (target instanceof Element && target.closest("[data-promptbox-token-id]")) {
          return;
        }
        ctx.dismissTokenPreview();
      };

      ownerDoc.addEventListener("keydown", handleKeyDown);
      ownerDoc.addEventListener("mousedown", handlePointerDown);
      return () => {
        ownerDoc.removeEventListener("keydown", handleKeyDown);
        ownerDoc.removeEventListener("mousedown", handlePointerDown);
      };
    }, [activePreview, ctx]);

    if (!activePreview) {
      return null;
    }

    const { token, rect } = activePreview;
    const helpers = {
      remove: () => {
        ctx.removeToken(token.id);
        ctx.dismissTokenPreview();
      },
      close: () => {
        ctx.dismissTokenPreview();
      },
    };

    const anchorTop = (rect.bottom || rect.top + rect.height) + 8;
    const anchorLeft = Math.max(8, rect.left);

    const defaultCardStyle: CSSProperties = unstyled
      ? {}
      : {
          backgroundColor: "#0f172a",
          color: "#f8fafc",
          border: "1px solid rgba(148, 163, 184, 0.28)",
          borderRadius: "10px",
          padding: "12px",
          boxShadow: "0 16px 40px rgba(0, 0, 0, 0.45)",
          minWidth: "240px",
          maxWidth: "360px",
          fontSize: "12px",
          lineHeight: 1.45,
        };

    const tokenData = getTokenMetadata(token);
    const snippetText =
      tokenData && typeof tokenData.snippet === "string"
        ? tokenData.snippet
        : tokenData && typeof tokenData.preview === "string"
          ? tokenData.preview
          : null;
    const descriptionText =
      tokenData && typeof tokenData.description === "string" ? tokenData.description : null;
    const extraMetaEntries = tokenData
      ? Object.entries(tokenData).filter(
          ([k, v]) => k !== "snippet" && k !== "preview" && k !== "description" && v !== undefined,
        )
      : [];

    let body: ReactNode;
    if (typeof renderToken === "function") {
      body = renderToken(token, helpers);
    } else if (typeof children === "function") {
      body = children(token, helpers);
    } else if (children !== undefined) {
      body = children;
    } else {
      body = (
        <div style={{ display: "grid", gap: "8px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
              <span
                data-token-preview-trigger="true"
                style={
                  unstyled
                    ? undefined
                    : {
                        display: "inline-flex",
                        alignItems: "center",
                        padding: "1px 6px",
                        borderRadius: "999px",
                        fontSize: "11px",
                        fontWeight: 700,
                        backgroundColor: "rgba(96, 165, 250, 0.2)",
                        color: "#93c5fd",
                      }
                }
              >
                {token.kind === "paste" ? token.pasteKind : token.trigger}
              </span>
              <strong
                data-token-preview-label="true"
                style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {token.label}
              </strong>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={helpers.close}
              style={
                unstyled
                  ? undefined
                  : {
                      border: "none",
                      background: "rgba(255, 255, 255, 0.08)",
                      color: "inherit",
                      borderRadius: "6px",
                      padding: "2px 7px",
                      cursor: "pointer",
                      fontSize: "12px",
                    }
              }
            >
              ×
            </button>
          </div>

          {token.kind !== "paste" && token.value !== token.label ? (
            <div
              data-token-preview-value="true"
              style={
                unstyled
                  ? undefined
                  : {
                      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                      fontSize: "11px",
                      color: "#94a3b8",
                      wordBreak: "break-all",
                    }
              }
            >
              {token.value}
            </div>
          ) : null}

          {descriptionText ? (
            <p
              data-token-preview-description="true"
              style={unstyled ? undefined : { margin: 0, color: "#cbd5e1" }}
            >
              {descriptionText}
            </p>
          ) : null}

          {token.kind === "paste" ? (
            <div
              data-token-preview-paste-meta="true"
              style={unstyled ? undefined : { color: "#cbd5e1", fontSize: "11px" }}
            >
              {token.lines} lines · {token.chars} chars
            </div>
          ) : null}

          {extraMetaEntries.length > 0 ? (
            <div
              data-token-preview-meta="true"
              style={unstyled ? undefined : { display: "grid", gap: "3px", fontSize: "11px" }}
            >
              {extraMetaEntries.map(([k, v]) => (
                <div key={k}>
                  <span style={unstyled ? undefined : { color: "#94a3b8" }}>{k}: </span>
                  <code>{safeFormatMetaValue(v)}</code>
                </div>
              ))}
            </div>
          ) : null}

          {token.kind === "paste" || snippetText ? (
            <pre
              data-token-preview-snippet="true"
              style={
                unstyled
                  ? undefined
                  : {
                      margin: 0,
                      padding: "8px",
                      borderRadius: "6px",
                      backgroundColor: "#020617",
                      border: "1px solid rgba(148, 163, 184, 0.2)",
                      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                      fontSize: "11px",
                      color: "#bae6fd",
                      maxHeight: "140px",
                      overflow: "auto",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }
              }
            >
              {token.kind === "paste" ? token.text.slice(0, 400) : snippetText}
            </pre>
          ) : null}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px" }}>
            <button
              type="button"
              data-token-preview-remove="true"
              onClick={helpers.remove}
              style={
                unstyled
                  ? undefined
                  : {
                      border: "1px solid rgba(248, 113, 113, 0.45)",
                      backgroundColor: "rgba(239, 68, 68, 0.16)",
                      color: "#fecaca",
                      borderRadius: "6px",
                      padding: "4px 9px",
                      fontSize: "11px",
                      fontWeight: 600,
                      cursor: "pointer",
                    }
              }
            >
              Remove Token
            </button>
          </div>
        </div>
      );
    }

    const cardEl = (
      <div
        ref={setRefs}
        role="dialog"
        aria-label={`Inspect ${getTokenDisplayText(token)}`}
        data-promptbox-token-preview="true"
        data-token-kind={token.kind}
        data-token-id={token.id}
        style={{
          position: isPortaled ? "fixed" : "absolute",
          top: isPortaled ? anchorTop : (inlinePos?.top ?? anchorTop),
          left: isPortaled ? anchorLeft : (inlinePos?.left ?? anchorLeft),
          zIndex: 50,
          ...defaultCardStyle,
          ...style,
        }}
        {...rest}
      >
        {body}
      </div>
    );

    if (isPortaled) {
      const container =
        portal === true
          ? (ctx.inputRef.current?.ownerDocument.body ?? document.body)
          : (portal as HTMLElement);
      return createPortal(cardEl, container);
    }

    return cardEl;
  },
);

export interface PromptBoxStopButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Hide the button completely (render `null`) when `isStreaming` is `false` (default: `false`). */
  hideWhenIdle?: boolean;
}

/** Accessible stop control invoking `onStop` while `isStreaming` is `true`. */
export const PromptBoxStopButton = forwardRef<HTMLButtonElement, PromptBoxStopButtonProps>(
  function PromptBoxStopButton(
    { hideWhenIdle = false, disabled, onClick, children, "aria-label": ariaLabel, ...rest },
    ref,
  ) {
    const ctx = usePromptBoxContext();
    const isStreaming = ctx.state.isStreaming;
    if (hideWhenIdle && !isStreaming) {
      return null;
    }
    const isDisabled = disabled ?? (!isStreaming || ctx.state.disabled);

    return (
      <button
        ref={ref}
        type="button"
        aria-label={ariaLabel ?? "Stop generating"}
        disabled={isDisabled}
        data-promptbox-stop="true"
        data-streaming={isStreaming ? "true" : "false"}
        onClick={(e) => {
          if (!isDisabled) {
            ctx.stop();
          }
          onClick?.(e);
        }}
        {...rest}
      >
        {children ?? "Stop"}
      </button>
    );
  },
);

export interface PromptBoxSubmitButtonRenderProps {
  /** `"streaming"` while `isStreaming`, `"submitting"` while an async `onSubmit` is pending, else `"ready"`. */
  status: "ready" | "submitting" | "streaming";
  /** Whether a click would submit (mirrors `state.canSubmit`). */
  canSubmit: boolean;
  /** Whether a click would call `onStop` instead of submitting. */
  isStopAction: boolean;
}

export interface PromptBoxSubmitButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /**
   * While `isStreaming` is `true` and an `onStop` handler is configured, turn the
   * button into a stop control (default: `true`), like ChatGPT/Claude send buttons.
   */
  stopWhenStreaming?: boolean;
  /**
   * Move focus back to the prompt `<textarea>` after a click submits or stops
   * (default: `true`), so users can keep typing. Pass `false` to keep focus on the button.
   */
  refocusInput?: boolean;
  children?: ReactNode | ((props: PromptBoxSubmitButtonRenderProps) => ReactNode);
}

/**
 * Accessible send button: submits the prompt, is disabled while nothing can be
 * sent (`state.canSubmit`), and (by default) switches to a stop control while a
 * response is streaming. Exposes `data-status="ready|submitting|streaming"` and
 * `data-action="submit|stop"` for styling.
 */
export const PromptBoxSubmitButton = forwardRef<HTMLButtonElement, PromptBoxSubmitButtonProps>(
  function PromptBoxSubmitButton(
    {
      stopWhenStreaming = true,
      refocusInput = true,
      disabled,
      onClick,
      children,
      "aria-label": ariaLabel,
      ...rest
    },
    ref,
  ) {
    const ctx = usePromptBoxContext();
    const { isStreaming, isSubmitting, canSubmit } = ctx.state;
    const status: PromptBoxSubmitButtonRenderProps["status"] = isStreaming
      ? "streaming"
      : isSubmitting
        ? "submitting"
        : "ready";
    const isStopAction = stopWhenStreaming && ctx.state.canStop;
    const isDisabled = disabled ?? (isStopAction ? ctx.state.disabled : !canSubmit);

    return (
      <button
        ref={ref}
        type="button"
        aria-label={ariaLabel ?? (isStopAction ? "Stop generating" : "Send message")}
        disabled={isDisabled}
        data-promptbox-submit="true"
        data-status={status}
        data-action={isStopAction ? "stop" : "submit"}
        onClick={(e) => {
          onClick?.(e);
          if (e.defaultPrevented || isDisabled) return;
          if (isStopAction) {
            ctx.stop();
          } else {
            ctx.submit();
          }
          if (refocusInput) ctx.focus();
        }}
        {...rest}
      >
        {typeof children === "function"
          ? children({ status, canSubmit, isStopAction })
          : (children ?? (isStopAction ? "Stop" : "Send"))}
      </button>
    );
  },
);

export interface PromptBoxAttachButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accepted file types for the picker (default: the composer's `accept` option). */
  accept?: string;
  /** Allow selecting several files (default: `true`, or `false` when `maxFiles === 1`). */
  multiple?: boolean;
  /** Extra props for the hidden `<input type="file">` (e.g. `capture`). */
  inputProps?: Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "type" | "accept" | "multiple" | "onChange"
  >;
}

/**
 * Button that opens the native file picker and adds the chosen files through
 * `addFiles()` (validated against `accept`, `maxFileSize`, `maxFiles`). Renders a
 * hidden (`display: none`) `<input type="file">` next to the button.
 */
export const PromptBoxAttachButton = forwardRef<HTMLButtonElement, PromptBoxAttachButtonProps>(
  function PromptBoxAttachButton(
    { accept, multiple, inputProps, disabled, onClick, children, "aria-label": ariaLabel, ...rest },
    ref,
  ) {
    const ctx = usePromptBoxContext();
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    // Render-time options: `engine.getOptions()` is only synced after render.
    const options = ctx.options;
    const optionAccept = Array.isArray(options.accept) ? options.accept.join(",") : options.accept;
    const resolvedAccept = accept ?? optionAccept;
    const resolvedMultiple = multiple ?? options.maxFiles !== 1;
    const isDisabled = disabled ?? (ctx.state.disabled || ctx.state.readOnly);

    return (
      <>
        <button
          ref={ref}
          type="button"
          aria-label={ariaLabel ?? "Attach files"}
          disabled={isDisabled}
          data-promptbox-attach="true"
          onClick={(e) => {
            onClick?.(e);
            if (e.defaultPrevented || isDisabled) return;
            fileInputRef.current?.click();
          }}
          {...rest}
        >
          {children ?? "Attach"}
        </button>
        <input
          tabIndex={-1}
          aria-hidden="true"
          {...inputProps}
          ref={fileInputRef}
          type="file"
          accept={resolvedAccept || undefined}
          multiple={resolvedMultiple}
          disabled={isDisabled}
          data-promptbox-file-input="true"
          style={{ display: "none", ...inputProps?.style }}
          onChange={(e) => {
            const input = e.currentTarget;
            ctx.addFiles(input.files ? Array.from(input.files) : []);
            // Allow re-selecting the same file later.
            input.value = "";
            ctx.focus();
          }}
        />
      </>
    );
  },
);

export interface PromptBoxVoiceButtonRenderProps {
  isListening: boolean;
  isSupported: boolean;
  state: DictationState;
  interimTranscript: string;
  error: DictationError | null;
  start: () => boolean;
  stop: () => void;
  abort: () => void;
  toggle: () => void;
}

export interface PromptBoxVoiceButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Optional custom `DictationAdapter` (defaults to Web Speech API). */
  adapter?: DictationAdapter;
  /** BCP-47 language tag for the default Web Speech adapter (e.g. `"en-US"`). */
  lang?: string;
  /** Keep recognizing across pauses until stopped (default: `true`). */
  continuous?: boolean;
  /** Emit interim transcripts while speaking (default: `true`). */
  interimResults?: boolean;
  /** Insert a separating leading space before appended transcripts (default: `true`). */
  insertLeadingSpace?: boolean;
  /** Fired with live interim transcript text (without mutating editor tokens). */
  onInterimTranscript?: (transcript: string) => void;
  /** Fired after a finalized transcript segment is inserted at the caret. */
  onTranscript?: (transcript: string) => void;
  /** Fired when dictation reports an error. */
  onDictationError?: (error: DictationError) => void;
  children?: ReactNode | ((props: PromptBoxVoiceButtonRenderProps) => ReactNode);
}

/** Accessible zero-dependency voice dictation toggle button. */
export const PromptBoxVoiceButton = forwardRef<HTMLButtonElement, PromptBoxVoiceButtonProps>(
  function PromptBoxVoiceButton(
    {
      adapter: externalAdapter,
      lang,
      continuous = true,
      interimResults = true,
      insertLeadingSpace = true,
      onInterimTranscript,
      onTranscript,
      onDictationError,
      disabled,
      onClick,
      children,
      "aria-label": ariaLabel,
      ...rest
    },
    ref,
  ) {
    const ctx = usePromptBoxContext();
    const [dictationState, setDictationState] = useState<DictationState>("idle");
    const [interimTranscript, setInterimTranscript] = useState("");
    const [error, setError] = useState<DictationError | null>(null);

    const webSpeechSupported = useSyncExternalStore(
      EMPTY_SUBSCRIBE,
      getClientWebSpeechSupported,
      getServerDictationSupported,
    );

    const defaultAdapterRef = useRef<DictationAdapter | null>(null);
    const adapterConfigRef = useRef({ lang, continuous, interimResults });

    const getActiveAdapter = useCallback((): DictationAdapter => {
      if (externalAdapter) return externalAdapter;
      const prevCfg = adapterConfigRef.current;
      if (
        !defaultAdapterRef.current ||
        prevCfg.lang !== lang ||
        prevCfg.continuous !== continuous ||
        prevCfg.interimResults !== interimResults
      ) {
        defaultAdapterRef.current?.abort();
        adapterConfigRef.current = { lang, continuous, interimResults };
        defaultAdapterRef.current = createWebSpeechDictation({
          lang,
          continuous,
          interimResults,
        });
      }
      return defaultAdapterRef.current;
    }, [externalAdapter, lang, continuous, interimResults]);

    const mountedRef = useRef(true);
    const ctxRef = useRef(ctx);
    const insertLeadingSpaceRef = useRef(insertLeadingSpace);
    const onInterimRef = useRef(onInterimTranscript);
    const onTranscriptRef = useRef(onTranscript);
    const onErrorRef = useRef(onDictationError);
    useIsomorphicLayoutEffect(() => {
      ctxRef.current = ctx;
      insertLeadingSpaceRef.current = insertLeadingSpace;
      onInterimRef.current = onInterimTranscript;
      onTranscriptRef.current = onTranscript;
      onErrorRef.current = onDictationError;
    });

    const activeAdapterRef = useRef<DictationAdapter | null>(null);

    const stop = useCallback(() => {
      const target = activeAdapterRef.current ?? externalAdapter ?? defaultAdapterRef.current;
      target?.stop();
    }, [externalAdapter]);

    const abort = useCallback(() => {
      const target = activeAdapterRef.current ?? externalAdapter ?? defaultAdapterRef.current;
      activeAdapterRef.current = null;
      target?.abort();
      if (mountedRef.current) {
        setInterimTranscript("");
        setDictationState("idle");
      }
    }, [externalAdapter]);

    const start = useCallback((): boolean => {
      const currentCtx = ctxRef.current;
      if (currentCtx.state.disabled || currentCtx.state.readOnly || currentCtx.state.isStreaming) {
        return false;
      }
      const adapter = getActiveAdapter();
      if (!adapter.isSupported) {
        return false;
      }
      setError(null);
      activeAdapterRef.current = adapter;
      const started = adapter.start({
        onStateChange: (next) => {
          if (!mountedRef.current) return;
          setDictationState(next);
          if (next === "idle") {
            setInterimTranscript("");
            activeAdapterRef.current = null;
          }
        },
        onInterim: (text) => {
          if (!mountedRef.current) return;
          setInterimTranscript(text);
          onInterimRef.current?.(text);
        },
        onFinal: (rawText) => {
          if (!mountedRef.current) return;
          const normalized = rawText.trim();
          if (!normalized) return;
          const latestCtx = ctxRef.current;
          const snap = latestCtx.engine.getSnapshot();
          if (snap.disabled || snap.readOnly) return;
          const before = snap.displayText.slice(0, snap.cursorOffset);
          const needsSpace =
            insertLeadingSpaceRef.current && before.length > 0 && !/\s$/.test(before);
          const chunk = needsSpace ? ` ${normalized}` : normalized;
          latestCtx.engine.insertText(chunk);
          setInterimTranscript("");
          onInterimRef.current?.("");
          onTranscriptRef.current?.(normalized);
        },
        onError: (err) => {
          if (!mountedRef.current) return;
          setError(err);
          setInterimTranscript("");
          onErrorRef.current?.(err);
        },
      });
      if (!started) {
        activeAdapterRef.current = null;
      }
      return started;
    }, [getActiveAdapter]);

    const isListening = dictationState === "listening";
    const isSupported = externalAdapter ? externalAdapter.isSupported : webSpeechSupported;
    const isDisabled =
      disabled ??
      (!isSupported || ctx.state.disabled || ctx.state.readOnly || ctx.state.isStreaming);

    const toggle = useCallback(() => {
      if (isListening) {
        stop();
      } else {
        start();
      }
    }, [isListening, start, stop]);

    // Abort active session if composer becomes disabled, readOnly, or streaming.
    useEffect(() => {
      if (
        (ctx.state.disabled || ctx.state.readOnly || ctx.state.isStreaming) &&
        dictationState === "listening"
      ) {
        abort();
      }
    }, [ctx.state.disabled, ctx.state.readOnly, ctx.state.isStreaming, dictationState, abort]);

    // Clean up active dictation session and listeners on unmount or adapter swap.
    // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup must also run when the adapter is swapped.
    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        activeAdapterRef.current?.abort();
        activeAdapterRef.current = null;
        defaultAdapterRef.current?.abort();
      };
    }, [externalAdapter]);

    const resolvedLabel =
      ariaLabel ?? (isListening ? "Stop voice dictation" : "Start voice dictation");

    const body =
      typeof children === "function"
        ? children({
            isListening,
            isSupported,
            state: dictationState,
            interimTranscript,
            error,
            start,
            stop,
            abort,
            toggle,
          })
        : (children ?? (isListening ? "Stop dictation" : "Voice"));

    return (
      <button
        ref={ref}
        type="button"
        aria-label={resolvedLabel}
        aria-pressed={isListening}
        disabled={isDisabled}
        data-promptbox-voice="true"
        data-state={dictationState}
        data-listening={isListening ? "true" : "false"}
        data-supported={isSupported ? "true" : "false"}
        data-interim={interimTranscript || undefined}
        onClick={(e) => {
          if (!isDisabled) {
            toggle();
          }
          onClick?.(e);
        }}
        {...rest}
      >
        {body}
      </button>
    );
  },
);

/** Headless compound AI prompt composer components. */
export const PromptBox = Object.assign(PromptBoxRoot, {
  Input: PromptBoxInput,
  HighlightOverlay: PromptBoxHighlightOverlay,
  Trigger: PromptBoxTrigger,
  Popover: PromptBoxPopover,
  Attachments: PromptBoxAttachments,
  Chip: PromptBoxChip,
  TokenPreview: PromptBoxTokenPreview,
  StopButton: PromptBoxStopButton,
  SubmitButton: PromptBoxSubmitButton,
  AttachButton: PromptBoxAttachButton,
  VoiceButton: PromptBoxVoiceButton,
});
