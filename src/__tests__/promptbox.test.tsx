import { Activity, StrictMode, createRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { renderToString } from "react-dom/server";
import {
  PromptHistory,
  UndoStack,
  analyzePaste,
  countLines,
  createPromptEngine,
  createStorageDraftAdapter,
  deleteBackward,
  deleteForward,
  deserializeDraft,
  detectActiveTrigger,
  estimatePromptTokens,
  estimateTextTokens,
  expandPasteToken,
  extractFilesFromClipboard,
  fuzzyFilterItems,
  getCaretCoordinates,
  getCursorFromTextOffset,
  getCursorTextOffset,
  getDisplayText,
  insertText,
  insertToken,
  reconcileSerializedChange,
  reconcileTextChange,
  removeToken,
  serializeDraft,
  serializeTokens,
  shouldSkipSyntheticFilenamePaste,
  snapOffsetOutsideAtomicToken,
} from "../index.js";
import type {
  AtomicToken,
  CommandToken,
  DraftAdapter,
  DraftStorageLike,
  MentionToken,
  PasteToken,
  PromptSubmitFailure,
  PromptSubmitPayload,
  RejectedFile,
  SerializedPromptDraft,
  TokenEstimate,
  TokenEstimateOptions,
  TriggerConfig,
  TriggerItem,
} from "../index.js";
import { PromptBox, PromptBoxTokenPreview, usePromptBox } from "../react/index.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CHIP_RECT = {
  top: 40,
  left: 80,
  bottom: 60,
  right: 160,
  width: 80,
  height: 20,
  x: 80,
  y: 40,
  toJSON: () => ({}),
};

/**
 * HighlightOverlay chips are `pointer-events: none`; clicks reach the textarea and
 * are hit-tested against chip rects. Simulate that by mocking the chip rect and
 * clicking the textarea at a point inside it.
 */
function clickChip(chip: HTMLElement): void {
  vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(CHIP_RECT as DOMRect);
  const root = chip.closest("[data-highlight-overlay]")?.parentElement;
  const textarea = root?.querySelector("textarea") as HTMLTextAreaElement;
  fireEvent.mouseDown(textarea, { clientX: 100, clientY: 50 });
  fireEvent.click(textarea, { clientX: 100, clientY: 50 });
}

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

  it("deletes atomic mention, command, and paste tokens backward as a single unit", () => {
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

  it("deletes atomic tokens and surrogate pairs forward with deleteForward", () => {
    const mention: MentionToken = {
      id: "m1",
      kind: "mention",
      trigger: "@",
      value: "src/app.ts",
      label: "app.ts",
    };
    const s1 = insertText([], { tokenIndex: 0, offset: 0 }, "😀 ");
    const s2 = insertToken(s1.tokens, s1.cursor, mention);
    const s3 = insertText(s2.tokens, s2.cursor, " end");

    // Offset 0 deletes surrogate pair 😀 cleanly
    const d1 = deleteForward(s3.tokens, 0);
    expect(getDisplayText(d1.tokens)).toBe(" @app.ts end");

    // Offset 1 sits right before @app.ts and deletes entire mention atomically
    const d2 = deleteForward(d1.tokens, 1);
    expect(d2.deleted?.id).toBe("m1");
    expect(getDisplayText(d2.tokens)).toBe("  end");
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

  it("maps cursor offsets accurately, snaps outside chips, and anchors ambiguous @@app.ts edits to caret", () => {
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
    expect(snapOffsetOutsideAtomicToken(s3.tokens, 5, "nearest")).toBe(4);
    expect(snapOffsetOutsideAtomicToken(s3.tokens, 9, "nearest")).toBe(11);

    // Edit text before the chip
    const edited = reconcileTextChange(s3.tokens, "Please fix @app.ts bug", 10);
    expect(edited.tokens.some((t) => t.kind === "mention" && t.id === "m1")).toBe(
      true,
    );
    expect(serializeTokens(edited.tokens)).toBe("Please fix @src/app.ts bug");

    // P0-4 regression: typing "@" at offset 0 before "@app.ts" ("@@app.ts", caret=1)
    // must insert "@" BEFORE the chip rather than teleporting to "@app.ts@"
    const chipOnly = insertToken([], { tokenIndex: 0, offset: 0 }, mention).tokens;
    const typedBefore = reconcileTextChange(chipOnly, "@@app.ts", 1);
    expect(typedBefore.tokens).toHaveLength(2);
    expect(typedBefore.tokens[0]?.kind).toBe("text");
    expect((typedBefore.tokens[0] as { text: string }).text).toBe("@");
    expect(typedBefore.tokens[1]?.id).toBe("m1");
    expect(serializeTokens(typedBefore.tokens)).toBe("@@src/app.ts");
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

describe("core/paste & attachments", () => {
  it("classifies large JSON, Code, Log, and Pasted text payloads accurately", () => {
    const bigJson = JSON.stringify(
      { users: Array.from({ length: 15 }, (_, i) => ({ id: i, ok: true })) },
      null,
      2,
    );
    const jsonRes = analyzePaste(bigJson);
    expect(jsonRes.shouldCollapse).toBe(true);
    expect(jsonRes.token?.pasteKind).toBe("JSON");
    expect(jsonRes.attachment?.kind).toBe("paste");
    expect(jsonRes.attachment?.lineCount).toBe(countLines(bigJson));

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
      (_, i) =>
        `2026-12-04T10:00:${String(i).padStart(2, "0")}Z [ERROR] Request failed`,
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

  it("detects synthetic image filenames in clipboard text/plain for dedupe", () => {
    const files = [
      { id: "a1", kind: "file" as const, name: "screenshot.png", type: "image/png", size: 10 },
    ];
    expect(shouldSkipSyntheticFilenamePaste("screenshot.png", files)).toBe(true);
    expect(shouldSkipSyntheticFilenamePaste("/tmp/screenshot.png", files)).toBe(true);
    expect(shouldSkipSyntheticFilenamePaste("real copied sentence", files)).toBe(false);
  });

  it("revokes blob preview URLs in removeAttachment, clear({ clearAttachments: true }), and destroy()", () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, revokeObjectURL });

    const engine = createPromptEngine();
    engine.addAttachments([
      {
        id: "b1",
        name: "one.png",
        type: "image/png",
        size: 10,
        previewUrl: "blob:url-1",
      },
      {
        id: "b2",
        name: "two.png",
        type: "image/png",
        size: 10,
        previewUrl: "blob:url-2",
      },
      {
        id: "ext",
        name: "remote.png",
        type: "image/png",
        size: 10,
        previewUrl: "https://example.com/remote.png",
      },
    ]);

    engine.removeAttachment("b1");
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:url-1");

    engine.clear({ clearAttachments: true });
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:url-2");

    // Also verify destroy() revokes active blob URLs without touching https:// URLs
    engine.addAttachments([
      {
        id: "b3",
        name: "three.png",
        type: "image/png",
        size: 10,
        previewUrl: "blob:url-3",
      },
    ]);
    engine.destroy();
    expect(revokeObjectURL).toHaveBeenCalledTimes(3);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:url-3");
  });

  it("validates accept, maxFileSize, and maxFiles and notifies onFileRejected", () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, revokeObjectURL });

    const onFileRejected = vi.fn<(rejected: RejectedFile[]) => void>();
    const onFilesAdded = vi.fn();
    const engine = createPromptEngine({
      accept: "image/*,.md",
      maxFileSize: 100,
      maxFiles: 2,
      onFileRejected,
      onFilesAdded,
    });

    engine.addAttachments([
      { id: "1", name: "a.png", type: "image/png", size: 50, previewUrl: "blob:ok1" },
      { id: "2", name: "bad.exe", type: "application/x-msdownload", size: 20 },
      { id: "3", name: "huge.png", type: "image/png", size: 500, previewUrl: "blob:huge" },
      { id: "4", name: "notes.md", type: "text/markdown", size: 40 },
      { id: "5", name: "extra.png", type: "image/png", size: 30, previewUrl: "blob:extra" },
    ]);

    expect(engine.getSnapshot().attachments.map((a) => a.id)).toEqual(["1", "4"]);
    expect(onFilesAdded).toHaveBeenCalledTimes(1);
    expect(onFileRejected).toHaveBeenCalledTimes(1);
    const rejected = onFileRejected.mock.calls[0]![0];
    expect(rejected.map((r) => r.reason)).toEqual([
      "accept",
      "maxFileSize",
      "maxFiles",
    ]);
    // Rejected blob URLs were cleaned up
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:huge");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:extra");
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

  it("PromptHistory preserves unsent draft strings and structured PromptToken[] chips/pastes", () => {
    const history = new PromptHistory(50, ["first prompt", "second prompt"]);
    expect(history.navigateUp("unsent draft")).toBe("second prompt");
    expect(history.navigateUp("second prompt")).toBe("first prompt");
    expect(history.navigateDown()).toBe("second prompt");
    expect(history.navigateDown()).toBe("unsent draft");
    expect(history.navigateDown()).toBeNull();

    // Structured token preservation in engine historyUp/historyDown
    const engine = createPromptEngine({
      triggers: DEFAULT_TRIGGERS,
      pasteMode: "inline",
      collapsePasteLines: 3,
    });
    engine.insertToken(
      { kind: "mention", trigger: "@", value: "src/app.ts", label: "app.ts" },
      { trailingSpace: true },
    );
    engine.paste("line1\nline2\nline3");
    engine.submit();

    // Start composing a new draft with its own collapsed paste and mention
    engine.insertToken(
      { kind: "mention", trigger: "@", value: "README.md", label: "README.md" },
      { trailingSpace: true },
    );
    engine.paste("draft1\ndraft2\ndraft3");

    expect(engine.historyUp()).toBe(true);
    expect(engine.getSnapshot().tokens.some((t) => t.kind === "mention" && t.value === "src/app.ts")).toBe(true);
    expect(engine.getSnapshot().tokens.some((t) => t.kind === "paste" && t.text === "line1\nline2\nline3")).toBe(true);

    expect(engine.historyDown()).toBe(true);
    expect(engine.getSnapshot().tokens.some((t) => t.kind === "mention" && t.value === "README.md")).toBe(true);
    expect(engine.getSnapshot().tokens.some((t) => t.kind === "paste" && t.text === "draft1\ndraft2\ndraft3")).toBe(true);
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

  it("submits structured payload with mentions, commands, expanded pastes, and attachments (inline mode)", () => {
    const onSubmit = vi.fn();
    const engine = createPromptEngine({
      triggers: DEFAULT_TRIGGERS,
      pasteMode: "inline",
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

  it("guards double submit while async onSubmit is pending and restores tokens/attachments/undo on failure or false", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let rejectPromise!: (err: Error) => void;
    let resolveFalse!: (val: boolean) => void;
    let callCount = 0;

    const engine = createPromptEngine({
      onSubmit: () => {
        callCount++;
        if (callCount === 1) {
          return new Promise<void>((_, rej) => {
            rejectPromise = rej;
          });
        }
        return new Promise<boolean>((res) => {
          resolveFalse = res;
        });
      },
    });

    engine.insertText("Keep ");
    engine.insertToken({
      kind: "mention",
      trigger: "@",
      value: "src/app.ts",
      label: "app.ts",
    });
    engine.addAttachments([
      { id: "f1", name: "log.txt", type: "text/plain", size: 12 },
    ]);

    expect(engine.getSnapshot().canUndo).toBe(true);

    const p1 = engine.submit();
    expect(p1).not.toBeNull();
    expect(engine.getSnapshot().isSubmitting).toBe(true);
    expect(engine.getSnapshot().isEmpty).toBe(true);

    // Concurrent double submit is ignored while in-flight
    expect(engine.submit()).toBeNull();
    expect(callCount).toBe(1);

    // Rejecting async onSubmit restores exact tokens, attachments, and undo stack
    rejectPromise(new Error("500 Internal Server Error"));
    await waitFor(() => {
      expect(engine.getSnapshot().isSubmitting).toBe(false);
    });
    expect(engine.getSnapshot().displayText).toBe("Keep @app.ts");
    expect(engine.getSnapshot().attachments).toHaveLength(1);
    expect(engine.getSnapshot().canUndo).toBe(true);

    // Resolving to `false` also restores pre-submit state
    const p2 = engine.submit();
    expect(p2).not.toBeNull();
    resolveFalse(false);
    await waitFor(() => {
      expect(engine.getSnapshot().isSubmitting).toBe(false);
    });
    expect(engine.getSnapshot().displayText).toBe("Keep @app.ts");
    expect(engine.getSnapshot().attachments).toHaveLength(1);
    expect(engine.getSnapshot().canUndo).toBe(true);

    // Sync throw restores state cleanly
    const throwingEngine = createPromptEngine({
      onSubmit: () => {
        throw new Error("sync boom");
      },
    });
    throwingEngine.insertText("Important prompt");
    expect(throwingEngine.submit()).toBeNull();
    expect(throwingEngine.getSnapshot().displayText).toBe("Important prompt");

    // Errors are surfaced (console.error without an onSubmitError handler), never swallowed
    expect(consoleError).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });

  it("supports clearOnSubmit: false and clearOnSubmit: 'always'", async () => {
    const keepEngine = createPromptEngine({
      clearOnSubmit: false,
      onSubmit: () => {},
    });
    keepEngine.insertText("Stay here");
    expect(keepEngine.submit()?.text).toBe("Stay here");
    expect(keepEngine.getSnapshot().displayText).toBe("Stay here");

    const alwaysClearEngine = createPromptEngine({
      clearOnSubmit: "always",
      onSubmit: async () => false,
    });
    alwaysClearEngine.insertText("Clear anyway");
    alwaysClearEngine.submit();
    await Promise.resolve();
    expect(alwaysClearEngine.getSnapshot().isEmpty).toBe(true);
  });
});

describe("core/caret", () => {
  it("measures caret coordinates cleanly and leaves no leaked mirror divs", () => {
    const textarea = document.createElement("textarea");
    textarea.value = "Hello @app";
    document.body.appendChild(textarea);

    const beforeCount = document.body.children.length;
    const coords = getCaretCoordinates(textarea, 6);
    const afterCount = document.body.children.length;

    expect(afterCount).toBe(beforeCount);
    expect(Number.isFinite(coords.top)).toBe(true);
    expect(Number.isFinite(coords.left)).toBe(true);
    expect(coords.height).toBeGreaterThan(0);

    textarea.remove();
  });
});

describe("react/PromptBox", () => {
  it("does not infinite-loop when inline triggers arrays and inline callbacks are passed (P0-1)", () => {
    let renderCount = 0;
    function Harness() {
      renderCount++;
      const [submits, setSubmits] = useState(0);
      return (
        <PromptBox
          triggers={[
            {
              char: "@",
              items: [
                { id: "1", label: "app.ts", value: "src/app.ts" },
                { id: "2", label: "utils.ts", value: "src/utils.ts" },
              ],
            },
            {
              char: "/",
              tokenKind: "command",
              items: (q) =>
                COMMAND_ITEMS.filter((c) => c.label.includes(q)),
            },
          ]}
          onChange={() => {}}
          onSubmit={() => {
            setSubmits((n) => n + 1);
          }}
        >
          <div data-testid="count">{submits}</div>
          <PromptBox.Input aria-label="Inline triggers input" />
          <PromptBox.Popover />
        </PromptBox>
      );
    }

    render(<Harness />);
    expect(renderCount).toBeLessThanOrEqual(3);

    const input = screen.getByLabelText("Inline triggers input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "/rev", selectionStart: 4 } });
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(renderCount).toBeLessThan(15);
  });

  it("works reliably inside React <StrictMode> including async trigger providers (P0-2)", async () => {
    const onSubmit = vi.fn();
    const asyncProvider = vi.fn(async (q: string) => {
      await Promise.resolve();
      return FILE_ITEMS.filter((i) => i.label.includes(q));
    });

    render(
      <StrictMode>
        <PromptBox
          triggers={[{ char: "@", items: asyncProvider }]}
          onSubmit={onSubmit}
        >
          <PromptBox.Input aria-label="StrictMode Composer" />
          <PromptBox.Popover />
        </PromptBox>
      </StrictMode>,
    );

    const input = screen.getByLabelText("StrictMode Composer") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "@app", selectionStart: 4 } });

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /app\.ts/i })).toBeTruthy();
    });

    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("@app.ts ");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0].mentions[0]?.value).toBe("src/app.ts");
  });

  it("keeps merged ref callback stable across keystrokes without tearing down refs (P0-6)", () => {
    const refCalls: Array<HTMLTextAreaElement | null> = [];
    const userRef = (node: HTMLTextAreaElement | null) => {
      refCalls.push(node);
    };

    render(
      <PromptBox>
        <PromptBox.Input ref={userRef} aria-label="Stable Ref Input" />
      </PromptBox>,
    );

    expect(refCalls).toHaveLength(1);
    expect(refCalls[0]).toBeInstanceOf(HTMLTextAreaElement);

    const input = screen.getByLabelText("Stable Ref Input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "a", selectionStart: 1 } });
    fireEvent.change(input, { target: { value: "ab", selectionStart: 2 } });
    fireEvent.change(input, { target: { value: "abc", selectionStart: 3 } });

    // Ref callback was never torn down (no null calls) or re-invoked on keystrokes
    expect(refCalls).toHaveLength(1);
  });

  it("supports atomic ArrowLeft/ArrowRight/Delete and click snapping out of chips (P0-4)", () => {
    render(
      <PromptBox triggers={DEFAULT_TRIGGERS}>
        <PromptBox.Input aria-label="Atomic Nav Composer" />
        <PromptBox.Popover />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Atomic Nav Composer") as HTMLTextAreaElement;
    input.focus();

    fireEvent.change(input, { target: { value: "@app", selectionStart: 4 } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("@app.ts ");

    // Move caret inside @app.ts via onSelect/onClick at offset 2 -> snaps to 0
    input.setSelectionRange(2, 2);
    fireEvent.click(input);
    expect(input.selectionStart).toBe(0);

    // ArrowRight from 0 jumps past entire "@app.ts" (to offset 7)
    fireEvent.keyDown(input, { key: "ArrowRight" });
    expect(input.selectionStart).toBe(7);

    // ArrowLeft from 7 jumps back to 0 in one keypress
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    expect(input.selectionStart).toBe(0);

    // Typing @ at offset 0 inserts before chip instead of teleporting after it
    fireEvent.change(input, { target: { value: "@@app.ts ", selectionStart: 1 } });
    expect(input.value).toBe("@@app.ts ");

    // Backspace that "@" then press Delete at offset 0 to delete @app.ts atomically
    fireEvent.change(input, { target: { value: "@app.ts ", selectionStart: 0 } });
    input.setSelectionRange(0, 0);
    fireEvent.keyDown(input, { key: "Delete" });
    expect(input.value).toBe(" ");
  });

  it("suppresses Enter submit during IME/CJK composition and submits normally afterward", () => {
    const onSubmit = vi.fn();
    render(
      <PromptBox onSubmit={onSubmit}>
        <PromptBox.Input aria-label="Prompt input" />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Prompt input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "nihon", selectionStart: 5 } });

    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input, {
      target: { value: "日本", selectionStart: 2 },
    });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 200);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0].text).toBe("日本");
  });

  it("supports keyboard trigger navigation, hover sync, scrollIntoView, outside click dismiss, and portal", () => {
    const onSubmit = vi.fn();
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    render(
      <div>
        <button type="button">Outside target</button>
        <PromptBox triggers={DEFAULT_TRIGGERS} onSubmit={onSubmit}>
          <PromptBox.Input aria-label="Composer" />
          <PromptBox.Popover portal />
        </PromptBox>
      </div>,
    );

    const input = screen.getByLabelText("Composer") as HTMLTextAreaElement;
    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");

    fireEvent.change(input, { target: { value: "Check @a", selectionStart: 8 } });
    const listbox = screen.getByRole("listbox");
    expect(listbox.parentElement).toBe(document.body);
    expect(listbox.getAttribute("data-open")).toBe("true");
    expect(input.getAttribute("aria-expanded")).toBe("true");

    // ArrowDown moves selection & triggers scrollIntoView({ block: 'nearest' })
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]?.getAttribute("data-active")).toBe(
      "true",
    );
    expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });

    // Hovering option 0 via mouseMove syncs active index back to 0
    fireEvent.mouseMove(screen.getAllByRole("option")[0]!);
    expect(screen.getAllByRole("option")[0]?.getAttribute("data-active")).toBe(
      "true",
    );

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();

    // Opening again then clicking outside dismisses popover
    fireEvent.change(input, {
      target: {
        value: `${input.value}/rev`,
        selectionStart: input.value.length + 4,
      },
    });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole("button", { name: "Outside target" }));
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
    fireEvent.change(input, { target: { value: "@app.ts", selectionStart: 7 } });
    input.setSelectionRange(7, 7);
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(input.value).toBe("");

    fireEvent.keyDown(input, { key: "z", metaKey: true });
    expect(input.value).toBe("@app.ts");

    fireEvent.keyDown(input, { key: "Enter" });
    const submitted = onSubmit.mock.calls[0]?.[0];
    expect(submitted?.mentions).toHaveLength(1);
    expect(submitted?.mentions[0]?.value).toBe("src/app.ts");
  });

  it("uses clean tray PasteAttachment by default with Preview/Expand/Remove and expands into text", () => {
    const onSubmit = vi.fn<(payload: PromptSubmitPayload) => void>();
    render(
      <PromptBox collapsePasteLines={4} onSubmit={onSubmit}>
        <PromptBox.Attachments />
        <PromptBox.Input aria-label="Tray Composer" />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Tray Composer") as HTMLTextAreaElement;
    const jsonPayload = '{\n  "ok": true,\n  "count": 42,\n  "items": []\n}';

    fireEvent.paste(input, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? jsonPayload : ""),
        files: [],
      },
    });

    // No raw [JSON · 5 lines] clutter inside textarea in default tray mode
    expect(input.value).toBe("");
    const chip = screen.getByText("JSON · 5 lines").closest("[data-token-kind]");
    expect(chip?.getAttribute("data-token-kind")).toBe("paste");
    expect(chip?.getAttribute("data-paste-kind")).toBe("JSON");

    // Preview button toggles <pre> content
    fireEvent.click(screen.getByRole("button", { name: /Preview JSON/i }));
    expect(document.querySelector('[data-paste-preview="true"]')?.textContent).toBe(
      jsonPayload,
    );

    // Submitting with tray paste sends full text & pastes array
    fireEvent.change(input, { target: { value: "Analyze:", selectionStart: 8 } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0].pastes).toHaveLength(1);
    expect(onSubmit.mock.calls[0]?.[0].text).toContain(jsonPayload);

    // Paste again & click Expand to unwrap into textarea
    fireEvent.paste(input, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? jsonPayload : ""),
        files: [],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Expand JSON/i }));
    expect(input.value).toBe(jsonPayload);
  });

  it("collapses pasted JSON into an inline chip when pasteMode='inline' and handles file drops + thumbnails", () => {
    const createObjectURL = vi.fn(() => "blob:thumb-1");
    vi.stubGlobal("URL", { ...URL, createObjectURL });

    render(
      <PromptBox
        triggers={DEFAULT_TRIGGERS}
        pasteMode="inline"
        collapsePasteLines={4}
      >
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

    // Drop an image file onto root -> thumbnail <img> is rendered
    const imgFile = new File(["img"], "preview.png", { type: "image/png" });
    fireEvent.drop(input.parentElement!, {
      dataTransfer: {
        files: { length: 1, item: (i: number) => (i === 0 ? imgFile : null) },
      },
    });
    const imgEl = screen.getByAltText("preview.png") as HTMLImageElement;
    expect(imgEl.tagName).toBe("IMG");
    expect(imgEl.src).toContain("blob:thumb-1");
  });

  it("dedupes clipboard paste when an image File arrives with synthetic filename text/plain", () => {
    vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:shot") });

    render(
      <PromptBox>
        <PromptBox.Attachments />
        <PromptBox.Input aria-label="Dedupe Composer" />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Dedupe Composer") as HTMLTextAreaElement;
    const img = new File(["png"], "screenshot.png", { type: "image/png" });

    fireEvent.paste(input, {
      clipboardData: {
        files: { length: 1, item: (i: number) => (i === 0 ? img : null) },
        getData: (type: string) =>
          type === "text/plain" ? "screenshot.png" : "",
      },
    });

    expect(input.value).toBe("");
    expect(screen.getByAltText("screenshot.png")).toBeTruthy();
  });

  it("renders HighlightOverlay pill marks synced with getTokenSpans and scroll", () => {
    render(
      <PromptBox triggers={DEFAULT_TRIGGERS}>
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay data-testid="overlay" />
          <PromptBox.Input aria-label="Overlay Composer" />
        </div>
        <PromptBox.Popover />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Overlay Composer") as HTMLTextAreaElement;
    const overlay = screen.getByTestId("overlay");

    fireEvent.change(input, { target: { value: "Fix @app", selectionStart: 8 } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, {
      target: { value: "Fix @app.ts /rev", selectionStart: 16 },
    });
    fireEvent.keyDown(input, { key: "Enter" });

    const mentionMark = overlay.querySelector('[data-token-kind="mention"]');
    const commandMark = overlay.querySelector('[data-token-kind="command"]');
    expect(mentionMark?.textContent).toBe("@app.ts");
    expect(commandMark?.textContent).toBe("/review");

    // Scroll syncing
    Object.defineProperty(input, "scrollTop", { value: 42, configurable: true });
    fireEvent.scroll(input);
    expect(overlay.scrollTop).toBe(42);
  });

  it("auto-resizes PromptBox.Input between minRows and maxRows", () => {
    const getComputedStyleSpy = vi
      .spyOn(window, "getComputedStyle")
      .mockImplementation(
        () =>
          ({
            fontSize: "16px",
            lineHeight: "20px",
            paddingTop: "4px",
            paddingBottom: "4px",
            borderTopWidth: "1px",
            borderBottomWidth: "1px",
            boxSizing: "border-box",
          }) as CSSStyleDeclaration,
      );

    const { rerender } = render(
      <PromptBox>
        <PromptBox.Input aria-label="AutoResize" minRows={2} maxRows={4} />
      </PromptBox>,
    );

    const input = screen.getByLabelText("AutoResize") as HTMLTextAreaElement;
    // minHeight = 2 * 20 + 8 + 2 = 50px, maxHeight = 4 * 20 + 8 + 2 = 90px
    expect(input.style.height).toBe("50px");
    expect(input.style.overflowY).toBe("hidden");

    Object.defineProperty(input, "scrollHeight", {
      value: 140,
      configurable: true,
    });
    fireEvent.change(input, {
      target: { value: "a\nb\nc\nd\ne\nf", selectionStart: 11 },
    });
    rerender(
      <PromptBox>
        <PromptBox.Input aria-label="AutoResize" minRows={2} maxRows={4} />
      </PromptBox>,
    );
    expect(input.style.height).toBe("90px");
    expect(input.style.overflowY).toBe("auto");

    getComputedStyleSpy.mockRestore();
  });

  it("supports controlled value, defaultValue, disabled, and readOnly modes", () => {
    const onSubmit = vi.fn();
    const { rerender } = render(
      <PromptBox value="Controlled" onSubmit={onSubmit} disabled>
        <PromptBox.Input aria-label="Controlled Input" />
        <PromptBox.Trigger char="@">@</PromptBox.Trigger>
      </PromptBox>,
    );

    const input = screen.getByLabelText("Controlled Input") as HTMLTextAreaElement;
    expect(input.value).toBe("Controlled");
    expect(input.disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "@" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(
      <PromptBox value="Updated" onSubmit={onSubmit} readOnly>
        <PromptBox.Input aria-label="Controlled Input" />
        <PromptBox.Trigger char="@">@</PromptBox.Trigger>
      </PromptBox>,
    );
    expect(input.value).toBe("Updated");
    expect(input.disabled).toBe(false);
    expect(input.readOnly).toBe(true);

    const refBox = createRef<HTMLDivElement>();
    render(
      <PromptBox ref={refBox} defaultValue="Uncontrolled seed">
        <PromptBox.Input aria-label="DefaultVal Input" />
      </PromptBox>,
    );
    expect(
      (screen.getByLabelText("DefaultVal Input") as HTMLTextAreaElement).value,
    ).toBe("Uncontrolled seed");
    expect(refBox.current).toBeInstanceOf(HTMLDivElement);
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
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay />
          <PromptBox.Input aria-label="SSR Composer" />
        </div>
        <PromptBox.Trigger char="@">Mention</PromptBox.Trigger>
        <PromptBox.Popover portal />
      </PromptBox>,
    );

    expect(ssrHtml).toContain("Hello SSR");
    expect(ssrHtml).toContain('role="combobox"');
    expect(ssrHtml).toContain('data-empty="false"');
    expect(ssrHtml).toContain('data-highlight-overlay="true"');
    expect(errorSpy).not.toHaveBeenCalled();

    render(
      <PromptBox triggers={DEFAULT_TRIGGERS}>
        <PromptBox.Input aria-label="Live Composer" />
        <PromptBox.Trigger char="@">Mention</PromptBox.Trigger>
        <PromptBox.Popover />
      </PromptBox>,
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Mention" }));
    });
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

  it("supports hit-testable HighlightOverlay token spans, onTokenClick/onTokenHover, and default <PromptBox.TokenPreview /> removal", () => {
    expect(PromptBox.TokenPreview).toBe(PromptBoxTokenPreview);

    const onRootClick = vi.fn();
    const onRootHover = vi.fn();
    const onOverlayClick = vi.fn();
    const onOverlayHover = vi.fn();

    const richTriggers: TriggerConfig[] = [
      {
        char: "@",
        items: [
          {
            id: "eng",
            label: "engine.ts",
            value: "src/core/engine.ts",
            data: {
              language: "TypeScript",
              lines: 420,
              snippet: "export function createPromptEngine(opts) { ... }",
            },
          },
        ],
      },
    ];

    render(
      <PromptBox
        triggers={richTriggers}
        onTokenClick={onRootClick}
        onTokenHover={onRootHover}
      >
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay
            data-testid="interactive-overlay"
            onTokenClick={onOverlayClick}
            onTokenHover={onOverlayHover}
          />
          <PromptBox.Input aria-label="Interactive Composer" />
        </div>
        <PromptBox.Popover />
        <PromptBox.TokenPreview />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Interactive Composer") as HTMLTextAreaElement;
    const overlay = screen.getByTestId("interactive-overlay") as HTMLDivElement;
    expect(overlay.style.pointerEvents).toBe("none");

    fireEvent.change(input, { target: { value: "Review @eng", selectionStart: 11 } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("Review @engine.ts ");

    const textSpan = overlay.querySelector('[data-token-kind="text"]') as HTMLElement;
    expect(textSpan.style.pointerEvents).toBe("none");

    const tokenSpan = overlay.querySelector('[data-promptbox-token-id]') as HTMLElement;
    expect(tokenSpan.tagName).toBe("SPAN");
    // Chips never intercept the pointer (text selection/caret placement stay intact)
    expect(tokenSpan.style.pointerEvents).toBe("none");
    expect(tokenSpan.textContent).toBe("@engine.ts");
    // No focusable/interactive content inside the aria-hidden overlay
    expect(overlay.getAttribute("aria-hidden")).toBe("true");
    expect(overlay.querySelector("button, a, [tabindex]")).toBeNull();

    vi.spyOn(tokenSpan, "getBoundingClientRect").mockReturnValue(CHIP_RECT as DOMRect);

    // Hover & unhover are hit-tested from pointer events on the textarea
    fireEvent.mouseMove(input, { clientX: 100, clientY: 50 });
    expect(onRootHover).toHaveBeenCalledTimes(1);
    expect(onRootHover.mock.calls[0]?.[0]?.kind).toBe("mention");
    expect(onOverlayHover).toHaveBeenCalledTimes(1);
    expect(input.style.cursor).toBe("pointer");

    fireEvent.mouseMove(input, { clientX: 5, clientY: 5 });
    expect(onRootHover).toHaveBeenLastCalledWith(null, expect.anything());
    expect(onOverlayHover).toHaveBeenLastCalledWith(null, expect.anything());
    expect(input.style.cursor).toBe("");

    // A drag (text selection) across the chip does not open the preview
    fireEvent.mouseDown(input, { clientX: 20, clientY: 50 });
    fireEvent.click(input, { clientX: 100, clientY: 50 });
    expect(onRootClick).not.toHaveBeenCalled();

    // Click opens default TokenPreview card with trigger badge, label, and token.data snippet
    clickChip(tokenSpan);
    expect(onRootClick).toHaveBeenCalledTimes(1);
    expect(onOverlayClick).toHaveBeenCalledTimes(1);

    const dialog = screen.getByRole("dialog", { name: /Inspect @engine\.ts/i });
    expect(dialog.textContent).toContain("@");
    expect(dialog.textContent).toContain("engine.ts");
    expect(dialog.textContent).toContain("TypeScript");
    expect(dialog.textContent).toContain("export function createPromptEngine");

    // Clicking Remove Token deletes token from editor and dismisses preview
    fireEvent.click(screen.getByRole("button", { name: /Remove Token/i }));
    expect(input.value).toBe("Review  ");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("supports custom renderToken(token, helpers) with helpers.remove() / helpers.close() and Escape dismissal", () => {
    const seededToken: MentionToken = {
      id: "tok_seed_1",
      kind: "mention",
      trigger: "@",
      value: "src/react/PromptBox.tsx",
      label: "PromptBox.tsx",
      data: { preview: "export const PromptBox = ..." },
    };

    render(
      <PromptBox
        initialTokens={[
          { id: "txt_1", kind: "text", text: "Inspect " },
          seededToken,
          { id: "txt_2", kind: "text", text: " please" },
        ]}
      >
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay data-testid="seeded-overlay" />
          <PromptBox.Input aria-label="Seeded Composer" />
        </div>
        <PromptBox.TokenPreview
          portal
          renderToken={(token: AtomicToken, helpers) => (
            <div data-testid="custom-preview">
              <span>Custom: {token.kind === "paste" ? token.label : token.value}</span>
              <button type="button" onClick={helpers.close}>
                Dismiss Custom
              </button>
              <button type="button" onClick={helpers.remove}>
                Delete Custom
              </button>
            </div>
          )}
        />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Seeded Composer") as HTMLTextAreaElement;
    const overlay = screen.getByTestId("seeded-overlay");
    const chip = overlay.querySelector('[data-promptbox-token-id="tok_seed_1"]') as HTMLElement;
    expect(chip).not.toBeNull();

    clickChip(chip);
    const customPreview = screen.getByTestId("custom-preview");
    expect(customPreview.textContent).toContain("Custom: src/react/PromptBox.tsx");

    // Escape closes TokenPreview cleanly
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("custom-preview")).toBeNull();

    // Re-open and test helpers.close()
    clickChip(chip);
    expect(screen.getByTestId("custom-preview")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Custom" }));
    expect(screen.queryByTestId("custom-preview")).toBeNull();

    // Re-open and test helpers.remove()
    clickChip(chip);
    fireEvent.click(screen.getByRole("button", { name: "Delete Custom" }));
    expect(screen.queryByTestId("custom-preview")).toBeNull();
    expect(input.value).toBe("Inspect  please");
  });

  it("blocks Enter submit and trigger selection during CJK/IME composition (even without keyCode 229) and commits on compositionEnd", () => {
    const onSubmit = vi.fn();
    const baseNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow);

    render(
      <PromptBox triggers={DEFAULT_TRIGGERS} onSubmit={onSubmit}>
        <PromptBox.Input aria-label="IME Composer" />
        <PromptBox.Popover />
      </PromptBox>,
    );

    const input = screen.getByLabelText("IME Composer") as HTMLTextAreaElement;

    // Open @ trigger popover first, then begin IME composition
    fireEvent.change(input, { target: { value: "@app", selectionStart: 4 } });
    expect(screen.getByRole("listbox")).toBeTruthy();

    fireEvent.compositionStart(input);
    // Pure Enter keyDown (no keyCode: 229) while isComposingRef is active must NOT select trigger or submit
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe("@app");

    // End IME composition with committed CJK text
    fireEvent.compositionEnd(input, {
      target: { value: "こんにちは", selectionStart: 5 },
    });
    expect(input.value).toBe("こんにちは");
    expect(screen.queryByRole("listbox")).toBeNull();

    // Stray Enter within 50ms post-compositionEnd (WebKit IME quirk) must still NOT submit
    nowSpy.mockReturnValue(baseNow + 20);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    // After the 50ms guard window expires, Enter submits the composed CJK text
    nowSpy.mockReturnValue(baseNow + 60);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0].text).toBe("こんにちは");
  });

  it("auto-dismisses <PromptBox.TokenPreview /> when inspected token is removed via engine.removeToken() or engine.clear()", () => {
    const tokenA: MentionToken = {
      id: "tok_a",
      kind: "mention",
      trigger: "@",
      value: "src/alpha.ts",
      label: "alpha.ts",
    };
    const tokenB: MentionToken = {
      id: "tok_b",
      kind: "mention",
      trigger: "@",
      value: "src/beta.ts",
      label: "beta.ts",
    };
    const engine = createPromptEngine({
      initialTokens: [
        { id: "t1", kind: "text", text: "Compare " },
        tokenA,
        { id: "t2", kind: "text", text: " and " },
        tokenB,
      ],
    });

    render(
      <PromptBox engine={engine}>
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay data-testid="auto-dismiss-overlay" />
          <PromptBox.Input aria-label="Auto Dismiss Composer" />
        </div>
        <PromptBox.TokenPreview />
      </PromptBox>,
    );

    const overlay = screen.getByTestId("auto-dismiss-overlay");
    const chipA = overlay.querySelector('[data-promptbox-token-id="tok_a"]') as HTMLElement;
    expect(chipA).not.toBeNull();

    clickChip(chipA);
    expect(screen.getByRole("dialog", { name: /Inspect @alpha\.ts/i })).toBeTruthy();

    // Removing a different token leaves the inspected token preview open
    act(() => {
      engine.removeToken("tok_b");
    });
    expect(screen.getByRole("dialog", { name: /Inspect @alpha\.ts/i })).toBeTruthy();

    // Removing the currently inspected token auto-dismisses TokenPreview
    act(() => {
      engine.removeToken("tok_a");
    });
    expect(screen.queryByRole("dialog")).toBeNull();

    // Re-insert and inspect a fresh token, then verify engine.clear() also auto-dismisses
    const tokenC: MentionToken = {
      id: "tok_c",
      kind: "mention",
      trigger: "@",
      value: "src/gamma.ts",
      label: "gamma.ts",
    };
    act(() => {
      engine.insertToken(tokenC);
    });
    const chipC = overlay.querySelector('[data-promptbox-token-id="tok_c"]') as HTMLElement;
    expect(chipC).not.toBeNull();

    clickChip(chipC);
    expect(screen.getByRole("dialog", { name: /Inspect @gamma\.ts/i })).toBeTruthy();

    act(() => {
      engine.clear();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("enforces maxFiles and maxFileSize attachment guardrails via React drop/paste and engine with typed onFileRejected reasons", () => {
    const createObjectURL = vi.fn(() => "blob:guardrail");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });

    const onFilesAdded = vi.fn();
    const onFileRejected = vi.fn<(rejected: RejectedFile[]) => void>();

    render(
      <PromptBox
        maxFiles={2}
        maxFileSize={10}
        onFilesAdded={onFilesAdded}
        onFileRejected={onFileRejected}
      >
        <PromptBox.Attachments />
        <PromptBox.Input aria-label="Guardrail Composer" />
      </PromptBox>,
    );

    const input = screen.getByLabelText("Guardrail Composer") as HTMLTextAreaElement;
    const exactFile = new File(["0123456789"], "exact.txt", { type: "text/plain" }); // 10 bytes == maxFileSize
    const oversizedFile = new File(["0123456789!"], "oversized.txt", { type: "text/plain" }); // 11 bytes > maxFileSize
    const secondFile = new File(["hello"], "second.txt", { type: "text/plain" }); // 5 bytes
    const excessFile = new File(["four"], "excess.txt", { type: "text/plain" }); // 4 bytes, exceeds maxFiles=2

    const droppedFiles = [exactFile, oversizedFile, secondFile, excessFile];
    fireEvent.drop(input.parentElement!, {
      dataTransfer: {
        files: {
          length: droppedFiles.length,
          item: (i: number) => droppedFiles[i] ?? null,
        },
      },
    });

    expect(onFilesAdded).toHaveBeenCalledTimes(1);
    expect(onFilesAdded.mock.calls[0]?.[0].map((f: { name: string }) => f.name)).toEqual([
      "exact.txt",
      "second.txt",
    ]);

    expect(onFileRejected).toHaveBeenCalledTimes(1);
    const firstRejections = onFileRejected.mock.calls[0]![0];
    expect(firstRejections.map((r) => ({ name: r.file.name, reason: r.reason }))).toEqual([
      { name: "oversized.txt", reason: "maxFileSize" },
      { name: "excess.txt", reason: "maxFiles" },
    ]);
    expect(firstRejections[0]?.message).toContain("10 bytes");
    expect(firstRejections[1]?.message).toContain("(2)");

    // Subsequent paste of a file while already at maxFiles=2 is also rejected with reason "maxFiles"
    const pastedExcess = new File(["img"], "pasted-excess.png", { type: "image/png" });
    fireEvent.paste(input, {
      clipboardData: {
        files: { length: 1, item: (i: number) => (i === 0 ? pastedExcess : null) },
        getData: () => "",
      },
    });

    expect(onFileRejected).toHaveBeenCalledTimes(2);
    expect(onFileRejected.mock.calls[1]![0].map((r) => ({ name: r.file.name, reason: r.reason }))).toEqual([
      { name: "pasted-excess.png", reason: "maxFiles" },
    ]);
    expect(revokeObjectURL).toHaveBeenCalled();

    expect(screen.getByText("exact.txt")).toBeTruthy();
    expect(screen.getByText("second.txt")).toBeTruthy();
    expect(screen.queryByText("oversized.txt")).toBeNull();
    expect(screen.queryByText("excess.txt")).toBeNull();
    expect(screen.queryByText("pasted-excess.png")).toBeNull();

    // maxFiles: 0 rejects all file attachments while paste attachments do not consume maxFiles quota
    const zeroRejected = vi.fn<(rejected: RejectedFile[]) => void>();
    const zeroEngine = createPromptEngine({
      maxFiles: 0,
      pasteMode: "tray",
      collapsePasteLines: 2,
      onFileRejected: zeroRejected,
    });
    zeroEngine.paste("line1\nline2\nline3");
    zeroEngine.addAttachments([
      { id: "f0", name: "blocked.txt", type: "text/plain", size: 1 },
    ]);
    expect(zeroEngine.getSnapshot().attachments).toHaveLength(1);
    expect(zeroEngine.getSnapshot().attachments[0]?.kind).toBe("paste");
    expect(zeroRejected).toHaveBeenCalledTimes(1);
    expect(zeroRejected.mock.calls[0]?.[0][0]?.reason).toBe("maxFiles");
  });

  it("core/budget: estimateTextTokens and estimatePromptTokens handle CJK, Latin, punctuation, inline/tray pastes, files, and custom tokenizers without double-counting", () => {
    expect(estimateTextTokens("")).toBe(0);
    // CJK characters receive higher weight (~1.5 tokens/char) vs naive length/4
    const cjkTokens = estimateTextTokens("你好世界");
    expect(cjkTokens).toBeGreaterThanOrEqual(4);

    // Latin/numeric + punctuation
    const latinTokens = estimateTextTokens("Hello, world! 12345");
    expect(latinTokens).toBeGreaterThanOrEqual(4);
    expect(latinTokens).toBeLessThan(12);

    // Custom tokenizer callback overrides heuristic
    expect(estimateTextTokens("one two three", (t) => t.split(" ").length)).toBe(3);

    // Inline PasteToken + tray PasteAttachment + FileAttachment without double-counting
    const inlineEngine = createPromptEngine({
      pasteMode: "inline",
      collapsePasteLines: 2,
    });
    inlineEngine.insertText("Review ");
    inlineEngine.insertToken({
      kind: "mention",
      trigger: "@",
      value: "src/index.ts",
      label: "index.ts",
    });
    inlineEngine.insertText(" ");
    inlineEngine.paste("const a = 1;\nconst b = 2;\nconst c = 3;");

    const inlineStateEst = estimatePromptTokens(inlineEngine.getSnapshot());
    const inlinePayloadEst = estimatePromptTokens(inlineEngine.getSubmitPayload());
    expect(inlineStateEst).toEqual(inlinePayloadEst);
    expect(inlineStateEst.pasteCount).toBe(1);
    expect(inlineStateEst.pasteChars).toBe("const a = 1;\nconst b = 2;\nconst c = 3;".length);
    expect(inlineStateEst.pasteTokens).toBeGreaterThan(0);
    expect(inlineStateEst.textTokens).toBeGreaterThan(0);
    expect(inlineStateEst.totalTokens).toBe(
      inlineStateEst.textTokens + inlineStateEst.pasteTokens,
    );

    // Tray PasteAttachment + FileAttachment
    const trayEngine = createPromptEngine({
      pasteMode: "tray",
      collapsePasteLines: 2,
    });
    trayEngine.insertText("Check logs");
    trayEngine.paste("line1\nline2\nline3");
    trayEngine.addAttachments([
      { id: "file_1", name: "trace.json", type: "application/json", size: 2048 },
    ]);

    const trayPayloadEst = estimatePromptTokens(trayEngine.getSubmitPayload(), {
      maxTokens: 5,
      fileAttachmentTokens: 10,
    });
    expect(trayPayloadEst.pasteCount).toBe(1);
    expect(trayPayloadEst.fileCount).toBe(1);
    expect(trayPayloadEst.attachmentTokens).toBe(10);
    expect(trayPayloadEst.totalTokens).toBe(
      trayPayloadEst.textTokens + trayPayloadEst.pasteTokens + 10,
    );
    expect(trayPayloadEst.maxTokens).toBe(5);
    expect(trayPayloadEst.isOverBudget).toBe(true);
    expect(trayPayloadEst.remainingTokens).toBe(5 - trayPayloadEst.totalTokens);
    // Should match snapshot estimate identically (no double counting of payload.pastes or payload.text)
    expect(
      estimatePromptTokens(trayEngine.getSnapshot(), {
        maxTokens: 5,
        fileAttachmentTokens: 10,
      }),
    ).toEqual(trayPayloadEst);
  });

  it("core/draft: serializeDraft, deserializeDraft, and createStorageDraftAdapter preserve rich tokens/pastes, omit Files, and survive corrupt JSON / QuotaExceededError / null storage", () => {
    const engine = createPromptEngine({
      pasteMode: "tray",
      collapsePasteLines: 2,
    });
    engine.insertText("Inspect ");
    engine.insertToken({
      kind: "mention",
      trigger: "@",
      value: "src/app.ts",
      label: "app.ts",
      data: { lines: 42 },
    });
    engine.insertText(" with ");
    engine.insertToken({
      kind: "command",
      trigger: "/",
      value: "review",
      label: "review",
    });
    engine.insertToken({
      id: "pst_inline_1",
      kind: "paste",
      pasteKind: "Code",
      text: "fn main() {}",
      lines: 1,
      chars: 12,
      label: "Code · 1 line",
    });
    engine.paste("tray1\ntray2\ntray3");
    engine.addAttachments([
      {
        id: "img_1",
        name: "shot.png",
        type: "image/png",
        size: 1234,
        file: new File(["png"], "shot.png", { type: "image/png" }),
        previewUrl: "blob:http://localhost/123",
      },
    ]);

    const json = serializeDraft(engine.getSnapshot());
    expect(json).not.toContain("shot.png");
    expect(json).not.toContain("blob:http://localhost/123");

    const parsed: SerializedPromptDraft | null = deserializeDraft(json);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(1);
    expect(parsed?.tokens.map((t) => t.kind)).toEqual([
      "text",
      "mention",
      "text",
      "command",
      "paste",
    ]);
    expect(parsed?.pasteAttachments).toHaveLength(1);
    expect(parsed?.pasteAttachments[0]?.content).toBe("tray1\ntray2\ntray3");

    // Resilient to corrupt JSON, wrong version, and empty inputs
    expect(deserializeDraft("")).toBeNull();
    expect(deserializeDraft(null)).toBeNull();
    expect(deserializeDraft("{bad json")).toBeNull();
    expect(deserializeDraft(JSON.stringify({ version: 2, tokens: [] }))).toBeNull();

    // Storage adapter round-trip
    const mem = new Map<string, string>();
    const storage: DraftStorageLike = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => {
        mem.set(k, v);
      },
      removeItem: (k) => {
        mem.delete(k);
      },
    };
    const adapter: DraftAdapter = createStorageDraftAdapter("draft:1", storage);
    expect(adapter.save(engine.getSnapshot())).toBe(true);
    expect(adapter.load()?.pasteAttachments).toHaveLength(1);
    adapter.clear();
    expect(adapter.load()).toBeNull();

    // Resilient to QuotaExceededError
    const fullStorage: DraftStorageLike = {
      getItem: () => "{corrupt",
      setItem: () => {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    const failingAdapter = createStorageDraftAdapter("draft:full", fullStorage);
    expect(failingAdapter.save(engine.getSnapshot())).toBe(false);
    expect(failingAdapter.load()).toBeNull();
    expect(() => failingAdapter.clear()).not.toThrow();

    // Resilient to SSR null storage
    const ssrAdapter = createStorageDraftAdapter("draft:ssr", null);
    expect(ssrAdapter.save(engine.getSnapshot())).toBe(false);
    expect(ssrAdapter.load()).toBeNull();
    expect(() => ssrAdapter.clear()).not.toThrow();
  });

  it("react/PromptBox: exposes getTokenEstimate(options) on usePromptBox and uses ownerDocument.defaultView.getComputedStyle across iframes", () => {
    const estimates: TokenEstimate[] = [];
    function BudgetProbe() {
      const box = usePromptBox({ initialValue: "Hello world" });
      const opts: TokenEstimateOptions = { maxTokens: 20 };
      const est = box.getTokenEstimate(opts);
      estimates.push(est);
      return (
        <div>
          <textarea {...box.getInputProps({ "aria-label": "Budget Input" })} />
          <span data-testid="budget-readout">
            {est.totalTokens}/{est.maxTokens}:{String(est.isOverBudget)}
          </span>
        </div>
      );
    }

    render(<BudgetProbe />);
    expect(screen.getByTestId("budget-readout").textContent).toBe("3/20:false");
    fireEvent.change(screen.getByLabelText("Budget Input"), {
      target: {
        value: "This is a much longer prompt exceeding twenty tokens when estimated by budget helper!",
        selectionStart: 85,
      },
    });
    expect(estimates.at(-1)?.isOverBudget).toBe(true);
    expect((estimates.at(-1)?.remainingTokens ?? 0) < 0).toBe(true);

    cleanup();

    // Cross-document iframe defaultView.getComputedStyle check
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
});

describe("audit regressions (unreleased)", () => {
  const mention = (value: string, label: string): Omit<MentionToken, "id"> => ({
    kind: "mention",
    trigger: "@",
    value,
    label,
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

  it("keeps input typed while an async submit was pending when it later fails", async () => {
    const failures: PromptSubmitFailure[] = [];
    let reject!: (err: Error) => void;
    const engine = createPromptEngine({
      onSubmit: () =>
        new Promise<void>((_, rej) => {
          reject = rej;
        }),
      onSubmitError: (f) => failures.push(f),
    });
    engine.insertText("first prompt");
    engine.submit();
    expect(engine.getSnapshot().isEmpty).toBe(true);

    // User keeps typing while the request is in flight
    engine.insertText("second prompt");
    reject(new Error("network"));
    await waitFor(() => expect(engine.getSnapshot().isSubmitting).toBe(false));

    expect(engine.getSnapshot().displayText).toBe("second prompt");
    expect(failures).toHaveLength(1);
    expect(failures[0]?.reason).toBe("error");
    expect(failures[0]?.restored).toBe(false);
    expect(failures[0]?.payload.text).toBe("first prompt");
    // The failed prompt stays recoverable from history
    engine.clear();
    expect(engine.historyUp()).toBe(true);
    expect(engine.getSnapshot().displayText).toBe("first prompt");
  });

  it("restores the failed prompt when the user did not edit (or emptied the box again)", async () => {
    const failures: PromptSubmitFailure[] = [];
    let resolve!: (v: boolean) => void;
    const engine = createPromptEngine({
      onSubmit: () =>
        new Promise<boolean>((res) => {
          resolve = res;
        }),
      onSubmitError: (f) => failures.push(f),
    });
    engine.insertText("draft");
    engine.submit();
    engine.insertText("x");
    engine.deleteBackward(); // typed and erased: composer is empty again
    resolve(false);
    await waitFor(() => expect(engine.getSnapshot().isSubmitting).toBe(false));
    expect(engine.getSnapshot().displayText).toBe("draft");
    expect(failures[0]).toMatchObject({ reason: "cancelled", restored: true });
  });

  it("surfaces sync onSubmit errors via onSubmitError (no console noise) and never rethrows", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const onSubmitError = vi.fn<(f: PromptSubmitFailure) => void>();
    const boom = new Error("boom");
    const engine = createPromptEngine({
      onSubmit: () => {
        throw boom;
      },
      onSubmitError,
    });
    engine.insertText("hello");
    expect(() => engine.submit()).not.toThrow();
    expect(engine.getSnapshot().displayText).toBe("hello");
    expect(onSubmitError).toHaveBeenCalledTimes(1);
    expect(onSubmitError.mock.calls[0]?.[0]).toMatchObject({
      reason: "error",
      error: boom,
      restored: true,
    });
    expect(consoleError).not.toHaveBeenCalled();

    // Sync `false` reports a cancellation, still without console noise
    const cancelled = vi.fn();
    const e2 = createPromptEngine({ onSubmit: () => false, onSubmitError: cancelled });
    e2.insertText("nope");
    expect(e2.submit()).toBeNull();
    expect(cancelled.mock.calls[0]?.[0]).toMatchObject({ reason: "cancelled", restored: true });
  });

  it("revokes submitted blob previews only after onSubmit succeeds", async () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:new"), revokeObjectURL });
    const file = { id: "f1", name: "a.png", type: "image/png", size: 1, previewUrl: "blob:a" };

    const syncEngine = createPromptEngine({ onSubmit: () => {} });
    syncEngine.addAttachments([file]);
    syncEngine.submit();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:a");

    revokeObjectURL.mockClear();
    let resolve!: (v: unknown) => void;
    const asyncEngine = createPromptEngine({
      onSubmit: () =>
        new Promise((res) => {
          resolve = res;
        }),
    });
    asyncEngine.addAttachments([{ ...file, previewUrl: "blob:b" }]);
    asyncEngine.submit();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    resolve(undefined);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:b"));

    // Failure restores the attachment with its preview intact
    revokeObjectURL.mockClear();
    const failing = createPromptEngine({ onSubmit: () => false });
    failing.addAttachments([{ ...file, previewUrl: "blob:c" }]);
    failing.submit();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(failing.getSnapshot().attachments).toHaveLength(1);

    // Opt-out
    const optOut = createPromptEngine({ onSubmit: () => {}, revokePreviewUrlsOnSubmit: false });
    optOut.addAttachments([{ ...file, previewUrl: "blob:d" }]);
    optOut.submit();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it("recreates blob previews on resume() after destroy() (StrictMode/Activity remount)", () => {
    let n = 0;
    const createObjectURL = vi.fn(() => `blob:gen-${++n}`);
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });

    const engine = createPromptEngine();
    const realFile = new File(["x"], "pic.png", { type: "image/png" });
    engine.addAttachments([
      { id: "f1", name: "pic.png", type: "image/png", size: 1, file: realFile, previewUrl: "blob:orig" },
    ]);
    engine.destroy();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:orig");
    engine.resume();
    const att = engine.getSnapshot().attachments[0] as { previewUrl?: string };
    expect(att.previewUrl).toBe("blob:gen-1");
    expect(createObjectURL).toHaveBeenCalledWith(realFile);
  });

  it("keeps working attachment previews across a React <Activity> hide/show cycle", () => {
    let n = 0;
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => `blob:gen-${++n}`),
      revokeObjectURL: vi.fn(),
    });
    const engineRef: { current: ReturnType<typeof createPromptEngine> | null } = { current: null };
    function Composer() {
      return (
        <PromptBox>
          {(ctx) => {
            engineRef.current = ctx.engine;
            return (
              <>
                <PromptBox.Input aria-label="Activity Input" />
                <PromptBox.Attachments />
              </>
            );
          }}
        </PromptBox>
      );
    }
    const { rerender, container } = render(
      <Activity mode="visible">
        <Composer />
      </Activity>,
    );
    const realFile = new File(["x"], "pic.png", { type: "image/png" });
    act(() => {
      engineRef.current!.addAttachments([
        { id: "f1", name: "pic.png", type: "image/png", size: 1, file: realFile, previewUrl: "blob:orig" },
      ]);
    });
    rerender(
      <Activity mode="hidden">
        <Composer />
      </Activity>,
    );
    rerender(
      <Activity mode="visible">
        <Composer />
      </Activity>,
    );
    const img = container.querySelector("img[data-attachment-preview]") as HTMLImageElement;
    expect(img.getAttribute("src")).toMatch(/^blob:gen-/);
  });

  it("Enter with an open trigger but no selectable items dismisses instead of submitting the raw @query", async () => {
    const onSubmit = vi.fn();
    let resolveSearch!: (items: TriggerItem[]) => void;
    render(
      <PromptBox
        onSubmit={onSubmit}
        triggers={[
          { char: "@", items: FILE_ITEMS },
          {
            char: "#",
            items: () =>
              new Promise<TriggerItem[]>((res) => {
                resolveSearch = res;
              }),
          },
        ]}
      >
        <PromptBox.Input aria-label="Empty Trigger Input" />
        <PromptBox.Popover />
      </PromptBox>,
    );
    const input = screen.getByLabelText("Empty Trigger Input") as HTMLTextAreaElement;

    // No matches
    fireEvent.change(input, { target: { value: "ask @zzzzqq", selectionStart: 11 } });
    expect(screen.getByRole("listbox").textContent).toContain("No matches");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input.value).toBe("ask @zzzzqq");
    // Second Enter submits normally
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Loading
    fireEvent.change(input, { target: { value: "#ta", selectionStart: 3 } });
    expect(screen.getByRole("listbox").getAttribute("data-loading")).toBe("true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveSearch([]);
    });
  });

  it("reconciles a controlled value change without wiping untouched chips", () => {
    const engine = createPromptEngine();
    engine.insertText("Review ");
    engine.insertToken(mention("src/app.ts", "app.ts"));
    engine.insertText(" please");
    expect(engine.getSnapshot().serializedText).toBe("Review @src/app.ts please");

    engine.updateOptions({ value: "Review @src/app.ts please, thanks" });
    const snap = engine.getSnapshot();
    expect(snap.serializedText).toBe("Review @src/app.ts please, thanks");
    expect(snap.tokens.some((t) => t.kind === "mention")).toBe(true);
    expect(snap.displayText).toBe("Review @app.ts please, thanks");

    // Touching the chip text itself degrades only that chip to literal text
    const r = reconcileSerializedChange(snap.tokens, "Review @src/main.ts please, thanks");
    expect(serializeTokens(r.tokens)).toBe("Review @src/main.ts please, thanks");
    expect(r.tokens.every((t) => t.kind === "text")).toBe(true);

    // Edits before a chip keep the chip
    const r2 = reconcileSerializedChange(snap.tokens, "Pls review @src/app.ts please, thanks");
    expect(r2.tokens.filter((t) => t.kind === "mention")).toHaveLength(1);
    expect(serializeTokens(r2.tokens)).toBe("Pls review @src/app.ts please, thanks");
  });

  it("controlled <PromptBox value> keeps chips when the parent appends text", () => {
    function Controlled() {
      const [value, setValue] = useState("");
      return (
        <>
          <PromptBox value={value} onChange={(text) => setValue(text)} triggers={DEFAULT_TRIGGERS}>
            <PromptBox.Input aria-label="Ctl Input" />
          </PromptBox>
          <button type="button" onClick={() => setValue((v) => `${v}!`)}>
            append
          </button>
        </>
      );
    }
    render(<Controlled />);
    const input = screen.getByLabelText("Ctl Input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "@app", selectionStart: 4 } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("@app.ts ");
    fireEvent.click(screen.getByRole("button", { name: "append" }));
    expect(input.value).toBe("@app.ts !");
  });

  it("loadDraft / setTokens restore persisted drafts; adapter supports excludePastes and maxAge", () => {
    const store = new Map<string, string>();
    const storage: DraftStorageLike = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    };
    const source = createPromptEngine({ pasteMode: "tray", collapsePasteLines: 3 });
    source.insertText("Fix ");
    source.insertToken(mention("src/app.ts", "app.ts"));
    source.paste("a\nb\nc\nd");

    const adapter = createStorageDraftAdapter("draft", storage);
    expect(adapter.save(source.getSnapshot())).toBe(true);

    const target = createPromptEngine();
    expect(target.loadDraft(adapter.load())).toBe(true);
    expect(target.getSnapshot().serializedText).toBe("Fix @src/app.ts");
    expect(target.getSnapshot().attachments).toHaveLength(1);
    expect(target.getSnapshot().canUndo).toBe(true);
    expect(target.loadDraft("not json")).toBe(false);

    const noPaste = createStorageDraftAdapter("draft2", storage, { excludePastes: true });
    noPaste.save(source.getSnapshot());
    expect(store.get("draft2")).not.toContain("a\\nb\\nc");
    expect(noPaste.load()?.pasteAttachments).toHaveLength(0);

    const expiring = createStorageDraftAdapter("draft3", storage, { maxAge: 1000 });
    expiring.save(source.getSnapshot());
    const raw = JSON.parse(store.get("draft3")!) as SerializedPromptDraft;
    store.set("draft3", JSON.stringify({ ...raw, updatedAt: Date.now() - 5000 }));
    expect(expiring.load()).toBeNull();
    expect(store.has("draft3")).toBe(false);
  });

  it("re-flips/re-positions the popover on scroll and flips above when there is no room below", async () => {
    const heightSpy = vi
      .spyOn(HTMLElement.prototype, "offsetHeight", "get")
      .mockReturnValue(200);
    render(
      <PromptBox triggers={DEFAULT_TRIGGERS}>
        <PromptBox.Input aria-label="Flip Input" />
        <PromptBox.Popover portal />
      </PromptBox>,
    );
    const input = screen.getByLabelText("Flip Input") as HTMLTextAreaElement;
    const rectSpy = vi.spyOn(input, "getBoundingClientRect").mockReturnValue({
      ...CHIP_RECT,
      top: window.innerHeight - 50,
      bottom: window.innerHeight - 30,
    } as DOMRect);
    input.focus();
    fireEvent.change(input, { target: { value: "@", selectionStart: 1 } });
    const listbox = screen.getByRole("listbox");
    expect(listbox.getAttribute("data-placement")).toBe("top");
    expect(listbox.style.position).toBe("fixed");

    // Scrolling an ancestor moves the textarea: popover re-measures (capture listener)
    rectSpy.mockReturnValue({ ...CHIP_RECT, top: 10, bottom: 30 } as DOMRect);
    act(() => {
      document.body.dispatchEvent(new Event("scroll"));
    });
    await waitFor(() => expect(listbox.getAttribute("data-placement")).toBe("bottom"));
    expect(parseFloat(listbox.style.top)).toBeGreaterThan(10);
    heightSpy.mockRestore();
  });

  it("TokenPreview is absolutely positioned when not portaled (fixed only for portals)", () => {
    render(
      <PromptBox initialTokens={[{ id: "m1", kind: "mention", trigger: "@", value: "a", label: "a" }]}>
        <div style={{ position: "relative" }}>
          <PromptBox.HighlightOverlay data-testid="tp-overlay" />
          <PromptBox.Input aria-label="TP Input" />
        </div>
        <PromptBox.TokenPreview />
      </PromptBox>,
    );
    const chip = screen
      .getByTestId("tp-overlay")
      .querySelector('[data-promptbox-token-id="m1"]') as HTMLElement;
    clickChip(chip);
    const dialog = screen.getByRole("dialog");
    expect(dialog.style.position).toBe("absolute");
  });

  it("does not drop distinct clipboard files that share name/size/type", () => {
    vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() });
    const a = new File(["1"], "image.png", { type: "image/png" });
    const b = new File(["2"], "image.png", { type: "image/png" });
    const items = [a, b, a].map((f) => ({ kind: "file", getAsFile: () => f }));
    const dt = { files: { length: 0 }, items } as unknown as DataTransfer;
    expect(extractFilesFromClipboard(dt)).toHaveLength(2);
  });

  it("re-filters trigger results when only keywords/meta/data change", () => {
    const base: TriggerItem[] = [{ id: "x", label: "alpha", value: "alpha" }];
    const engine = createPromptEngine({ triggers: [{ char: "@", items: base }] });
    engine.insertText("@zeta");
    expect(engine.getSnapshot().triggerItems).toHaveLength(0);
    engine.updateOptions({
      triggers: [{ char: "@", items: [{ ...base[0]!, keywords: ["zeta"] }] }],
    });
    expect(engine.getSnapshot().triggerItems).toHaveLength(1);
  });

  it("never opens a trigger mid-path (/usr/local/bin, @@x)", () => {
    expect(detectActiveTrigger("/usr/local/bin", DEFAULT_TRIGGERS)).toBeNull();
    expect(detectActiveTrigger("see /usr/lo", DEFAULT_TRIGGERS)).toBeNull();
    expect(detectActiveTrigger("a/b/c", DEFAULT_TRIGGERS)).toBeNull();
    expect(detectActiveTrigger("/usr", DEFAULT_TRIGGERS)?.query).toBe("usr");
    expect(detectActiveTrigger("@src/app", DEFAULT_TRIGGERS)?.query).toBe("src/app");
  });

  it("undo/redo preserve the original interleaved order of file and paste attachments", () => {
    const engine = createPromptEngine({ pasteMode: "tray", collapsePasteLines: 3 });
    engine.paste("p1\np1\np1");
    engine.addAttachments([{ id: "file1", name: "f.txt", type: "text/plain", size: 1 }]);
    engine.paste("p2\np2\np2");
    const order = () =>
      engine.getSnapshot().attachments.map((a) => (a.kind === "paste" ? "paste" : a.id));
    expect(order()).toEqual(["paste", "file1", "paste"]);
    engine.undo();
    expect(order()).toEqual(["paste", "file1"]);
    engine.redo();
    expect(order()).toEqual(["paste", "file1", "paste"]);
  });

  it("never shows the trigger popover while readOnly and re-detects when editable again", () => {
    const engine = createPromptEngine({ triggers: DEFAULT_TRIGGERS });
    engine.insertText("@ap");
    expect(engine.getSnapshot().activeTrigger).not.toBeNull();
    engine.updateOptions({ readOnly: true });
    expect(engine.getSnapshot().activeTrigger).toBeNull();
    engine.updateOptions({ readOnly: false });
    expect(engine.getSnapshot().activeTrigger?.query).toBe("ap");
  });

  it("package exports point require-condition types at .d.cts", async () => {
    const pkg = (await import("../../package.json")).default as {
      exports: Record<string, { require?: { types: string }; import?: { types: string } }>;
    };
    for (const sub of [".", "./react"]) {
      expect(pkg.exports[sub]?.require?.types).toMatch(/\.d\.cts$/);
      expect(pkg.exports[sub]?.import?.types).toMatch(/\.d\.ts$/);
    }
  });
});
