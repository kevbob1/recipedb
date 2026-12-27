/**
 * Unified Draft factory tests (docs/adr/0002).
 *
 * One seam, three adapters. Each test asserts that the adapter — not its
 * caller — stamps provenance and initial confidence, so a route can never
 * double-stamp a draft that already carries them.
 */
import { describe, expect, it, vi } from "vitest";
import {
  createDraft,
  ImportSeamError,
  requestUrlImport,
  type ScrapedRecipeData,
} from "./import";
import { fromText } from "./ingredient-line";

const scraperData: ScrapedRecipeData = {
  title: "  Chicken Soup  ",
  categoryKeywords: ["Soup", "Dinner"],
  yields: "  4 servings ",
  tags: ["Soup", "dinner", "soup", "Quick"],
  ingredients: [
    {
      text: "1 lb chicken",
      qty: "1",
      unit: "lb",
      item: "chicken",
      note: null,
      confidence: "ok",
    },
  ],
  steps: [{ position: 1, text: "Simmer everything." }],
  raw: '{"title":"Chicken Soup"}',
};

describe("requestUrlImport", () => {
  it("returns a successful server response", async () => {
    const draft = createDraft({
      kind: "url",
      url: "https://example.test/recipe",
      data: scraperData,
    });
    const fetch = vi.fn().mockResolvedValue(
      Response.json({ draft, imageFilename: null }),
    );
    vi.stubGlobal("fetch", fetch);
    try {
      await expect(requestUrlImport("https://example.test/recipe")).resolves.toEqual({
        draft,
        imageFilename: null,
      });
      expect(fetch).toHaveBeenCalledWith(
        "/api/import-url",
        expect.objectContaining({ method: "POST" }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses the server message and code for an application error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({ error: "fetch-failed", message: "Page unavailable" }, { status: 400 }),
      ),
    );
    try {
      await expect(requestUrlImport("example.test")).rejects.toMatchObject({
        name: "ImportSeamError",
        message: "Page unavailable",
        code: "fetch-failed",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses a fallback message and code for a failed response without an error body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));
    try {
      await expect(requestUrlImport("example.test")).rejects.toMatchObject({
        message: "Couldn't import that URL.",
        code: "import-failed",
      });
      expect(new ImportSeamError("message", "code")).toBeInstanceOf(Error);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("createDraft — url adapter", () => {
  it("stamps url provenance and normalizes scraper data", () => {
    const draft = createDraft({
      kind: "url",
      url: "https://example.test/soup",
      data: scraperData,
      imageFilename: "42/original.webp",
    });

    expect(draft.sourceType).toBe("url");
    expect(draft.sourceUrl).toBe("https://example.test/soup");
    expect(draft.rawOcrText).toBeNull();
    expect(draft.imageFilename).toBe("42/original.webp");
    expect(draft.title).toBe("Chicken Soup");
    expect(draft.titleConfidence).toBe("ok");
    expect(draft.category).toBe("soup");
    expect(draft.categoryConfidence).toBe("ok");
    expect(draft.yield).toBe("4 servings");
    expect(draft.yieldConfidence).toBe("ok");
    expect(draft.tags).toEqual(["soup", "dinner", "quick"]);
    expect(draft.ingredients).toEqual(scraperData.ingredients);
    expect(draft.steps).toEqual(scraperData.steps);
    expect(draft.raw).toBe(scraperData.raw);
    expect(draft.favorite).toBe(false);
  });

  it("keeps an empty page untrusted instead of guessing", () => {
    const draft = createDraft({
      kind: "url",
      url: "https://example.test/empty",
      data: {
        title: "",
        categoryKeywords: [],
        yields: null,
        tags: [],
        ingredients: [],
        steps: [],
      },
    });

    expect(draft.titleConfidence).toBe("bad");
    expect(draft.category).toBe("other");
    expect(draft.categoryConfidence).toBe("warn");
    expect(draft.yield).toBeNull();
    expect(draft.yieldConfidence).toBe("bad");
    expect(draft.imageFilename).toBeNull();
    expect(draft.raw).toBeUndefined();
  });

  it("accepts an exact category name from the page keywords", () => {
    const draft = createDraft({
      kind: "url",
      url: "https://example.test/bread",
      data: { ...scraperData, categoryKeywords: ["other"] },
    });

    expect(draft.category).toBe("other");
  });

  it("maps the remaining recognized category keywords", () => {
    const categories = [
      ["salad", "salad"],
      ["bread", "bread"],
      ["cookies", "cookies"],
      ["cake", "cake"],
      ["pie", "pie"],
      ["dessert", "dessert"],
      ["skillet", "one-dish"],
    ] as const;

    for (const [keyword, category] of categories) {
      expect(
        createDraft({
          kind: "url",
          url: "https://example.test/recipe",
          data: { ...scraperData, categoryKeywords: [keyword] },
        }).category,
      ).toBe(category);
    }
  });

  it("ignores caller-supplied provenance: input carries data only", () => {
    // A structural proxy for the double-stamp bug: UrlDraftInput has no
    // sourceType field, so nothing a caller passes can overwrite the stamp.
    const input = {
      kind: "url" as const,
      url: "https://example.test/soup",
      data: scraperData,
    };
    expect(createDraft(input).sourceType).toBe("url");
    expect(Object.keys(input)).not.toContain("sourceType");
  });
});

describe("createDraft — scan adapter", () => {
  it("stamps scan provenance, raw text, and the category guess", () => {
    const text = [
      "Chicken Soup",
      "Ingredients",
      "1 lb chicken",
      "Instructions",
      "Simmer everything.",
    ].join("\n");
    const draft = createDraft({
      kind: "scan",
      text,
      imageFilename: "42/original.png",
    });

    expect(draft.sourceType).toBe("scan");
    expect(draft.sourceUrl).toBeNull();
    expect(draft.rawOcrText).toBe(text);
    expect(draft.imageFilename).toBe("42/original.png");
    expect(draft.title).toBe("Chicken Soup");
    expect(draft.titleConfidence).toBe("warn");
    expect(draft.category).toBe("soup");
    expect(draft.categoryConfidence).toBe("ok");
    expect(draft.ingredients).toHaveLength(1);
    expect(draft.steps).toHaveLength(1);
  });

  it("defaults the retained capture to null", () => {
    const draft = createDraft({ kind: "scan", text: "Anything" });
    expect(draft.imageFilename).toBeNull();
    expect(draft.rawOcrText).toBe("Anything");
  });

  it("maps multi-page scan input into the draft's pages, nulling absent filenames", () => {
    const draft = createDraft({
      kind: "scan",
      text: "page one\n\npage two",
      pages: [
        { pageNo: 2, text: "page two" },
        { pageNo: 1, imageFilename: "", text: "page one" },
      ],
    });

    expect(draft.sourceType).toBe("scan");
    // Pages ride through as given (ADR-0002: the caller owns page identity);
    // prepareDraft does the later sort for persistence.
    expect(draft.pages).toEqual([
      { pageNo: 2, imageFilename: null, text: "page two" },
      { pageNo: 1, imageFilename: null, text: "page one" },
    ]);
  });

  it("splits a column-merged OCR ingredient into two draft lines", () => {
    const draft = createDraft({
      kind: "scan",
      text: [
        "Ingredients",
        "1/4 cup water          v4 tsp. Worcestershire sauce",
      ].join("\n"),
    });

    expect(draft.ingredients.map((ingredient) => ingredient.text)).toEqual([
      "1/4 cup water",
      "1/4 tsp. Worcestershire sauce",
    ]);
  });

  it("keeps a wide-gap instruction line intact and does not normalize its text", () => {
    const stepText = "Stir the sauce          v4 tsp. Worcestershire sauce";
    const draft = createDraft({
      kind: "scan",
      text: ["Instructions", `1. ${stepText}`].join("\n"),
    });

    // The existing step adapter collapses whitespace but must neither split
    // the line nor apply the scan ingredient OCR-fraction normalization.
    expect(draft.steps.map((step) => step.text)).toEqual([
      "Stir the sauce v4 tsp. Worcestershire sauce",
    ]);
    expect(draft.ingredients).toEqual([]);
  });

  it("skips long OCR body lines and selects a later short title", () => {
    const draft = createDraft({
      kind: "scan",
      text: [
        "abc",
        "x".repeat(141),
        "Flour recipe",
        "Ingredients",
        "1 cup flour",
        "Instructions",
        "2. Mix.",
      ].join("\n"),
    });

    expect(draft.title).toBe("Flour recipe");
    expect(draft.ingredients.map(({ text }) => text)).toEqual(["1 cup flour"]);
    expect(draft.steps.map(({ text }) => text)).toEqual(["Mix."]);
  });

  it("marks ranges unparseable when a nonempty endpoint is not numeric", () => {
    expect(fromText("2 to salt").qtyParseStatus).toBe("unparseable");
  });
});

describe("createDraft — manual adapter", () => {
  it("produces a provenance-complete blank manual draft", () => {
    const draft = createDraft({ kind: "manual" });

    expect(draft.sourceType).toBe("manual");
    expect(draft.sourceUrl).toBeNull();
    expect(draft.rawOcrText).toBeNull();
    expect(draft.imageFilename).toBeNull();
    expect(draft.title).toBe("");
    expect(draft.titleConfidence).toBe("bad");
    expect(draft.category).toBe("other");
    expect(draft.categoryConfidence).toBe("ok");
    expect(draft.yield).toBeNull();
    expect(draft.yieldConfidence).toBe("bad");
    expect(draft.tags).toEqual([]);
    expect(draft.ingredients).toEqual([]);
    expect(draft.steps).toEqual([]);
    expect(draft.favorite).toBe(false);
  });

  it("returns a fresh object per call", () => {
    const a = createDraft({ kind: "manual" });
    const b = createDraft({ kind: "manual" });
    a.tags.push("mutated");
    expect(b.tags).toEqual([]);
  });
});
