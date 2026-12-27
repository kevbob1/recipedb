import { describe, expect, it } from "vitest";
import {
  COLUMN_GAP_MIN_WHITESPACE,
  splitScanIngredientLine,
} from "./column-split";

describe("splitScanIngredientLine", () => {
  it("splits ingredient columns at the configured wide whitespace gap", () => {
    expect(COLUMN_GAP_MIN_WHITESPACE).toBe(4);
    expect(
      splitScanIngredientLine(
        "1/4 cup water          v4 tsp. Worcestershire sauce",
      ),
    ).toEqual(["1/4 cup water", "1/4 tsp. Worcestershire sauce"]);
  });

  it("falls back to a second quantity when the left ingredient has an item word", () => {
    expect(splitScanIngredientLine("1 cup flour 2 tbsp sugar")).toEqual([
      "1 cup flour",
      "2 tbsp sugar",
    ]);
  });

  it.each([
    "1 cup plus 2 tbsp water",
    "1 (14-ounce) can tomatoes",
    "1 cup  2 tbsp",
    "Chicken Soup          1 cup flour",
    "flour          sugar",
  ])("does not split non-column text: %s", (text) => {
    expect(splitScanIngredientLine(text)).toEqual([text]);
  });

  it.each([
    "          1 cup flour",
    "1 cup flour          sugar",
  ])("rejects a wide gap without two quantity-led ingredients: %s", (text) => {
    expect(splitScanIngredientLine(text)).toEqual([text.trim()]);
  });

  it.each([
    "1 cup flour and sugar",
    "flour 2 tbsp sugar",
    "1 cup 2 tbsp sugar",
  ])("requires quantity and unit on both fallback sides: %s", (text) => {
    expect(splitScanIngredientLine(text)).toEqual([text]);
  });

  it.each([
    ["v2 cup flour", "1/2 cup flour"],
    ["v3 cup flour", "1/3 cup flour"],
    ["v4 cup flour", "1/4 cup flour"],
    ["v8 cup flour", "1/8 cup flour"],
    ["V2 cup flour", "1/2 cup flour"],
    ["V3 cup flour", "1/3 cup flour"],
    ["V4 cup flour", "1/4 cup flour"],
    ["V8 cup flour", "1/8 cup flour"],
  ])("normalizes leading OCR fraction %s", (input, expected) => {
    expect(splitScanIngredientLine(input)).toEqual([expected]);
  });

  it("does not reinterpret bare leading digits or interior OCR-like text", () => {
    expect(splitScanIngredientLine("4 cup flour")).toEqual(["4 cup flour"]);
    expect(splitScanIngredientLine("1 cup flour and v4 tsp sauce")).toEqual([
      "1 cup flour and v4 tsp sauce",
    ]);
  });

  it("does not split a second quantity inside a parenthetical amount", () => {
    expect(splitScanIngredientLine("1 cup flour (about 2 tbsp sugar)")).toEqual([
      "1 cup flour (about 2 tbsp sugar)",
    ]);
  });

  it("normalizes both segments after splitting", () => {
    expect(
      splitScanIngredientLine("v4 cup water          V2 tsp. sauce"),
    ).toEqual(["1/4 cup water", "1/2 tsp. sauce"]);
  });

  it("trims the input and each returned segment", () => {
    expect(
      splitScanIngredientLine(" \t1 cup water          2 tbsp oil \n"),
    ).toEqual(["1 cup water", "2 tbsp oil"]);
    expect(splitScanIngredientLine(" \t1 cup flour \n")).toEqual([
      "1 cup flour",
    ]);
  });
});
