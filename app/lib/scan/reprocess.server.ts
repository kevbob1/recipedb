import fs from "node:fs";
import { asc, eq } from "drizzle-orm";
import { getDataDir, getDb, getImagesDir } from "../../db/client.server";
import {
  ocrTrainingSamples,
  recipePages,
  recipes,
  saveEvents,
} from "../../db/schema.server";
import { executeSave } from "../draft-store.server";
import { createDraft } from "../import";
import { joinPageText } from "./page-text";
import { ingest } from "./recognize-node.server";
import { resolveStoredFilePath } from "./image-path";
import { rasterizeSourcePdf } from "./rasterize.server";
import {
  isRecipeReviewed,
  reviewedRecipeIds,
  verifyBackfilledSamples,
} from "./training-samples.server";

export type ReprocessMode = "backfill" | "reparse" | "column-split";
export type ReprocessStatus = "revised" | "skipped" | "failed" | "planned";
export type ReprocessReason =
  | "not-found"
  | "not-scan"
  | "reviewed"
  | "empty-ocr"
  | "missing-image"
  | "ocr-failed";

export interface ReprocessResult {
  recipeId: number;
  status: ReprocessStatus;
  reason?: ReprocessReason;
  fieldsParsed?: {
    title?: string;
    ingredientCount: number;
    stepCount: number;
  };
  pageCount?: number;
  confidence?: number;
  error?: string;
}

export interface ReprocessCommand {
  recipeId: number;
  mode: ReprocessMode;
  force?: boolean;
  dryRun?: boolean;
}

export interface ReprocessDependencies {
  recognize: typeof ingest;
  clock?: () => Date;
}

const defaultDependencies: ReprocessDependencies = {
  recognize: ingest,
  clock: () => new Date(),
};

interface PageSource {
  pageNo: number;
  imageFilename: string | null;
  rawOcrText: string | null;
}

interface RecognizedPage extends PageSource {
  imageFilename: string;
  text: string;
  confidence: number;
}

class OcrFailure extends Error {
  constructor(error: unknown) {
    super(error instanceof Error ? error.message : "ocr-failed");
  }
}

function pageSources(
  recipeId: number,
  imageFilename: string | null,
  useStoredText: boolean,
): PageSource[] {
  const pages = getDb()
    .select({
      pageNo: recipePages.pageNo,
      imageFilename: recipePages.imageFilename,
      rawOcrText: recipePages.rawOcrText,
    })
    .from(recipePages)
    .where(eq(recipePages.recipeId, recipeId))
    .orderBy(asc(recipePages.pageNo))
    .all();
  if (pages.length > 0) {
    return pages.map((page) => ({
      pageNo: page.pageNo,
      imageFilename: page.imageFilename,
      // Only Column split parses the stored page OCR text; backfill and
      // reparse keep re-OCRing the retained captures (pinned by tests).
      rawOcrText: useStoredText ? page.rawOcrText : null,
    }));
  }
  return imageFilename
    ? [{ pageNo: 1, imageFilename, rawOcrText: null }]
    : [];
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function failureReason(error: unknown): ReprocessReason | undefined {
  if (error instanceof OcrFailure) return "ocr-failed";
  const message = errorMessage(error, "");
  if (message.startsWith("missing-image") || message.startsWith("source-pdf-missing")) {
    return "missing-image";
  }
  return undefined;
}

async function recognizePages(
  sources: PageSource[],
  recognize: typeof ingest,
): Promise<RecognizedPage[]> {
  const pages: RecognizedPage[] = [];
  for (const source of sources) {
    if (source.rawOcrText !== null) {
      pages.push({
        ...source,
        imageFilename: source.imageFilename ?? "",
        text: source.rawOcrText,
        confidence: 1,
      });
      continue;
    }
    if (!source.imageFilename) {
      throw new Error(`missing-image:page-${source.pageNo}`);
    }
    const filePath = resolveStoredFilePath(getImagesDir(), source.imageFilename);
    if (!filePath) throw new Error(`missing-image:${source.imageFilename}`);
    const bytes = fs.readFileSync(filePath);
    let result: Awaited<ReturnType<typeof ingest>>;
    try {
      result = await recognize({ bytes });
    } catch (error) {
      throw new OcrFailure(error);
    }
    pages.push({
      pageNo: source.pageNo,
      imageFilename: source.imageFilename,
      rawOcrText: result.text,
      text: result.text,
      confidence: result.confidence,
    });
  }
  return pages;
}

export function listReprocessTargets(): {
  targets: { id: number; title: string }[];
  skipped: { id: number; title: string; reason: "reviewed" }[];
} {
  const db = getDb();
  const rows = db
    .select({ id: recipes.id, title: recipes.title })
    .from(recipes)
    .where(eq(recipes.sourceType, "scan"))
    .orderBy(asc(recipes.id))
    .all();
  const reviewed = reviewedRecipeIds(db);
  return {
    targets: rows
      .filter((row) => !reviewed.has(row.id))
      .map(({ id, title }) => ({ id, title })),
    skipped: rows
      .filter((row) => reviewed.has(row.id))
      .map(({ id, title }) => ({ id, title, reason: "reviewed" as const })),
  };
}

export function listColumnSplitTargets(): {
  targets: { id: number; title: string }[];
  skipped: {
    id: number;
    title: string;
    reason: "accepted" | "revised";
  }[];
} {
  const db = getDb();
  const rows = db
    .select({ id: recipes.id, title: recipes.title })
    .from(recipes)
    .where(eq(recipes.sourceType, "scan"))
    .orderBy(asc(recipes.id))
    .all();
  const accepted = new Set(
    db
      .select({
        recipeId: ocrTrainingSamples.recipeId,
        acceptedAt: ocrTrainingSamples.acceptedAt,
      })
      .from(ocrTrainingSamples)
      .all()
      .filter((sample) => sample.acceptedAt !== null)
      .map((sample) => sample.recipeId),
  );
  const revised = new Set(
    db
      .select({ recipeId: saveEvents.recipeId })
      .from(saveEvents)
      .where(eq(saveEvents.captureMode, "revise"))
      .all()
      .map((event) => event.recipeId),
  );
  return {
    targets: rows
      .filter((row) => !accepted.has(row.id) && !revised.has(row.id))
      .map(({ id, title }) => ({ id, title })),
    skipped: rows.flatMap<{
      id: number;
      title: string;
      reason: "accepted" | "revised";
    }>((row) =>
      accepted.has(row.id)
        ? [{ id: row.id, title: row.title, reason: "accepted" }]
        : revised.has(row.id)
          ? [{ id: row.id, title: row.title, reason: "revised" }]
          : [],
    ),
  };
}

export async function reprocessScan(
  command: ReprocessCommand,
  deps: ReprocessDependencies = defaultDependencies,
): Promise<ReprocessResult> {
  const { recipeId, mode } = command;
  const db = getDb();
  const recipe = db
    .select({
      id: recipes.id,
      sourceType: recipes.sourceType,
      imageFilename: recipes.imageFilename,
      rawOcrText: recipes.rawOcrText,
    })
    .from(recipes)
    .where(eq(recipes.id, recipeId))
    .get();
  if (!recipe) return { recipeId, status: "failed", reason: "not-found" };
  if (recipe.sourceType !== "scan") {
    return { recipeId, status: "skipped", reason: "not-scan" };
  }
  if (!command.force && isRecipeReviewed(db, recipeId)) {
    return { recipeId, status: "skipped", reason: "reviewed" };
  }
  if (
    !command.force &&
    mode === "column-split" &&
    db
      .select({ captureMode: saveEvents.captureMode })
      .from(saveEvents)
      .where(eq(saveEvents.recipeId, recipeId))
      .all()
      .some((event) => event.captureMode === "revise")
  ) {
    return { recipeId, status: "skipped", reason: "reviewed" };
  }
  if (command.dryRun) return { recipeId, status: "planned" };

  try {
    let sources = pageSources(
      recipeId,
      recipe.imageFilename,
      mode === "column-split",
    );
    if (
      mode === "column-split" &&
      sources.length === 0 &&
      recipe.rawOcrText
    ) {
      sources = [
        { pageNo: 1, imageFilename: null, rawOcrText: recipe.rawOcrText },
      ];
    }
    let fromSourcePdf = false;
    if ((mode === "backfill" || mode === "column-split") && sources.length === 0) {
      const sourcePath = resolveStoredFilePath(
        getImagesDir(),
        `${recipeId}/source.pdf`,
      );
      if (sourcePath && fs.existsSync(sourcePath)) {
        const rasterized = await rasterizeSourcePdf(getDataDir(), recipeId);
        sources = rasterized.map(({ pageNumber, imageFilename }) => ({
          pageNo: pageNumber,
          imageFilename,
          rawOcrText: null,
        }));
        fromSourcePdf = true;
      }
    }
    if (sources.length === 0) throw new Error("missing-image");

    const pages = await recognizePages(sources, deps.recognize);
    const text = joinPageText(pages);
    if (text.trim().length === 0) {
      return {
        recipeId,
        status: "skipped",
        reason: "empty-ocr",
        ...(mode === "backfill" || mode === "column-split"
          ? { pageCount: pages.length }
          : {}),
      };
    }

    const draft = createDraft({
      kind: "scan",
      text,
      pages: pages.map(({ pageNo, imageFilename, text: pageText }) => ({
        pageNo,
        imageFilename,
        text: pageText,
      })),
      ...(mode !== "backfill" && recipe.imageFilename
        ? { imageFilename: recipe.imageFilename }
        : {}),
    });
    executeSave({
      kind: "revise",
      recipeId,
      draft,
      ...(mode === "backfill"
        ? {
            capture: "backfill" as const,
            acceptedAt: deps.clock?.() ?? new Date(),
            ...(fromSourcePdf
              ? {
                  pages: pages.map(({ pageNo, imageFilename, text }) => ({
                    pageNo,
                    imageFilename,
                    text,
                  })),
                }
              : {}),
          }
        : {
            capture: "reparse" as const,
            recognized: draft,
            ...(fromSourcePdf
              ? {
                  pages: pages.map(({ pageNo, imageFilename, text }) => ({
                    pageNo,
                    imageFilename,
                    text,
                  })),
                }
              : {}),
          }),
    });

    if (mode === "backfill") {
      verifyBackfilledSamples(db, recipeId, pages.length);
      return {
        recipeId,
        status: "revised",
        pageCount: pages.length,
        confidence:
          pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length,
      };
    }
    return {
      recipeId,
      status: "revised",
      fieldsParsed: {
        title: draft.title || undefined,
        ingredientCount: draft.ingredients.length,
        stepCount: draft.steps.length,
      },
    };
  } catch (error) {
    const reason = failureReason(error);
    return {
      recipeId,
      status: "failed",
      ...(reason ? { reason } : {}),
      error: errorMessage(error, mode === "backfill" ? "backfill-failed" : "reparse-failed"),
    };
  }
}
