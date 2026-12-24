import type {
  CSSProperties,
  ForwardRefExoticComponent,
  HTMLAttributes,
  ReactNode,
  RefAttributes,
} from "react";
import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getTokenDisplayText } from "../../core/tokens.js";
import type { AtomicToken, TokenPreviewRect } from "../../types.js";
import { usePromptBoxContext } from "../context.js";
import { assignRef, useIsomorphicLayoutEffect } from "../utils.js";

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

function safeFormatMetaValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export const PromptBoxTokenPreview: ForwardRefExoticComponent<
  PromptBoxTokenPreviewProps & RefAttributes<HTMLDivElement>
> = forwardRef<HTMLDivElement, PromptBoxTokenPreviewProps>(function PromptBoxTokenPreview(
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
      (parent === doc.body && (view?.getComputedStyle(doc.body).position ?? "static") === "static");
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
});
