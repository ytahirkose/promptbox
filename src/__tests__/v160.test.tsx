import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createPromptEngine, detectActiveTrigger } from "../index.js";
import { PromptBox } from "../react/index.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("v1.6.0 engine fixes", () => {
  it("B1: unsetting allowEmptySubmit (undefined) recomputes canSubmit", () => {
    const engine = createPromptEngine({ allowEmptySubmit: true });
    expect(engine.getSnapshot().canSubmit).toBe(true);
    engine.updateOptions({ allowEmptySubmit: undefined });
    expect(engine.getSnapshot().canSubmit).toBe(false);
    expect(engine.submit()).toBeNull();
  });

  it("B1: unsetting allowConcurrentSubmit while streaming recomputes canSubmit", () => {
    const engine = createPromptEngine({ isStreaming: true, allowConcurrentSubmit: true, value: "hi" });
    expect(engine.getSnapshot().canSubmit).toBe(true);
    engine.updateOptions({ allowConcurrentSubmit: undefined });
    expect(engine.getSnapshot().canSubmit).toBe(false);
  });

  it("B1: removing the allowEmptySubmit prop disables <SubmitButton>", () => {
    const { rerender } = render(
      <PromptBox allowEmptySubmit>
        <PromptBox.Input aria-label="prompt" />
        <PromptBox.SubmitButton />
      </PromptBox>,
    );
    const button = screen.getByRole("button") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    rerender(
      <PromptBox>
        <PromptBox.Input aria-label="prompt" />
        <PromptBox.SubmitButton />
      </PromptBox>,
    );
    expect(button.disabled).toBe(true);
  });
});

describe("v1.6.0 trigger detection", () => {
  const triggers = [{ char: "@", items: [] }, { char: "/", items: [] }];

  it("B5: stays linear on long text full of non-boundary trigger characters", () => {
    const text = "x@".repeat(100_000);
    const start = performance.now();
    for (let i = 0; i < 20; i++) {
      expect(detectActiveTrigger(`${text}${"y".repeat(i + 1)}`, triggers)).toBeNull();
    }
    expect(performance.now() - start).toBeLessThan(250);
  });

  it("B5: keeps existing semantics for boundary, paths, emails and multi-char triggers", () => {
    expect(detectActiveTrigger("hi @ap", triggers)?.query).toBe("ap");
    expect(detectActiveTrigger("a@b @c", triggers)?.query).toBe("c");
    expect(detectActiveTrigger("user@example.com", triggers)).toBeNull();
    expect(detectActiveTrigger("/usr/local", triggers)).toBeNull();
    expect(detectActiveTrigger("@@foo", triggers)).toBeNull();
    expect(detectActiveTrigger("x@y@z", triggers)).toBeNull();
    const multi = [{ char: "::", items: [] }];
    expect(detectActiveTrigger("say ::emo", multi)?.query).toBe("emo");
    expect(detectActiveTrigger("a::b ::c", multi)?.query).toBe("c");
    expect(detectActiveTrigger("x::y", multi)).toBeNull();
    // Overlapping multi-char occurrences keep their pre-1.6 behaviour.
    expect(detectActiveTrigger(":::x", multi)?.query).toBe(":x");
  });
});
