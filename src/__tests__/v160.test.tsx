import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PromptBoxOptions, PromptEngineState } from "../index.js";
import {
  createFileAttachments,
  createPromptEngine,
  detectActiveTrigger,
  inferMimeTypeFromName,
} from "../index.js";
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
    const engine = createPromptEngine({
      isStreaming: true,
      allowConcurrentSubmit: true,
      value: "hi",
    });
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
  const triggers = [
    { char: "@", items: [] },
    { char: "/", items: [] },
  ];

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

describe("v1.6.0 React controls", () => {
  it("B2: <AttachButton> follows accept / maxFiles prop changes", () => {
    const { rerender, container } = render(
      <PromptBox accept="image/*">
        <PromptBox.AttachButton />
      </PromptBox>,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("accept")).toBe("image/*");
    expect(input.multiple).toBe(true);
    rerender(
      <PromptBox accept={["application/pdf", ".md"]} maxFiles={1}>
        <PromptBox.AttachButton />
      </PromptBox>,
    );
    expect(input.getAttribute("accept")).toBe("application/pdf,.md");
    expect(input.multiple).toBe(false);
  });

  it("B2: usePromptBox exposes render-time options", () => {
    let seen: Readonly<PromptBoxOptions> | null = null;
    const { rerender } = render(
      <PromptBox maxFiles={2}>
        {(ctx) => {
          seen = ctx.options;
          return null;
        }}
      </PromptBox>,
    );
    expect(seen!.maxFiles).toBe(2);
    rerender(
      <PromptBox maxFiles={5}>
        {(ctx) => {
          seen = ctx.options;
          return null;
        }}
      </PromptBox>,
    );
    expect(seen!.maxFiles).toBe(5);
  });

  it("B6: readOnly blocks UI submit (SubmitButton + Enter) but not engine.submit()", () => {
    const onSubmit = vi.fn();
    render(
      <PromptBox readOnly value="hello" onSubmit={onSubmit}>
        <PromptBox.Input aria-label="prompt" />
        <PromptBox.SubmitButton />
      </PromptBox>,
    );
    const button = screen.getByRole("button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByLabelText("prompt"), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    const engine = createPromptEngine({ readOnly: true, value: "hi", onSubmit });
    expect(engine.getSnapshot().canSubmit).toBe(false);
    expect(engine.submit()?.text).toBe("hi");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("B6: readOnly still allows the Stop action while streaming", () => {
    const onStop = vi.fn();
    render(
      <PromptBox readOnly isStreaming onStop={onStop}>
        <PromptBox.SubmitButton />
      </PromptBox>,
    );
    const button = screen.getByRole("button") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("F10: SubmitButton refocuses the textarea after a click (opt-out with refocusInput={false})", () => {
    const { unmount } = render(
      <PromptBox value="hello">
        <PromptBox.Input aria-label="prompt" />
        <PromptBox.SubmitButton />
      </PromptBox>,
    );
    const button = screen.getByRole("button");
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement).toBe(screen.getByLabelText("prompt"));
    unmount();

    render(
      <PromptBox value="hello">
        <PromptBox.Input aria-label="prompt" />
        <PromptBox.SubmitButton refocusInput={false} />
      </PromptBox>,
    );
    const button2 = screen.getByRole("button");
    button2.focus();
    fireEvent.click(button2);
    expect(document.activeElement).toBe(button2);
  });
});

function officeClipboard(text: string, file: File) {
  return {
    files: { length: 1, item: () => file, 0: file },
    items: [],
    types: ["text/plain", "text/html", "Files"],
    getData: (type: string) =>
      type === "text/plain"
        ? text
        : type === "text/html"
          ? "<table><tr><td>a</td></tr></table>"
          : "",
  };
}

describe("v1.6.0 paste & files", () => {
  it("B7: pasteFilesWithText='prefer-text' drops the rendered image of office pastes", () => {
    const img = new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" });
    let state: PromptEngineState | null = null;
    render(
      <PromptBox pasteFilesWithText="prefer-text">
        {(ctx) => {
          state = ctx.state;
          return <PromptBox.Input aria-label="prompt" />;
        }}
      </PromptBox>,
    );
    fireEvent.paste(screen.getByLabelText("prompt"), {
      clipboardData: officeClipboard("a\tb\n1\t2", img),
    });
    expect(state!.attachments).toHaveLength(0);
    expect(state!.displayText).toBe("a\tb\n1\t2");
  });

  it("B7: default 'both' keeps the image and the text", () => {
    const img = new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" });
    let state: PromptEngineState | null = null;
    render(
      <PromptBox>
        {(ctx) => {
          state = ctx.state;
          return <PromptBox.Input aria-label="prompt" />;
        }}
      </PromptBox>,
    );
    fireEvent.paste(screen.getByLabelText("prompt"), {
      clipboardData: officeClipboard("a\tb", img),
    });
    expect(state!.attachments).toHaveLength(1);
    expect(state!.displayText).toBe("a\tb");
  });

  it("B7: prefer-text keeps image-only pastes (screenshots)", () => {
    const img = new File([new Uint8Array([1])], "image.png", { type: "image/png" });
    let state: PromptEngineState | null = null;
    render(
      <PromptBox pasteFilesWithText="prefer-text">
        {(ctx) => {
          state = ctx.state;
          return <PromptBox.Input aria-label="prompt" />;
        }}
      </PromptBox>,
    );
    fireEvent.paste(screen.getByLabelText("prompt"), {
      clipboardData: {
        files: { length: 1, item: () => img, 0: img },
        items: [],
        types: ["Files"],
        getData: () => "",
      },
    });
    expect(state!.attachments).toHaveLength(1);
  });

  it("F12: infers MIME type from the extension only when File.type is empty", () => {
    expect(inferMimeTypeFromName("notes.MD")).toBe("text/markdown");
    expect(inferMimeTypeFromName("data.csv")).toBe("text/csv");
    expect(inferMimeTypeFromName(".env")).toBeUndefined();
    expect(inferMimeTypeFromName("archive.zip")).toBeUndefined();
    expect(inferMimeTypeFromName("constructor")).toBeUndefined();
    expect(inferMimeTypeFromName("x.constructor")).toBeUndefined();
    expect(inferMimeTypeFromName("x.__proto__")).toBeUndefined();

    const md = new File(["# hi"], "notes.md", { type: "" });
    const typed = new File(["a"], "data.csv", { type: "application/vnd.ms-excel" });
    const [a, b] = createFileAttachments([md, typed]);
    expect(a!.type).toBe("text/markdown");
    expect(b!.type).toBe("application/vnd.ms-excel");
    expect(createFileAttachments([md], { inferMimeType: false })[0]!.type).toBe(
      "application/octet-stream",
    );
  });

  it("F12: engine.addFiles honours inferMimeType and accept by MIME", () => {
    const onFileRejected = vi.fn();
    const engine = createPromptEngine({ accept: "text/*", onFileRejected });
    engine.addFiles([new File(["# hi"], "notes.md", { type: "" })]);
    expect(engine.getSnapshot().attachments).toHaveLength(1);
    const strict = createPromptEngine({ accept: "text/*", inferMimeType: false, onFileRejected });
    strict.addFiles([new File(["# hi"], "notes.md", { type: "" })]);
    expect(strict.getSnapshot().attachments).toHaveLength(0);
    expect(onFileRejected).toHaveBeenCalledTimes(1);
  });
});

describe("v1.6.0 keyboard", () => {
  function stubPointer(coarse: boolean) {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: coarse && query === "(pointer: coarse)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    );
    window.matchMedia = globalThis.matchMedia;
  }

  it("F9: newlineOnTouchEnter makes Enter a newline on coarse pointers only", () => {
    stubPointer(true);
    const onSubmit = vi.fn();
    render(
      <PromptBox newlineOnTouchEnter value="hello" onSubmit={onSubmit}>
        <PromptBox.Input aria-label="prompt" />
      </PromptBox>,
    );
    const input = screen.getByLabelText("prompt");
    const ev = fireEvent.keyDown(input, { key: "Enter" });
    expect(ev).toBe(true); // not prevented -> browser inserts the newline
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("F9: newlineOnTouchEnter is a no-op on fine pointers", () => {
    stubPointer(false);
    const onSubmit = vi.fn();
    render(
      <PromptBox newlineOnTouchEnter value="hello" onSubmit={onSubmit}>
        <PromptBox.Input aria-label="prompt" />
      </PromptBox>,
    );
    fireEvent.keyDown(screen.getByLabelText("prompt"), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("C1: blur clears a stuck IME composing flag", () => {
    const onSubmit = vi.fn();
    render(
      <PromptBox value="hello" onSubmit={onSubmit}>
        <PromptBox.Input aria-label="prompt" />
      </PromptBox>,
    );
    const input = screen.getByLabelText("prompt");
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => {
      fireEvent.blur(input);
    });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
