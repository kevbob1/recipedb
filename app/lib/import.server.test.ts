import { describe, expect, it, vi } from "vitest";

const { importFromUrl } = vi.hoisted(() => ({
  importFromUrl: vi.fn(),
}));

vi.mock("./recipe-scrapers.server", () => ({ importFromUrl }));

import { importUrl } from "./import.server";

describe("importUrl server adapter", () => {
  it("uses the canonical scraper URL and stamps URL provenance on the draft", async () => {
    importFromUrl.mockResolvedValue({
      url: "https://example.test/recipe",
      data: {
        title: " Tomato Soup ",
        categoryKeywords: ["soup"],
        yields: "4 servings",
        tags: ["quick"],
        ingredients: [],
        steps: [],
        raw: '{"title":"Tomato Soup"}',
      },
      imageFilename: "_staging/abc.webp",
    });

    const result = await importUrl("example.test/recipe");

    expect(importFromUrl).toHaveBeenCalledWith("example.test/recipe");
    expect(result.imageFilename).toBe("_staging/abc.webp");
    expect(result.draft).toMatchObject({
      sourceType: "url",
      sourceUrl: "https://example.test/recipe",
      title: "Tomato Soup",
      imageFilename: "_staging/abc.webp",
    });
  });
});
