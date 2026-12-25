import type { TokenPreviewRect } from "../types.js";

/** Plain copy of the fields that positioning needs (a `DOMRect` has no own properties). */
export function copyRect(rect: TokenPreviewRect): TokenPreviewRect {
  return {
    top: rect.top,
    left: rect.left,
    bottom: rect.bottom,
    right: rect.right,
    width: rect.width,
    height: rect.height,
  };
}

/** Viewport rectangle of a chip rendered by `HighlightOverlay`, if there is one. */
export function findTokenRect(
  input: HTMLTextAreaElement | null,
  tokenId: string,
): DOMRect | undefined {
  // The shadow root when the composer is rendered in one.
  const root =
    (input?.getRootNode() as ParentNode | undefined) ??
    (typeof document !== "undefined" ? document : null);
  if (!root) return undefined;
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return root
      .querySelector(`[data-promptbox-token-id="${CSS.escape(tokenId)}"]`)
      ?.getBoundingClientRect();
  }
  return Array.from(root.querySelectorAll("[data-promptbox-token-id]"))
    .find((el) => el.getAttribute("data-promptbox-token-id") === tokenId)
    ?.getBoundingClientRect();
}
