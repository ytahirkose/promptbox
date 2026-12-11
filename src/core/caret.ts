import type { CaretCoordinates } from "../types.js";

const MIRROR_STYLE_PROPERTIES = [
  "direction",
  "boxSizing",
  "width",
  "height",
  "overflowX",
  "overflowY",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "borderStyle",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "fontStyle",
  "fontVariant",
  "fontWeight",
  "fontStretch",
  "fontSize",
  "fontSizeAdjust",
  "lineHeight",
  "fontFamily",
  "textAlign",
  "textTransform",
  "textIndent",
  "textDecoration",
  "letterSpacing",
  "wordSpacing",
  "tabSize",
] as const;

/**
 * Measure pixel coordinates of a caret `offset` inside an `HTMLTextAreaElement`
 * using a temporary off-screen mirror `<div>`. Safe in SSR environments.
 */
export function getCaretCoordinates(
  textarea: HTMLTextAreaElement | null | undefined,
  offset: number,
): CaretCoordinates {
  const doc = textarea?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  const view = doc?.defaultView ?? (typeof window !== "undefined" ? window : null);
  if (!textarea || !doc || !view || !doc.body) {
    return {
      top: 0,
      left: 0,
      height: 20,
      viewportTop: 0,
      viewportLeft: 0,
    };
  }

  const value = textarea.value ?? "";
  const clampedOffset = Math.max(0, Math.min(offset, value.length));
  const computed = view.getComputedStyle(textarea);
  const mirror = doc.createElement("div");

  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.top = "0px";
  mirror.style.left = "-9999px";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.wordWrap = "break-word";
  mirror.style.overflowWrap = "break-word";

  for (const prop of MIRROR_STYLE_PROPERTIES) {
    const val = computed[prop];
    if (val) {
      mirror.style[prop] = val;
    }
  }

  if (computed.width === "auto" || !computed.width) {
    mirror.style.width = `${textarea.clientWidth || 300}px`;
  }

  mirror.textContent = value.slice(0, clampedOffset);

  const marker = doc.createElement("span");
  marker.textContent = value.slice(clampedOffset, clampedOffset + 1) || "\u200b";
  mirror.appendChild(marker);

  let top = 0;
  let left = 0;
  const fontSize = parseFloat(computed.fontSize) || 16;
  const lineHeight = parseFloat(computed.lineHeight) || Math.round(fontSize * 1.4);

  doc.body.appendChild(mirror);
  try {
    const borderTop = parseFloat(computed.borderTopWidth) || 0;
    const borderLeft = parseFloat(computed.borderLeftWidth) || 0;
    top = marker.offsetTop + borderTop - (textarea.scrollTop || 0);
    left = marker.offsetLeft + borderLeft - (textarea.scrollLeft || 0);
  } finally {
    mirror.remove();
  }

  const rect =
    typeof textarea.getBoundingClientRect === "function"
      ? textarea.getBoundingClientRect()
      : { top: 0, left: 0 };

  return {
    top,
    left,
    height: lineHeight,
    viewportTop: rect.top + top,
    viewportLeft: rect.left + left,
  };
}
