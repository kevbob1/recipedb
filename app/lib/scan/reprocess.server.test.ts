import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, getImagesDir, getRawSqlite } from "../../db/client.server";
import {
  ingredientLines,
  ocrTrainingSamples,
  recipePages,
  recipes,
  saveEvents,
} from "../../db/schema.server";
import { executeSave } from "../draft-store.server";
import { listSaveEvents } from "../save-events.server";
import { createDraft } from "../import";
import { withDb } from "../testing/with-db";
import {
  listColumnSplitTargets,
  listReprocessTargets,
  reprocessScan,
} from "./reprocess.server";

withDb();

function makeRecipe(sourceType: "scan" | "manual" | "url" = "scan"): number {
  const draft = createDraft({ kind: "scan", text: "Legacy Recipe\n1 cup flour" });
  draft.sourceType = sourceType;
  return executeSave({ kind: "new", draft }).recipeId;
}

/** A scan with a retained page image, a page row, and one training sample. */
function makeRetainedRecipe(acceptedAt: Date | null = null): number {
  const recipeId = executeSave({
    kind: "new",
    draft: createDraft({ kind: "scan", text: "Old stew\n1 cup old beans" }),
  }).recipeId;
  const imageFilename = `${recipeId}/original.png`;
  const directory = path.join(getImagesDir(), String(recipeId));
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "original.png"), "capture");
  getDb()
    .update(recipes)
    .set({ imageFilename })
    .where(eq(recipes.id, recipeId))
    .run();
  getDb()
    .insert(recipePages)
    .values({
      recipeId,
      pageNo: 1,
      imageFilename,
      rawOcrText: "Old stew 1 cup old beans",
    })
    .run();
  getDb()
    .insert(ocrTrainingSamples)
    .values({
      recipeId,
      pageNo: 1,
      imageFilename,
      rawOcrText: "First captured OCR",
      correctedText: "First corrected text",
      acceptedAt,
    })
    .run();
  return recipeId;
}

function storeImage(recipeId: number, filename: string, content: string): string {
  const directory = path.join(getImagesDir(), String(recipeId));
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, filename.split("/").at(-1) ?? filename), content);
  return `${recipeId}/${filename.split("/").at(-1) ?? filename}`;
}

function setCover(recipeId: number, filename: string): void {
  getDb()
    .update(recipes)
    .set({ imageFilename: filename })
    .where(eq(recipes.id, recipeId))
    .run();
}

function recognized(
  textByImage: Record<string, string> | string,
  confidence = 0.8,
) {
  return async ({ bytes }: { bytes: Buffer }) => ({
    text:
      typeof textByImage === "string"
        ? textByImage
        : (textByImage[bytes.toString()] ?? ""),
    confidence,
    ms: 1,
  });
}

function makePdf(pageCount: number): Buffer {
  const pageIds = Array.from({ length: pageCount }, (_, index) => 3 + index * 2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`,
  ];
  for (const pageId of pageIds) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents ${pageId + 1} 0 R >>`,
      "<< /Length 1 >>\nstream\n \nendstream",
    );
  }
  let contents = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(contents));
    contents += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(contents);
  contents += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  contents += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  contents += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(contents);
}

describe("reprocessScan", () => {
  it("fails unknown recipes in both modes", async () => {
    const deps = { recognize: recognized({}), clock: () => new Date() };
    for (const mode of ["backfill", "reparse"] as const) {
      expect(await reprocessScan({ recipeId: 999_999, mode }, deps)).toEqual({
        recipeId: 999_999,
        status: "failed",
        reason: "not-found",
      });
    }
  });

  describe("backfill mode", () => {
    it("rasterizes source-PDF-only recipes and persists pages, OCR, and samples in ONE revise save", async () => {
      const recipeId = makeRecipe();
      const recipeDir = path.join(getImagesDir(), String(recipeId));
      fs.mkdirSync(recipeDir, { recursive: true });
      fs.writeFileSync(path.join(recipeDir, "source.pdf"), makePdf(2));
      const seen: string[] = [];

      const result = await reprocessScan(
        { recipeId, mode: "backfill" },
        {
          recognize: async ({ bytes }) => {
            // No interim save: the rasterized sources stay in hand until the
            // single revise, so no page rows exist while OCR runs.
            expect(
              getDb()
                .select({ pageNo: recipePages.pageNo })
                .from(recipePages)
                .where(eq(recipePages.recipeId, recipeId))
                .all(),
            ).toHaveLength(0);
            seen.push(bytes.toString("hex", 0, 8));
            return {
              text: seen.length === 1 ? "PDF recipe title" : "1 cup flour",
              confidence: 0.8,
              ms: 1,
            };
          },
          clock: () => new Date("2026-04-01T00:00:00.000Z"),
        },
      );

      expect(result).toMatchObject({
        recipeId,
        status: "revised",
        pageCount: 2,
        confidence: 0.8,
      });
      expect(seen).toEqual([
        "89504e470d0a1a0a",
        "89504e470d0a1a0a",
      ]);
      expect(
        getDb()
          .select({
            pageNo: recipePages.pageNo,
            imageFilename: recipePages.imageFilename,
            rawOcrText: recipePages.rawOcrText,
          })
          .from(recipePages)
          .where(eq(recipePages.recipeId, recipeId))
          .orderBy(recipePages.pageNo)
          .all(),
      ).toEqual([
        {
          pageNo: 1,
          imageFilename: `${recipeId}/page-1.png`,
          rawOcrText: "PDF recipe title",
        },
        {
          pageNo: 2,
          imageFilename: `${recipeId}/page-2.png`,
          rawOcrText: "1 cup flour",
        },
      ]);
      // One executeSave per backfill: the ledger holds the creation event and
      // exactly one backfill revise (ADR-0006) — no interim pass in between.
      expect(
        getDb()
          .select({ captureMode: saveEvents.captureMode })
          .from(saveEvents)
          .where(eq(saveEvents.recipeId, recipeId))
          .all(),
      ).toEqual([{ captureMode: "save" }, { captureMode: "backfill" }]);
      // The single revise captured accepted samples for both rasterized pages.
      expect(
        getDb()
          .select({
            pageNo: ocrTrainingSamples.pageNo,
            rawOcrText: ocrTrainingSamples.rawOcrText,
            correctedText: ocrTrainingSamples.correctedText,
            acceptedAt: ocrTrainingSamples.acceptedAt,
          })
          .from(ocrTrainingSamples)
          .where(eq(ocrTrainingSamples.recipeId, recipeId))
          .orderBy(ocrTrainingSamples.pageNo)
          .all(),
      ).toEqual([
        {
          pageNo: 1,
          rawOcrText: "PDF recipe title",
          correctedText: "PDF recipe title",
          acceptedAt: new Date("2026-04-01T00:00:00.000Z"),
        },
        {
          pageNo: 2,
          rawOcrText: "1 cup flour",
          correctedText: "1 cup flour",
          acceptedAt: new Date("2026-04-01T00:00:00.000Z"),
        },
      ]);
    });

    it("preserves first-persisted raw OCR on an ordinary revise", () => {
      const recipeId = makeRecipe();
      getDb()
        .insert(ocrTrainingSamples)
        .values({
          recipeId,
          pageNo: 1,
          imageFilename: null,
          rawOcrText: "first OCR",
          correctedText: "first correction",
          acceptedAt: new Date("2026-01-01T00:00:00.000Z"),
        })
        .run();

      executeSave({
        kind: "revise",
        recipeId,
        draft: createDraft({
          kind: "scan",
          text: "Revised recipe",
          pages: [{ pageNo: 1, imageFilename: null, text: "new OCR" }],
        }),
      });

      const [sample] = getDb()
        .select()
        .from(ocrTrainingSamples)
        .where(eq(ocrTrainingSamples.recipeId, recipeId))
        .all();
      expect(sample?.rawOcrText).toBe("first OCR");
      expect(sample?.correctedText).toBe("new OCR");
    });

    it("rebuilds a single-page camera scan and captures fresh accepted OCR", async () => {
      const recipeId = makeRecipe();
      const filename = storeImage(recipeId, "original.webp", "camera");
      executeSave({
        kind: "revise",
        recipeId,
        draft: createDraft({ kind: "scan", text: "Old title\n1 cup old flour" }),
      });
      setCover(recipeId, filename);
      const acceptedAt = new Date("2026-01-01T00:00:00.000Z");

      const result = await reprocessScan(
        { recipeId, mode: "backfill" },
        {
          recognize: recognized({
            camera: "Chocolate Cake\n2 cups flour\n1 cup sugar\n1. Mix ingredients",
          }),
          clock: () => acceptedAt,
        },
      );

      expect(result).toEqual({
        recipeId,
        status: "revised",
        pageCount: 1,
        confidence: 0.8,
      });
      const recipe = getDb()
        .select()
        .from(recipes)
        .where(eq(recipes.id, recipeId))
        .get();
      expect(recipe?.title).toBe("Chocolate Cake");
      expect(recipe?.rawOcrText).toContain("2 cups flour");
      const pages = getDb()
        .select()
        .from(recipePages)
        .where(eq(recipePages.recipeId, recipeId))
        .all();
      expect(pages).toEqual([
        expect.objectContaining({
          pageNo: 1,
          imageFilename: filename,
          rawOcrText: "Chocolate Cake 2 cups flour 1 cup sugar 1. Mix ingredients",
        }),
      ]);
      const samples = getDb()
        .select()
        .from(ocrTrainingSamples)
        .where(eq(ocrTrainingSamples.recipeId, recipeId))
        .all();
      expect(samples).toHaveLength(1);
      expect(samples[0]).toMatchObject({
        rawOcrText: pages[0].rawOcrText,
        correctedText: pages[0].rawOcrText,
        acceptedAt,
      });
    });

    it("reports failed when the post-save sample check detects a missing row", async () => {
      const recipeId = makeRecipe();
      const filename = storeImage(recipeId, "original.webp", "camera");
      setCover(recipeId, filename);
      const trigger = `ignore_training_${recipeId}`;
      getRawSqlite().exec(
        `CREATE TRIGGER ${trigger} BEFORE INSERT ON ocr_training_samples
         WHEN NEW.recipe_id = ${recipeId}
         BEGIN SELECT RAISE(IGNORE); END;`,
      );

      try {
        const result = await reprocessScan(
          { recipeId, mode: "backfill" },
          {
            recognize: recognized({ camera: "Fresh OCR text" }),
            clock: () => new Date("2026-01-01T00:00:00.000Z"),
          },
        );
        expect(result).toMatchObject({
          status: "failed",
          error: "training-sample-verification-failed",
        });
      } finally {
        getRawSqlite().exec(`DROP TRIGGER IF EXISTS ${trigger}`);
      }
    });

    it("re-OCRs multiple pages in page order and aggregates confidence", async () => {
      const recipeId = makeRecipe();
      const first = storeImage(recipeId, "page-1.png", "page-one");
      const second = storeImage(recipeId, "page-2.png", "page-two");
      getDb()
        .insert(recipePages)
        .values([
          { recipeId, pageNo: 1, imageFilename: first, rawOcrText: "old one" },
          { recipeId, pageNo: 2, imageFilename: second, rawOcrText: "old two" },
        ])
        .run();
      const seen: string[] = [];
      const result = await reprocessScan(
        { recipeId, mode: "backfill" },
        {
          recognize: async ({ bytes }) => {
            seen.push(bytes.toString());
            return {
              text: bytes.toString() === "page-one" ? "Fresh title" : "2 cups rice",
              confidence: bytes.toString() === "page-one" ? 0.6 : 1,
              ms: 1,
            };
          },
          clock: () => new Date("2026-02-01T00:00:00.000Z"),
        },
      );
      expect(seen).toEqual(["page-one", "page-two"]);
      expect(result).toMatchObject({
        status: "revised",
        pageCount: 2,
        confidence: 0.8,
      });
      expect(
        getDb()
          .select({ pageNo: recipePages.pageNo, rawOcrText: recipePages.rawOcrText })
          .from(recipePages)
          .where(eq(recipePages.recipeId, recipeId))
          .all(),
      ).toEqual([
        { pageNo: 1, rawOcrText: "Fresh title" },
        { pageNo: 2, rawOcrText: "2 cups rice" },
      ]);
    });

    it("skips non-scans, reviewed recipes, and empty OCR without writes", async () => {
      const manualId = makeRecipe("manual");
      const reviewedId = makeRecipe();
      const reviewedImage = storeImage(reviewedId, "original.png", "reviewed");
      setCover(reviewedId, reviewedImage);
      executeSave({
        kind: "revise",
        recipeId: reviewedId,
        draft: createDraft({
          kind: "scan",
          text: "Old reviewed",
          pages: [{ pageNo: 1, imageFilename: reviewedImage, text: "Old reviewed" }],
        }),
      });
      const emptyId = makeRecipe();
      const emptyImage = storeImage(emptyId, "original.png", "empty");
      setCover(emptyId, emptyImage);
      getDb()
        .insert(recipePages)
        .values({
          recipeId: emptyId,
          pageNo: 1,
          imageFilename: emptyImage,
          rawOcrText: "Old OCR",
        })
        .run();
      const previousText = getDb()
        .select({ rawOcrText: recipes.rawOcrText })
        .from(recipes)
        .where(eq(recipes.id, emptyId))
        .get()?.rawOcrText;
      const recognize = recognized({ empty: " \n\t" });
      const deps = { recognize, clock: () => new Date() };
      expect(await reprocessScan({ recipeId: manualId, mode: "backfill" }, deps))
        .toMatchObject({ status: "skipped", reason: "not-scan" });
      expect(await reprocessScan({ recipeId: reviewedId, mode: "backfill" }, deps))
        .toMatchObject({ status: "skipped", reason: "reviewed" });
      expect(await reprocessScan({ recipeId: emptyId, mode: "backfill" }, deps))
        .toMatchObject({ status: "skipped", reason: "empty-ocr", pageCount: 1 });
      expect(
        getDb()
          .select({ rawOcrText: recipes.rawOcrText })
          .from(recipes)
          .where(eq(recipes.id, emptyId))
          .get()?.rawOcrText,
      ).toBe(previousText);
      expect(listReprocessTargets().skipped.map((row) => row.id)).toContain(reviewedId);
    });

    it("force replaces reviewed raw OCR, while OCR and missing-image failures write nothing", async () => {
      const reviewedId = makeRecipe();
      const filename = storeImage(reviewedId, "original.png", "force");
      setCover(reviewedId, filename);
      executeSave({
        kind: "revise",
        recipeId: reviewedId,
        draft: createDraft({
          kind: "scan",
          text: "Old OCR",
          pages: [{ pageNo: 1, imageFilename: filename, text: "Old OCR" }],
        }),
      });
      const forced = await reprocessScan(
        { recipeId: reviewedId, mode: "backfill", force: true },
        {
          recognize: recognized({ force: "Fresh forced OCR" }),
          clock: () => new Date("2026-03-01T00:00:00.000Z"),
        },
      );
      expect(forced.status).toBe("revised");
      expect(
        getDb()
          .select()
          .from(ocrTrainingSamples)
          .where(eq(ocrTrainingSamples.recipeId, reviewedId))
          .all(),
      ).toEqual([
        expect.objectContaining({
          rawOcrText: "Fresh forced OCR",
          correctedText: "Fresh forced OCR",
          acceptedAt: new Date("2026-03-01T00:00:00.000Z"),
        }),
      ]);

      const failedId = makeRecipe();
      const failedImage = storeImage(failedId, "original.png", "throws");
      setCover(failedId, failedImage);
      const oldText = getDb()
        .select({ rawOcrText: recipes.rawOcrText })
        .from(recipes)
        .where(eq(recipes.id, failedId))
        .get()?.rawOcrText;
      const failed = await reprocessScan(
        { recipeId: failedId, mode: "backfill" },
        {
          recognize: async () => {
            throw new Error("OCR crashed");
          },
          clock: () => new Date(),
        },
      );
      expect(failed).toMatchObject({
        status: "failed",
        reason: "ocr-failed",
        error: "OCR crashed",
      });
      expect(
        getDb()
          .select({ rawOcrText: recipes.rawOcrText })
          .from(recipes)
          .where(eq(recipes.id, failedId))
          .get()?.rawOcrText,
      ).toBe(oldText);

      const missingId = makeRecipe();
      setCover(missingId, `${missingId}/missing.webp`);
      expect(
        await reprocessScan(
          { recipeId: missingId, mode: "backfill" },
          { recognize: recognized({}), clock: () => new Date() },
        ),
      ).toMatchObject({ status: "failed" });
      expect(listReprocessTargets().targets.map((row) => row.id)).toContain(missingId);
    });

    it("ordinary revise preserves first-persisted raw OCR by page number", () => {
      const recipeId = makeRecipe();
      executeSave({
        kind: "revise",
        recipeId,
        draft: createDraft({
          kind: "scan",
          text: "Original page one\nOriginal page two",
          pages: [
            { pageNo: 1, imageFilename: "1/page-1.png", text: "Original page one" },
            { pageNo: 2, imageFilename: "1/page-2.png", text: "Original page two" },
          ],
        }),
      });
      executeSave({
        kind: "revise",
        recipeId,
        draft: createDraft({
          kind: "scan",
          text: "Corrected page one\nCorrected page two",
          pages: [
            { pageNo: 1, imageFilename: "1/page-1.png", text: "Corrected page one" },
            { pageNo: 2, imageFilename: "1/page-2.png", text: "Corrected page two" },
          ],
        }),
      });
      const samples = getDb()
        .select()
        .from(ocrTrainingSamples)
        .where(eq(ocrTrainingSamples.recipeId, recipeId))
        .all();
      expect(samples.map((row) => [row.pageNo, row.rawOcrText, row.correctedText])).toEqual([
        [1, "Original page one", "Corrected page one"],
        [2, "Original page two", "Corrected page two"],
      ]);
      expect(samples.every((row) => row.acceptedAt !== null)).toBe(true);
    });
  });

  describe("reparse mode", () => {
    it("skips recipes that are not scans", async () => {
      const draft = createDraft({ kind: "manual" });
      draft.title = "Manual recipe";
      const recipeId = executeSave({
        kind: "new",
        draft,
      }).recipeId;
      expect(
        await reprocessScan(
          { recipeId, mode: "reparse" },
          { recognize: recognized({}) },
        ),
      ).toEqual({ recipeId, status: "skipped", reason: "not-scan" });
    });

    it("re-OCRs retained originals, saves parsed fields, and records a server snapshot", async () => {
      const recipeId = makeRetainedRecipe();
      const result = await reprocessScan(
        { recipeId, mode: "reparse" },
        {
          recognize: recognized(
            "Fresh stew\nIngredients\n2 cups lentils\nInstructions\n1. Simmer",
          ),
        },
      );

      expect(result).toEqual({
        recipeId,
        status: "revised",
        fieldsParsed: { title: "Fresh stew", ingredientCount: 1, stepCount: 1 },
      });
      const recipe = getDb()
        .select()
        .from(recipes)
        .where(eq(recipes.id, recipeId))
        .get();
      expect(recipe).toMatchObject({ title: "Fresh stew", rawOcrText: expect.stringContaining("2 cups lentils") });
      const events = listSaveEvents(recipeId);
      expect(events.at(-1)).toMatchObject({
        captureMode: "reparse",
        recognized: { title: "Fresh stew", rawOcrText: expect.stringContaining("2 cups lentils") },
        saved: { title: "Fresh stew", rawOcrText: expect.stringContaining("2 cups lentils") },
      });
    });

    it("does not overwrite the recipe or append an event for empty OCR", async () => {
      const recipeId = makeRetainedRecipe();
      const beforeEvents = listSaveEvents(recipeId);
      const result = await reprocessScan(
        { recipeId, mode: "reparse" },
        { recognize: recognized(" \n\t") },
      );

      expect(result).toEqual({ recipeId, status: "skipped", reason: "empty-ocr" });
      expect(
        getDb().select({ title: recipes.title }).from(recipes)
          .where(eq(recipes.id, recipeId)).get()?.title,
      ).toBe("Old stew");
      expect(listSaveEvents(recipeId)).toHaveLength(beforeEvents.length);
    });

    it("reports a missing retained page image and OCR failures without saving", async () => {
      const missingPageId = makeRetainedRecipe();
      getDb()
        .update(recipePages)
        .set({ imageFilename: null })
        .where(eq(recipePages.recipeId, missingPageId))
        .run();
      expect(
        await reprocessScan(
          { recipeId: missingPageId, mode: "reparse" },
          { recognize: recognized({}) },
        ),
      ).toMatchObject({
        recipeId: missingPageId,
        status: "failed",
        error: "missing-image:page-1",
      });

      const failedOcrId = makeRetainedRecipe();
      expect(
        await reprocessScan(
          { recipeId: failedOcrId, mode: "reparse" },
          {
            recognize: async () => {
              throw new Error("OCR unavailable");
            },
          },
        ),
      ).toMatchObject({
        recipeId: failedOcrId,
        status: "failed",
        error: "OCR unavailable",
      });
    });

    it("skips reviewed recipes unless forced, preserving write-once raw OCR and review state", async () => {
      const acceptedAt = new Date("2026-02-01T00:00:00.000Z");
      const recipeId = makeRetainedRecipe(acceptedAt);
      const text = "Forced stew\nIngredients\n3 cups beans";
      const deps = { recognize: recognized(text) };

      expect(
        await reprocessScan({ recipeId, mode: "reparse" }, deps),
      ).toEqual({ recipeId, status: "skipped", reason: "reviewed" });
      expect(
        (await reprocessScan({ recipeId, mode: "reparse", force: true }, deps)).status,
      ).toBe("revised");
      const [sample] = getDb()
        .select()
        .from(ocrTrainingSamples)
        .where(eq(ocrTrainingSamples.recipeId, recipeId))
        .all();
      expect(sample).toMatchObject({
        rawOcrText: "First captured OCR",
        correctedText: "Forced stew Ingredients 3 cups beans",
        acceptedAt,
      });
    });

    it("appends each reparse event without recapturing raw OCR or marking review accepted", async () => {
      const recipeId = makeRetainedRecipe();
      const first = await reprocessScan(
        { recipeId, mode: "reparse" },
        { recognize: recognized("First reparse\nIngredients\n1 cup rice") },
      );
      const second = await reprocessScan(
        { recipeId, mode: "reparse" },
        { recognize: recognized("Second reparse\nIngredients\n2 cups rice") },
      );

      expect(first.status).toBe("revised");
      expect(second.status).toBe("revised");
      const samples = getDb()
        .select()
        .from(ocrTrainingSamples)
        .where(eq(ocrTrainingSamples.recipeId, recipeId))
        .all();
      expect(samples).toHaveLength(1);
      expect(samples[0]).toMatchObject({
        rawOcrText: "First captured OCR",
        correctedText: "Second reparse Ingredients 2 cups rice",
        acceptedAt: null,
      });
      expect(listSaveEvents(recipeId).filter((event) => event.captureMode === "reparse"))
        .toHaveLength(2);
    });
  });

  describe("column-split mode", () => {
    it("uses legacy recipe-level OCR without OCR and keeps the scan unreviewed", async () => {
      const recipeId = makeRecipe();
      const rawOcrText =
        "Waffles\nIngredients\n1 cup flour 2 cups milk\nInstructions\n1. Mix";
      getDb()
        .update(recipes)
        .set({ rawOcrText })
        .where(eq(recipes.id, recipeId))
        .run();

      expect(listColumnSplitTargets().targets.map((row) => row.id)).toContain(recipeId);
      expect(
        getDb()
          .select()
          .from(recipePages)
          .where(eq(recipePages.recipeId, recipeId))
          .all(),
      ).toHaveLength(0);
      expect(
        getDb()
          .select({ imageFilename: recipes.imageFilename })
          .from(recipes)
          .where(eq(recipes.id, recipeId))
          .get()?.imageFilename,
      ).toBeNull();
      expect(
        fs.existsSync(path.join(getImagesDir(), String(recipeId), "source.pdf")),
      ).toBe(false);
      expect(
        getDb()
          .select()
          .from(ocrTrainingSamples)
          .where(eq(ocrTrainingSamples.recipeId, recipeId))
          .all(),
      ).toHaveLength(0);

      const result = await reprocessScan(
        { recipeId, mode: "column-split" },
        {
          recognize: async () => {
            throw new Error("stored OCR should not invoke recognition");
          },
        },
      );

      expect(result).toMatchObject({
        recipeId,
        status: "revised",
        fieldsParsed: { title: "Waffles", ingredientCount: 2 },
      });
      expect(
        getDb()
          .select({ qty: ingredientLines.qty, item: ingredientLines.item })
          .from(ingredientLines)
          .where(eq(ingredientLines.recipeId, recipeId))
          .all(),
      ).toEqual([
        { qty: "", item: "1 cup flour" },
        { qty: "", item: "2 cups milk" },
      ]);
      expect(listSaveEvents(recipeId).at(-1)?.captureMode).toBe("reparse");
      expect(listSaveEvents(recipeId).some((event) => event.captureMode === "revise"))
        .toBe(false);
      const samples = getDb()
        .select()
        .from(ocrTrainingSamples)
        .where(eq(ocrTrainingSamples.recipeId, recipeId))
        .all();
      expect(samples).toHaveLength(1);
      expect(samples.every((sample) => sample.acceptedAt === null)).toBe(true);
      expect(listColumnSplitTargets().targets.map((row) => row.id)).toContain(recipeId);
    });

    it("parses stored OCR without calling OCR and persists split ingredient rows as a reparse", async () => {
      const recipeId = makeRetainedRecipe();
      getDb()
        .update(recipePages)
        .set({ rawOcrText: "Old stew\nIngredients\n1 cup flour 2 cups sugar" })
        .where(eq(recipePages.recipeId, recipeId))
        .run();
      const beforeSample = getDb()
        .select()
        .from(ocrTrainingSamples)
        .where(eq(ocrTrainingSamples.recipeId, recipeId))
        .get();
      const result = await reprocessScan(
        { recipeId, mode: "column-split" },
        {
          recognize: async () => {
            throw new Error("stored OCR should not invoke recognition");
          },
        },
      );

      expect(result).toMatchObject({
        recipeId,
        status: "revised",
        fieldsParsed: { title: "Old stew", ingredientCount: 2 },
      });
      expect(
        getDb()
          .select({ qty: ingredientLines.qty, item: ingredientLines.item })
          .from(ingredientLines)
          .where(eq(ingredientLines.recipeId, recipeId))
          .all(),
      ).toEqual([
        { qty: "", item: "1 cup flour" },
        { qty: "", item: "2 cups sugar" },
      ]);
      const events = listSaveEvents(recipeId);
      expect(events.at(-1)?.captureMode).toBe("reparse");
      expect(events.some((event) => event.captureMode === "revise")).toBe(false);
      const sample = getDb()
        .select()
        .from(ocrTrainingSamples)
        .where(eq(ocrTrainingSamples.recipeId, recipeId))
        .get();
      expect(sample).toMatchObject({
        rawOcrText: beforeSample?.rawOcrText,
        acceptedAt: null,
      });
    });

    it("rasterizes a bare source PDF, OCRs the pages, and persists the page text", async () => {
      const recipeId = makeRecipe();
      getDb()
        .update(recipes)
        .set({ rawOcrText: null })
        .where(eq(recipes.id, recipeId))
        .run();
      const recipeDir = path.join(getImagesDir(), String(recipeId));
      fs.mkdirSync(recipeDir, { recursive: true });
      fs.writeFileSync(path.join(recipeDir, "source.pdf"), makePdf(1));
      const result = await reprocessScan(
        { recipeId, mode: "column-split" },
        { recognize: recognized("PDF stew\nIngredients\n2 cups beans") },
      );

      expect(result).toMatchObject({
        recipeId,
        status: "revised",
        fieldsParsed: { title: "PDF stew", ingredientCount: 1 },
      });
      expect(
        getDb()
          .select({
            pageNo: recipePages.pageNo,
            imageFilename: recipePages.imageFilename,
            rawOcrText: recipePages.rawOcrText,
          })
          .from(recipePages)
          .where(eq(recipePages.recipeId, recipeId))
          .all(),
      ).toEqual([
        {
          pageNo: 1,
          imageFilename: `${recipeId}/page-1.png`,
          rawOcrText: "PDF stew Ingredients 2 cups beans",
        },
      ]);
      expect(listSaveEvents(recipeId).at(-1)?.captureMode).toBe("reparse");
    });

    it("skips empty stored OCR and fails when the recipe has no image sources", async () => {
      const emptyId = makeRetainedRecipe();
      getDb()
        .update(recipePages)
        .set({ rawOcrText: " \n\t" })
        .where(eq(recipePages.recipeId, emptyId))
        .run();
      const emptyEvents = listSaveEvents(emptyId);
      expect(
        await reprocessScan(
          { recipeId: emptyId, mode: "column-split" },
          {
            recognize: async () => {
              throw new Error("stored OCR should not invoke recognition");
            },
          },
        ),
      ).toMatchObject({ status: "skipped", reason: "empty-ocr", pageCount: 1 });
      expect(listSaveEvents(emptyId)).toHaveLength(emptyEvents.length);

      const missingId = makeRecipe();
      getDb()
        .update(recipes)
        .set({ rawOcrText: null })
        .where(eq(recipes.id, missingId))
        .run();
      expect(
        await reprocessScan(
          { recipeId: missingId, mode: "column-split" },
          { recognize: recognized({}) },
        ),
      ).toMatchObject({
        recipeId: missingId,
        status: "failed",
          reason: "missing-image",
        });

      const legacyRawId = makeRecipe();
      for (const mode of ["backfill", "reparse"] as const) {
        expect(
          await reprocessScan(
            { recipeId: legacyRawId, mode },
            {
              recognize: async () => {
                throw new Error("legacy recipe OCR must not enable this mode");
              },
            },
          ),
        ).toMatchObject({
          recipeId: legacyRawId,
          status: "failed",
          reason: "missing-image",
        });
      }
    });

    it("skips human-revised recipes unless forced, and force dry runs write nothing", async () => {
      const recipeId = makeRetainedRecipe();
      executeSave({
        kind: "revise",
        recipeId,
        draft: createDraft({ kind: "scan", text: "Human revision" }),
      });
      // Re-add an unaccepted retained sample/page after the human save so the
      // revise event, rather than an accepted sample, is the skip condition.
      getDb()
        .insert(recipePages)
        .values({
          recipeId,
          pageNo: 1,
          imageFilename: null,
          rawOcrText: "Human revision\nIngredients\n1 cup flour 2 cups sugar",
        })
        .run();
      getDb()
        .insert(ocrTrainingSamples)
        .values({
          recipeId,
          pageNo: 1,
          imageFilename: null,
          rawOcrText: "First captured OCR",
          correctedText: "Human revision",
          acceptedAt: null,
        })
        .run();

      expect(
        await reprocessScan(
          { recipeId, mode: "column-split" },
          { recognize: recognized({}) },
        ),
      ).toEqual({ recipeId, status: "skipped", reason: "reviewed" });

      const before = {
        recipe: getDb().select().from(recipes).where(eq(recipes.id, recipeId)).get(),
        pages: getDb()
          .select()
          .from(recipePages)
          .where(eq(recipePages.recipeId, recipeId))
          .all(),
        samples: getDb()
          .select()
          .from(ocrTrainingSamples)
          .where(eq(ocrTrainingSamples.recipeId, recipeId))
          .all(),
        events: listSaveEvents(recipeId),
      };
      expect(
        await reprocessScan(
          { recipeId, mode: "column-split", force: true, dryRun: true },
          { recognize: recognized({}) },
        ),
      ).toEqual({ recipeId, status: "planned" });
      expect({
        recipe: getDb().select().from(recipes).where(eq(recipes.id, recipeId)).get(),
        pages: getDb()
          .select()
          .from(recipePages)
          .where(eq(recipePages.recipeId, recipeId))
          .all(),
        samples: getDb()
          .select()
          .from(ocrTrainingSamples)
          .where(eq(ocrTrainingSamples.recipeId, recipeId))
          .all(),
        events: listSaveEvents(recipeId),
      }).toEqual(before);

      expect(
        await reprocessScan(
          { recipeId, mode: "column-split", force: true },
          {
            recognize: async () => {
              throw new Error("stored OCR should not invoke recognition");
            },
          },
        ),
      ).toMatchObject({ recipeId, status: "revised" });
      expect(listSaveEvents(recipeId).at(-1)?.captureMode).toBe("reparse");
    });
  });
});

describe("listReprocessTargets", () => {
  it("splits scan recipes into unreviewed targets and reviewed skips", () => {
    const scanId = makeRecipe();
    const reviewedId = makeRecipe();
    getDb()
      .insert(ocrTrainingSamples)
      .values({
        recipeId: reviewedId,
        pageNo: 1,
        imageFilename: null,
        rawOcrText: "Original OCR",
        correctedText: "Reviewed OCR",
        acceptedAt: new Date("2026-01-01T00:00:00.000Z"),
      })
      .run();
    const manualId = makeRecipe("manual");

    const listing = listReprocessTargets();
    expect(listing.targets.map((row) => row.id)).toContain(scanId);
    expect(listing.skipped.map((row) => row.id)).toContain(reviewedId);
    expect(listing.skipped.find((row) => row.id === reviewedId)?.reason).toBe("reviewed");
    expect(
      [...listing.targets, ...listing.skipped].map((row) => row.id),
    ).not.toContain(manualId);
  });
});

describe("listColumnSplitTargets", () => {
  it("lists unreviewed scans and skips accepted or human-revised scans with accepted precedence", async () => {
    const targetId = makeRecipe();
    const acceptedId = makeRecipe();
    const revisedId = makeRecipe();
    const acceptedAndRevisedId = makeRecipe();
    const reparsedId = makeRetainedRecipe();
    const manualId = makeRecipe("manual");
    const urlId = makeRecipe("url");

    executeSave({
      kind: "revise",
      recipeId: revisedId,
      draft: createDraft({ kind: "scan", text: "Human revised" }),
    });
    executeSave({
      kind: "revise",
      recipeId: acceptedAndRevisedId,
      draft: createDraft({ kind: "scan", text: "Human revised accepted" }),
    });
    for (const recipeId of [acceptedId, acceptedAndRevisedId]) {
      getDb()
        .insert(ocrTrainingSamples)
        .values({
          recipeId,
          pageNo: 1,
          imageFilename: null,
          rawOcrText: "Original OCR",
          correctedText: "Reviewed OCR",
          acceptedAt: new Date("2026-01-01T00:00:00.000Z"),
        })
        .run();
    }
    await reprocessScan(
      { recipeId: reparsedId, mode: "reparse" },
      { recognize: recognized("Reparsed stew\nIngredients\n1 cup beans") },
    );

    const listing = listColumnSplitTargets();
    expect(listing.targets.map((row) => row.id)).toEqual(
      expect.arrayContaining([targetId, reparsedId]),
    );
    expect(listing.targets.map((row) => row.id)).not.toEqual(
      expect.arrayContaining([acceptedId, revisedId, acceptedAndRevisedId]),
    );
    expect(listing.skipped.find((row) => row.id === acceptedId)?.reason).toBe("accepted");
    expect(listing.skipped.find((row) => row.id === revisedId)?.reason).toBe("revised");
    expect(listing.skipped.find((row) => row.id === acceptedAndRevisedId)?.reason).toBe("accepted");
    expect(
      [...listing.targets, ...listing.skipped].map((row) => row.id),
    ).not.toEqual(expect.arrayContaining([manualId, urlId]));
  });
});

describe("reprocessScan failure and clock fallbacks", () => {
  it("uses the current time when backfill dependencies omit a clock", async () => {
    const recipeId = makeRetainedRecipe();
    const result = await reprocessScan(
      { recipeId, mode: "backfill" },
      { recognize: recognized("Fresh recipe OCR") },
    );

    expect(result).toMatchObject({ status: "revised", pageCount: 1 });
    const sample = getDb()
      .select({ acceptedAt: ocrTrainingSamples.acceptedAt })
      .from(ocrTrainingSamples)
      .where(eq(ocrTrainingSamples.recipeId, recipeId))
      .get();
    expect(sample?.acceptedAt).toBeInstanceOf(Date);
  });

  it("normalizes a non-Error OCR rejection to the OCR failure reason", async () => {
    const recipeId = makeRetainedRecipe();
    const result = await reprocessScan(
      { recipeId, mode: "reparse" },
      {
        recognize: async () => {
          throw "unavailable";
        },
      },
    );

    expect(result).toMatchObject({
      recipeId,
      status: "failed",
      reason: "ocr-failed",
      error: "ocr-failed",
    });
  });

  it("rejects an unsafe retained image path as missing", async () => {
    const recipeId = makeRetainedRecipe();
    getDb()
      .update(recipePages)
      .set({ imageFilename: "../outside.png" })
      .where(eq(recipePages.recipeId, recipeId))
      .run();

    expect(
      await reprocessScan(
        { recipeId, mode: "reparse" },
        { recognize: recognized({}) },
      ),
    ).toMatchObject({
      recipeId,
      status: "failed",
      reason: "missing-image",
      error: "missing-image:../outside.png",
    });
  });
});
