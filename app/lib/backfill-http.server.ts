import { eq } from "drizzle-orm";
import { getDb } from "../db/client.server";
import { recipes } from "../db/schema.server";
import { apiFailure } from "./api-error.server";
import { requireAuth } from "./auth.server";
import { backfillRecipe, listBackfillTargets } from "./backfill.server";
import { reparseRecipe } from "./scan/reparse.server";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function handleBackfillScanOcrRequest(
  request: Request,
): Promise<Response> {
  requireAuth(request, { isApi: true });
  if (request.method === "GET") {
    return Response.json(listBackfillTargets());
  }
  if (request.method !== "POST") {
    return apiFailure(405, "method-not-allowed");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiFailure(400, "invalid-json");
  }
  if (!isRecord(body)) return apiFailure(400, "invalid-body");

  const recipeId = body.recipeId;
  if (
    typeof recipeId !== "number" ||
    !Number.isInteger(recipeId) ||
    recipeId < 1
  ) {
    return apiFailure(400, "invalid-recipe-id");
  }
  const recipe = getDb()
    .select({ id: recipes.id })
    .from(recipes)
    .where(eq(recipes.id, recipeId))
    .get();
  if (!recipe) return apiFailure(404, "not-found");

  const mode = body.mode === "reparse" ? "reparse" : "backfill";
  if (body.dryRun === true) {
    const result = listBackfillTargets();
    const status =
      body.force !== true &&
      result.skipped.some((entry) => entry.id === recipeId)
        ? "skipped-reviewed"
        : result.targets.some((entry) => entry.id === recipeId)
          ? mode === "reparse"
            ? "would-reparse"
            : "would-backfill"
          : "skipped-not-scan";
    return Response.json({ recipeId, status });
  }

  if (mode === "reparse") {
    const result = await reparseRecipe(recipeId, undefined, {
      force: body.force === true,
    });
    if (result.reason === "not-found") return apiFailure(404, "not-found");
    return Response.json(result);
  }
  const result = await backfillRecipe(recipeId, undefined, {
    force: body.force === true,
  });
  if (result.error === "not-found") return apiFailure(404, "not-found");
  return Response.json(result);
}
