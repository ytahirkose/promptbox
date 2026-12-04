import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import {
  PromptHistory,
  UndoStack,
  analyzePaste,
  countLines,
  createPromptEngine,
  deleteBackward,
  detectActiveTrigger,
  expandPasteToken,
  extractFilesFromClipboard,
  fuzzyFilterItems,
  getCursorFromTextOffset,
  getCursorTextOffset,
  getDisplayText,
  insertText,
  insertToken,
  reconcileTextChange,
  removeToken,
  serializeTokens,
} from "../index.js";
import type {
  CommandToken,
  MentionToken,
  PasteToken,
  PromptSubmitPayload,
  TriggerConfig,
  TriggerItem,
} from "../index.js";
import { PromptBox } from "../react/index.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FILE_ITEMS: TriggerItem[] = [
  { id: "1", label: "app.ts", value: "src/app.ts", description: "Entry file" },
  { id: "2", label: "auth_middleware.ts", value: "src/auth_middleware.ts" },
  { id: "3", label: "README.md", value: "README.md" },
  { id: "4", label: "api_client.ts", value: "src/api_client.ts" },
];

const COMMAND_ITEMS: TriggerItem[] = [
  { id: "c1", label: "review", value: "review", description: "Review changes" },
  { id: "c2", label: "refactor", value: "refactor", description: "Refactor code" },
  { id: "c3", label: "explain", value: "explain", description: "Explain selection" },
];

const DEFAULT_TRIGGERS: TriggerConfig[] = [
  { char: "@", items: FILE_ITEMS },
  { char: "/", tokenKind: "command", items: COMMAND_ITEMS },
];

describe("core/tokens", () => {
  it("inserts text and normalizes adjacent text tokens", () => {
    let tokens = insertText([], { tokenIndex: 0, offset: 0 }, "Hello").tokens;
    tokens = insertText(tokens, { tokenIndex: 0, offset: 5 }, " world").tokens;
    expect(tokens).toHaveLength(1);
    expect(getDisplayText(tokens)).toBe("Hello world");
    expect(serializeTokens(tokens)).toBe("Hello world");
  });

  it("inserts atomic mention/command tokens and serializes canonical values", () => {
    const t1 = insertText([], { tokenIndex: 0, offset: 0 }, "Check ");
    const mention: MentionToken = {
      id: "m1",
      kind: "mention",
      trigger: "@",
      value: "src/app.ts",
      label: "app.ts",
    };
    const t2 = insertToken(t1.tokens, t1.cursor, mention, { trailingSpace: true });
    const t3 = insertText(t2.tokens, t2.cursor, "now");

    expect(getDisplayText(t3.tokens)).toBe("Check @app.ts now");
    expect(serializeTokens(t3.tokens)).toBe("Check @src/app.ts now");
  });

  it("deletes atomic mention, command, and paste tokens as a single indivisible unit", () => {
    const mention: MentionToken = {
      id: "m1",
      kind: "mention",
      trigger: "@",
      value: "src/app.ts",
      label: "app.ts",
    };
    const cmd: CommandToken = {
      id: "c1",
      kind: "command",
      trigger: "/",
      value: "review",
      label: "review",
    };
    const paste: PasteToken = {
      id: "p1",
      kind: "paste",
      pasteKind: "JSON",
      text: '{"a":1}',
      lines: 1,
      chars: 7,
      label: "JSON · 1 line",
    };

    const r1 = insertToken([], { tokenIndex: 0, offset: 0 }, mention);
    const r2 = insertToken(r1.tokens, r1.cursor, cmd);
    const r3 = insertToken(r2.tokens, r2.cursor, paste);

    expect(getDisplayText(r3.tokens)).toBe("@app.ts/review[JSON · 1 line]");

    const afterPasteDel = deleteBackward(r3.tokens, r3.cursor);
    expect(afterPasteDel.deleted?.id).toBe("p1");
    expect(getDisplayText(afterPasteDel.tokens)).toBe("@app.ts/review");

    const afterCmdDel = deleteBackward(afterPasteDel.tokens, afterPasteDel.cursor);
    expect(afterCmdDel.deleted?.id).toBe("c1");
    expect(getDisplayText(afterCmdDel.tokens)).toBe("@app.ts");

    const afterMentionDel = deleteBackward(afterCmdDel.tokens, afterCmdDel.cursor);
    expect(afterMentionDel.deleted?.id).toBe("m1");
    expect(afterMentionDel.tokens).toHaveLength(0);
  });

  it("deletes UTF-16 surrogate pairs cleanly in one backspace", () => {
    const s = insertText([], { tokenIndex: 0, offset: 0 }, "hi 😀");
    const del = deleteBackward(s.tokens, s.cursor);
    expect(getDisplayText(del.tokens)).toBe("hi ");
  });

  it("removes tokens by id and expands collapsed paste tokens back to text", () => {
    const paste: PasteToken = {
      id: "p1",
      kind: "paste",
      pasteKind: "Code",
      text: "const x = 1;\nconst y = 2;",
      lines: 2,
      chars: 25,
      label: "Code · 2 lines",
    };
    const t1 = insertText([], { tokenIndex: 0, offset: 0 }, "Inspect:\n");
    const t2 = insertToken(t1.tokens, t1.cursor, paste);
    expect(getDisplayText(t2.tokens)).toBe("Inspect:\n[Code · 2 lines]");

    const expanded = expandPasteToken(t2.tokens, "p1");
    expect(expanded).toHaveLength(1);
    expect(expanded[0]?.kind).toBe("text");
    expect(getDisplayText(expanded)).toBe("Inspect:\nconst x = 1;\nconst y = 2;");

    const removed = removeToken(t2.tokens, "p1");
    expect(getDisplayText(removed)).toBe("Inspect:\n");
  });

  it("maps cursor offsets accurately and reconciles surrounding edits without breaking chips", () => {
    const mention: MentionToken = {
      id: "m1",
      kind: "mention",
      trigger: "@",
      value: "src/app.ts",
      label: "app.ts",
    };
    const s1 = insertText([], { tokenIndex: 0, offset: 0 }, "Fix ");
    const s2 = insertToken(s1.tokens, s1.cursor, mention);
    const s3 = insertText(s2.tokens, s2.cursor, " bug");
    // "Fix @app.ts bug" -> offset 4..11 is @app.ts
    expect(getCursorTextOffset(s3.tokens, s3.cursor)).toBe(15);

    const midCursor = getCursorFromTextOffset(s3.tokens, 4);
    expect(getCursorTextOffset(s3.tokens, midCursor)).toBe(4);

    // Edit text before the chip
    const edited = reconcileTextChange(s3.tokens, "Please fix @app.ts bug", 10);
    expect(edited.tokens.some((t) => t.kind === "mention" && t.id === "m1")).toBe(
      true,
    );
    expect(serializeTokens(edited.tokens)).toBe("Please fix @src/app.ts bug");
  });
});

describe("core/triggers", () => {
  it("never triggers on inline emails or URLs, but triggers after whitespace or start", () => {
    expect(detectActiveTrigger("user@example.com", DEFAULT_TRIGGERS)).toBeNull();
    expect(
      detectActiveTrigger("visit https://example.com/docs", DEFAULT_TRIGGERS),
    ).toBeNull();

    const startMention = detectActiveTrigger("@app", DEFAULT_TRIGGERS);
    expect(startMention?.char).toBe("@");
    expect(startMention?.query).toBe("app");
    expect(startMention?.startOffset).toBe(0);

    const inlineCmd = detectActiveTrigger("please\n/rev", DEFAULT_TRIGGERS);
    expect(inlineCmd?.char).toBe("/");
    expect(inlineCmd?.query).toBe("rev");
    expect(inlineCmd?.startOffset).toBe(7);

    const afterEmail = detectActiveTrigger(
      "user@example.com @auth",
      DEFAULT_TRIGGERS,
    );
    expect(afterEmail?.char).toBe("@");
    expect(afterEmail?.query).toBe("auth");
  });

  it("supports allowSpaces and minQueryLength trigger options", () => {
    const triggers: TriggerConfig[] = [
      { char: "@", items: FILE_ITEMS, allowSpaces: true, minQueryLength: 2 },
    ];
    expect(detectActiveTrigger("@a", triggers)).toBeNull();
    const match = detectActiveTrigger("@John Doe", triggers);
    expect(match?.query).toBe("John Doe");
  });

  it("ranks fuzzy matches as exact > prefix > word-boundary > subsequence", () => {
    const items: TriggerItem[] = [
      { id: "sub", label: "x_a_p_p_y.ts", value: "x_a_p_p_y.ts" },
      { id: "wb", label: "my_app_config.ts", value: "my_app_config.ts" },
      { id: "pre", label: "app_routes.ts", value: "app_routes.ts" },
      { id: "ex", label: "app", value: "app" },
    ];
    const ranked = fuzzyFilterItems(items, "app", 4);
    expect(ranked.map((i) => i.id)).toEqual(["ex", "pre", "wb", "sub"]);
  });
});

describe("core/paste", () => {
  it("classifies large JSON, Code, Log, and Pasted text payloads accurately", () => {
    const bigJson = JSON.stringify(
      { users: Array.from({ length: 15 }, (_, i) => ({ id: i, ok: true })) },
      null,
      2,
    );
    const jsonRes = analyzePaste(bigJson);
    expect(jsonRes.shouldCollapse).toBe(true);
    expect(jsonRes.token?.pasteKind).toBe("JSON");
    expect(jsonRes.token?.lines).toBe(countLines(bigJson));

    const bigCode = [
      "import { readFile } from 'node:fs/promises';",
      "export async function loadConfig(path: string) {",
      "  const raw = await readFile(path, 'utf8');",
      ...Array.from({ length: 10 }, (_, i) => `  const v${i} = ${i};`),
      "  return raw;",
      "}",
    ].join("\n");
    const codeRes = analyzePaste(bigCode);
    expect(codeRes.shouldCollapse).toBe(true);
    expect(codeRes.token?.pasteKind).toBe("Code");

    const bigLog = Array.from(
      { length: 14 },
      (_, i) => `2026-12-04T10:00:${String(i).padStart(2, "0")}Z [ERROR] Request failed`,
    ).join("\n");
    const logRes = analyzePaste(bigLog);
    expect(logRes.shouldCollapse).toBe(true);
    expect(logRes.token?.pasteKind).toBe("Log");

    const longProse = "word ".repeat(200);
    const proseRes = analyzePaste(longProse);
    expect(proseRes.shouldCollapse).toBe(true);
    expect(proseRes.token?.pasteKind).toBe("Pasted text");
  });

  it("keeps short pastes as plain normalized text and extracts clipboard files safely", () => {
    const small = analyzePaste("hello\r\nworld");
    expect(small.shouldCollapse).toBe(false);
    expect(small.text).toBe("hello\nworld");

    const img = new File(["pngdata"], "shot.png", { type: "image/png" });
    const createObjectURL = vi.fn(() => "blob:mock-url");
    vi.stubGlobal("URL", { ...URL, createObjectURL });

    const mockTransfer = {
      files: {
        length: 1,
        item: (i: number) => (i === 0 ? img : null),
      },
    } as unknown as DataTransfer;

    const extracted = extractFilesFromClipboard(mockTransfer);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.name).toBe("shot.png");
    expect(extracted[0]?.previewUrl).toBe("blob:mock-url");
    expect(extractFilesFromClipboard(null)).toEqual([]);
  });
});

describe("core/history & engine", () => {
  it("UndoStack restores deleted atomic chips and collapsed pastes and supports redo", () => {
    const stack = new UndoStack<string>(2);
    stack.push("s1");
    stack.push("s2");
    stack.push("s3"); // evicts s1 due to maxSize=2
    expect(stack.undo("s4")).toBe("s3");
    expect(stack.undo("s3")).toBe("s2");
    expect(stack.undo("s2")).toBeNull();
    expect(stack.redo("s2")).toBe("s3");

    const engine = createPromptEngine({ triggers: DEFAULT_TRIGGERS });
    engine.insertText("Hello ");
    engine.insertToken({
      kind: "mention",
      trigger: "@",
      value: "src/app.ts",
      label: "app.ts",
    });
    expect(engine.getSnapshot().displayText).toBe("Hello @app.ts");
    engine.deleteBackward();
    expect(engine.getSnapshot().displayText).toBe("Hello ");
    expect(engine.undo()).toBe(true);
    expect(engine.getSnapshot().displayText).toBe("Hello @app.ts");
    expect(engine.getSnapshot().tokens[1]?.kind).toBe("mention");
    expect(engine.redo()).toBe(true);
    expect(engine.getSnapshot().displayText).toBe("Hello ");
  });

  it("PromptHistory preserves unsent draft when navigating up and back down", () => {
    const history = new PromptHistory(50, ["first prompt", "second prompt"]);
    expect(history.navigateUp("unsent draft")).toBe("second prompt");
    expect(history.navigateUp("second prompt")).toBe("first prompt");
    expect(history.navigateDown()).toBe("second prompt");
    expect(history.navigateDown()).toBe("unsent draft");
    expect(history.navigateDown()).toBeNull();
  });

  it("guards against stale async trigger results when user types quickly", async () => {
    let resolveFirst!: (items: TriggerItem[]) => void;
    let resolveSecond!: (items: TriggerItem[]) => void;

    const asyncProvider = vi.fn((query: string) => {
      if (query === "a") {
        return new Promise<TriggerItem[]>((res) => {
          resolveFirst = res;
        });
      }
      return new Promise<TriggerItem[]>((res) => {
        resolveSecond = res;
      });
    });

    const engine = createPromptEngine({
      triggers: [{ char: "@", items: asyncProvider }],
    });

    engine.setText("@a", 2);
    expect(engine.getSnapshot().triggerLoading).toBe(true);

    engine.setText("@ab", 3);
    resolveSecond([{ id: "new", label: "ab_file.ts", value: "ab_file.ts" }]);
    await Promise.resolve();
    expect(engine.getSnapshot().triggerItems.map((i) => i.id)).toEqual(["new"]);
    expect(engine.getSnapshot().triggerLoading).toBe(false);

    // Resolving older query AFTER newer query must be ignored
    resolveFirst([{ id: "stale", label: "stale.ts", value: "stale.ts" }]);
    await Promise.resolve();
    expect(engine.getSnapshot().triggerItems.map((i) => i.id)).toEqual(["new"]);
  });

  it("submits structured payload with mentions, commands, expanded pastes, and attachments", () => {
    const onSubmit = vi.fn();
    const engine = createPromptEngine({
      triggers: DEFAULT_TRIGGERS,
      collapsePasteLines: 3,
      onSubmit,
    });

    engine.insertToken(
      { kind: "command", trigger: "/", value: "review", label: "review" },
      { trailingSpace: true },
    );
    engine.insertToken(
      { kind: "mention", trigger: "@", value: "src/app.ts", label: "app.ts" },
      { trailingSpace: true },
    );
    engine.paste("line1\nline2\nline3");

    const payload = engine.submit();
    expect(payload).not.toBeNull();
    expect(payload?.commands).toHaveLength(1);
    expect(payload?.mentions).toHaveLength(1);
    expect(payload?.pastes).toHaveLength(1);
    expect(payload?.text).toBe("/review @src/app.ts line1\nline2\nline3");
    expect(payload?.displayText).toBe("/review @app.ts [Pasted text · 3 lines]");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().isEmpty).toBe(true);
  });
});

describe("react/PromptBox", () => {
  it("suppresses Enter submit during IME/CJK composition and submits normally afterward", () => {
    const onSubmit = vi.fn();
    render(
      <PromptBox onSubmit={onSubmit}>
        <PromptBox.Input aria-label="Prompt input" />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Prompt input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "nihon", selectionStart: 5 } });

    // Start IME composition
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();

    // Safari fires compositionEnd just before confirming keydown Enter
    fireEvent.compositionEnd(input, { target: { value: "日本", selectionStart: 2 } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    // After composition settles, Enter submits cleanly
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 200);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0].text).toBe("日本");
  });

  it("supports keyboard trigger navigation, ARIA attributes, selection, and Escape dismiss", () => {
    const onSubmit = vi.fn();
    render(
      <PromptBox triggers={DEFAULT_TRIGGERS} onSubmit={onSubmit}>
        <PromptBox.Input aria-label="Composer" />
        <PromptBox.Popover />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Composer") as HTMLTextAreaElement;
    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");

    fireEvent.change(input, { target: { value: "Check @a", selectionStart: 8 } });
    const listbox = screen.getByRole("listbox");
    expect(listbox.getAttribute("data-open")).toBe("true");
    expect(input.getAttribute("aria-expanded")).toBe("true");

    const options = screen.getAllByRole("option");
    expect(options[0]?.getAttribute("data-active")).toBe("true");
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");

    // ArrowDown moves selection to second option, Enter inserts chip (does NOT submit!)
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]?.getAttribute("data-active")).toBe(
      "true",
    );

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input.value).toContain("@");

    // Typing slash opens command popover; Escape dismisses it
    fireEvent.change(input, {
      target: { value: `${input.value}/rev`, selectionStart: input.value.length + 4 },
    });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("handles atomic Backspace across chips and Cmd/Ctrl+Z undo restoration in DOM", () => {
    const onSubmit = vi.fn<(payload: PromptSubmitPayload) => void>();
    render(
      <PromptBox triggers={DEFAULT_TRIGGERS} onSubmit={onSubmit}>
        <PromptBox.Attachments />
        <PromptBox.Input aria-label="Composer" />
        <PromptBox.Popover />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Composer") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "@app", selectionStart: 4 } });
    fireEvent.keyDown(input, { key: "Tab" });

    expect(input.value).toBe("@app.ts ");
    // Backspace trailing space, then atomic Backspace over @app.ts chip
    fireEvent.change(input, { target: { value: "@app.ts", selectionStart: 7 } });
    input.setSelectionRange(7, 7);
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(input.value).toBe("");

    // Cmd+Z restores @app.ts as an actual MentionToken
    fireEvent.keyDown(input, { key: "z", metaKey: true });
    expect(input.value).toBe("@app.ts");

    fireEvent.keyDown(input, { key: "Enter" });
    const submitted = onSubmit.mock.calls[0]?.[0];
    expect(submitted?.mentions).toHaveLength(1);
    expect(submitted?.mentions[0]?.value).toBe("src/app.ts");
  });

  it("collapses pasted JSON into a chip, expands it on click, and handles file drops", () => {
    render(
      <PromptBox triggers={DEFAULT_TRIGGERS} collapsePasteLines={4}>
        <PromptBox.Attachments />
        <PromptBox.Input aria-label="Composer" />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Composer") as HTMLTextAreaElement;
    const jsonPayload = '{\n  "ok": true,\n  "count": 42,\n  "items": []\n}';

    fireEvent.paste(input, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? jsonPayload : ""),
        files: [],
      },
    });

    expect(input.value).toBe("[JSON · 5 lines]");
    const chip = screen
      .getAllByText("[JSON · 5 lines]")[0]!
      .closest("[data-token-kind]");
    expect(chip?.getAttribute("data-token-kind")).toBe("paste");

    fireEvent.click(screen.getByRole("button", { name: /Expand/i }));
    expect(input.value).toBe(jsonPayload);

    // Drop a file onto root
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.drop(input.parentElement!, {
      dataTransfer: {
        files: { length: 1, item: (i: number) => (i === 0 ? file : null) },
      },
    });
    expect(screen.getByText("notes.txt")).toBeTruthy();
  });

  it("navigates submitted prompt history with ArrowUp/ArrowDown while keeping unsent draft", () => {
    render(
      <PromptBox initialHistory={["old prompt 1", "old prompt 2"]}>
        <PromptBox.Input aria-label="Composer" />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Composer") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "my draft", selectionStart: 8 } });
    input.setSelectionRange(8, 8);

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("old prompt 2");

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("old prompt 1");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.value).toBe("old prompt 2");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.value).toBe("my draft");
  });

  it("opens trigger popover when clicking PromptBox.Trigger and renders cleanly under SSR", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const ssrHtml = renderToString(
      <PromptBox initialValue="Hello SSR" triggers={DEFAULT_TRIGGERS}>
        <PromptBox.Attachments />
        <PromptBox.Input aria-label="SSR Composer" />
        <PromptBox.Trigger char="@">Mention</PromptBox.Trigger>
        <PromptBox.Popover />
      </PromptBox>,
    );

    expect(ssrHtml).toContain("Hello SSR");
    expect(ssrHtml).toContain('role="combobox"');
    expect(ssrHtml).toContain('data-empty="false"');
    expect(errorSpy).not.toHaveBeenCalled();

    render(
      <PromptBox triggers={DEFAULT_TRIGGERS}>
        <PromptBox.Input aria-label="Live Composer" />
        <PromptBox.Trigger char="@">Mention</PromptBox.Trigger>
        <PromptBox.Popover />
      </PromptBox>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mention" }));
    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeTruthy();
    });
  });

  it("does not submit on Shift+Enter and supports Cmd+Shift+Z redo in DOM", () => {
    const onSubmit = vi.fn();
    render(
      <PromptBox triggers={DEFAULT_TRIGGERS} onSubmit={onSubmit}>
        <PromptBox.Input aria-label="Composer" />
        <PromptBox.Popover />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Composer") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "@app", selectionStart: 4 } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("@app.ts ");

    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "z", metaKey: true });
    expect(input.value).toBe("@app");

    fireEvent.keyDown(input, { key: "z", metaKey: true, shiftKey: true });
    expect(input.value).toBe("@app.ts ");
  });
});
