import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileAttachment, PromptSubmitFailure } from "../index.js";
import { createPromptEngine } from "../index.js";

// Regression tests for the last review pass (1.6.4): preview URLs around async submits.

const file = (name: string) => new File(["x"], name, { type: "image/png" });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("1.6.4: preview URLs that are still used are never revoked", () => {
  let revoke: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    let n = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:mock-${++n}`);
    revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const pendingSubmit = (options: Parameters<typeof createPromptEngine>[0] = {}) => {
    let settle!: { resolve: (v?: unknown) => void; reject: (e: unknown) => void };
    const failures: PromptSubmitFailure[] = [];
    const engine = createPromptEngine({
      onSubmit: () => new Promise((resolve, reject) => (settle = { resolve, reject })),
      onSubmitError: (f) => void failures.push(f),
      ...options,
    });
    engine.addFiles([file("a.png")]);
    const payload = engine.submit()!;
    return { engine, payload, failures, settle };
  };

  it("app-owned mode: a failed, not restored submit hands its previews to the app", async () => {
    const { engine, failures, settle } = pendingSubmit({
      maxFiles: 1,
      revokePreviewUrlsOnSubmit: false,
    });
    engine.addFiles([file("b.png")]);
    settle.reject(new Error("offline"));
    await flush();
    expect(failures[0]!.restored).toBe(false);
    engine.addAttachments(failures[0]!.payload.attachments); // over maxFiles: refused
    expect(engine.getSnapshot().attachments).toHaveLength(1);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("app-owned mode: also for a synchronous failure with clearOnSubmit: 'always'", () => {
    const failures: PromptSubmitFailure[] = [];
    const engine = createPromptEngine({
      revokePreviewUrlsOnSubmit: false,
      clearOnSubmit: "always",
      onSubmit: () => false,
      onSubmitError: (f) => void failures.push(f),
    });
    engine.addFiles([file("a.png")]);
    engine.submit();
    engine.updateOptions({ readOnly: true });
    engine.addAttachments(failures[0]!.payload.attachments);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("a restored submit keeps ownership: refused copies are still released", async () => {
    const { engine, settle } = pendingSubmit({ revokePreviewUrlsOnSubmit: false });
    settle.reject(new Error("offline"));
    await flush();
    const [att] = engine.getSnapshot().attachments;
    engine.removeAttachment(att!.id);
    expect(revoke).toHaveBeenCalledWith("blob:mock-1");
  });

  it("a copy re-added while the submit is pending keeps its preview", async () => {
    const { engine, payload, settle } = pendingSubmit();
    engine.addAttachments([{ ...(payload.attachments[0] as FileAttachment), id: "copy" }]);
    settle.resolve();
    await flush();
    expect(engine.getSnapshot().attachments).toHaveLength(1);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("clearOnSubmit: false: removing an attachment does not break the pending payload", async () => {
    const { engine, payload, settle } = pendingSubmit({ clearOnSubmit: false });
    engine.removeAttachment(payload.attachments[0]!.id);
    expect(revoke).not.toHaveBeenCalled();
    settle.resolve();
    await flush();
    expect(revoke.mock.calls).toEqual([["blob:mock-1"]]); // released once the submit is done
  });

  it("clearOnSubmit: false, app-owned: a removed preview stays with the app", async () => {
    const { engine, payload, settle } = pendingSubmit({
      clearOnSubmit: false,
      revokePreviewUrlsOnSubmit: false,
    });
    engine.removeAttachment(payload.attachments[0]!.id);
    settle.resolve();
    await flush();
    expect(revoke).not.toHaveBeenCalled();
  });

  it("clear({ clearAttachments }) while pending: a restored prompt keeps its thumbnail", async () => {
    const { engine, payload, settle } = pendingSubmit();
    engine.addAttachments(payload.attachments);
    engine.clear({ clearAttachments: true });
    settle.reject(new Error("offline"));
    await flush();
    expect(engine.getSnapshot().attachments).toHaveLength(1);
    expect(revoke).not.toHaveBeenCalled();
    engine.clear({ clearAttachments: true });
    expect(revoke.mock.calls).toEqual([["blob:mock-1"]]);
  });

  it("previews are still released: normal submit, plain removal", async () => {
    const { engine, settle } = pendingSubmit();
    settle.resolve();
    await flush();
    expect(revoke.mock.calls).toEqual([["blob:mock-1"]]);
    engine.addFiles([file("b.png")]);
    engine.removeAttachment(engine.getSnapshot().attachments[0]!.id);
    expect(revoke.mock.calls).toEqual([["blob:mock-1"], ["blob:mock-2"]]);
  });
});
