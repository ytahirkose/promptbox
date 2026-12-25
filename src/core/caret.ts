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
  "whiteSpace",
  "wordBreak",
] as const;

/**
 * Border-box width that wraps text like `textarea` does: a scrollbar takes its width from the text
 * (Windows, Linux), and the computed `width` depends on `box-sizing`. `null` without layout.
 * @internal
 */
export function getMirrorWidth(
  textarea: HTMLTextAreaElement,
  computed: CSSStyleDeclaration,
): number | null {
  if (!(textarea.clientWidth > 0)) return null;
  const px = (value: string) => parseFloat(value) || 0;
  const borders = px(computed.borderLeftWidth) + px(computed.borderRightWidth);
  // `clientWidth` is rounded: use it only when there is a scrollbar to subtract.
  const hasScrollbar = textarea.offsetWidth - textarea.clientWidth - borders >= 1;
  const width = px(computed.width);
  if (hasScrollbar || !width) return textarea.clientWidth + borders;
  return computed.boxSizing === "border-box"
    ? width
    : width + borders + px(computed.paddingLeft) + px(computed.paddingRight);
}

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

  // `wrap="off"` is not reflected in the computed `white-space` everywhere.
  if (textarea.getAttribute("wrap")?.toLowerCase() === "off") {
    mirror.style.whiteSpace = "pre";
  }

  const mirrorWidth = getMirrorWidth(textarea, computed);
  if (mirrorWidth !== null) {
    mirror.style.boxSizing = "border-box";
    mirror.style.width = `${mirrorWidth}px`;
    // The width already leaves room for the scrollbar.
    mirror.style.overflow = "hidden";
  } else if (computed.width === "auto" || !computed.width) {
    mirror.style.width = "300px";
  }

  mirror.textContent = value.slice(0, clampedOffset);

  const marker = doc.createElement("span");
  const markerLength = (value.codePointAt(clampedOffset) ?? 0) > 0xffff ? 2 : 1;
  marker.textContent = value.slice(clampedOffset, clampedOffset + markerLength) || "\u200b";
  mirror.appendChild(marker);
  // Render the rest of the current word too, so it wraps in the mirror like in the textarea.
  // With the space after it: `white-space: break-spaces` moves a word whose space does not fit.
  const markerEnd = clampedOffset + markerLength;
  const wordRest = /^\S*[ \t]?/.exec(value.slice(markerEnd, markerEnd + 1024))?.[0];
  if (wordRest && /\S/.test(marker.textContent)) {
    mirror.appendChild(doc.createTextNode(wordRest));
  }

  let top = 0;
  let left = 0;
  const fontSize = parseFloat(computed.fontSize) || 16;
  const lineHeight = parseFloat(computed.lineHeight) || Math.round(fontSize * 1.4);

  doc.body.appendChild(mirror);
  try {
    const borderTop = parseFloat(computed.borderTopWidth) || 0;
    // `clientLeft` also counts the scrollbar that right-to-left text has on the left.
    const borderLeft = Math.max(
      parseFloat(computed.borderLeftWidth) || 0,
      textarea.clientLeft || 0,
    );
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
