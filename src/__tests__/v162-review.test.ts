import { describe, expect, it } from "vitest";
import {
  classifyPasteKind,
  detectActiveTrigger,
  mcpPromptsToTriggerItems,
  sanitizeUrl,
  toVercelAIMessage,
} from "../index.js";
import type { FileAttachment, PromptSubmitPayload } from "../index.js";

// Regression tests for the third review pass (1.6.2).

function bestOf(runs: number, fn: () => void): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe("B1: paste classification is linear on whitespace-heavy text", () => {
  it("classifies 80k characters of blank lines quickly", () => {
    const text = `x\n${" \n".repeat(40_000)}x`;
    // Was ~17 s (quadratic `^\s+` / `^\s*` under the `m` flag).
    expect(bestOf(2, () => classifyPasteKind(text))).toBeLessThan(200);
  });

  it("still detects indented stack traces and markup", () => {
    expect(classifyPasteKind("Error: boom\n    at foo (/app/a.js:1:2)\n    at bar (/app/b.js:3:4)")).toBe("Log");
    expect(classifyPasteKind("Error: boom\n\n\tat foo (/app/a.js:1:2)")).toBe("Log");
    expect(classifyPasteKind("  <div className=\"a\">\n    <span>hi</span>\n  </div>\nconst x = 1;")).toBe("Code");
  });
});

describe("B2: MCP id collisions are resolved in linear time", () => {
  it("handles many names that map to the same id", () => {
    const chars = "!#$%^&*()=+[]{}|;,<>?~`'\"";
    const prompts = Array.from({ length: 6000 }, (_, i) => {
      let name = "p";
      let k = i;
      for (let j = 0; j < 4; j++) {
        name += chars[k % chars.length];
        k = Math.floor(k / chars.length);
      }
      return { name };
    });
    let items: ReturnType<typeof mcpPromptsToTriggerItems> = [];
    // Was ~2.4 s at 6000 (O(n²) suffix search).
    expect(bestOf(1, () => (items = mcpPromptsToTriggerItems(prompts)))).toBeLessThan(500);
    expect(new Set(items.map((i) => i.id)).size).toBe(prompts.length);
    expect(items[0]!.id).toBe("mcp-prompt:p____");
    expect(items[1]!.id).toBe("mcp-prompt:p____~2");
    expect(items[2]!.id).toBe("mcp-prompt:p____~3");
  });
});

describe("B3: multi-character trigger detection is linear", () => {
  const COLON = [{ char: "::", items: [] }];
  it("does not go quadratic on overlapping occurrences", () => {
    const text = ":".repeat(100_000);
    // Was ~0.5 s per keystroke at 100k.
    expect(bestOf(3, () => detectActiveTrigger(text, COLON))).toBeLessThan(20);
    expect(detectActiveTrigger(text, COLON)).toBeNull();
  });

  it("keeps matching results for multi-character triggers", () => {
    expect(detectActiveTrigger("hi ::foo", COLON)?.query).toBe("foo");
    expect(detectActiveTrigger(":::foo", COLON)?.query).toBe(":foo"); // unchanged behaviour
    expect(detectActiveTrigger("a ::b::c", COLON)).toBeNull();
    expect(detectActiveTrigger("x::y ::q", COLON)?.startOffset).toBe(5);
  });
});

describe("B4: blob: URLs need a literal scheme", () => {
  it("rejects whitespace-mangled blob schemes regardless of padding length", () => {
    expect(sanitizeUrl("b lob:abc", { allowBlob: true })).toBeNull();
    expect(sanitizeUrl(`b${" ".repeat(300)}lob:abc`, { allowBlob: true })).toBeNull();
    expect(sanitizeUrl("blob : abc", { allowBlob: true })).toBeNull();
  });

  it("keeps real blob URLs and synthetic ids", () => {
    expect(sanitizeUrl("blob:https://a.example/123", { allowBlob: true })).toBe("blob:https://a.example/123");
    expect(sanitizeUrl("BLOB:thumb-1", { allowBlob: true })).toBe("BLOB:thumb-1");
    expect(sanitizeUrl("blob:null/abc", { allowBlob: true })).toBe("blob:null/abc");
    expect(sanitizeUrl("blob:javascript:alert(1)", { allowBlob: true })).toBeNull();
    expect(sanitizeUrl("blob:java script:alert(1)", { allowBlob: true })).toBeNull();
  });
});

describe("B6: invisible characters cannot hide a closing </file tag", () => {
  it("neutralises closing tags padded with format characters", () => {
    const attack = "a<\u200B/file>b<\u00AD/\u200Dfile>c<\uFEFF/file>";
    const att: FileAttachment = {
      id: "t", kind: "file", name: "n.txt", type: "text/plain", size: 1,
      dataUrl: `data:text/plain;base64,${Buffer.from(attack, "utf8").toString("base64")}`,
    };
    const payload: PromptSubmitPayload = {
      text: "x", displayText: "x", tokens: [], mentions: [], commands: [], pastes: [], attachments: [att],
    };
    const text = (toVercelAIMessage(payload).content[1] as { text: string }).text;
    expect(text.match(/<[\s\u00AD\u200B-\u200F\u2060\uFEFF]*\/[\s\u00AD\u200B-\u200F\u2060\uFEFF]*file/gi)).toHaveLength(1);
    expect(text.endsWith("\n</file>")).toBe(true);
  });
});
