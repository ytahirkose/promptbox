import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileAttachment, MentionToken, PromptSubmitPayload, TriggerConfig } from "../index.js";
import {
  createFileAttachments,
  createPromptEngine,
  readAttachmentsAsDataUrls,
  readFileAsDataUrl,
  sanitizeUrl,
  toAnthropicContentBlocks,
  toVercelAIMessage,
  toVercelAIUIMessage,
  UndoStack,
} from "../index.js";
import { PromptBox, PromptBoxAttachButton, PromptBoxSubmitButton } from "../react/index.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makePayload(attachments: FileAttachment[], text = "Describe this"): PromptSubmitPayload {
  return {
    text,
    displayText: text,
    tokens: [],
    mentions: [],
    commands: [],
    pastes: [],
    attachments,
  };
}

describe("security & correctness fixes (v1.5.0)", () => {
  it("sanitizeUrl rejects backslash 'relative' URLs that browsers treat as protocol-relative", () => {
    const opts = { allowRelative: true };
    expect(sanitizeUrl("/\\evil.example/pixel.png", opts)).toBeNull();
    expect(sanitizeUrl("/\\/evil.example", opts)).toBeNull();
    expect(sanitizeUrl("./img\\..\\x.png", opts)).toBeNull();
    expect(sanitizeUrl("//evil.example/x.png", opts)).toBeNull();
    expect(sanitizeUrl("/assets/thumb.png", opts)).toBe("/assets/thumb.png");
    expect(sanitizeUrl("../thumb.png", opts)).toBe("../thumb.png");
  });

  it("insertToken() clones the caller's token so later mutation never leaks into editor state", () => {
    const engine = createPromptEngine();
    const token: MentionToken = {
      id: "m1",
      kind: "mention",
      trigger: "@",
      value: "src/app.ts",
      label: "app.ts",
      meta: { path: "src/app.ts" },
    };
    engine.insertToken(token);
    token.label = "hacked.ts";
    token.meta!.path = "/etc/passwd";
    const stored = engine.getSnapshot().tokens[0] as MentionToken;
    expect(stored.label).toBe("app.ts");
    expect(stored.meta?.path).toBe("src/app.ts");
    expect(engine.getSnapshot().displayText).toBe("@app.ts");
  });

  it("selectTriggerItem() does not share meta/data objects with the trigger item config", () => {
    const item = { id: "1", label: "app.ts", value: "src/app.ts", meta: { n: 1 }, data: { d: 1 } };
    const engine = createPromptEngine({ triggers: [{ char: "@", items: [item] }] });
    engine.setText("@app", 4);
    engine.selectTriggerItem(item);
    const stored = engine.getSnapshot().tokens[0] as MentionToken;
    expect(stored.meta).toEqual({ n: 1 });
    expect(stored.meta).not.toBe(item.meta);
    expect(stored.data).not.toBe(item.data);
    expect("meta" in createPromptEngineWithItem({ id: "2", label: "x", value: "x" })).toBe(false);
  });

  it("UndoStack treats NaN / Infinity capacity as the default instead of becoming unbounded", () => {
    const stack = new UndoStack<number>(Number.NaN);
    for (let i = 0; i < 150; i++) stack.push(i);
    let undone = 0;
    while (stack.undo(-1) !== null) undone++;
    expect(undone).toBe(100);

    const engine = createPromptEngine({ maxUndoStack: Number.POSITIVE_INFINITY });
    for (let i = 0; i < 120; i++) engine.insertText("x");
    let count = 0;
    while (engine.undo()) count++;
    expect(count).toBe(100);
  });

  it("toVercelAIMessage emits AI SDK 5+ `mediaType` (and legacy `mimeType`) on image and file parts", () => {
    const message = toVercelAIMessage(
      makePayload([
        {
          id: "a",
          kind: "file",
          name: "a.png",
          type: "image/png",
          size: 3,
          dataUrl: "data:image/png;base64,QUJD",
        },
        {
          id: "b",
          kind: "file",
          name: "b.pdf",
          type: "application/pdf",
          size: 3,
          meta: { url: "https://cdn.example.com/b.pdf" },
        },
      ]),
    );
    expect(message.content).toEqual([
      { type: "text", text: "Describe this" },
      {
        type: "image",
        image: "data:image/png;base64,QUJD",
        mediaType: "image/png",
        mimeType: "image/png",
      },
      {
        type: "file",
        data: "https://cdn.example.com/b.pdf",
        mediaType: "application/pdf",
        mimeType: "application/pdf",
        filename: "b.pdf",
      },
    ]);
  });
});

function createPromptEngineWithItem(item: { id: string; label: string; value: string }) {
  const engine = createPromptEngine({ triggers: [{ char: "@", items: [item] }] });
  engine.setText("@x", 2);
  engine.selectTriggerItem(item);
  return engine.getSnapshot().tokens[0]!;
}

describe("file attachments: createFileAttachments / addFiles (v1.5.0)", () => {
  it("createFileAttachments converts FileList-like input and is SSR/null safe", () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview-1") }));
    expect(createFileAttachments(null)).toEqual([]);
    const png = new File(["abc"], "shot.png", { type: "image/png" });
    const txt = new File(["hello"], "notes.txt", { type: "" });
    const atts = createFileAttachments([png, txt]);
    expect(atts).toHaveLength(2);
    expect(atts[0]).toMatchObject({
      kind: "file",
      name: "shot.png",
      type: "image/png",
      size: 3,
      file: png,
      previewUrl: "blob:preview-1",
    });
    // v1.6.0: an empty File.type is inferred from the extension (opt out with inferMimeType: false).
    expect(atts[1]).toMatchObject({ name: "notes.txt", type: "text/plain", previewUrl: undefined });
    expect(createFileAttachments([txt], { inferMimeType: false })[0]).toMatchObject({
      type: "application/octet-stream",
    });
  });

  it("engine.addFiles validates against accept / maxFiles and reports rejections", () => {
    const onFileRejected = vi.fn();
    const onFilesAdded = vi.fn();
    const engine = createPromptEngine({
      accept: "image/*",
      maxFiles: 1,
      onFileRejected,
      onFilesAdded,
    });
    engine.addFiles([
      new File(["a"], "a.png", { type: "image/png" }),
      new File(["b"], "b.pdf", { type: "application/pdf" }),
      new File(["c"], "c.png", { type: "image/png" }),
    ]);
    expect(engine.getSnapshot().attachments.map((a) => (a as FileAttachment).name)).toEqual([
      "a.png",
    ]);
    expect(onFilesAdded).toHaveBeenCalledTimes(1);
    expect(onFileRejected.mock.calls[0]![0].map((r: { reason: string }) => r.reason)).toEqual([
      "accept",
      "maxFiles",
    ]);

    const ro = createPromptEngine({ readOnly: true });
    ro.addFiles([new File(["a"], "a.png", { type: "image/png" })]);
    expect(ro.getSnapshot().attachments).toEqual([]);
  });
});

describe("state.canSubmit (v1.5.0)", () => {
  it("reflects emptiness, attachments, disabled, streaming, and pending submits", async () => {
    const engine = createPromptEngine();
    expect(engine.getSnapshot().canSubmit).toBe(false);
    engine.setText("   ", 3);
    expect(engine.getSnapshot().canSubmit).toBe(false);
    engine.setText("hi", 2);
    expect(engine.getSnapshot().canSubmit).toBe(true);
    engine.updateOptions({ isStreaming: true });
    expect(engine.getSnapshot().canSubmit).toBe(false);
    engine.updateOptions({ allowConcurrentSubmit: true });
    expect(engine.getSnapshot().canSubmit).toBe(true);
    engine.updateOptions({ isStreaming: false, allowConcurrentSubmit: false, disabled: true });
    expect(engine.getSnapshot().canSubmit).toBe(false);
    engine.updateOptions({ disabled: false });
    engine.clear();
    engine.addFiles([new File(["a"], "a.txt", { type: "text/plain" })]);
    expect(engine.getSnapshot().canSubmit).toBe(true);
    engine.clear({ clearAttachments: true });
    engine.updateOptions({ allowEmptySubmit: true });
    expect(engine.getSnapshot().canSubmit).toBe(true);
    engine.updateOptions({ allowEmptySubmit: false });
    expect(engine.getSnapshot().canSubmit).toBe(false);

    let resolve!: () => void;
    const pending = createPromptEngine({
      onSubmit: () =>
        new Promise<void>((r) => {
          resolve = r;
        }),
    });
    pending.setText("go", 2);
    pending.submit();
    pending.setText("next", 4);
    expect(pending.getSnapshot().canSubmit).toBe(false);
    resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(pending.getSnapshot().canSubmit).toBe(true);
  });
});

describe("submitMode (v1.5.0)", () => {
  function setup(props: { submitMode?: "enter" | "mod-enter" | "none"; submitOnEnter?: boolean }) {
    const onSubmit = vi.fn();
    render(
      <PromptBox onSubmit={onSubmit} {...props} data-testid="root">
        <PromptBox.Input aria-label="Prompt" />
      </PromptBox>,
    );
    const input = screen.getByLabelText("Prompt") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "hello", selectionStart: 5 } });
    return { onSubmit, input };
  }

  it("default 'enter' submits on Enter and Cmd/Ctrl+Enter, not Shift+Enter", () => {
    const { onSubmit, input } = setup({});
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("'mod-enter' keeps Enter for newlines and submits on Cmd/Ctrl+Enter; no DOM attribute leak", () => {
    const { onSubmit, input } = setup({ submitMode: "mod-enter" });
    expect(screen.getByTestId("root").hasAttribute("submitmode")).toBe(false);
    const enter = fireEvent.keyDown(input, { key: "Enter" });
    expect(enter).toBe(true); // default not prevented -> native newline
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("'none' (or submitOnEnter={false}) never submits from the keyboard", () => {
    const a = setup({ submitMode: "none" });
    fireEvent.keyDown(a.input, { key: "Enter" });
    fireEvent.keyDown(a.input, { key: "Enter", ctrlKey: true });
    expect(a.onSubmit).not.toHaveBeenCalled();
    cleanup();
    const b = setup({ submitOnEnter: false });
    fireEvent.keyDown(b.input, { key: "Enter" });
    expect(b.onSubmit).not.toHaveBeenCalled();
    expect(
      createPromptEngine({ submitOnEnter: false, submitMode: "mod-enter" }).getSubmitMode(),
    ).toBe("mod-enter");
  });
});

describe("<PromptBox.SubmitButton /> and <PromptBox.AttachButton /> (v1.5.0)", () => {
  it("submit button is disabled when empty, submits, and turns into a stop control while streaming", () => {
    expect(PromptBox.SubmitButton).toBe(PromptBoxSubmitButton);
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    const ui = (streaming: boolean, stop?: () => void) => (
      <PromptBox onSubmit={onSubmit} onStop={stop} isStreaming={streaming}>
        <PromptBox.Input aria-label="Prompt" />
        <PromptBox.SubmitButton data-testid="send" />
      </PromptBox>
    );
    const { rerender } = render(ui(false, onStop));
    const btn = screen.getByTestId("send") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-label")).toBe("Send message");
    expect(btn.getAttribute("data-status")).toBe("ready");

    const input = screen.getByLabelText("Prompt") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "ship it", selectionStart: 7 } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]![0].text).toBe("ship it");

    rerender(ui(true, onStop));
    expect(btn.getAttribute("data-action")).toBe("stop");
    expect(btn.getAttribute("data-status")).toBe("streaming");
    expect(btn.getAttribute("aria-label")).toBe("Stop generating");
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Without onStop the button stays a (disabled) submit button while streaming.
    rerender(ui(true, undefined));
    expect(btn.getAttribute("data-action")).toBe("submit");
    expect(btn.disabled).toBe(true);
  });

  it("submit button supports a render prop and onClick preventDefault", () => {
    const onSubmit = vi.fn();
    render(
      <PromptBox onSubmit={onSubmit} defaultValue="hi">
        <PromptBox.SubmitButton onClick={(e) => e.preventDefault()}>
          {({ status, canSubmit }) => `${status}:${String(canSubmit)}`}
        </PromptBox.SubmitButton>
      </PromptBox>,
    );
    const btn = screen.getByRole("button", { name: "Send message" });
    expect(btn.textContent).toBe("ready:true");
    fireEvent.click(btn);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("attach button opens the file input and adds validated files", () => {
    expect(PromptBox.AttachButton).toBe(PromptBoxAttachButton);
    const onFileRejected = vi.fn();
    const { container } = render(
      <PromptBox accept={["image/*", ".pdf"]} maxFiles={1} onFileRejected={onFileRejected}>
        <PromptBox.Input aria-label="Prompt" />
        <PromptBox.AttachButton />
        <PromptBox.Attachments data-testid="tray" />
      </PromptBox>,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe("image/*,.pdf");
    expect(input.multiple).toBe(false);
    const clickSpy = vi.spyOn(input, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const files = [
      new File(["%PDF"], "spec.pdf", { type: "application/pdf" }),
      new File(["zip"], "x.zip", { type: "application/zip" }),
    ];
    fireEvent.change(input, { target: { files } });
    expect(screen.getByTestId("tray").textContent).toContain("spec.pdf");
    expect(onFileRejected).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("");
  });

  it("attach/submit buttons render during SSR without touching the DOM", () => {
    const html = renderToString(
      <PromptBox defaultValue="hello">
        <PromptBox.Input />
        <PromptBox.AttachButton />
        <PromptBox.SubmitButton />
      </PromptBox>,
    );
    expect(html).toContain('data-promptbox-submit="true"');
    expect(html).toContain('type="file"');
  });

  it("Popover renders custom loadingContent for async providers", async () => {
    let resolveItems!: (v: { id: string; label: string; value: string }[]) => void;
    const triggers: TriggerConfig[] = [
      {
        char: "@",
        items: () =>
          new Promise((r) => {
            resolveItems = r;
          }),
      },
    ];
    render(
      <PromptBox triggers={triggers}>
        <PromptBox.Input aria-label="Prompt" />
        <PromptBox.Popover loadingContent="Searching files…" />
      </PromptBox>,
    );
    const input = screen.getByLabelText("Prompt") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "@ap", selectionStart: 3 } });
    expect(screen.getByRole("listbox").textContent).toBe("Searching files…");
    await act(async () => {
      resolveItems([{ id: "1", label: "app.ts", value: "app.ts" }]);
    });
    await waitFor(() => expect(screen.getByRole("listbox").textContent).toContain("app.ts"));
  });
});

describe("AI SDK UI messages & inline attachment data (v1.5.0)", () => {
  it("readFileAsDataUrl encodes bytes with the given or blob MIME type", async () => {
    const url = await readFileAsDataUrl(new Blob(["ABC"], { type: "text/plain" }));
    expect(url).toBe("data:text/plain;base64,QUJD");
    expect(await readFileAsDataUrl(new Blob(["ABC"]), "image/png")).toBe(
      "data:image/png;base64,QUJD",
    );
  });

  it("readAttachmentsAsDataUrls inlines supported files without mutating the payload", async () => {
    const png: FileAttachment = {
      id: "a",
      kind: "file",
      name: "a.png",
      type: "image/png",
      size: 3,
      file: new File(["ABC"], "a.png", { type: "image/png" }),
      previewUrl: "blob:local-1",
    };
    const zip: FileAttachment = {
      id: "z",
      kind: "file",
      name: "z.zip",
      type: "application/zip",
      size: 3,
      file: new File(["ABC"], "z.zip", { type: "application/zip" }),
    };
    const big: FileAttachment = {
      id: "b",
      kind: "file",
      name: "big.pdf",
      type: "application/pdf",
      size: 10,
      file: new File(["0123456789"], "big.pdf", { type: "application/pdf" }),
    };
    const payload = makePayload([png, zip, big]);
    const out = await readAttachmentsAsDataUrls(payload, { maxBytes: 5 });
    expect(out).not.toBe(payload);
    expect(payload.attachments[0]).not.toHaveProperty("dataUrl");
    expect((out.attachments[0] as FileAttachment).dataUrl).toBe("data:image/png;base64,QUJD");
    expect(out.attachments[1]).toBe(zip);
    expect(out.attachments[2]).toBe(big);

    const custom = await readAttachmentsAsDataUrls(payload, {
      filter: (f) => f.name.endsWith(".zip"),
    });
    expect((custom.attachments[1] as FileAttachment).dataUrl).toBe(
      "data:application/zip;base64,QUJD",
    );
    expect(custom.attachments[0]).toBe(png);
  });

  it("toVercelAIUIMessage builds useChat().sendMessage-ready parts, preferring inlined data over blob previews", async () => {
    const png: FileAttachment = {
      id: "a",
      kind: "file",
      name: "a.png",
      type: "image/png",
      size: 3,
      file: new File(["ABC"], "a.png", { type: "image/png" }),
      previewUrl: "blob:local-1",
    };
    const remote: FileAttachment = {
      id: "r",
      kind: "file",
      name: "spec.pdf",
      type: "application/pdf",
      size: 1,
      meta: { url: "https://cdn.example.com/spec.pdf" },
    };
    const evil: FileAttachment = {
      id: "e",
      kind: "file",
      name: "x.html",
      type: "text/html",
      size: 1,
      meta: { url: "javascript:alert(1)" },
    };

    const before = toVercelAIUIMessage(makePayload([png]));
    expect(before.parts).toEqual([
      { type: "text", text: "Describe this" },
      { type: "text", text: "[Attached file: a.png (image/png)]" },
    ]);

    const ready = await readAttachmentsAsDataUrls(makePayload([png, remote, evil]));
    const message = toVercelAIUIMessage(ready, { onUnsafeUrl: "placeholder" });
    expect(message).toEqual({
      role: "user",
      parts: [
        { type: "text", text: "Describe this" },
        {
          type: "file",
          mediaType: "image/png",
          filename: "a.png",
          url: "data:image/png;base64,QUJD",
        },
        {
          type: "file",
          mediaType: "application/pdf",
          filename: "spec.pdf",
          url: "https://cdn.example.com/spec.pdf",
        },
        { type: "text", text: "[Attachment omitted: x.html]" },
      ],
    });

    // Other serializers also pick up inlined data.
    const blocks = toAnthropicContentBlocks(ready);
    expect(blocks[1]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "QUJD" },
    });
  });
});
