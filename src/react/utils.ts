import type { Ref } from "react";
import { useEffect, useLayoutEffect } from "react";

/** `useLayoutEffect` without React's warning during server rendering. */
export const useIsomorphicLayoutEffect: typeof useLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as { current: T | null }).current = value;
  }
}

/** Whether `el` has the focus, also inside a shadow root (where `document.activeElement` is the host). */
export function hasFocus(el: Element): boolean {
  const root = el.getRootNode() as Partial<DocumentOrShadowRoot>;
  return (root.activeElement ?? el.ownerDocument.activeElement) === el;
}

/**
 * Whether an event started inside one of `elements` or an element matching `selector`. Goes by the
 * composed path: for a listener on the document, `event.target` in a shadow root is the host.
 */
export function startedInside(
  event: Event,
  elements: readonly (Element | null)[],
  selector: string,
): boolean {
  return event.composedPath().some((node) => {
    const el = node as Partial<Element>;
    return elements.includes(node as Element) || Boolean(el.matches?.(selector));
  });
}
