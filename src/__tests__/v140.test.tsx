import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseBase64DataUrl } from "../core/url.js";
import type {
  DictationAdapter,
  DictationCallbacks,
  DictationError,
  MentionToken,
  PromptSubmitPayload,
  SpeechRecognitionErrorEventLike,
  SpeechRecognitionEventLike,
  SpeechRecognitionLike,
  TriggerConfig,
  TriggerItem,
} from "../index.js";
import {
  classifyPasteKind,
  cloneTokens,
  createPromptEngine,
  createWebSpeechDictation,
  deserializeDraft,
  extractFilesFromClipboard,
  fuzzyFilterItems,
  getCursorFromTextOffset,
  isWebSpeechSupported,
  PromptHistory,
  reconcileSerializedChange,
  reconcileTextChange,
  sanitizeUrl,
  toAnthropicContentBlocks,
  toOpenAIContentParts,
  toVercelAIMessage,
} from "../index.js";
import {
  PromptBox,
  PromptBoxStopButton,
  PromptBoxVoiceButton,
  usePromptBox,
} from "../react/index.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

class MockSpeechRecognition implements SpeechRecognitionLike {
  static instances: MockSpeechRecognition[] = [];

  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;

  onstart: (() => void) | null = null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;

  started = false;
  stopped = false;
  aborted = false;

  constructor() {
    MockSpeechRecognition.instances.push(this);
  }

  start(): void {
    this.started = true;
    this.onstart?.();
  }

  stop(): void {
    this.stopped = true;
    this.onend?.();
  }

  abort(): void {
    this.aborted = true;
    this.onerror?.({ error: "aborted", message: "Aborted" });
    this.onend?.();
  }

  emitResult(results: Array<{ transcript: string; isFinal: boolean }>, resultIndex = 0): void {
    const list: Record<number, { isFinal: boolean; length: number; 0: { transcript: string } }> & {
      length: number;
    } = { length: results.length };
    results.forEach((r, idx) => {
      list[idx] = {
        isFinal: r.isFinal,
        length: 1,
        0: { transcript: r.transcript },
      };
    });
    this.onresult?.({ resultIndex, results: list });
  }
}

function createFakeAdapter(isSupported = true): DictationAdapter & {
  callbacks: DictationCallbacks | null;
  setState: (s: "idle" | "listening" | "error") => void;
  aborts: number;
  stops: number;
  starts: number;
} {
  let state: "idle" | "listening" | "error" = "idle";
  const fake = {
    isSupported,
    callbacks: null as DictationCallbacks | null,
    aborts: 0,
    stops: 0,
    starts: 0,
    getState: () => state,
    setState(s: "idle" | "listening" | "error") {
      state = s;
      fake.callbacks?.onStateChange?.(s);
    },
    start(cbs?: DictationCallbacks) {
      if (!isSupported) return false;
      fake.starts++;
      fake.callbacks = cbs ?? null;
      fake.setState("listening");
      return true;
    },
    stop() {
      fake.stops++;
      fake.setState("idle");
    },
    abort() {
      fake.aborts++;
      fake.callbacks?.onInterim?.("");
      fake.setState("idle");
    },
  };
  return fake;
}

describe("audit fixes & security hardening (v1.4.0)", () => {
  it("strips __proto__, constructor, and prototype keys and handles circular refs in cloneTokens and deserializeDraft", () => {
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;
    const mention: MentionToken = {
      id: "m1",
      kind: "mention",
      trigger: "@",
      value: "a.ts",
      label: "a.ts",
      meta: JSON.parse(
        '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"safe":42}',
      ),
      data: circular,
    };

    const cloned = cloneTokens([mention]);
    const clonedMention = cloned[0] as MentionToken;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(clonedMention.meta as object, "__proto__")).toBe(false);
    expect(Object.hasOwn(clonedMention.meta as object, "constructor")).toBe(false);
    expect(Object.hasOwn(clonedMention.meta as object, "prototype")).toBe(false);
    expect(clonedMention.meta?.safe).toBe(42);
    expect(clonedMention.data?.ok).toBe(true);
    expect(clonedMention.data?.self).toBe(clonedMention.data);

    const rawDraft =
      '{"version":1,"tokens":[{"id":"m2","kind":"mention","trigger":"@","value":"x","label":"x","meta":{"__proto__":{"p":1},"nested":{"constructor":{"x":1},"ok":"yes"}},"data":{"prototype":{"z":1},"n":1}}],"pasteAttachments":[],"updatedAt":123}';
    const draft = deserializeDraft(rawDraft);
    const tok = draft?.tokens[0] as MentionToken;
    expect(({} as Record<string, unknown>).p).toBeUndefined();
    expect(Object.hasOwn(tok.meta as object, "__proto__")).toBe(false);
    expect(Object.hasOwn(tok.meta?.nested as object, "constructor")).toBe(false);
    expect((tok.meta?.nested as Record<string, unknown> | undefined)?.ok).toBe("yes");
    expect(Object.hasOwn(tok.data as object, "prototype")).toBe(false);
    expect(tok.data?.n).toBe(1);
  });

  it("never splits UTF-16 surrogate pairs in reconcileTextChange or reconcileSerializedChange", () => {
    const tokens = [{ id: "t1", kind: "text" as const, text: "a😀b" }];
    const r1 = reconcileTextChange(tokens, "a😎b", 3);
    expect(r1.tokens[0]).toMatchObject({ kind: "text", text: "a😎b" });

    const r2 = reconcileSerializedChange(
      [{ id: "m1", kind: "mention", trigger: "@", value: "a😀", label: "a😀" }],
      "@a😎",
    );
    expect(
      r2.tokens.every(
        (t) =>
          !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
            t.kind === "text" ? t.text : "",
          ),
      ),
    ).toBe(true);
    expect(
      r2.tokens
        .map((t) => (t.kind === "text" ? t.text : t.kind === "paste" ? t.text : t.value))
        .join(""),
    ).toBe("@a😎");
  });

  it("handles NaN/Infinity offsets in getCursorFromTextOffset and undefined file.type in extractFilesFromClipboard", () => {
    const tokens = [{ id: "t1", kind: "text" as const, text: "hello" }];
    expect(getCursorFromTextOffset(tokens, Number.NaN)).toEqual({ tokenIndex: 0, offset: 0 });
    expect(getCursorFromTextOffset(tokens, Number.POSITIVE_INFINITY)).toEqual({
      tokenIndex: 0,
      offset: 0,
    });

    const dt = {
      files: {
        length: 1,
        item: () => ({ name: "doc.bin", size: 4 }) as unknown as File,
      },
    } as unknown as DataTransfer;
    const files = extractFilesFromClipboard(dt);
    expect(files).toHaveLength(1);
    expect(files[0]?.type).toBe("application/octet-stream");
  });

  it("avoids catastrophic regex backtracking in classifyPasteKind SQL detection", () => {
    const pathological = `${"SELECT ".repeat(10_000)}end`;
    const start = performance.now();
    const kind = classifyPasteKind(pathological);
    expect(performance.now() - start).toBeLessThan(200);
    expect(kind).toBe("Pasted text");
    expect(classifyPasteKind("SELECT * FROM users;\nWHERE id = 1;")).toBe("Code");
  });

  it("fixes fuzzyFilterItems valueScore penalty bug and resets history nav on removeToken / inline expandPaste", () => {
    const items: TriggerItem[] = [
      { id: "1", label: "x_alpha", value: "alpha_x" },
      { id: "2", label: "alpha", value: "zzz" },
    ];
    expect(fuzzyFilterItems(items, "alpha", 2)[0]?.id).toBe("2");

    // Ensure valueScore slightly higher than labelScore never lowers bestScore
    const itemA: TriggerItem = { id: "a", label: "ab_test", value: "ab_tes" };
    const itemB: TriggerItem = { id: "b", label: "ab_test_long", value: "zzz" };
    expect(fuzzyFilterItems([itemA, itemB], "ab", 2).map((i) => i.id)).toEqual(["a", "b"]);

    const engine = createPromptEngine({
      pasteMode: "inline",
      collapsePasteLines: 2,
    });
    engine.insertToken({
      id: "m_rem",
      kind: "mention",
      trigger: "@",
      value: "src/a.ts",
      label: "a.ts",
    });
    engine.paste("l1\nl2\nl3");
    engine.submit();

    expect(engine.recallPreviousPrompt()).toBe(true);
    expect(engine.getSnapshot().historyIndex).toBe(0);
    engine.removeToken("m_rem");
    expect(engine.getSnapshot().historyIndex).toBe(-1);

    expect(engine.recallPreviousPrompt()).toBe(true);
    const pasteTok = engine.getSnapshot().tokens.find((t) => t.kind === "paste");
    expect(pasteTok).toBeDefined();
    engine.expandPaste(pasteTok!.id);
    expect(engine.getSnapshot().historyIndex).toBe(-1);
  });

  it("swaps reversed selectionRange on paste and guards non-array async trigger results & negative maxResults", async () => {
    const engine = createPromptEngine({
      triggers: [
        {
          char: "@",
          maxResults: -3,
          items: async () => null as unknown as TriggerItem[],
        },
      ],
    });
    engine.insertText("hello world");
    engine.paste("TEST", { start: 11, end: 6 });
    expect(engine.getSnapshot().displayText).toBe("hello TEST");

    engine.setText("@a", 2);
    await waitFor(() => expect(engine.getSnapshot().triggerLoading).toBe(false));
    expect(engine.getSnapshot().triggerItems).toEqual([]);
  });

  it("sanitizes URLs strictly rejecting javascript:, vbscript:, data:text/html, data:image/svg+xml, and control-char obfuscation", () => {
    expect(sanitizeUrl("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(sanitizeUrl("http://example.com/a.png")).toBe("http://example.com/a.png");
    expect(sanitizeUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(sanitizeUrl("data:application/pdf;base64,AAAA")).toBe(
      "data:application/pdf;base64,AAAA",
    );
    expect(sanitizeUrl("data:application/pdf;base64,AAAA", { imageOnlyData: true })).toBeNull();
    expect(sanitizeUrl("blob:https://example.com/123")).toBeNull();
    expect(sanitizeUrl("blob:https://example.com/123", { allowBlob: true })).toBe(
      "blob:https://example.com/123",
    );
    expect(sanitizeUrl("blob:null/550e8400-e29b-41d4-a716-446655440000", { allowBlob: true })).toBe(
      "blob:null/550e8400-e29b-41d4-a716-446655440000",
    );
    expect(parseBase64DataUrl("https://evil.com/;base64,abc")).toBeNull();
    expect(parseBase64DataUrl("data:image/png;base64,AAAA")).toEqual({
      mimeType: "image/png",
      data: "AAAA",
    });
    expect(sanitizeUrl("/uploads/a.png", { allowRelative: true })).toBe("/uploads/a.png");
    expect(sanitizeUrl("//evil.com/a.png", { allowRelative: true })).toBeNull();

    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "  java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "vbscript:msgbox(1)",
      "blob:javascript:alert(1)",
      "blob:data:text/html,hi",
      "data:text/html,<script>alert(1)</script>",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "data:application/xhtml+xml,<html/>",
      "file:///etc/passwd",
    ]) {
      expect(sanitizeUrl(bad, { allowBlob: true, allowRelative: true })).toBeNull();
    }
  });

  it("omits unsafe previewUrl images in <PromptBox.Attachments> and safely formats circular/BigInt TokenPreview metadata", () => {
    const engine = createPromptEngine();
    engine.addAttachments([
      {
        id: "bad1",
        name: "xss.png",
        type: "image/png",
        size: 10,
        previewUrl: "javascript:alert(1)",
      },
      {
        id: "bad2",
        name: "svg.svg",
        type: "image/svg+xml",
        size: 10,
        previewUrl: "data:image/svg+xml;base64,PHN2Zz4=",
      },
      {
        id: "ok1",
        name: "safe.png",
        type: "image/png",
        size: 10,
        previewUrl: "https://example.com/safe.png",
      },
    ]);

    const circularMeta: Record<string, unknown> = { count: BigInt(42) };
    circularMeta.self = circularMeta;
    engine.insertToken({
      id: "tok_big",
      kind: "mention",
      trigger: "@",
      value: "big",
      label: "big",
      meta: circularMeta,
    });

    const { container } = render(
      <PromptBox engine={engine}>
        <PromptBox.Attachments />
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay data-testid="safe-overlay" />
          <PromptBox.Input aria-label="Safe Input" />
        </div>
        <PromptBox.TokenPreview />
      </PromptBox>,
    );

    const imgs = container.querySelectorAll("img[data-attachment-preview]");
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute("src")).toBe("https://example.com/safe.png");
    expect(screen.getByText("xss.png")).toBeTruthy();

    // Inspect token with BigInt + circular meta without throwing
    const chip = screen
      .getByTestId("safe-overlay")
      .querySelector('[data-promptbox-token-id="tok_big"]') as HTMLElement;
    vi.spyOn(chip, "getBoundingClientRect").mockReturnValue({
      top: 10,
      left: 10,
      bottom: 30,
      right: 60,
      width: 50,
      height: 20,
      x: 10,
      y: 10,
      toJSON: () => ({}),
    } as DOMRect);
    const textarea = screen.getByLabelText("Safe Input");
    fireEvent.mouseDown(textarea, { clientX: 20, clientY: 20 });
    expect(() => fireEvent.click(textarea, { clientX: 20, clientY: 20 })).not.toThrow();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("handles DOMStringList drag types without .includes and inspectToken when CSS.escape is absent", () => {
    const origCss = globalThis.CSS;
    vi.stubGlobal("CSS", undefined);
    try {
      const boxRef: { current: ReturnType<typeof usePromptBox> | null } = { current: null };
      function Harness() {
        const box = usePromptBox({
          initialTokens: [
            { id: 'weird\\"id', kind: "mention", trigger: "@", value: "w", label: "w" },
          ],
        });
        boxRef.current = box;
        return (
          <div data-testid="drag-root" {...box.getRootProps()}>
            <textarea {...box.getInputProps({ "aria-label": "Drag Input" })} />
            <span data-promptbox-token-id='weird\"id'>@w</span>
          </div>
        );
      }
      render(<Harness />);
      const root = screen.getByTestId("drag-root");
      fireEvent.dragOver(root, {
        dataTransfer: {
          types: {
            0: "Files",
            length: 1,
            contains: (v: string) => v === "Files",
          },
        },
      });
      expect(root.getAttribute("data-dragging")).toBe("true");
      act(() => {
        boxRef.current!.inspectToken({
          id: 'weird\\"id',
          kind: "mention",
          trigger: "@",
          value: "w",
          label: "w",
        });
      });
      expect(boxRef.current!.activePreviewToken?.token.id).toBe('weird\\"id');
    } finally {
      vi.stubGlobal("CSS", origCss);
    }
  });
});

describe("sent-prompt history (v1.4.0)", () => {
  it("supports maxSentHistory (including 0), consecutive dedupe, recallPreviousPrompt, recallNextPrompt, and getSentHistory copy", () => {
    const disabledHistory = createPromptEngine({ maxSentHistory: 0 });
    disabledHistory.insertText("secret");
    disabledHistory.submit();
    expect(disabledHistory.getSentHistory()).toEqual([]);
    expect(disabledHistory.recallPreviousPrompt()).toBe(false);

    const engine = createPromptEngine({
      maxHistory: 10,
      maxSentHistory: 2, // takes precedence over maxHistory
    });

    for (const msg of ["first", "second", "second", "third"]) {
      engine.insertText(msg);
      engine.submit();
    }

    const hist = engine.getSentHistory();
    expect(hist).toEqual(["second", "third"]);
    (hist as string[]).push("mutated");
    expect(engine.getSentHistory()).toEqual(["second", "third"]);

    // Draft preserved across recall and restored past newest
    engine.insertText("unsent draft");
    expect(engine.recallPreviousPrompt()).toBe(true);
    expect(engine.getSnapshot().displayText).toBe("third");
    expect(engine.recallPreviousPrompt()).toBe(true);
    expect(engine.getSnapshot().displayText).toBe("second");
    expect(engine.recallPreviousPrompt()).toBe(false);
    expect(engine.recallNextPrompt()).toBe(true);
    expect(engine.getSnapshot().displayText).toBe("third");
    expect(engine.recallNextPrompt()).toBe(true);
    expect(engine.getSnapshot().displayText).toBe("unsent draft");
    expect(engine.recallNextPrompt()).toBe(false);

    // clear() resets history navigation cleanly
    expect(engine.recallPreviousPrompt()).toBe(true);
    engine.clear();
    expect(engine.getSnapshot().historyIndex).toBe(-1);
    expect(engine.recallNextPrompt()).toBe(false);

    const h = new PromptHistory(0, ["a"]);
    expect(h.getEntries()).toEqual([]);
    h.clear();
    expect(h.getIndex()).toBe(-1);
  });

  it("respects multiline caret position, open popover, and IME composition on ArrowUp/ArrowDown", () => {
    const triggers: TriggerConfig[] = [
      { char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] },
    ];
    render(
      <PromptBox initialHistory={["older", "newer"]} triggers={triggers}>
        <PromptBox.Input aria-label="ML Input" />
        <PromptBox.Popover />
      </PromptBox>,
    );
    const input = screen.getByLabelText("ML Input") as HTMLTextAreaElement;

    // Multiline: ArrowUp on line 2 does NOT recall
    fireEvent.change(input, { target: { value: "line1\nline2", selectionStart: 11 } });
    input.setSelectionRange(11, 11);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("line1\nline2");

    // ArrowUp on line 1 DOES recall
    input.setSelectionRange(2, 2);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("newer");

    // ArrowDown past newest restores multiline draft
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.value).toBe("line1\nline2");

    // IME composing blocks history recall
    input.setSelectionRange(0, 0);
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("line1\nline2");
    fireEvent.compositionEnd(input, { target: { value: "line1\nline2", selectionStart: 0 } });

    // Open popover captures ArrowUp/ArrowDown instead of history
    fireEvent.change(input, { target: { value: "@a", selectionStart: 2 } });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("@a");
  });
});

describe("voice dictation (v1.4.0)", () => {
  it("handles unsupported runtimes and SSR cleanly", () => {
    expect(isWebSpeechSupported(null)).toBe(false);
    expect(isWebSpeechSupported({})).toBe(false);

    const onError = vi.fn<(err: DictationError) => void>();
    const adapter = createWebSpeechDictation({ host: null, onError });
    expect(adapter.isSupported).toBe(false);
    expect(adapter.start()).toBe(false);
    expect(adapter.getState()).toBe("error");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "not-supported" }));
  });

  it("wraps webkitSpeechRecognition with interim/final separation, dedupe, error handling, and full cleanup", () => {
    MockSpeechRecognition.instances = [];
    const onInterim = vi.fn();
    const onFinal = vi.fn();
    const onError = vi.fn();
    const onStateChange = vi.fn();

    const adapter = createWebSpeechDictation({
      host: {
        webkitSpeechRecognition:
          MockSpeechRecognition as unknown as new () => SpeechRecognitionLike,
      },
      lang: "en-US",
      continuous: true,
      interimResults: true,
      onInterim,
      onFinal,
      onError,
      onStateChange,
    });

    expect(adapter.isSupported).toBe(true);
    expect(adapter.start()).toBe(true);
    // Duplicate start ignored while listening
    expect(adapter.start()).toBe(false);

    const rec = MockSpeechRecognition.instances[0]!;
    expect(rec.lang).toBe("en-US");
    expect(rec.continuous).toBe(true);
    expect(rec.interimResults).toBe(true);
    expect(adapter.getState()).toBe("listening");

    rec.emitResult([{ transcript: "hel", isFinal: false }]);
    expect(onInterim).toHaveBeenLastCalledWith("hel");
    expect(onFinal).not.toHaveBeenCalled();

    rec.emitResult(
      [
        { transcript: "hello world", isFinal: true },
        { transcript: "next", isFinal: false },
      ],
      0,
    );
    expect(onFinal).toHaveBeenCalledWith("hello world");
    expect(onInterim).toHaveBeenLastCalledWith("next");

    // Intentional abort must NOT emit error
    adapter.abort();
    expect(rec.aborted).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    expect(adapter.getState()).toBe("idle");
    // Listeners nulled out to prevent leaks
    expect(rec.onresult).toBeNull();
    expect(rec.onerror).toBeNull();
    expect(rec.onend).toBeNull();
    expect(rec.onstart).toBeNull();

    // Real error transitions to error state
    expect(adapter.start()).toBe(true);
    const rec2 = MockSpeechRecognition.instances[1]!;
    rec2.onerror?.({ error: "not-allowed" });
    expect(adapter.getState()).toBe("error");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "not-allowed" }));
    adapter.stop();
    expect(rec2.stopped).toBe(true);
    expect(rec2.onresult).toBeNull();
  });

  it("renders <PromptBox.VoiceButton /> with ARIA, interim preview, non-clobbering insertion, and unmount cleanup", () => {
    expect(PromptBox.VoiceButton).toBe(PromptBoxVoiceButton);

    const ssrHtml = renderToString(
      <PromptBox>
        <PromptBox.VoiceButton />
      </PromptBox>,
    );
    expect(ssrHtml).toContain('data-promptbox-voice="true"');
    expect(ssrHtml).toContain('aria-pressed="false"');

    const adapter = createFakeAdapter(true);
    const onInterim = vi.fn();
    const onTranscript = vi.fn();

    const { unmount } = render(
      <PromptBox initialValue="Hello">
        <PromptBox.Input aria-label="Voice Input" />
        <PromptBox.VoiceButton
          adapter={adapter}
          onInterimTranscript={onInterim}
          onTranscript={onTranscript}
        >
          {({ isListening, interimTranscript }) => (
            <span>{isListening ? `Listening: ${interimTranscript}` : "Mic"}</span>
          )}
        </PromptBox.VoiceButton>
      </PromptBox>,
    );

    const input = screen.getByLabelText("Voice Input") as HTMLTextAreaElement;
    const btn = screen.getByRole("button", { name: "Start voice dictation" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect((btn as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(btn);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.getAttribute("aria-label")).toBe("Stop voice dictation");

    // Interim transcript updates preview without mutating editor value
    act(() => adapter.callbacks?.onInterim?.("world..."));
    expect(input.value).toBe("Hello");
    expect(btn.textContent).toBe("Listening: world...");
    expect(btn.getAttribute("data-interim")).toBe("world...");
    expect(onInterim).toHaveBeenCalledWith("world...");

    // User types while listening; final transcript appends without clobbering user edit
    fireEvent.change(input, { target: { value: "Hello there", selectionStart: 11 } });
    act(() => adapter.callbacks?.onFinal?.("general kenobi"));
    expect(input.value).toBe("Hello there general kenobi");
    expect(onTranscript).toHaveBeenCalledWith("general kenobi");

    // Undo removes just the dictated phrase
    fireEvent.keyDown(input, { key: "z", metaKey: true });
    expect(input.value).toBe("Hello there");

    // Unmount aborts active session
    unmount();
    expect(adapter.aborts).toBeGreaterThanOrEqual(1);
  });

  it("disables <PromptBox.VoiceButton /> when unsupported or streaming and aborts when streaming starts", () => {
    const unsupported = createFakeAdapter(false);
    render(
      <PromptBox>
        <PromptBox.VoiceButton adapter={unsupported} />
      </PromptBox>,
    );
    expect(
      (screen.getByRole("button", { name: "Start voice dictation" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    cleanup();

    const active = createFakeAdapter(true);
    const { rerender } = render(
      <PromptBox isStreaming={false}>
        <PromptBox.VoiceButton adapter={active} />
      </PromptBox>,
    );
    const btn = screen.getByRole("button", { name: "Start voice dictation" }) as HTMLButtonElement;
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-pressed")).toBe("true");

    rerender(
      <PromptBox isStreaming>
        <PromptBox.VoiceButton adapter={active} />
      </PromptBox>,
    );
    expect(active.aborts).toBeGreaterThanOrEqual(1);
    expect(btn.disabled).toBe(true);
  });
});

describe("AI SDK multimodal serializers (v1.4.0)", () => {
  const samplePayload: PromptSubmitPayload = Object.freeze({
    text: "Explain @src/app.ts",
    displayText: "Explain @app.ts",
    tokens: Object.freeze([]) as unknown as PromptSubmitPayload["tokens"],
    mentions: Object.freeze([
      Object.freeze({
        id: "m1",
        kind: "mention" as const,
        trigger: "@",
        value: "src/app.ts",
        label: "app.ts",
      }),
    ]) as unknown as PromptSubmitPayload["mentions"],
    commands: Object.freeze([
      Object.freeze({
        id: "c1",
        kind: "command" as const,
        trigger: "/",
        value: "review",
        label: "review",
      }),
    ]) as unknown as PromptSubmitPayload["commands"],
    pastes: Object.freeze([]) as unknown as PromptSubmitPayload["pastes"],
    attachments: Object.freeze([
      Object.freeze({
        id: "img_https",
        name: "arch.png",
        type: "image/png",
        size: 100,
        previewUrl: "https://cdn.example.com/arch.png",
      }),
      Object.freeze({
        id: "img_b64",
        name: "chart.jpg",
        type: "image/jpg",
        size: 200,
        previewUrl: "data:image/jpg;base64,QUJD",
      }),
      Object.freeze({
        id: "pdf_b64",
        name: "spec.pdf",
        type: "application/pdf",
        size: 300,
        previewUrl: "data:application/pdf;base64,UERG",
      }),
      Object.freeze({
        id: "local_blob",
        name: "local.png",
        type: "image/png",
        size: 50,
        previewUrl: "blob:https://app.example.com/uuid",
      }),
      Object.freeze({
        id: "unsafe_js",
        name: "evil.png",
        type: "image/png",
        size: 10,
        previewUrl: "java\tscript:alert(1)",
      }),
      Object.freeze({
        id: "unsafe_html",
        name: "evil.html",
        type: "text/html",
        size: 10,
        previewUrl: "data:text/html,<script>alert(1)</script>",
      }),
      Object.freeze({
        id: "unsafe_svg",
        name: "evil.svg",
        type: "image/svg+xml",
        size: 10,
        previewUrl: "data:image/svg+xml;base64,PHN2Zz4=",
      }),
    ]) as unknown as PromptSubmitPayload["attachments"],
  });

  it("serializes to Vercel AI, OpenAI, and Anthropic shapes without mutating input or leaking unsafe URLs", () => {
    const vercel = toVercelAIMessage(samplePayload, { includeContext: true });
    expect(vercel.role).toBe("user");
    expect(vercel.content).toEqual([
      { type: "text", text: "Explain @src/app.ts" },
      { type: "text", text: "Command: /review\nContext (app.ts): @src/app.ts" },
      {
        type: "image",
        image: "https://cdn.example.com/arch.png",
        mediaType: "image/png",
        mimeType: "image/png",
      },
      {
        type: "image",
        image: "data:image/jpg;base64,QUJD",
        mediaType: "image/jpg",
        mimeType: "image/jpg",
      },
      {
        type: "file",
        data: "data:application/pdf;base64,UERG",
        mediaType: "application/pdf",
        mimeType: "application/pdf",
        filename: "spec.pdf",
      },
      { type: "text", text: "[Attached file: local.png (image/png)]" },
    ]);

    const openai = toOpenAIContentParts(samplePayload, {
      imageDetail: "high",
      onUnsafeUrl: "placeholder",
      includeFilePlaceholders: false,
    });
    expect(openai).toEqual([
      { type: "text", text: "Explain @src/app.ts" },
      {
        type: "image_url",
        image_url: { url: "https://cdn.example.com/arch.png", detail: "high" },
      },
      {
        type: "image_url",
        image_url: { url: "data:image/jpg;base64,QUJD", detail: "high" },
      },
      {
        type: "file",
        file: { filename: "spec.pdf", file_data: "data:application/pdf;base64,UERG" },
      },
      { type: "text", text: "[Attachment omitted: evil.png]" },
      { type: "text", text: "[Attachment omitted: evil.html]" },
      { type: "text", text: "[Attachment omitted: evil.svg]" },
    ]);

    const anthropic = toAnthropicContentBlocks(samplePayload);
    expect(anthropic).toEqual([
      { type: "text", text: "Explain @src/app.ts" },
      {
        type: "image",
        source: { type: "url", url: "https://cdn.example.com/arch.png" },
      },
      {
        type: "image",
        source: { type: "base64", media_type: "image/jpeg", data: "QUJD" },
      },
      {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: "UERG" },
        title: "spec.pdf",
      },
      { type: "text", text: "[Attached file: local.png (image/png)]" },
    ]);

    // Unsupported Anthropic base64 image MIME falls back to placeholder instead of invalid media_type
    const bmpBlocks = toAnthropicContentBlocks({
      text: "bmp",
      attachments: [
        {
          id: "bmp1",
          name: "old.bmp",
          type: "image/bmp",
          size: 5,
          previewUrl: "data:image/bmp;base64,Qk1Q",
        },
      ],
    });
    expect(bmpBlocks).toEqual([
      { type: "text", text: "bmp" },
      { type: "text", text: "[Attached file: old.bmp (image/bmp)]" },
    ]);
  });

  it("throws on unsafe URLs when onUnsafeUrl='throw' and supports custom resolveAttachmentUrl", () => {
    expect(() => toVercelAIMessage(samplePayload, { onUnsafeUrl: "throw" })).toThrow(TypeError);
    expect(() => toOpenAIContentParts(samplePayload, { onUnsafeUrl: "throw" })).toThrow(TypeError);
    expect(() => toAnthropicContentBlocks(samplePayload, { onUnsafeUrl: "throw" })).toThrow(
      TypeError,
    );

    const custom = toOpenAIContentParts(
      {
        text: "look",
        attachments: [{ id: "1", name: "x.png", type: "image/png", size: 5 }],
      },
      { resolveAttachmentUrl: () => "https://signed.example.com/x.png" },
    );
    expect(custom).toEqual([
      { type: "text", text: "look" },
      { type: "image_url", image_url: { url: "https://signed.example.com/x.png" } },
    ]);
  });
});

describe("streaming / stop ergonomics (v1.4.0)", () => {
  it("guards double submit while streaming, supports Escape -> onStop (popover first), and renders <PromptBox.StopButton />", () => {
    expect(PromptBox.StopButton).toBe(PromptBoxStopButton);

    const onSubmit = vi.fn();
    const onStop = vi.fn();
    const triggers: TriggerConfig[] = [
      { char: "@", items: [{ id: "1", label: "app.ts", value: "src/app.ts" }] },
    ];

    const { rerender } = render(
      <PromptBox isStreaming={false} onSubmit={onSubmit} onStop={onStop} triggers={triggers}>
        <PromptBox.Input aria-label="Stream Input" />
        <PromptBox.Popover />
        <PromptBox.StopButton />
        <PromptBox.StopButton hideWhenIdle data-testid="hide-idle-stop" />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Stream Input") as HTMLTextAreaElement;
    const stopBtn = screen.getByRole("button", { name: "Stop generating" }) as HTMLButtonElement;
    expect(stopBtn.disabled).toBe(true);
    expect(screen.queryByTestId("hide-idle-stop")).toBeNull();

    // Streaming enabled
    rerender(
      <PromptBox isStreaming onSubmit={onSubmit} onStop={onStop} triggers={triggers}>
        <PromptBox.Input aria-label="Stream Input" />
        <PromptBox.Popover />
        <PromptBox.StopButton />
        <PromptBox.StopButton hideWhenIdle data-testid="hide-idle-stop" />
      </PromptBox>,
    );

    const root = input.closest("[data-streaming]");
    expect(root?.getAttribute("data-streaming")).toBe("true");
    expect(stopBtn.disabled).toBe(false);
    expect(screen.getByTestId("hide-idle-stop")).toBeTruthy();

    // Enter does not accidentally submit while streaming; draft stays intact
    fireEvent.change(input, { target: { value: "follow-up", selectionStart: 9 } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe("follow-up");

    // Open popover: Escape closes popover first, NOT onStop
    fireEvent.change(input, { target: { value: "@a", selectionStart: 2 } });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onStop).not.toHaveBeenCalled();

    // Second Escape (no popover, no preview) invokes onStop
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onStop).toHaveBeenCalledTimes(1);

    // StopButton click invokes onStop
    fireEvent.click(stopBtn);
    expect(onStop).toHaveBeenCalledTimes(2);
  });
});
