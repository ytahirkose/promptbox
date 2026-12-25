import type {
  ButtonHTMLAttributes,
  CSSProperties,
  ForwardRefExoticComponent,
  HTMLAttributes,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  RefAttributes,
} from "react";
import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CaretCoordinates, TriggerItem } from "../../types.js";
import { usePromptBoxContext } from "../context.js";
import { assignRef, startedInside, useIsomorphicLayoutEffect } from "../utils.js";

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

export const PromptBoxPopover: ForwardRefExoticComponent<
  PromptBoxPopoverProps & RefAttributes<HTMLDivElement>
> = forwardRef<HTMLDivElement, PromptBoxPopoverProps>(function PromptBoxPopover(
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
      const own = [popoverRef.current, ctx.inputRef.current];
      if (startedInside(e, own, '[data-promptbox-trigger="true"]')) return;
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
    (computedPositionStyle as Record<string, string>)["--promptbox-caret-left"] = `${caret.left}px`;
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

  // A listbox must have options: "Loading..." and "No matches" are a status message.
  const roleProps =
    isOpen && triggerItems.length === 0
      ? { role: "status" }
      : { role: "listbox", "aria-label": "Suggestions" };

  const popoverEl = (
    <div
      ref={setRefs}
      id={ctx.listboxId}
      {...roleProps}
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
});
