import { eq } from "drizzle-orm";
import { getDb } from "../db/client.server";
import { recipes } from "../db/schema.server";
import { apiFailure } from "./api-error.server";
import { requireAuth } from "./auth.server";
import {
  listColumnSplitTargets,
  listReprocessTargets,
  reprocessScan,
} from "./scan/reprocess.server";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function handleBackfillScanOcrRequest(
  request: Request,
): Promise<Response> {
  requireAuth(request, { isApi: true });
  if (request.method === "GET") {
    if (new URL(request.url).searchParams.get("mode") === "column-split") {
      return Response.json(listColumnSplitTargets());
    }
    return Response.json(listReprocessTargets());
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

  const mode =
    body.mode === "reparse" || body.mode === "column-split"
      ? body.mode
      : "backfill";
  const result = await reprocessScan({
    recipeId,
    mode,
    force: body.force === true,
    dryRun: body.dryRun === true,
  });
  if (result.reason === "not-found") return apiFailure(404, "not-found");
  if (result.status === "planned") {
    return Response.json({
      recipeId,
      status:
        mode === "reparse"
          ? "would-reparse"
          : mode === "column-split"
            ? "would-column-split"
            : "would-backfill",
    });
  }
  if (mode === "reparse" || mode === "column-split") {
    if (result.status === "skipped") {
      return Response.json({ recipeId, status: "skipped", reason: result.reason });
    }
    if (result.status === "failed") {
      return Response.json({
        recipeId,
        status: "error",
        error: result.reason ?? result.error,
      });
    }
    return Response.json({
      recipeId,
      status: "reparsed",
      fieldsParsed: result.fieldsParsed,
    });
  }
  if (result.status === "skipped") {
    const status =
      result.reason === "reviewed"
        ? "skipped-reviewed"
        : result.reason === "empty-ocr"
          ? "skipped-empty-ocr"
          : "skipped-not-scan";
    return Response.json({
      recipeId,
      status,
      ...(result.pageCount !== undefined ? { pageCount: result.pageCount } : {}),
    });
  }
  if (result.status === "failed") {
    return Response.json({
      recipeId,
      status: "failed",
      error: result.reason ?? result.error,
    });
  }
  return Response.json({
    recipeId,
    status: "backfilled",
    pageCount: result.pageCount,
    confidence: result.confidence,
  });
}
