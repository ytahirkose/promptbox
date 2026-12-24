import { describe, expect, it, vi } from "vitest";
import type { FileAttachment, PromptSubmitPayload } from "../index.js";
import {
  createPromptEngine,
  getMcpReferences,
  mcpPromptsToTriggerItems,
  mcpResourcesToTriggerItems,
  readAttachmentsAsDataUrls,
  toAnthropicContentBlocks,
  toOpenAIContentParts,
  toOpenAIResponsesContent,
  toVercelAIMessage,
  toVercelAIUIMessage,
  uploadAttachments,
} from "../index.js";

function payload(attachments: FileAttachment[], text = "Describe"): PromptSubmitPayload {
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

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

function textAtt(dataUrl: string, name = "notes.txt", type = "text/plain"): FileAttachment {
  return { id: name, kind: "file", name, type, size: dataUrl.length, dataUrl };
}

describe("B3/F1: text attachments are inlined as text (textAttachments)", () => {
  const att = textAtt(`data:text/plain;base64,${b64("héllo 🌍")}`);

  it("Vercel model + UI messages emit a wrapped text part instead of a text/plain file part", () => {
    const model = toVercelAIMessage(payload([att]));
    expect(model.content).toEqual([
      { type: "text", text: "Describe" },
      { type: "text", text: '<file name="notes.txt" type="text/plain">\nhéllo 🌍\n</file>' },
    ]);
    const ui = toVercelAIUIMessage(payload([att]));
    expect(ui.parts[1]).toEqual({
      type: "text",
      text: '<file name="notes.txt" type="text/plain">\nhéllo 🌍\n</file>',
    });
    expect(ui.parts.some((p) => p.type === "file")).toBe(false);
  });

  it("OpenAI chat and Responses emit text, never a non-PDF file part", () => {
    const chat = toOpenAIContentParts(payload([att]));
    expect(chat.map((p) => p.type)).toEqual(["text", "text"]);
    const responses = toOpenAIResponsesContent(payload([att]));
    expect(responses[1]).toEqual({
      type: "input_text",
      text: '<file name="notes.txt" type="text/plain">\nhéllo 🌍\n</file>',
    });
  });

  it("Anthropic emits a plain-text document block (was a lossy placeholder)", () => {
    const blocks = toAnthropicContentBlocks(payload([att]));
    expect(blocks[1]).toEqual({
      type: "document",
      source: { type: "text", media_type: "text/plain", data: "héllo 🌍" },
      title: "notes.txt",
    });
  });

  it("textAttachments: 'file' keeps the pre-1.6 file parts", () => {
    const model = toVercelAIMessage(payload([att]), { textAttachments: "file" });
    expect(model.content[1]).toMatchObject({ type: "file", mediaType: "text/plain" });
    const responses = toOpenAIResponsesContent(payload([att]), { textAttachments: "file" });
    expect(responses[1]).toMatchObject({ type: "input_file", filename: "notes.txt" });
  });

  it("treats a NaN maxInlineTextChars as the default cap instead of unbounded", () => {
    const big = "b".repeat(100_050);
    const parts = toVercelAIMessage(payload([textAtt(`data:text/plain;base64,${b64(big)}`)]), {
      maxInlineTextChars: Number.NaN,
    }).content;
    const text = (parts[1] as { text: string }).text;
    expect(text).toContain("[… truncated after 100000 characters]");
  });

  it("caps inlined text and marks the truncation (base64 and percent-encoded)", () => {
    const big = "a".repeat(5000);
    const parts = toVercelAIMessage(payload([textAtt(`data:text/plain;base64,${b64(big)}`)]), {
      maxInlineTextChars: 100,
    }).content;
    const text = (parts[1] as { text: string }).text;
    expect(text).toContain(`${"a".repeat(100)}\n[… truncated after 100 characters]`);
    expect(text).not.toContain("a".repeat(101));

    const pct = toAnthropicContentBlocks(
      payload([textAtt(`data:text/plain,${encodeURIComponent("é".repeat(500))}`)]),
      { maxInlineTextChars: 10 },
    )[1] as { source: { data: string } };
    expect(pct.source.data).toBe(`${"é".repeat(10)}\n[… truncated after 10 characters]`);
  });

  it("truncation never splits a multi-byte character", () => {
    const parts = toOpenAIContentParts(
      payload([textAtt(`data:text/plain;base64,${b64("🌍".repeat(50))}`)]),
      {
        maxInlineTextChars: 7,
      },
    );
    const text = (parts[1] as { text: string }).text;
    expect(text).not.toContain("\ufffd");
    expect(text).toContain("[… truncated after 7 characters]");
  });

  it("binary or invalid bytes mislabeled as text fall back to a placeholder", () => {
    const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x00]).toString("base64");
    const nul = Buffer.from("abc\u0000def").toString("base64");
    for (const url of [
      `data:text/plain;base64,${binary}`,
      `data:text/plain;base64,${nul}`,
      "data:text/plain;base64,@@@not-base64@@@",
      "data:text/plain,%E0%A4%A",
      `data:text/plain;charset=x-unknown-charset;base64,${b64("hi")}`,
    ]) {
      const parts = toVercelAIUIMessage(payload([textAtt(url)])).parts;
      expect(parts[1]).toEqual({ type: "text", text: "[Attached file: notes.txt (text/plain)]" });
    }
  });

  it("honours charset and strips a UTF-8 BOM; escapes the file name", () => {
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9]).toString("base64"); // "café" in latin1
    const parts = toVercelAIMessage(
      payload([textAtt(`data:text/plain;charset=iso-8859-1;base64,${latin1}`, 'a"<b>.txt')]),
    ).content;
    expect((parts[1] as { text: string }).text).toBe(
      '<file name="a&quot;&lt;b&gt;.txt" type="text/plain">\ncafé\n</file>',
    );
    const bom = toAnthropicContentBlocks(
      payload([textAtt(`data:text/plain;base64,${b64("\ufeffhi")}`)]),
    )[1];
    expect(bom).toMatchObject({ source: { data: "hi" } });
  });

  it("JSON, Markdown and CSV are inlined; PDFs and images are untouched", () => {
    const json = textAtt(
      `data:application/json;base64,${b64('{"a":1}')}`,
      "a.json",
      "application/json",
    );
    const pdf: FileAttachment = {
      id: "p",
      kind: "file",
      name: "r.pdf",
      type: "application/pdf",
      size: 3,
      dataUrl: `data:application/pdf;base64,${b64("%PDF")}`,
    };
    const parts = toOpenAIContentParts(payload([json, pdf]));
    expect(parts[1]).toEqual({
      type: "text",
      text: '<file name="a.json" type="application/json">\n{"a":1}\n</file>',
    });
    expect(parts[2]).toMatchObject({ type: "file", file: { filename: "r.pdf" } });
  });
});

describe("F2/B4: toVercelAIMessage image parts and typing", () => {
  const img: FileAttachment = {
    id: "i",
    kind: "file",
    name: "a.png",
    type: "image/png",
    size: 3,
    dataUrl: "data:image/png;base64,iVBORw0KGgo=",
  };

  it("imagePart: 'file' emits an AI SDK 7 file part for images (opt-in)", () => {
    expect(toVercelAIMessage(payload([img])).content[1]).toMatchObject({ type: "image" });
    expect(toVercelAIMessage(payload([img]), { imagePart: "file" }).content[1]).toEqual({
      type: "file",
      data: "data:image/png;base64,iVBORw0KGgo=",
      mediaType: "image/png",
      mimeType: "image/png",
      filename: "a.png",
    });
  });

  it("returns a user-role message by default", () => {
    const msg = toVercelAIMessage(payload([]));
    const role: "user" = msg.role;
    expect(role).toBe("user");
    expect(toVercelAIMessage(payload([]), { role: "assistant" }).role).toBe("assistant");
  });
});

describe("F3: toOpenAIResponsesContent", () => {
  it("emits input_text / input_image / input_file (data and URL)", () => {
    const parts = toOpenAIResponsesContent(
      payload([
        {
          id: "i",
          kind: "file",
          name: "a.png",
          type: "image/png",
          size: 1,
          meta: { url: "https://cdn.example/a.png" },
        },
        {
          id: "p",
          kind: "file",
          name: "r.pdf",
          type: "application/pdf",
          size: 1,
          dataUrl: "data:application/pdf;base64,JVBERg==",
        },
        {
          id: "u",
          kind: "file",
          name: "s.pdf",
          type: "application/pdf",
          size: 1,
          meta: { url: "https://cdn.example/s.pdf" },
        },
        {
          id: "x",
          kind: "file",
          name: "x.png",
          type: "image/png",
          size: 1,
          meta: { url: "javascript:alert(1)" },
        },
      ]),
      { imageDetail: "low", onUnsafeUrl: "placeholder" },
    );
    expect(parts).toEqual([
      { type: "input_text", text: "Describe" },
      { type: "input_image", image_url: "https://cdn.example/a.png", detail: "low" },
      { type: "input_file", filename: "r.pdf", file_data: "data:application/pdf;base64,JVBERg==" },
      { type: "input_file", file_url: "https://cdn.example/s.pdf" },
      { type: "input_text", text: "[Attachment omitted: x.png]" },
    ]);
  });
});

describe("blob: previews no longer shadow a later meta.url", () => {
  it("uses meta.url when the previewUrl is a disallowed blob:", () => {
    const att: FileAttachment = {
      id: "i",
      kind: "file",
      name: "a.png",
      type: "image/png",
      size: 1,
      previewUrl: "blob:https://app.example/123",
      meta: { url: "https://cdn.example/a.png" },
    };
    expect(toVercelAIUIMessage(payload([att])).parts[1]).toEqual({
      type: "file",
      mediaType: "image/png",
      filename: "a.png",
      url: "https://cdn.example/a.png",
    });
    const blobOnly = { ...att, meta: undefined };
    expect(toVercelAIUIMessage(payload([blobOnly])).parts[1]).toEqual({
      type: "text",
      text: "[Attached file: a.png (image/png)]",
    });
  });
});

describe("F6: toVercelAIUIMessage id / metadata", () => {
  it("adds id and metadata only when given", () => {
    expect(toVercelAIUIMessage(payload([]))).toEqual({
      role: "user",
      parts: [{ type: "text", text: "Describe" }],
    });
    expect(toVercelAIUIMessage(payload([]), { id: "m1", metadata: { model: "x" } })).toEqual({
      id: "m1",
      role: "user",
      parts: [{ type: "text", text: "Describe" }],
      metadata: { model: "x" },
    });
  });
});

describe("F5: readAttachmentsAsDataUrls budget & concurrency", () => {
  function fileAtt(name: string, bytes: number): FileAttachment {
    const file = new File([new Uint8Array(bytes)], name, { type: "image/png" });
    return { id: name, kind: "file", name, type: "image/png", size: bytes, file };
  }

  it("maxTotalBytes skips files that do not fit, in attachment order", async () => {
    const out = await readAttachmentsAsDataUrls(
      payload([fileAtt("a", 60), fileAtt("b", 60), fileAtt("c", 30)]),
      {
        maxTotalBytes: 100,
      },
    );
    const atts = out.attachments as FileAttachment[];
    expect(atts.map((a) => Boolean(a.dataUrl))).toEqual([true, false, true]);
  });

  it("never runs more than `concurrency` reads at once", async () => {
    let active = 0;
    let peak = 0;
    const slowFile = (name: string) => {
      const blob = {
        size: 1,
        type: "image/png",
        arrayBuffer: async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 5));
          active--;
          return new Uint8Array([1]).buffer;
        },
      } as unknown as File;
      return {
        id: name,
        kind: "file",
        name,
        type: "image/png",
        size: 1,
        file: blob,
      } as FileAttachment;
    };
    const out = await readAttachmentsAsDataUrls(payload(["a", "b", "c", "d", "e"].map(slowFile)), {
      concurrency: 2,
    });
    expect(peak).toBe(2);
    expect(
      (out.attachments as FileAttachment[]).every(
        (a) => a.dataUrl === "data:image/png;base64,AQ==",
      ),
    ).toBe(true);
  });
});

describe("F8: uploadAttachments", () => {
  it("stores safe uploaded URLs in meta.url and reports unsafe ones", async () => {
    const file = new File(["x"], "a.png", { type: "image/png" });
    const atts: FileAttachment[] = [
      {
        id: "1",
        kind: "file",
        name: "a.png",
        type: "image/png",
        size: 1,
        file,
        previewUrl: "blob:x/1",
      },
      { id: "2", kind: "file", name: "b.png", type: "image/png", size: 1, file },
      { id: "3", kind: "file", name: "c.png", type: "image/png", size: 1, file },
      { id: "4", kind: "file", name: "d.png", type: "image/png", size: 1 },
    ];
    const onError = vi.fn();
    const input = payload(atts);
    const out = await uploadAttachments(
      input,
      async (att) => {
        if (att.id === "1") return { url: "https://cdn.example/a.png" };
        if (att.id === "2") return "javascript:alert(1)";
        throw new Error("network");
      },
      { onError },
    );
    const result = out.attachments as FileAttachment[];
    expect(result[0]!.meta?.url).toBe("https://cdn.example/a.png");
    expect(result[1]).toBe(atts[1]);
    expect(result[2]).toBe(atts[2]);
    expect(result[3]).toBe(atts[3]);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(input.attachments[0]).toBe(atts[0]);
    expect(toVercelAIUIMessage(out).parts[1]).toMatchObject({
      type: "file",
      url: "https://cdn.example/a.png",
    });
  });
});

describe("F7: MCP trigger adapters", () => {
  it("maps prompts to /commands with sanitized, untrusted text", () => {
    const items = mcpPromptsToTriggerItems(
      {
        prompts: [
          {
            name: "code_review",
            title: "Code\u202e review\n<b>x</b>",
            description: "Review\u0000 a diff",
            arguments: [{ name: "pr", required: true }, { name: 1 as unknown as string }],
          },
          { name: "has space" },
          { name: "" },
          { name: "code_review" },
          null as unknown as { name: string },
        ],
      },
      { server: "github" },
    );
    expect(items).toEqual([
      {
        id: "mcp-prompt:github:code_review",
        label: "Code review <b>x</b>",
        value: "code_review",
        kind: "command",
        keywords: ["code_review"],
        description: "Review a diff",
        data: {
          mcp: {
            type: "prompt",
            name: "code_review",
            server: "github",
            arguments: [{ name: "pr", required: true }],
          },
        },
      },
    ]);
  });

  it("maps resources to @mentions without fetching them", () => {
    const items = mcpResourcesToTriggerItems([
      { uri: "file:///repo/src/app.ts", mimeType: "text/x-typescript" },
      { uri: "postgres://db/users", name: "users table", description: "x".repeat(500) },
      { uri: "bad uri with spaces" },
    ]);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      label: "app.ts",
      value: "file:///repo/src/app.ts",
      kind: "mention",
    });
    expect(items[1]!.description!.length).toBe(200);
  });

  it("round-trips through the engine and getMcpReferences", () => {
    const engine = createPromptEngine({
      triggers: [
        { char: "/", items: mcpPromptsToTriggerItems([{ name: "summarize" }], { server: "s" }) },
        { char: "@", items: mcpResourcesToTriggerItems([{ uri: "file:///a.md", name: "a.md" }]) },
      ],
    });
    engine.setText("/sum", 4);
    engine.selectTriggerItem(engine.getSnapshot().triggerItems[0]!);
    engine.insertText("@a.m");
    engine.selectTriggerItem(engine.getSnapshot().triggerItems[0]!);
    const submitted = engine.submit()!;
    expect(submitted.text).toBe("/summarize @file:///a.md ");
    expect(getMcpReferences(submitted)).toEqual({
      prompts: [{ type: "prompt", name: "summarize", server: "s", arguments: [] }],
      resources: [{ type: "resource", uri: "file:///a.md" }],
    });
  });
});
