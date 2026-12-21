import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getDb } from "../db/client.server";
import { ocrTrainingSamples, recipes } from "../db/schema.server";
import { withDb } from "../lib/testing/with-db";

vi.mock("../lib/auth.server", () => ({ requireAuth: vi.fn() }));

import {
  isUnreviewedScanFilterEnabled,
  loader,
  UnreviewedScanBadge,
} from "./_index";

/**
 * Seed one scan with an accepted Training sample (reviewed) and one
 * without (unreviewed), mirroring the SearchHit semantics.
 */
function seedScans() {
  const db = getDb();
  const insertScan = (title: string) => {
    const now = new Date();
    const [recipe] = db
      .insert(recipes)
      .values({
        title,
        isDraft: true,
        category: "soup",
        sourceType: "scan",
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .all();
    if (!recipe) throw new Error("scan insert failed");
    return recipe.id;
  };
  const unreviewedId = insertScan("Unreviewed Tomato Soup");
  const reviewedId = insertScan("Reviewed Tomato Soup");
  db.insert(ocrTrainingSamples)
    .values({
      recipeId: reviewedId,
      pageNo: 1,
      imageFilename: null,
      rawOcrText: "Tomato soup",
      correctedText: "Tomato soup",
      acceptedAt: new Date(),
    })
    .run();
  return { unreviewedId, reviewedId };
}

function loaderArgs(search: string) {
  return {
    request: new Request(`http://localhost/${search}`),
  } as never;
}

describe("home route loader", () => {
  withDb();

  it("drives the unreviewed=1 filter end to end", async () => {
    const { unreviewedId, reviewedId } = seedScans();

    const filtered = await loader(loaderArgs("?unreviewed=1"));
    expect(filtered.unreviewedScans).toBe(true);
    expect(filtered.result.hits.map((hit) => hit.id)).toEqual([unreviewedId]);
    expect(filtered.result.hits[0]?.unreviewedScan).toBe(true);

    const unfiltered = await loader(loaderArgs("/"));
    expect(unfiltered.unreviewedScans).toBe(false);
    expect(unfiltered.result.hits.map((hit) => hit.id).sort()).toEqual(
      [unreviewedId, reviewedId].sort(),
    );
  });
});

describe("home unreviewed scan filter", () => {
  it("enables only for the canonical unreviewed=1 parameter", () => {
    expect(isUnreviewedScanFilterEnabled(new URLSearchParams("unreviewed=1")))
      .toBe(true);
    expect(isUnreviewedScanFilterEnabled(new URLSearchParams("unreviewed=0")))
      .toBe(false);
    expect(isUnreviewedScanFilterEnabled(new URLSearchParams())).toBe(false);
  });

  it("renders the badge only for an unreviewed scan", () => {
    expect(
      renderToStaticMarkup(<UnreviewedScanBadge unreviewedScan={true} />),
    ).toContain("Unreviewed scan");
    expect(
      renderToStaticMarkup(<UnreviewedScanBadge unreviewedScan={false} />),
    ).not.toContain("Unreviewed scan");
  });
});
