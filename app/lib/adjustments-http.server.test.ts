import { describe, expect, it } from "vitest";
import { listRecipeSummaries, getRecipeHistory, exportRecipeAdjustments } from "./adjustments-http.server";
import { blankDraft } from "./draft";
import { executeSave } from "./draft-store.server";
import { withDb } from "./testing/with-db";

withDb();

describe("adjustments HTTP adapters", () => {
  it("validates pagination and source filters before querying", async () => {
    const invalidLimit = listRecipeSummaries(new URL("http://x/api?limit=0"));
    expect(invalidLimit.status).toBe(400);
    expect(await invalidLimit.json()).toMatchObject({ error: "invalid-pagination" });

    const invalidOffset = exportRecipeAdjustments(new URL("http://x/api?offset=-1"));
    expect(invalidOffset.status).toBe(400);
    expect(await invalidOffset.json()).toMatchObject({ error: "invalid-pagination" });

    const invalidSource = exportRecipeAdjustments(
      new URL("http://x/api?source=unknown"),
    );
    expect(invalidSource.status).toBe(400);
    expect(await invalidSource.json()).toMatchObject({ error: "invalid-source" });
  });

  it("returns empty results for valid windows and rejects nonexistent history ids", async () => {
    const summaries = listRecipeSummaries(
      new URL("http://x/api?limit=1&offset=0"),
    );
    expect(summaries.status).toBe(200);
    expect(await summaries.json()).toEqual([]);

    const invalidId = getRecipeHistory(undefined);
    expect(invalidId.status).toBe(404);
    const missing = getRecipeHistory("1");
    expect(missing.status).toBe(404);

    const exported = exportRecipeAdjustments(
      new URL("http://x/api?source=manual&include=machine&accepted=true"),
    );
    expect(exported.status).toBe(200);
    expect(await exported.json()).toEqual([]);
  });

  it("returns both absent and present recognized snapshots in recipe history", async () => {
    const savedWithoutSnapshot = executeSave({
      kind: "new",
      draft: { ...blankDraft(), title: "No snapshot", category: "soup" },
    });
    const recognized = {
      ...blankDraft(),
      title: "Recognized soup",
      category: "soup" as const,
    };
    const savedWithSnapshot = executeSave({
      kind: "new",
      draft: { ...recognized, title: "Edited soup" },
      recognized,
    });

    const response = getRecipeHistory(String(savedWithoutSnapshot.recipeId));
    const withoutSnapshot = await response.json();
    expect(withoutSnapshot[0]).toMatchObject({
      hasRecognized: false,
      event: { recognized: null },
    });

    const withResponse = getRecipeHistory(String(savedWithSnapshot.recipeId));
    const withSnapshot = await withResponse.json();
    expect(withSnapshot[0]).toMatchObject({
      hasRecognized: true,
      event: { recognized: { title: "Recognized soup" } },
    });
  });

  it("rejects fractional and nonnumeric pagination values", async () => {
    for (const url of [
      new URL("http://x/api?limit=1.5"),
      new URL("http://x/api?offset=nope"),
    ]) {
      const response = listRecipeSummaries(url);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid-pagination" });
    }
  });
});
