import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  HTMLAttributes,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  Ref,
  RefObject,
  TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { isPasteAttachment } from "../core/paste.js";
import { getTokenDisplayText, getTokenSpans } from "../core/tokens.js";
import type {
  AtomicToken,
  CaretCoordinates,
  PromptAttachment,
  TokenPreviewRect,
  TriggerItem,
} from "../types.js";
import { usePromptBox } from "./usePromptBox.js";
import type { UsePromptBoxOptions, UsePromptBoxReturn } from "./usePromptBox.js";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const PromptBoxContext = createContext<UsePromptBoxReturn | null>(null);

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as { current: T | null }).current = value;
  }
}

/** Access the nearest `<PromptBox>` context value. */
export function usePromptBoxContext(): UsePromptBoxReturn {
  const ctx = useContext(PromptBoxContext);
  if (!ctx) {
    throw new Error(
      "PromptBox compound components must be rendered inside <PromptBox>.",
    );
  }
  return ctx;
}

export interface PromptBoxProps
  extends UsePromptBoxOptions,
    Omit<
      HTMLAttributes<HTMLDivElement>,
      "children" | "onChange" | "onSubmit" | "defaultValue"
    > {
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
      initialHistory,
      allowEmptySubmit,
      submitOnEnter,
      clearOnSubmit,
      allowConcurrentSubmit,
      disabled,
      readOnly,
      maxFiles,
      maxFileSize,
      accept,
      onSubmit,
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
      initialHistory,
      allowEmptySubmit,
      submitOnEnter,
      clearOnSubmit,
      allowConcurrentSubmit,
      disabled,
      readOnly,
      maxFiles,
      maxFileSize,
      accept,
      onSubmit,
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

export interface PromptBoxInputProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Automatically grow/shrink height between `minRows` and `maxRows` (default: `true`). */
  autoResize?: boolean;
  /** Minimum visible rows when `autoResize` is enabled (default: `rows ?? 1`). */
  minRows?: number;
  /** Maximum visible rows before vertical scrolling begins (default: `8`). */
  maxRows?: number;
}

const PromptBoxInput = forwardRef<HTMLTextAreaElement, PromptBoxInputProps>(
  function PromptBoxInput(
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
      const paddingY =
        (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const borderY =
        cs.boxSizing === "border-box"
          ? (parseFloat(cs.borderTopWidth) || 0) +
            (parseFloat(cs.borderBottomWidth) || 0)
          : 0;

      const minHeight = effectiveMinRows * lineHeight + paddingY + borderY;
      const maxHeight = effectiveMaxRows * lineHeight + paddingY + borderY;

      el.style.height = "auto";
      const rawScroll = el.scrollHeight;
      const contentHeight = rawScroll > 0 ? rawScroll + borderY : minHeight;
      const clamped = Math.min(Math.max(contentHeight, minHeight), maxHeight);
      el.style.height = `${Math.ceil(clamped)}px`;
      el.style.overflowY = contentHeight > maxHeight ? "auto" : "hidden";
    }, [
      autoResize,
      ctx.inputRef,
      ctx.state.displayText,
      effectiveMaxRows,
      effectiveMinRows,
    ]);

    const inputProps = ctx.getInputProps({
      rows: effectiveMinRows,
      ...rest,
      ref: ref as RefObject<HTMLTextAreaElement | null>,
    });

    return (
      <textarea
        data-empty={ctx.state.isEmpty ? "true" : "false"}
        {...inputProps}
      />
    );
  },
);

export interface PromptBoxHighlightOverlayProps
  extends HTMLAttributes<HTMLDivElement> {
  /** Class name (or resolver) applied to inline `mention`, `command`, or `paste` highlight chips. */
  tokenClassName?: string | ((token: AtomicToken) => string);
  /** Disable minimal default pill background colors so custom CSS/Tailwind styles apply cleanly. */
  unstyled?: boolean;
  /** Callback fired when a rendered inline token `<span>` chip is clicked. */
  onTokenClick?: (
    token: AtomicToken,
    event: ReactMouseEvent<HTMLElement>,
  ) => void;
  /** Callback fired when hovering or leaving a rendered inline token `<span>` chip. */
  onTokenHover?: (
    token: AtomicToken | null,
    event?: ReactMouseEvent<HTMLElement>,
  ) => void;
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

const PromptBoxHighlightOverlay = forwardRef<
  HTMLDivElement,
  PromptBoxHighlightOverlayProps
>(function PromptBoxHighlightOverlay(
  {
    tokenClassName,
    unstyled = false,
    onTokenClick,
    onTokenHover,
    style,
    ...rest
  },
  forwardedRef,
) {
  const ctx = usePromptBoxContext();
  const overlayRef = useRef<HTMLDivElement | null>(null);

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

    const cs = (textarea.ownerDocument.defaultView ?? window).getComputedStyle(
      textarea,
    );
    for (const prop of SYNCED_MIRROR_STYLES) {
      const value = cs[prop];
      if (value) {
        overlay.style[prop] = value;
      }
    }
    if (textarea.clientWidth > 0) {
      const borderX =
        cs.boxSizing === "border-box"
          ? (parseFloat(cs.borderLeftWidth) || 0) +
            (parseFloat(cs.borderRightWidth) || 0)
          : 0;
      overlay.style.width = `${textarea.clientWidth + borderX}px`;
    }
    if (textarea.clientHeight > 0) {
      const borderY =
        cs.boxSizing === "border-box"
          ? (parseFloat(cs.borderTopWidth) || 0) +
            (parseFloat(cs.borderBottomWidth) || 0)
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
          typeof tokenClassName === "function"
            ? tokenClassName(token)
            : tokenClassName;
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
              pointerEvents: "auto",
              cursor: "pointer",
            }}
            onClick={(e) => {
              e.stopPropagation();
              onTokenClick?.(token, e);
              ctx.onTokenClick(token, e);
              if (!e.defaultPrevented) {
                const rect = e.currentTarget.getBoundingClientRect();
                ctx.inspectToken(token, {
                  top: rect.top,
                  left: rect.left,
                  bottom: rect.bottom,
                  right: rect.right,
                  width: rect.width,
                  height: rect.height,
                });
              }
            }}
            onMouseEnter={(e) => {
              onTokenHover?.(token, e);
              ctx.onTokenHover(token, e);
            }}
            onMouseLeave={(e) => {
              onTokenHover?.(null, e);
              ctx.onTokenHover(null, e);
            }}
            onBlur={() => {
              onTokenHover?.(null);
              ctx.onTokenHover(null);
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

export interface PromptBoxTriggerProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Trigger character inserted when clicked (default: `"@"`). */
  char?: string;
}

const PromptBoxTrigger = forwardRef<HTMLButtonElement, PromptBoxTriggerProps>(
  function PromptBoxTrigger(
    { char = "@", onClick, disabled, children, ...rest },
    ref,
  ) {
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

export interface PromptBoxPopoverProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Keep the popover mounted in the DOM even when closed. */
  keepMounted?: boolean;
  /** Content shown when no items match and not loading. */
  emptyContent?: ReactNode;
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
      portal = false,
      followCaret,
      style,
      children,
      ...rest
    },
    forwardedRef,
  ) {
    const ctx = usePromptBoxContext();
    const { activeTrigger, triggerItems, activeItemIndex, triggerLoading } =
      ctx.state;
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const [caret, setCaret] = useState<CaretCoordinates | null>(null);

    const setRefs = useCallback(
      (node: HTMLDivElement | null) => {
        popoverRef.current = node;
        assignRef(forwardedRef, node);
      },
      [forwardedRef],
    );

    const isOpen = Boolean(activeTrigger);

    // Measure caret position whenever trigger opens or query updates
    useIsomorphicLayoutEffect(() => {
      if (!isOpen) {
        setCaret(null);
        return;
      }
      setCaret(ctx.getCaretCoordinates(activeTrigger?.startOffset));
    }, [
      isOpen,
      activeTrigger?.startOffset,
      activeTrigger?.query,
      ctx.state.displayText,
      ctx.getCaretCoordinates,
    ]);

    // Dismiss on outside click
    useEffect(() => {
      if (!isOpen || typeof document === "undefined") return;
      const handleOutsidePointer = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (!target) return;
        if (popoverRef.current?.contains(target)) return;
        if (ctx.inputRef.current?.contains(target)) return;
        if (
          target instanceof Element &&
          target.closest('[data-promptbox-trigger="true"]')
        ) {
          return;
        }
        ctx.engine.dismissTrigger();
      };
      document.addEventListener("mousedown", handleOutsidePointer);
      return () => {
        document.removeEventListener("mousedown", handleOutsidePointer);
      };
    }, [isOpen, ctx.engine, ctx.inputRef]);

    // Ensure keyboard-selected option stays scrolled into view
    useEffect(() => {
      if (!isOpen || triggerItems.length === 0) return;
      const container = popoverRef.current;
      const activeId = ctx.getOptionId(activeItemIndex);
      const optionEl =
        container?.querySelector<HTMLElement>(`[id="${activeId}"]`) ??
        (typeof document !== "undefined"
          ? document.getElementById(activeId)
          : null);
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
      body = <div data-loading="true">Loading...</div>;
    } else if (triggerItems.length === 0) {
      body = emptyContent;
    } else {
      body = triggerItems.map((item, idx) => (
        <button key={item.id} {...getOptionProps(item, idx)}>
          <span>{item.label}</span>
          {item.description ? <span>{item.description}</span> : null}
        </button>
      ));
    }

    const shouldFollowCaret = followCaret ?? Boolean(portal);
    const computedPositionStyle: CSSProperties = {};
    if (caret) {
      (computedPositionStyle as Record<string, string>)["--promptbox-caret-top"] =
        `${caret.top}px`;
      (computedPositionStyle as Record<string, string>)["--promptbox-caret-left"] =
        `${caret.left}px`;
      (computedPositionStyle as Record<string, string>)[
        "--promptbox-caret-height"
      ] = `${caret.height}px`;

      if (shouldFollowCaret) {
        if (portal) {
          computedPositionStyle.position = "fixed";
          computedPositionStyle.top = caret.viewportTop + caret.height + 4;
          computedPositionStyle.left = caret.viewportLeft;
        } else {
          computedPositionStyle.position = "absolute";
          computedPositionStyle.top = caret.top + caret.height + 4;
          computedPositionStyle.left = caret.left;
        }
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
        style={{ ...computedPositionStyle, ...style }}
        {...rest}
      >
        {body}
      </div>
    );

    if (portal && typeof document !== "undefined") {
      const container = portal === true ? document.body : portal;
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

const PromptBoxChip = forwardRef<HTMLSpanElement, PromptBoxChipProps>(
  function PromptBoxChip(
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
              <button
                type="button"
                aria-label={`Remove ${label}`}
                onClick={() => onRemove(token.id)}
              >
                ×
              </button>
            ) : null}
          </>
        )}
      </span>
    );
  },
);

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
  children?:
    | ReactNode
    | ((props: PromptBoxAttachmentsRenderProps) => ReactNode);
}

const PromptBoxAttachments = forwardRef<
  HTMLDivElement,
  PromptBoxAttachmentsProps
>(function PromptBoxAttachments({ showTokens = true, children, ...rest }, ref) {
  const ctx = usePromptBoxContext();
  const [previewIds, setPreviewIds] = useState<Record<string, boolean>>({});
  const atomicTokens = ctx.state.tokens.filter(
    (t): t is AtomicToken => t.kind !== "text",
  );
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
            <span
              key={att.id}
              data-token-kind="paste"
              data-paste-kind={att.pasteKind}
            >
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
              {isPreviewOpen ? (
                <pre data-paste-preview="true">{att.content}</pre>
              ) : null}
            </span>
          );
        }

        return (
          <span key={att.id} data-token-kind="attachment">
            {att.previewUrl ? (
              <img
                src={att.previewUrl}
                alt={att.name}
                data-attachment-preview="true"
              />
            ) : null}
            <span>{att.name}</span>
            <button
              type="button"
              aria-label={`Remove ${att.name}`}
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
});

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
    | ((
        token: AtomicToken,
        helpers: { remove: () => void; close: () => void },
      ) => ReactNode);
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

export const PromptBoxTokenPreview = forwardRef<
  HTMLDivElement,
  PromptBoxTokenPreviewProps
>(function PromptBoxTokenPreview(
  { renderToken, portal = false, unstyled = false, style, children, ...rest },
  forwardedRef,
) {
  const ctx = usePromptBoxContext();
  const previewRef = useRef<HTMLDivElement | null>(null);
  const activePreview = ctx.activePreviewToken;

  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      previewRef.current = node;
      assignRef(forwardedRef, node);
    },
    [forwardedRef],
  );

  useEffect(() => {
    if (!activePreview || typeof document === "undefined") return;

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        ctx.dismissTokenPreview();
      }
    };

    const handlePointerDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (previewRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest("[data-promptbox-token-id]")
      ) {
        return;
      }
      ctx.dismissTokenPreview();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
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
    tokenData && typeof tokenData.description === "string"
      ? tokenData.description
      : null;
  const extraMetaEntries = tokenData
    ? Object.entries(tokenData).filter(
        ([k, v]) =>
          k !== "snippet" &&
          k !== "preview" &&
          k !== "description" &&
          v !== undefined,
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
          <div data-token-preview-paste-meta="true" style={unstyled ? undefined : { color: "#cbd5e1", fontSize: "11px" }}>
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
                <code>{typeof v === "string" ? v : JSON.stringify(v)}</code>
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
        position: "fixed",
        top: anchorTop,
        left: anchorLeft,
        zIndex: 50,
        ...defaultCardStyle,
        ...style,
      }}
      {...rest}
    >
      {body}
    </div>
  );

  if (portal && typeof document !== "undefined") {
    const container = portal === true ? document.body : portal;
    return createPortal(cardEl, container);
  }

  return cardEl;
});

/** Headless compound AI prompt composer components. */
export const PromptBox = Object.assign(PromptBoxRoot, {
  Input: PromptBoxInput,
  HighlightOverlay: PromptBoxHighlightOverlay,
  Trigger: PromptBoxTrigger,
  Popover: PromptBoxPopover,
  Attachments: PromptBoxAttachments,
  Chip: PromptBoxChip,
  TokenPreview: PromptBoxTokenPreview,
});
