import { describe, expect, it } from "vitest";

import {
  isStaple,
  matchesChip,
  missingItemsFor,
  rankByMissing,
} from "./cook-now";
import {
  convertRange,
  isConvertibleUnit,
  unitSystem,
} from "./unit-convert";
import path from "node:path";
import { getDataDir } from "../db/client.server";
import {
  extractJsonLd,
  pickDurationMin,
  pickImage,
  pickInstructionTexts,
  pickString,
  pickStringArray,
} from "./url-parse";

describe("cook-now edge cases", () => {
  it("ignores blank chips and blank ingredients while preserving unmatched items", () => {
    expect(matchesChip("tomato", "  ")).toBe(false);
    expect(isStaple("Paprika")).toBe(true);
    expect(missingItemsFor([" ", "salt", "tomato", "2 eggs"], [" ", "eggs"])).toEqual([
      "tomato",
    ]);
  });

  it("keeps recipes without projected ingredients and stable ties", () => {
    const recipes = [{ id: 1 }, { id: 2 }, { id: 3 }];
    expect(
      rankByMissing(
        recipes,
        new Map([[2, ["tomato"]], [3, ["onion"]]]),
        ["salt"],
      ).map(({ recipe, missingCount }) => [recipe.id, missingCount]),
    ).toEqual([
      [1, 0],
      [3, 0],
      [2, 1],
    ]);
  });
});

describe("unit-convert edge cases", () => {
  it("rejects missing, unknown, and non-finite quantities", () => {
    expect(unitSystem(null)).toBeNull();
    expect(isConvertibleUnit("clove")).toBe(false);
    expect(convertRange(1, null, null, "metric")).toBeNull();
    expect(convertRange(Number.NaN, null, "cup", "metric")).toBeNull();
    expect(convertRange(1, Number.POSITIVE_INFINITY, "cup", "metric")).toBeNull();
    expect(convertRange(1, Number.NaN, "cup", "metric")).toBeNull();
  });

  it("preserves same-system values and chooses the smallest US output for tiny amounts", () => {
    expect(convertRange(1.25, 2, "ml", "metric")).toEqual({
      low: 1.25,
      high: 2,
      unit: "ml",
      converted: false,
    });
    expect(convertRange(0.001, null, "ml", "us")).toMatchObject({
      unit: "tsp",
      converted: true,
    });
  });

  it("rounds metric output to whole kitchen amounts or two decimals", () => {
    expect(convertRange(1, null, "cup", "metric")).toMatchObject({
      low: 236.59,
      unit: "ml",
      converted: true,
    });
    expect(convertRange(0.5, null, "cup", "metric")).toMatchObject({
      low: 118.29,
      unit: "ml",
      converted: true,
    });
    expect(convertRange(1 / 236.588, null, "cup", "metric")).toMatchObject({
      low: 1,
      unit: "ml",
      converted: true,
    });
  });
});

describe("database path defaults", () => {
  it("uses the local data directory when DATA_DIR is unset", () => {
    const previous = process.env.DATA_DIR;
    delete process.env.DATA_DIR;
    try {
      expect(getDataDir()).toBe(path.resolve(process.cwd(), "data"));
    } finally {
      if (previous === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = previous;
    }
  });
});

describe("url-parse edge cases", () => {
  it("flattens JSON-LD arrays and graphs, retaining wrappers and ignoring malformed JSON", () => {
    const parsed = extractJsonLd(`
      <script type="application/ld+json">not json</script>
      <script type="application/ld+json">[{"@type":"Thing"},{"@type":["Article","Recipe"]}]</script>
      <script type="application/ld+json">{"@graph":[{"name":"graph item"}]}</script>
    `);
    expect(parsed.blocks).toHaveLength(4);
    expect(parsed.recipe).toEqual({ "@type": ["Article", "Recipe"] });
  });

  it("handles absent and irregular schema values without inventing strings", () => {
    expect(pickString([" ", null, " chosen "])).toBe("chosen");
    expect(pickString([null, " "])).toBeNull();
    expect(pickStringArray(undefined)).toEqual([]);
    expect(pickStringArray(42)).toEqual([]);
    expect(pickInstructionTexts({ itemListElement: [{ name: "Step" }, {}] })).toEqual([
      "Step",
    ]);
    expect(pickInstructionTexts({})).toEqual([]);
    expect(pickImage([{ src: "ignored" }, { url: "https://example.test/a.png" }])).toBe(
      "https://example.test/a.png",
    );
    expect(pickImage([{ nope: true }])).toBeNull();
    expect(pickDurationMin("PT")).toBeNull();
    expect(pickDurationMin("about ten minutes")).toBe("about ten minutes");
  });
});
