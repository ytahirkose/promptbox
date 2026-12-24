import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createAgentBridge } from "dom2mcp";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { registerPromptTools } from "../dom2mcp/index.js";
import { createPromptEngine } from "../index.js";
import { PromptBox } from "../react/index.js";

afterEach(cleanup);

function mount(items: { id: string; label: string; value: string; description?: string }[] = []) {
  const engine = createPromptEngine({ triggers: [{ char: "@", items }] });
  render(
    <PromptBox engine={engine}>
      <PromptBox.Input aria-label="prompt" />
      <PromptBox.Popover />
    </PromptBox>,
  );
  const input = screen.getByLabelText<HTMLTextAreaElement>("prompt");
  input.focus();
  return { engine, input };
}

describe("text added from outside while the user works in the composer", () => {
  it("keeps the user's selection when text is appended", () => {
    const { engine, input } = mount();
    fireEvent.change(input, { target: { value: "hello world" } });
    input.setSelectionRange(0, 5);
    fireEvent.select(input);
    act(() => {
      engine.setCursorOffset(11);
      engine.insertText(" more");
      engine.setCursorOffset(0);
    });
    expect(input.value).toBe("hello world more");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5]);
  });

  it("does not select again what the user has replaced", () => {
    const { input } = mount();
    fireEvent.change(input, { target: { value: "hello" } });
    input.setSelectionRange(0, 5);
    fireEvent.select(input);
    fireEvent.change(input, { target: { value: "hello world" } });
    expect(input.selectionStart).toBe(input.selectionEnd);
  });

  it("agent tools do not write into an IME composition", async () => {
    const { engine, input } = mount();
    const bridge = createAgentBridge({ exposeGlobal: false });
    registerPromptTools(bridge, engine);
    fireEvent.compositionStart(input);
    const refused = await bridge.callTool("prompt_write", { text: "x" });
    expect(refused.error).toContain("typing");
    fireEvent.compositionEnd(input);
    await act(async () => {
      expect((await bridge.callTool("prompt_write", { text: "x" })).ok).toBe(true);
    });
  });
});

it("separates label and description in the default suggestion list", () => {
  const { engine } = mount([{ id: "1", label: "a.ts", value: "a.ts", description: "State" }]);
  act(() => engine.openTrigger("@"));
  expect(screen.getByRole("option").textContent).toBe("a.ts State");
});
