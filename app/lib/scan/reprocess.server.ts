import fs from "node:fs";
import { asc, eq } from "drizzle-orm";
import { getDataDir, getDb, getImagesDir } from "../../db/client.server";
import { recipePages, recipes } from "../../db/schema.server";
import { executeSave } from "../draft-store.server";
import { createDraft } from "../import";
import { joinPageText } from "../review-pages";
import { ingest } from "./recognize-node.server";
import { resolveStoredFilePath } from "./image-path";
import { rasterizeSourcePdf } from "./rasterize.server";
import {
  isRecipeReviewed,
  reviewedRecipeIds,
  verifyBackfilledSamples,
} from "./training-samples.server";

export type ReprocessMode = "backfill" | "reparse";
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
): PageSource[] {
  const pages = getDb()
    .select({
      pageNo: recipePages.pageNo,
      imageFilename: recipePages.imageFilename,
    })
    .from(recipePages)
    .where(eq(recipePages.recipeId, recipeId))
    .orderBy(asc(recipePages.pageNo))
    .all();
  if (pages.length > 0) {
    return pages.map((page) => ({
      pageNo: page.pageNo,
      imageFilename: page.imageFilename,
    }));
  }
  return imageFilename ? [{ pageNo: 1, imageFilename }] : [];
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
  if (command.dryRun) return { recipeId, status: "planned" };

  try {
    let sources = pageSources(recipeId, recipe.imageFilename);
    let fromSourcePdf = false;
    if (mode === "backfill" && sources.length === 0) {
      const sourcePath = resolveStoredFilePath(
        getImagesDir(),
        `${recipeId}/source.pdf`,
      );
      if (sourcePath && fs.existsSync(sourcePath)) {
        const rasterized = await rasterizeSourcePdf(getDataDir(), recipeId);
        sources = rasterized.map(({ pageNumber, imageFilename }) => ({
          pageNo: pageNumber,
          imageFilename,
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
        ...(mode === "backfill" ? { pageCount: pages.length } : {}),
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
      ...(mode === "reparse" && recipe.imageFilename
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
        : { capture: "reparse" as const, recognized: draft }),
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
