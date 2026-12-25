import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, userEvent } from "vitest/browser";
import { createPromptEngine, type PromptEngine } from "../index.js";
import { PromptBox } from "../react/index.js";
import type { PromptBoxOptions, PromptToken } from "../types.js";

const text = (value: string): PromptToken => ({ id: `t-${value}`, kind: "text", text: value });
const chip: PromptToken = {
  id: "m",
  kind: "mention",
  trigger: "@",
  value: "app.ts",
  label: "app.ts",
};
const triggers = [{ char: "@", items: [{ id: "1", label: "app.ts", value: "app.ts" }] }];
const wait = (ms = 100) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const shown = (engine: PromptEngine) =>
  engine.getSnapshot().tokens.map((t) => (t.kind === "text" ? t.text : `<${t.kind}>`));

function mount(options: PromptBoxOptions = {}, inputProps: Record<string, unknown> = {}) {
  const engine = createPromptEngine(options);
  const view = render(
    <PromptBox engine={engine}>
      <PromptBox.Input aria-label="prompt" {...inputProps} />
      <PromptBox.Popover />
    </PromptBox>,
  );
  const input = screen.getByLabelText("prompt") as HTMLTextAreaElement;
  input.focus();
  return { engine, input, view };
}

afterEach(cleanup);

describe("Windows line breaks", () => {
  const initialTokens = [text("a\r\nb\r\n"), chip, text(" ")];

  it("typing after a chip keeps the chip", async () => {
    const { engine, input } = mount({ initialTokens });
    input.setSelectionRange(input.value.length, input.value.length);
    await userEvent.keyboard("x");
    expect(shown(engine)).toEqual(["a\nb\n", "<mention>", " x"]);
  });

  it("every way into the engine gives the text of the textarea", () => {
    const seen = (run: (engine: PromptEngine) => void, options: PromptBoxOptions = {}) => {
      const engine = createPromptEngine(options);
      run(engine);
      const { displayText, cursorOffset } = engine.getSnapshot();
      return [displayText, cursorOffset];
    };
    const expected = ["a\nb", 3];
    expect(seen(() => {}, { initialValue: "a\r\nb" })).toEqual(expected);
    expect(seen((e) => e.insertText("a\r\nb"))).toEqual(expected);
    expect(seen((e) => e.setText("a\r\nb"))).toEqual(expected);
    expect(seen((e) => e.setTokens([text("a\rb")]))).toEqual(expected);
    expect(seen((e) => e.updateOptions({ value: "a\r\nb" }))).toEqual(expected);
    expect(seen((e) => e.historyUp(), { initialHistory: ["a\r\nb"] })).toEqual(expected);
    expect(
      seen((e) => {
        e.insertToken({
          id: "p",
          kind: "paste",
          pasteKind: "Log",
          text: "a\r\nb",
          lines: 2,
          chars: 4,
          label: "Log",
        });
        e.expandPaste("p");
      }),
    ).toEqual(expected);
  });

  it("a controlled value with \\r\\n does not rewrite the draft on every render", () => {
    const engine = createPromptEngine({ value: "a\r\nb" });
    const before = engine.getSnapshot();
    engine.updateOptions({ value: "a\r\nb" });
    expect(engine.getSnapshot()).toBe(before);
  });
});

describe("undo steps", () => {
  const undoAll = (engine: PromptEngine) => {
    const seen = [engine.getSnapshot().displayText];
    while (engine.undo()) seen.push(engine.getSnapshot().displayText);
    return seen;
  };

  it("an IME composition is one step", async () => {
    const { engine } = mount();
    // biome-ignore lint/suspicious/noExplicitAny: vitest does not type the protocol commands
    const { send } = cdp() as any;
    for (const t of ["n", "ni", "ni h", "ni hao", "你好"]) {
      const at = t.length;
      await send("Input.imeSetComposition", { text: t, selectionStart: at, selectionEnd: at });
    }
    await send("Input.insertText", { text: "你好" });
    await wait();
    expect(undoAll(engine)).toEqual(["你好", ""]);
  });

  it("text typed right after a submit can be undone", () => {
    const engine = createPromptEngine({ onSubmit: () => {} });
    engine.setText("a");
    engine.submit();
    engine.setText("x");
    engine.setText("xy");
    expect(undoAll(engine)).toEqual(["xy", ""]);
  });

  it("text typed right after a paste is a step of its own", () => {
    const engine = createPromptEngine({});
    engine.setText("a");
    engine.paste("PASTE");
    engine.setText("aPASTEb");
    expect(undoAll(engine)).toEqual(["aPASTEb", "aPASTE", "a", ""]);
  });

  it("Ctrl+Z works on a Cyrillic keyboard layout", () => {
    const { engine, input } = mount({ initialTokens: [chip] });
    act(() => void engine.deleteBackward());
    fireEvent.keyDown(input, { key: "я", code: "KeyZ", ctrlKey: true });
    expect(shown(engine)).toEqual(["<mention>"]);
    fireEvent.keyDown(input, { key: "н", code: "KeyY", ctrlKey: true });
    expect(shown(engine)).toEqual([]);
  });

  it("goes by the letter, not the position, on Latin layouts", () => {
    const { engine, input } = mount({ initialTokens: [chip] });
    act(() => void engine.deleteBackward());
    fireEvent.keyDown(input, { key: "w", code: "KeyZ", ctrlKey: true }); // AZERTY
    expect(shown(engine)).toEqual([]);
  });
});

describe("keyboard", () => {
  it("Backspace without a key name (Android) removes the whole chip", async () => {
    const { engine, input } = mount({ initialTokens: [text("see "), chip] });
    input.setSelectionRange(11, 11);
    fireEvent.keyDown(input, { key: "Unidentified", keyCode: 229 });
    document.execCommand("delete");
    await wait();
    expect(shown(engine)).toEqual(["see "]);
    expect(input.value).toBe("see ");
  });

  it("deleting a selected part of a chip still leaves the rest as text", async () => {
    const { engine, input } = mount({ initialTokens: [text("see "), chip] });
    input.setSelectionRange(10, 11);
    fireEvent.select(input);
    document.execCommand("delete");
    await wait();
    expect(shown(engine)).toEqual(["see @app.t"]);
  });

  it("Shift+Tab leaves the input and closes the popover instead of picking an item", async () => {
    const { engine } = mount({ triggers });
    await userEvent.keyboard("@");
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(shown(engine)).toEqual(["@"]);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("the input does not point to a listbox without options", async () => {
    const { input } = mount({ triggers });
    await userEvent.keyboard("@");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    await userEvent.keyboard("zz");
    expect(screen.getByRole("status").textContent).toBe("No matches");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.hasAttribute("aria-controls")).toBe(false);
  });
});

describe("shadow DOM", () => {
  it("options can be clicked and the caret follows the engine", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const container = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.append(container);
    const engine = createPromptEngine({ triggers });
    render(
      <PromptBox engine={engine}>
        <PromptBox.HighlightOverlay />
        <PromptBox.Input />
        <PromptBox.Popover />
        <PromptBox.TokenPreview />
      </PromptBox>,
      { container },
    );
    const input = shadow.querySelector("textarea")!;
    input.focus();
    act(() => engine.openTrigger("@"));
    const press = (el: Element | null | undefined) => {
      const init = { bubbles: true, cancelable: true, composed: true };
      act(() => void el?.dispatchEvent(new MouseEvent("mousedown", init)));
      act(() => void el?.dispatchEvent(new MouseEvent("click", init)));
    };
    press(shadow.querySelector("[role=option]"));
    expect(shown(engine)).toEqual(["<mention>", " "]);
    act(() => engine.setCursorOffset(0));
    expect(input.selectionStart).toBe(0);
    host.remove();
  });
});

describe("size and scrolling", () => {
  const style = { width: "100%", boxSizing: "border-box", lineHeight: "20px" };
  const mountIn = (wrapper: React.CSSProperties, words: number) => {
    const { container } = render(
      <div style={wrapper}>
        <PromptBox initialValue={"word ".repeat(words)}>
          <PromptBox.Input aria-label="prompt" maxRows={20} style={style as React.CSSProperties} />
        </PromptBox>
      </div>,
    );
    return {
      box: container.firstElementChild as HTMLElement,
      input: container.querySelector("textarea")!,
    };
  };

  it("fits the height again when the width changes", async () => {
    const onError = vi.fn();
    window.addEventListener("error", onError);
    const { box, input } = mountIn({ width: 900 }, 30);
    box.style.width = "250px";
    await wait();
    expect(input.scrollHeight).toBeLessThanOrEqual(input.clientHeight);
    box.style.width = "900px";
    await wait();
    expect(input.clientHeight).toBeLessThan(60);
    window.removeEventListener("error", onError);
    expect(onError).not.toHaveBeenCalled(); // "ResizeObserver loop completed ..."
  });

  it("fits the height when a hidden composer is shown", async () => {
    const { box, input } = mountIn({ width: 300, display: "none" }, 60);
    box.style.display = "block";
    await wait();
    expect(input.clientHeight).toBeGreaterThan(60);
    expect(input.scrollHeight).toBeLessThanOrEqual(input.clientHeight);
  });

  it("scrolls to the caret after a paste and an undo", async () => {
    const { engine, input } = mount({}, { maxRows: 4, style: { lineHeight: "20px" } });
    const lines = Array.from({ length: 11 }, (_, i) => `line ${i}`).join("\n");
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", lines);
    const paste = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
    act(() => void input.dispatchEvent(paste));
    const end = input.scrollHeight - input.clientHeight;
    expect(end).toBeGreaterThan(100);
    expect(input.scrollTop).toBeGreaterThan(end - 5);

    act(() => engine.setText(`${lines}\nmore`));
    act(() => void engine.undo());
    expect(input.scrollTop).toBeGreaterThan(input.scrollHeight - input.clientHeight - 5);
  });

  it("does not let the browser open a file that is dropped on a disabled composer", () => {
    const { container } = render(
      <PromptBox disabled>
        <PromptBox.Input />
      </PromptBox>,
    );
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["x"], "a.txt", { type: "text/plain" }));
    dataTransfer.dropEffect = "copy";
    const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer });
    container.querySelector("textarea")!.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(container.querySelector('[data-dragging="true"]')).toBeNull();
  });
});
