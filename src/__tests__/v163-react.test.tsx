import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PromptBox } from "../react/index.js";

// F6: preview URLs created by the React paste handler belong to promptbox.
describe("F6 (React): pasted files rejected past maxFiles release their previews", () => {
  afterEach(() => vi.restoreAllMocks());

  it("even with revokePreviewUrlsOnSubmit={false}", () => {
    let n = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:mock-${++n}`);
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    render(
      <PromptBox maxFiles={1} revokePreviewUrlsOnSubmit={false}>
        <PromptBox.Input aria-label="Composer" />
      </PromptBox>,
    );
    const files = ["a.png", "b.png", "c.png"].map(
      (name) => new File(["x"], name, { type: "image/png" }),
    );
    fireEvent.paste(screen.getByLabelText("Composer"), {
      clipboardData: {
        getData: () => "",
        files: { length: files.length, item: (i: number) => files[i] ?? null },
        types: ["Files"],
      },
    });
    expect(revoke.mock.calls.map((c) => c[0]).sort()).toEqual(["blob:mock-2", "blob:mock-3"]);
  });
});
