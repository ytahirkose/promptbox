import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPromptEngine, getCaretCoordinates, type PromptEngine } from "../index.js";
import { PromptBox } from "../react/index.js";

// What only a real browser can answer: line wrapping, scrollbars, chip positions, native
// clipboard and drag data, and elements of another document.

const FIELD = { font: "16px/20px monospace", padding: 8, border: "1px solid", margin: 0 } as const;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.head.querySelector("#scrollbar")?.remove();
});

/** Scrollbars that take up width, like on Windows and Linux. */
function showScrollbars() {
  const style = document.createElement("style");
  style.id = "scrollbar";
  style.textContent = "textarea::-webkit-scrollbar { width: 30px }";
  document.head.append(style);
}

/** Where the browser itself puts the character at `offset` (same text and styles, in a div). */
function referencePosition(textarea: HTMLTextAreaElement, offset: number) {
  const box = document.createElement("div");
  const style = getComputedStyle(textarea);
  box.style.cssText = `position:absolute;top:0;left:0;box-sizing:border-box;border:1px solid;
    padding:${style.padding};font:${style.font};overflow-wrap:break-word;
    white-space:${style.whiteSpace};word-break:${style.wordBreak};direction:${style.direction};
    width:${textarea.clientWidth + 2}px`;
  const text = document.createTextNode(textarea.value);
  box.append(text);
  document.body.append(box);
  const range = document.createRange();
  range.setStart(text, offset);
  range.setEnd(text, offset + 1);
  const rect = range.getBoundingClientRect();
  const origin = box.getBoundingClientRect();
  box.remove();
  return { row: Math.round((rect.top - origin.top - 9) / 20), left: rect.left - origin.left };
}

describe("caret position", () => {
  function textareaWith(value: string, css = ""): HTMLTextAreaElement {
    const textarea = document.createElement("textarea");
    textarea.style.cssText = `font:16px/20px monospace;padding:8px;border:1px solid;box-sizing:border-box;width:220px;height:90px;${css}`;
    textarea.value = value;
    document.body.append(textarea);
    return textarea;
  }

  const TEXT = "the quick brown fox jumps over the lazy dog and keeps running through the wood";

  it("matches the browser's own line wrapping", () => {
    const textarea = textareaWith(TEXT, "height:200px");
    for (let offset = 0; offset < TEXT.length; offset += 3) {
      const { top, left } = getCaretCoordinates(textarea, offset);
      const expected = referencePosition(textarea, offset);
      expect(Math.round((top - 9) / 20), `row at ${offset}`).toBe(expected.row);
      expect(Math.abs(left - expected.left), `left at ${offset}`).toBeLessThan(1.5);
    }
  });

  it.each(["border-box", "content-box"])("counts a scrollbar that takes up width (%s)", (box) => {
    showScrollbars();
    const textarea = textareaWith(TEXT, `box-sizing:${box};height:60px`);
    // The scrollbar is really there: otherwise this test proves nothing.
    expect(textarea.clientWidth).toBeLessThan(textarea.offsetWidth - 25);
    for (let offset = 0; offset < TEXT.length; offset += 3) {
      const { top } = getCaretCoordinates(textarea, offset);
      expect(Math.round((top - 9) / 20), `row at ${offset}`).toBe(
        referencePosition(textarea, offset).row,
      );
    }
  });

  it.each(["word-break:break-all", "white-space:break-spaces"])("follows %s", (css) => {
    const value = TEXT.replaceAll("the ", `the${" ".repeat(30)}`);
    // More than one character wide, so that in every font some word ends exactly at the edge.
    for (let width = 220; width < 232; width++) {
      const textarea = textareaWith(value, `height:400px;width:${width}px;${css}`);
      for (let offset = 0; offset < value.length; offset += 2) {
        const { top } = getCaretCoordinates(textarea, offset);
        expect(Math.round((top - 9) / 20), `row at ${offset}, ${width}px wide`).toBe(
          referencePosition(textarea, offset).row,
        );
      }
      textarea.remove();
    }
  });

  it("counts the scrollbar that right-to-left text has on the left", () => {
    showScrollbars();
    const value = "שלום עולם ".repeat(10);
    const textarea = textareaWith(value, "direction:rtl;height:60px");
    // The scrollbar is really on the left: otherwise this test proves nothing.
    expect(textarea.clientLeft).toBeGreaterThan(25);
    for (let offset = 0; offset < value.length; offset += 3) {
      const { left } = getCaretCoordinates(textarea, offset);
      const expected = referencePosition(textarea, offset).left - 1 + textarea.clientLeft;
      expect(Math.abs(left - expected), `left at ${offset}`).toBeLessThan(1.5);
    }
  });

  it("getCaretCoordinates measures inside the textarea's own document/window (iframes)", () => {
    const iframe = document.createElement("iframe");
    document.body.appendChild(iframe);
    try {
      const iframeDoc = iframe.contentDocument!;
      const iframeWin = iframe.contentWindow!;
      const textarea = iframeDoc.createElement("textarea");
      textarea.value = "Hello @app";
      iframeDoc.body.appendChild(textarea);

      const iframeGCS = vi.spyOn(iframeWin, "getComputedStyle");
      const mainGCS = vi.spyOn(window, "getComputedStyle");
      const iframeAppend = vi.spyOn(iframeDoc.body, "appendChild");
      const mainAppend = vi.spyOn(document.body, "appendChild");

      const coords = getCaretCoordinates(textarea, 6);
      expect(Number.isFinite(coords.top)).toBe(true);
      expect(iframeGCS).toHaveBeenCalled();
      expect(mainGCS).not.toHaveBeenCalled();
      expect(iframeAppend).toHaveBeenCalled();
      expect(mainAppend).not.toHaveBeenCalled();
      // Mirror is cleaned up
      expect(iframeDoc.body.children).toHaveLength(1);
    } finally {
      iframe.remove();
    }
  });
});

it("HighlightOverlay reads the styles of its own document (iframes)", () => {
  const iframe = document.createElement("iframe");
  document.body.appendChild(iframe);
  try {
    const iframeDoc = iframe.contentDocument!;
    const iframeWin = iframe.contentWindow!;
    const iframeContainer = iframeDoc.createElement("div");
    iframeDoc.body.appendChild(iframeContainer);

    const iframeGetComputedStyle = vi.spyOn(iframeWin, "getComputedStyle");
    const mainGetComputedStyle = vi.spyOn(window, "getComputedStyle");

    render(
      <PromptBox initialValue="iframe text">
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay />
          <PromptBox.Input aria-label="Iframe Input" />
        </div>
      </PromptBox>,
      { container: iframeContainer },
    );

    expect(iframeGetComputedStyle).toHaveBeenCalled();
    expect(mainGetComputedStyle).not.toHaveBeenCalled();
  } finally {
    cleanup();
    iframe.remove();
  }
});

describe("composer", () => {
  function mount(engine: PromptEngine = createPromptEngine()) {
    const onTokenClick = vi.fn();
    render(
      <PromptBox engine={engine} onTokenClick={onTokenClick}>
        <PromptBox.Attachments />
        <div style={{ position: "relative", width: 220 }}>
          <PromptBox.HighlightOverlay data-testid="overlay" />
          <PromptBox.Input
            aria-label="prompt"
            style={{ ...FIELD, boxSizing: "border-box", width: 220, height: 120 }}
          />
        </div>
        <PromptBox.TokenPreview />
      </PromptBox>,
    );
    const input = screen.getByLabelText<HTMLTextAreaElement>("prompt");
    input.focus();
    return { engine, input, onTokenClick };
  }

  it("ArrowUp recalls the last prompt only from the first visual row", () => {
    const { input } = mount();
    fireEvent.change(input, { target: { value: "sent" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const long = "word ".repeat(12).trim();
    fireEvent.change(input, { target: { value: long } });
    input.setSelectionRange(long.length, long.length);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe(long);
    input.setSelectionRange(5, 5);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("sent");
  });

  it("draws a chip exactly over its text and finds it under the pointer", () => {
    const engine = createPromptEngine({
      triggers: [{ char: "@", items: [{ id: "a", label: "app.ts", value: "app.ts" }] }],
    });
    const { input, onTokenClick } = mount(engine);
    fireEvent.change(input, { target: { value: "Please review @app" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("Please review @app.ts ");

    const chip = document.querySelector<HTMLElement>("[data-promptbox-token-id]")!;
    const rect = chip.getBoundingClientRect();
    const caret = getCaretCoordinates(input, "Please review ".length);
    expect(Math.abs(rect.left - caret.viewportLeft)).toBeLessThan(1.5);
    expect(Math.abs(rect.top - caret.viewportTop)).toBeLessThan(4);

    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    // The chip never takes the click: the textarea below it does.
    expect(document.elementFromPoint(x, y)).toBe(input);
    fireEvent.click(input, { clientX: x, clientY: y });
    expect(onTokenClick).toHaveBeenCalledTimes(1);
    fireEvent.click(input, { clientX: rect.left - 40, clientY: y });
    expect(onTokenClick).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["border-box", 120],
    ["content-box", 120],
    ["border-box", 60],
    ["content-box", 60],
  ] as const)("keeps chips on the right row (%s, height %i)", (boxSizing, height) => {
    showScrollbars();
    const engine = createPromptEngine();
    render(
      <PromptBox engine={engine}>
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay />
          <PromptBox.Input
            aria-label="prompt"
            style={{ ...FIELD, padding: 14, boxSizing, width: 230, height }}
          />
        </div>
      </PromptBox>,
    );
    const input = screen.getByLabelText<HTMLTextAreaElement>("prompt");
    act(() => {
      for (let i = 0; i < 12; i++) {
        engine.insertText(`${"x".repeat((i * 5) % 7)} `);
        engine.insertToken({ kind: "mention", trigger: "@", value: `f${i}`, label: `f${i}` });
      }
    });
    const chips = [...document.querySelectorAll<HTMLElement>("[data-promptbox-token-id]")];
    expect(chips).toHaveLength(12);
    chips.forEach((chip, i) => {
      const caret = getCaretCoordinates(input, input.value.indexOf(`@f${i}`));
      const rect = chip.getClientRects()[0]!;
      expect(Math.abs(rect.top - caret.viewportTop), `row of chip ${i}`).toBeLessThan(6);
      expect(Math.abs(rect.left - caret.viewportLeft), `left of chip ${i}`).toBeLessThan(2);
    });
  });

  it("takes files from a native paste and a native drop", () => {
    const { engine, input } = mount();
    const data = (name: string) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["x"], name, { type: "image/png" }));
      return transfer;
    };
    const init = { bubbles: true, cancelable: true };
    const paste = new ClipboardEvent("paste", { ...init, clipboardData: data("paste.png") });
    const drop = new DragEvent("drop", { ...init, dataTransfer: data("drop.png") });
    fireEvent(input, paste);
    fireEvent(input, drop);
    expect(paste.defaultPrevented && drop.defaultPrevented).toBe(true);
    const files = engine.getSnapshot().attachments;
    expect(files.map((file) => ("name" in file ? file.name : ""))).toEqual([
      "paste.png",
      "drop.png",
    ]);
  });
});
