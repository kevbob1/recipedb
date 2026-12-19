import { asc, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/client.server";
import {
  ocrTrainingSamples,
  recipes,
  saveEvents,
  type SourceType,
} from "../db/schema.server";
import { deriveRecipeAdjustments } from "./adjustments";
import { apiFailure } from "./api-error.server";
import { isAccepted } from "./scan/training-samples.server";

interface WindowOptions {
  limit?: number;
  offset?: number;
}

function isSourceType(value: string): value is SourceType {
  return value === "scan" || value === "url" || value === "manual";
}

function parseWindow(url: URL): WindowOptions | Response {
  const rawLimit = url.searchParams.get("limit");
  const rawOffset = url.searchParams.get("offset");
  const limit = rawLimit === null ? undefined : Number(rawLimit);
  const offset = rawOffset === null ? undefined : Number(rawOffset);
  if (
    (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) ||
    (offset !== undefined && (!Number.isInteger(offset) || offset < 0))
  ) {
    return apiFailure(400, "invalid-pagination");
  }
  return { limit, offset };
}

export function listRecipeSummaries(url: URL): Response {
  const window = parseWindow(url);
  if (window instanceof Response) return window;

  const db = getDb();
  let query = db
    .select({
      id: recipes.id,
      title: recipes.title,
      category: recipes.category,
      sourceType: recipes.sourceType,
      favorite: recipes.favorite,
      createdAt: recipes.createdAt,
      updatedAt: recipes.updatedAt,
    })
    .from(recipes)
    .orderBy(asc(recipes.id))
    .$dynamic();
  if (window.limit !== undefined) query = query.limit(window.limit);
  if (window.offset !== undefined) query = query.offset(window.offset);
  return Response.json(query.all());
}

export function getRecipeHistory(rawId: string | undefined): Response {
  const id = rawId === undefined ? Number.NaN : Number(rawId);
  if (!Number.isSafeInteger(id) || id < 1) {
    return apiFailure(404, "not-found");
  }
  const db = getDb();
  const exists = db
    .select({ id: recipes.id })
    .from(recipes)
    .where(eq(recipes.id, id))
    .get();
  if (!exists) return apiFailure(404, "not-found");

  const events = db
    .select()
    .from(saveEvents)
    .where(eq(saveEvents.recipeId, id))
    .orderBy(asc(saveEvents.createdAt), asc(saveEvents.id))
    .all()
    .map((event) => {
      const recognized =
        event.recognizedJson === null ? null : JSON.parse(event.recognizedJson);
      return {
        id: event.id,
        captureMode: event.captureMode,
        createdAt: event.createdAt,
        hasRecognized: recognized !== null,
        event: {
          recognized,
          saved: JSON.parse(event.savedJson),
        },
      };
    });
  return Response.json(events);
}

export function exportRecipeAdjustments(url: URL): Response {
  const window = parseWindow(url);
  if (window instanceof Response) return window;

  const source = url.searchParams.get("source");
  if (source !== null && !isSourceType(source)) {
    return apiFailure(400, "invalid-source");
  }
  const includeMachine = url.searchParams.get("include") === "machine";
  const acceptedOnly = url.searchParams.get("accepted") === "true";
  const db = getDb();

  let recipeQuery = db
    .select()
    .from(recipes)
    .orderBy(asc(recipes.id))
    .$dynamic();
  if (source !== null) {
    recipeQuery = recipeQuery.where(eq(recipes.sourceType, source));
  }
  if (window.limit !== undefined) recipeQuery = recipeQuery.limit(window.limit);
  if (window.offset !== undefined) recipeQuery = recipeQuery.offset(window.offset);
  const selectedRecipes = recipeQuery.all();
  if (selectedRecipes.length === 0) return Response.json([]);

  const ids = selectedRecipes.map((recipe) => recipe.id);
  const sampleRows = db
    .select()
    .from(ocrTrainingSamples)
    .where(inArray(ocrTrainingSamples.recipeId, ids))
    .orderBy(asc(ocrTrainingSamples.recipeId), asc(ocrTrainingSamples.pageNo))
    .all();
  const samplesByRecipe = new Map<number, typeof sampleRows>();
  for (const sample of sampleRows) {
    if (acceptedOnly && !isAccepted(sample)) continue;
    const rows = samplesByRecipe.get(sample.recipeId) ?? [];
    rows.push(sample);
    samplesByRecipe.set(sample.recipeId, rows);
  }

  const result = selectedRecipes.map((recipe) => {
    const events = db
      .select()
      .from(saveEvents)
      .where(eq(saveEvents.recipeId, recipe.id))
      .orderBy(asc(saveEvents.createdAt), asc(saveEvents.id))
      .all();
    const derived = deriveRecipeAdjustments(events);
    return {
      recipeId: recipe.id,
      sourceType: recipe.sourceType,
      rawOcrText: recipe.rawOcrText,
      adjustments: {
        adjustments: derived.adjustments,
        machineAdjustments: includeMachine ? derived.machineAdjustments : [],
      },
      pages: (samplesByRecipe.get(recipe.id) ?? []).map((sample) => ({
        pageNo: sample.pageNo,
        rawOcrText: sample.rawOcrText,
        correctedText: sample.correctedText,
        accepted: isAccepted(sample),
      })),
    };
  });
  return Response.json(result);
}
