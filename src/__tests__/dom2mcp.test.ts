import { type AgentBridge, createAgentBridge } from "dom2mcp";
import { describe, expect, it, vi } from "vitest";
import { createPromptEngine } from "../core/engine.js";
import { registerPromptTools } from "../dom2mcp/index.js";
import type { PromptBoxOptions } from "../types.js";

const FILES = [
  { id: "1", label: "engine.ts", value: "src/core/engine.ts", data: { lines: 3 } },
  { id: "2", label: "paste.ts", value: "src/core/paste.ts" },
];

function setup(options: PromptBoxOptions = {}) {
  const bridge = createAgentBridge({ exposeGlobal: false, approvalTimeoutMs: 1_000 });
  const engine = createPromptEngine({ triggers: [{ char: "@", items: FILES }], ...options });
  const unregister = registerPromptTools(bridge, engine);
  return { bridge, engine, unregister };
}

/** Calls the tool and answers its approval like a user would. */
async function submit(bridge: AgentBridge, args: unknown, beforeApproval?: () => void) {
  const call = bridge.callTool("prompt_submit", args);
  await vi.waitFor(() => expect(bridge.getPendingApprovals()).toHaveLength(1));
  const shown = bridge.getPendingApprovals()[0]!;
  beforeApproval?.();
  bridge.approve(shown.id);
  return { shown, result: await call };
}

describe("registerPromptTools with a real dom2mcp bridge", () => {
  it("registers the tools and unregisters them", () => {
    const { bridge, unregister } = setup();
    const names = () => bridge.listTools().map((tool) => tool.name);
    expect(names()).toEqual(
      expect.arrayContaining([
        "prompt_read",
        "prompt_write",
        "prompt_find_references",
        "prompt_add_reference",
        "prompt_submit",
      ]),
    );
    unregister();
    expect(names().filter((name) => name.startsWith("prompt_"))).toEqual([]);
  });

  it("supports a prefix and a subset, so two composers fit on one page", () => {
    const bridge = createAgentBridge({ exposeGlobal: false });
    registerPromptTools(bridge, createPromptEngine(), { name: "left", tools: ["read"] });
    registerPromptTools(bridge, createPromptEngine(), { name: "right", tools: ["read", "write"] });
    const names = bridge.listTools().map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["left_read", "right_read", "right_write"]));
    expect(names).not.toContain("left_submit");
  });

  it("appends without touching the user's text or caret, and undoes in one step", async () => {
    const { bridge, engine } = setup();
    engine.setText("Hello world", 5);
    const result = await bridge.callTool("prompt_write", { text: "from the agent" });
    expect(result).toMatchObject({ ok: true, data: { text: "Hello world from the agent" } });
    expect(engine.getSnapshot().cursorOffset).toBe(5);
    engine.undo();
    expect(engine.getSnapshot().displayText).toBe("Hello world");
  });

  it("replaces the draft only when asked, undoable", async () => {
    const { bridge, engine } = setup();
    engine.setText("my draft");
    await bridge.callTool("prompt_write", { text: "new", mode: "replace" });
    expect(engine.getSnapshot().displayText).toBe("new");
    engine.undo();
    expect(engine.getSnapshot().displayText).toBe("my draft");
  });

  it("does not leave the user's suggestion popover open", async () => {
    const { bridge, engine } = setup();
    await bridge.callTool("prompt_write", { text: "see @eng" });
    expect(engine.getSnapshot().activeTrigger).toBeNull();
  });

  it("removes characters the user could not see", async () => {
    const { bridge, engine } = setup();
    const hidden = String.fromCodePoint(0xe0068, 0xe0069);
    await bridge.callTool("prompt_write", { text: `a${hidden}\u200Bb\u202Ec\r\nd` });
    expect(engine.getSnapshot().displayText).toBe("abc\nd");
  });

  it("inserts only references the app offers, with their data", async () => {
    const { bridge, engine } = setup();
    const found = await bridge.callTool("prompt_find_references", { trigger: "@", query: "eng" });
    expect(found.data).toEqual({ items: [{ value: "src/core/engine.ts", label: "engine.ts" }] });

    engine.setText("Check");
    await bridge.callTool("prompt_add_reference", { trigger: "@", value: "src/core/engine.ts" });
    const { tokens, displayText } = engine.getSnapshot();
    expect(displayText).toBe("Check @engine.ts ");
    expect(tokens[1]).toMatchObject({
      kind: "mention",
      value: FILES[0]!.value,
      data: { lines: 3 },
    });

    const fake = await bridge.callTool("prompt_add_reference", { trigger: "@", value: "/etc/x" });
    expect(fake.ok).toBe(false);
    const unknown = await bridge.callTool("prompt_find_references", { trigger: "#" });
    expect(unknown.error).toContain("Available: @");
  });

  it("works with an async provider", async () => {
    const items = vi.fn(async (query: string) => FILES.filter((f) => f.value.includes(query)));
    const { bridge, engine } = setup({ triggers: [{ char: "@", items }] });
    await bridge.callTool("prompt_add_reference", {
      trigger: "@",
      query: "paste",
      value: "src/core/paste.ts",
    });
    expect(items.mock.calls[0]?.[0]).toBe("paste");
    expect(engine.getSubmitPayload().mentions[0]?.value).toBe("src/core/paste.ts");
  });

  it("sends exactly the text the user approved", async () => {
    const onSubmit = vi.fn();
    const { bridge } = setup({ onSubmit });
    await bridge.callTool("prompt_write", { text: "Explain <div> in 2 lines" });
    const draft = await bridge.callTool<{ text: string }>("prompt_read");
    const { shown, result } = await submit(bridge, { text: draft.data?.text });
    expect(JSON.stringify(shown.args)).toContain("in 2 lines");
    expect(result).toMatchObject({ ok: true, data: { sent: true } });
    expect(onSubmit.mock.calls[0]?.[0].text).toBe("Explain <div> in 2 lines");
  });

  it("sends nothing without approval", async () => {
    const onSubmit = vi.fn();
    const { bridge, engine } = setup({ onSubmit });
    engine.setText("hi");
    const call = bridge.callTool("prompt_submit", { text: "hi" });
    await vi.waitFor(() => expect(bridge.getPendingApprovals()).toHaveLength(1));
    bridge.reject(bridge.getPendingApprovals()[0]!.id);
    expect((await call).code).toBe("APPROVAL_REJECTED");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(engine.getSnapshot().displayText).toBe("hi");
  });

  it("refuses when the draft changed while the approval was open", async () => {
    const onSubmit = vi.fn();
    const { bridge, engine } = setup({ onSubmit });
    engine.setText("hi");
    const { result } = await submit(bridge, { text: "hi" }, () => engine.setText("something else"));
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Not sent");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("refuses attachments that the approval did not mention", async () => {
    const onSubmit = vi.fn();
    const { bridge, engine } = setup({ onSubmit });
    engine.setText("hi");
    engine.addAttachments([{ id: "a", name: "salary.pdf", type: "application/pdf", size: 9 }]);
    expect((await submit(bridge, { text: "hi" })).result.ok).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
    expect((await submit(bridge, { text: "hi", attachments: 1 })).result.ok).toBe(true);
  });

  it("does not expose paste or file contents", async () => {
    const { bridge, engine } = setup();
    engine.paste(Array.from({ length: 20 }, (_, i) => `private line ${i}`).join("\n"));
    const draft = await bridge.callTool("prompt_read");
    expect(JSON.stringify(draft.data)).not.toContain("private line");
    expect(draft.data).toMatchObject({ attachments: [{ type: "paste" }] });
  });

  it("respects a locked or busy composer", async () => {
    const { bridge, engine } = setup({ onSubmit: vi.fn() });
    engine.setText("hi");
    engine.updateOptions({ isStreaming: true });
    expect((await submit(bridge, { text: "hi" })).result.error).toContain("still streaming");
    engine.updateOptions({ isStreaming: false, readOnly: true });
    expect((await bridge.callTool("prompt_write", { text: "x", mode: "replace" })).ok).toBe(false);
    expect((await submit(bridge, { text: "hi" })).result.error).toContain("locked");
    expect(engine.getSnapshot().displayText).toBe("hi");
  });
});
