/**
 * Stored-recipe read seam tests.
 *
 * Covers loadRecipeForRoute (bad ids are 400 and never reach the database;
 * unknown/deleted ids are 404; a stored recipe loads whole and ordered),
 * loadDraft's raw derivation, and the shared route wiring for read/cook/review.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../db/client.server";
import { recipePages, recipes } from "../db/schema.server";
import { blankDraft, type RecipeDraft } from "./draft";
import { deleteRecipe, executeSave } from "./draft-store.server";
import { loadDraft, loadRecipeForRoute, type RecipeLoad } from "./recipe-read.server";
import { withDb } from "./testing/with-db";

let seededId: number;

withDb();
beforeEach(() => {
  seededId = executeSave({ kind: "new", draft: readDraft() }).recipeId;
});

/** A fully-populated recipe — every field the UI and read route expose. */
function readDraft(): RecipeDraft {
  return {
    ...blankDraft(),
    title: "Lemon Butter Cod",
    titleConfidence: "ok",
    category: "other",
    categoryConfidence: "ok",
    yield: "2 servings",
    yieldConfidence: "ok",
    favorite: true,
    tags: ["Weeknight", "Seafood"],
    sourceType: "url",
    sourceUrl: "https://example.test/lemon-butter-cod",
    ingredients: [
      { text: "2 fillets cod", qty: "2", unit: null, item: "cod fillets", note: null, confidence: "ok" },
      { text: "3 tbsp butter", qty: "3", unit: "tbsp", item: "butter", note: "unsalted", confidence: "ok" },
      { text: "1 lemon", qty: "1", unit: null, item: "lemon", note: "zest and juice", confidence: "ok" },
    ],
    steps: [
      { position: 1, text: "Melt the butter in a skillet." },
      { position: 2, text: "Cook the cod 3 minutes per side." },
      { position: 3, text: "Finish with lemon zest and juice." },
    ],
  };
}

function expectFailure(result: RecipeLoad, status: 400 | 404, message: string) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected loadRecipeForRoute to fail");
  expect(result.status).toBe(status);
  expect(result.message).toBe(message);
}

function expectLoaded(result: RecipeLoad) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("expected loadRecipeForRoute to succeed");
  return result;
}

/** Resolve a repo-relative path from this test file (app/lib/...). */
function repoFile(relative: string): string {
  return fileURLToPath(new URL(`../../${relative}`, import.meta.url));
}

describe("loadRecipeForRoute — bad ids", () => {
  it.each(["abc", "0", "-3", "1.5", "", "   ", "3px"])("400s on %j", (raw) => {
    expectFailure(loadRecipeForRoute(raw), 400, "Not a recipe id");
  });

  it("400s when the id is absent entirely", () => {
    expectFailure(loadRecipeForRoute(undefined), 400, "Not a recipe id");
    expectFailure(loadRecipeForRoute(null), 400, "Not a recipe id");
  });
});

describe("loadRecipeForRoute — unknown id", () => {
  it("404s when no recipe has that id", () => {
    expectFailure(loadRecipeForRoute("9999"), 404, "Not found");
  });

  it("404s for an id that was deleted after saving", () => {
    const doomed = executeSave({
      kind: "new",
      draft: { ...readDraft(), title: "Doomed Recipe" },
    }).recipeId;
    expectLoaded(loadRecipeForRoute(String(doomed)));
    expect(deleteRecipe(doomed)).toBe(true);
    expectFailure(loadRecipeForRoute(String(doomed)), 404, "Not found");
  });
});

describe("loadRecipeForRoute — stored recipe", () => {
  it("loads the title, category, yield, favorite flag, and source url", () => {
    const result = expectLoaded(loadRecipeForRoute(String(seededId)));
    expect(result.recipeId).toBe(seededId);
    expect(result.draft.title).toBe("Lemon Butter Cod");
    expect(result.draft.category).toBe("other");
    expect(result.draft.yield).toBe("2 servings");
    expect(result.draft.favorite).toBe(true);
    expect(result.draft.sourceUrl).toBe("https://example.test/lemon-butter-cod");
    expect(result.draft.raw).toBeUndefined();
  });

  it("loads the tags", () => {
    const result = expectLoaded(loadRecipeForRoute(String(seededId)));
    // normalizeTag lowercases on write (see normalize.ts).
    expect([...result.draft.tags].sort()).toEqual(["seafood", "weeknight"]);
  });

  it("loads the steps in position order", () => {
    const result = expectLoaded(loadRecipeForRoute(String(seededId)));
    expect(result.draft.steps.map((s) => s.text)).toEqual([
      "Melt the butter in a skillet.",
      "Cook the cod 3 minutes per side.",
      "Finish with lemon zest and juice.",
    ]);
  });

  it("loads the ingredient lines in position order", () => {
    const result = expectLoaded(loadRecipeForRoute(String(seededId)));
    expect(result.draft.ingredients.map((i) => i.item)).toEqual([
      "cod fillets",
      "butter",
      "lemon",
    ]);
    expect(result.draft.ingredients[1]?.note).toBe("unsalted");
  });

  it("derives raw from rawOcrText and loads pages sorted", () => {
    const scanDraft: RecipeDraft = {
      ...blankDraft(),
      title: "Scanned Pancakes",
      sourceType: "scan",
      rawOcrText: "raw ocr text",
      pages: [
        { pageNo: 2, imageFilename: null, text: "second page" },
        { pageNo: 1, imageFilename: "12/page-1.png", text: "first page" },
      ],
    };
    const recipeId = executeSave({ kind: "new", draft: scanDraft }).recipeId;
    const result = expectLoaded(loadRecipeForRoute(String(recipeId)));
    expect(result.draft.rawOcrText).toBe("raw ocr text");
    expect(result.draft.raw).toBe("raw ocr text");
    expect(result.draft.pages).toEqual([
      { pageNo: 1, imageFilename: "12/page-1.png", text: "first page" },
      { pageNo: 2, imageFilename: null, text: "second page" },
    ]);
    expect(loadDraft(recipeId)?.raw).toBe("raw ocr text");
  });

  it("uses empty text for a stored page with no OCR text", () => {
    const scanDraft: RecipeDraft = {
      ...readDraft(),
      sourceType: "scan",
      rawOcrText: "page text",
      pages: [{ pageNo: 1, imageFilename: null, text: "page text" }],
    };
    const recipeId = executeSave({ kind: "new", draft: scanDraft }).recipeId;
    getDb()
      .update(recipePages)
      .set({ rawOcrText: null })
      .where(eq(recipePages.recipeId, recipeId))
      .run();

    expect(loadDraft(recipeId)?.pages).toEqual([
      { pageNo: 1, imageFilename: null, text: "" },
    ]);
  });

  it("loads nothing through the low-level loadDraft for an unknown id", () => {
    expect(loadDraft(9999)).toBeNull();
  });

  it("is read-only: loading twice changes neither the result nor the row", () => {
    const before = getDb()
      .select()
      .from(recipes)
      .where(eq(recipes.id, seededId))
      .get();
    const first = expectLoaded(loadRecipeForRoute(String(seededId)));
    const second = expectLoaded(loadRecipeForRoute(String(seededId)));
    const after = getDb()
      .select()
      .from(recipes)
      .where(eq(recipes.id, seededId))
      .get();

    expect(second.draft).toEqual(first.draft);
    expect(after?.updatedAt.getTime()).toBe(before?.updatedAt.getTime());
  });
});

describe("shared loader wiring", () => {
  it("registers the read view in the route table", () => {
    const src = fs.readFileSync(repoFile("app/routes.ts"), "utf8");
    expect(src).toMatch(
      /route\(\s*"recipes\/:id"\s*,\s*"routes\/recipes\.\$id\.tsx"\s*\)/,
    );
  });

  it("links the home list to the read view, not straight to review", () => {
    const src = fs.readFileSync(repoFile("app/routes/_index-ui.tsx"), "utf8");
    const start = src.indexOf("export function EditorialRecipeRow");
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf("\n}", start));
    expect(body).toContain("to={`/recipes/${hit.id}`}");
    expect(body).not.toContain("/review");
  });

  it("routes read, cook, and review through the one stored-recipe loader", () => {
    for (const route of [
      "app/routes/recipes.$id.tsx",
      "app/routes/recipes.$id.cook.tsx",
      "app/routes/recipes.$id.review.tsx",
    ]) {
      const src = fs.readFileSync(repoFile(route), "utf8");
      expect(src).toContain("loadRecipeForRoute");
      expect(src).not.toMatch(/\bloadDraft\s*\(/);
    }
  });

  it("keeps the read route read-only: it loads a recipe but exports no action", () => {
    const src = fs.readFileSync(repoFile("app/routes/recipes.$id.tsx"), "utf8");
    expect(src).toContain("loadRecipeForRoute");
    expect(src).not.toMatch(/export\s+async\s+function\s+action/);
  });
});
