import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPromptEngine } from "../core/engine.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred() {
  const calls: { resolve: () => void; reject: (e: Error) => void }[] = [];
  const onSubmit = () =>
    new Promise<void>((resolve, reject) => {
      calls.push({ resolve, reject });
    });
  return { calls, onSubmit };
}

describe("concurrent submits and history", () => {
  it("a failed submit takes only its own prompt out of the history", async () => {
    const { calls, onSubmit } = deferred();
    const engine = createPromptEngine({
      allowConcurrentSubmit: true,
      onSubmit,
      onSubmitError: () => {},
    });
    for (const text of ["old", "A", "B"]) {
      engine.setText(text);
      engine.submit();
    }
    calls[0]!.resolve();
    calls[2]!.resolve();
    await tick();
    calls[1]!.reject(new Error("x"));
    await tick();
    expect(engine.getSentHistory()).toEqual(["old", "B"]);
    expect(engine.getSubmitPayload().text).toBe("A");
  });

  it("without concurrent submits the pre-submit history is restored", async () => {
    const { calls, onSubmit } = deferred();
    const engine = createPromptEngine({ onSubmit, onSubmitError: () => {} });
    engine.setText("A");
    engine.submit();
    calls[0]!.reject(new Error("x"));
    await tick();
    expect(engine.getSentHistory()).toEqual([]);
  });
});

describe("submit that fails after destroy()", () => {
  const live = new Set<string>();
  beforeEach(() => {
    live.clear();
    let n = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const url = `blob:${++n}`;
      live.add(url);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void live.delete(url));
  });
  afterEach(() => vi.restoreAllMocks());

  it("releases the restored preview, and resume() recreates it", async () => {
    const { calls, onSubmit } = deferred();
    const engine = createPromptEngine({ onSubmit, onSubmitError: () => {} });
    engine.addFiles([new File(["x"], "a.png", { type: "image/png" })]);
    engine.submit();
    engine.destroy();
    calls[0]!.reject(new Error("x"));
    await tick();
    expect(engine.getSnapshot().attachments).toHaveLength(1);
    expect(live.size).toBe(0);
    engine.resume();
    expect(
      live.has((engine.getSnapshot().attachments[0] as { previewUrl: string }).previewUrl),
    ).toBe(true);
    expect(live.size).toBe(1);
  });
});
