import { describe, expect, it } from "vitest";

import { createDraft } from "./import";
import { unsharp } from "./image-ops";
import { rankByMissing } from "./cook-now";
import { diffDrafts, pageTextChanges } from "./adjustments";
import { isStoredPath, resolveStoredFilePath } from "./scan/image-path";
import { reparseDraft, setPageText } from "./review-flow";

describe("remaining pure branch cases", () => {
  it("keeps unchanged page text when the requested page is absent", () => {
    const draft = createDraft({
      kind: "scan",
      text: "First\n\nSecond",
      pages: [
        { pageNo: 1, imageFilename: null, text: "First" },
        { pageNo: 2, imageFilename: null, text: "Second" },
      ],
    });

    expect(setPageText(draft, 3, "Missing page")).toMatchObject({
      rawOcrText: "First\n\nSecond",
      pages: [
        { pageNo: 1, text: "First" },
        { pageNo: 2, text: "Second" },
      ],
    });
  });

  it("reparses a scan draft with no page records", () => {
    const draft = createDraft({
      kind: "scan",
      text: "Oat cookies\n2 cups oats",
      imageFilename: null,
    });

    const reparsed = reparseDraft(draft);

    expect(reparsed.pages).toEqual([]);
    expect(reparsed.rawOcrText).toBe("");
  });

  it("rejects flat and unsafe stored image names", () => {
    expect(isStoredPath("legacy.png")).toBe(false);
    expect(isStoredPath("12/../outside.png")).toBe(false);
    expect(isStoredPath("12/part\\name.png")).toBe(false);
    expect(isStoredPath("12/name\0.png")).toBe(false);
  });

  it("rejects a path resolving to the image root itself", () => {
    const images = "/tmp/recipedb-coverage-images";
    expect(resolveStoredFilePath(images, ".")).toBeNull();
  });

  it("leaves a one-pixel image unchanged for a negative sharpen amount", () => {
    const image = {
      width: 1,
      height: 1,
      data: new Uint8ClampedArray([47, 47, 47, 255]),
    };

    unsharp(image, -0.5);

    expect([...image.data]).toEqual([47, 47, 47, 255]);
  });

  it("ranks recipes as complete when their ingredient projection is empty", () => {
    expect(
      rankByMissing([{ id: 1 }, { id: 2 }], new Map(), ["tomato"]).map(
        ({ recipe, missingCount }) => [recipe.id, missingCount],
      ),
    ).toEqual([
      [1, 0],
      [2, 0],
    ]);
  });

  it("does not report changes when both drafts have no matching content", () => {
    const before = createDraft({ kind: "manual" });
    const after = createDraft({ kind: "manual" });

    expect(diffDrafts(before, after)).toEqual([]);
    expect(pageTextChanges(undefined, undefined)).toEqual([]);
  });
});
