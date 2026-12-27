import { expect, it } from "vitest";

import {
  extractJsonLd,
  pickDurationMin,
  pickImage,
  pickInstructionTexts,
} from "./url-parse";

it("handles empty recipe schema values", () => {
  expect(pickInstructionTexts(null)).toEqual([]);
  expect(pickImage(null)).toBeNull();
  expect(pickDurationMin(null)).toBeNull();
});

it("ignores blank and non-recipe JSON-LD blocks", () => {
  const parsed = extractJsonLd(`
    <script type="application/ld+json"></script>
    <script type="application/ld+json">null</script>
    <script type="application/ld+json">{"@type": 4}</script>
    <script type="application/ld+json">{"@type": ["Article", 4]}</script>
  `);
  expect(parsed.recipe).toBeNull();
  expect(parsed.blocks).toHaveLength(3);
});
