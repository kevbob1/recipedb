/**
 * Stored-recipe read seam — the one place that loads a stored Recipe back as
 * an editable RecipeDraft.
 *
 * Both the UI screens (read, cook, review) and the resource-route read adapter
 * cross this interface. It owns route-param validation (400 for a malformed id,
 * 404 for an unknown one), the five-table query, and row-to-draft mapping via
 * composeDraft; persistence writes stay in ./draft-store.server.
 *
 * `loadDraft(id)` is the number-only primitive; `loadRecipeForRoute(rawId)`
 * adds the validated, status-mapped contract the routes share.
 */
import { eq } from "drizzle-orm";
import { getDb } from "../db/client.server";
import {
  ingredientLines,
  recipePages,
  recipes,
  steps,
  tags,
  type NewIngredientLine,
} from "../db/schema.server";
import {
  type DraftIngredient,
  type RecipeDraft,
  deriveDraftFields,
} from "./draft";
import type { PersistedDraft } from "./save-command";

/** Result of loading a stored recipe for a route: the draft plus its id. */
export type RecipeLoad =
  | { ok: true; recipeId: number; draft: RecipeDraft }
  | { ok: false; status: 400 | 404; message: string };

/** Rebuild one editable ingredient line from its stored parts. */
function draftIngredientFromRow(
  row: Omit<NewIngredientLine, "recipeId">,
): DraftIngredient {
  const base: DraftIngredient = {
    text: [row.qty, row.unit, row.item, row.note]
      .filter(Boolean)
      .join(" ")
      .trim(),
    qty: row.qty,
    unit: row.unit ?? null,
    item: row.item,
    note: row.note ?? null,
    confidence: "ok",
  };
  return base;
}

/**
 * Persisted-row adapter: map stored rows to neutral draft fields, then delegate
 * confidence and page derivation to app/lib/draft.ts.
 */
export function composeDraft(
  persisted: PersistedDraft,
  raw?: string,
): RecipeDraft {
  const derived = deriveDraftFields({
    title: persisted.fields.title,
    category: persisted.fields.category,
    yield: persisted.fields.yield,
    ingredients: [...persisted.ingredients]
      .sort((a, b) => a.position - b.position)
      .map(draftIngredientFromRow),
    pages:
      persisted.pages && persisted.pages.length > 0
        ? [...persisted.pages]
            .sort((a, b) => a.pageNo - b.pageNo)
            .map((row) => ({
              pageNo: row.pageNo,
              imageFilename: row.imageFilename ?? null,
              text: row.rawOcrText ?? "",
            }))
        : undefined,
  });
  const draft: RecipeDraft = {
    title: persisted.fields.title,
    titleConfidence: derived.titleConfidence,
    category: persisted.fields.category,
    categoryConfidence: derived.categoryConfidence,
    yield: persisted.fields.yield,
    yieldConfidence: derived.yieldConfidence,
    tags: [...persisted.tags],
    sourceType: persisted.fields.sourceType,
    sourceUrl: persisted.fields.sourceUrl,
    rawOcrText: persisted.fields.rawOcrText,
    imageFilename: persisted.fields.imageFilename,
    favorite: persisted.fields.favorite,
    ingredients: derived.ingredients,
    steps: [...persisted.steps]
      .sort((a, b) => a.position - b.position)
      .map((row) => ({ position: row.position, text: row.text })),
  };
  if (derived.pages) draft.pages = derived.pages;
  if (raw !== undefined) draft.raw = raw;
  return draft;
}

/**
 * Validate a route param and load the recipe it names.
 *
 * 400 when the id is not a positive integer (so `/recipes/abc` never reaches
 * the database), 404 when nothing is stored under that id (deleted, or never
 * saved).
 */
export function loadRecipeForRoute(
  rawId: string | null | undefined,
): RecipeLoad {
  const id = Number(rawId);
  if (
    rawId === null ||
    rawId === undefined ||
    String(rawId).trim() === "" ||
    !Number.isInteger(id) ||
    id <= 0
  ) {
    return { ok: false, status: 400, message: "Not a recipe id" };
  }
  const draft = loadDraft(id);
  if (!draft) {
    return { ok: false, status: 404, message: "Not found" };
  }
  return { ok: true, recipeId: id, draft };
}

/**
 * Re-read a draft from the DB by id. Confidence is not read from storage (it
 * is not there): composeDraft derives it from the persisted text, so a reload
 * always agrees with the importer's rules. `raw` is derived from rawOcrText,
 * keeping the UI and route reads identical.
 */
export function loadDraft(id: number): RecipeDraft | null {
  const db = getDb();
  const recipe = db.select().from(recipes).where(eq(recipes.id, id)).get();
  if (!recipe) return null;
  const ings = db
    .select()
    .from(ingredientLines)
    .where(eq(ingredientLines.recipeId, id))
    .all();
  const sts = db.select().from(steps).where(eq(steps.recipeId, id)).all();
  const tgs = db.select().from(tags).where(eq(tags.recipeId, id)).all();
  const pgs = db
    .select()
    .from(recipePages)
    .where(eq(recipePages.recipeId, id))
    .all();

  return composeDraft(
    {
      fields: {
        title: recipe.title,
        category: recipe.category,
        yield: recipe.yield,
        favorite: recipe.favorite,
        sourceType: recipe.sourceType,
        sourceUrl: recipe.sourceUrl,
        rawOcrText: recipe.rawOcrText,
        imageFilename: recipe.imageFilename,
      },
      ingredients: ings.map((row) => ({
        qty: row.qty,
        unit: row.unit,
        item: row.item,
        note: row.note,
        position: row.position,
        qtyAmount: row.qtyAmount,
        qtyAmount2: row.qtyAmount2,
        qtyUnitNormalized: row.qtyUnitNormalized,
        qtyParseStatus: row.qtyParseStatus,
      })),
      steps: sts.map((row) => ({ position: row.position, text: row.text })),
      tags: tgs.map((row) => row.label),
      pages: pgs.map((row) => ({
        pageNo: row.pageNo,
        imageFilename: row.imageFilename,
        rawOcrText: row.rawOcrText,
      })),
    },
    recipe.rawOcrText ?? undefined,
  );
}
