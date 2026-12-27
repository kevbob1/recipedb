import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { getDb } from "../db/client.server";
import { ocrTrainingSamples, recipePages, recipes } from "../db/schema.server";
import { handleBackfillScanOcrRequest } from "./backfill-http.server";
import { executeSave } from "./draft-store.server";
import { createDraft } from "./import";
import { mintToken } from "./tokens.server";
import { withDb } from "./testing/with-db";
import * as reprocessModule from "./scan/reprocess.server";

withDb();

function makeRecipe(sourceType: "scan" | "manual" = "scan"): number {
  const draft = createDraft({ kind: "scan", text: "Module recipe" });
  draft.sourceType = sourceType;
  return executeSave({ kind: "new", draft }).recipeId;
}

function markReviewed(recipeId: number): void {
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

function request(
  method: string,
  token?: string,
  body?: string,
): Request {
  return new Request("http://localhost/api/backfill/scan-ocr", {
    method,
    headers: {
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body }),
  });
}

function post(token: string, body: unknown): Promise<Response> {
  return handleBackfillScanOcrRequest(
    request("POST", token, JSON.stringify(body)),
  );
}

/** The unauthenticated handler rejects with the auth seam's 401 Response. */
function expectUnauthorized(method: string): Promise<void> {
  return handleBackfillScanOcrRequest(request(method)).then(
    () => {
      throw new Error("Expected the handler to reject unauthenticated requests.");
    },
    (error: unknown) => {
      if (!(error instanceof Response)) throw error;
      expect(error.status).toBe(401);
    },
  );
}

describe("handleBackfillScanOcrRequest", () => {
  it("requires authentication before any other decision", async () => {
    await expectUnauthorized("GET");
    await expectUnauthorized("POST");
  });

  it("rejects non-GET/POST methods with 405", async () => {
    const token = mintToken("backfill http methods").secret;
    for (const method of ["PUT", "DELETE"]) {
      const response = await handleBackfillScanOcrRequest(request(method, token));
      expect(response.status).toBe(405);
      expect(await response.json()).toEqual({ error: "method-not-allowed" });
    }
  });

  it("rejects malformed JSON, non-object bodies, and bad recipe ids", async () => {
    const token = mintToken("backfill http validation").secret;
    const invalidJson = await handleBackfillScanOcrRequest(
      request("POST", token, "{"),
    );
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toEqual({ error: "invalid-json" });

    for (const body of ["null", "[]"]) {
      const invalidBody = await handleBackfillScanOcrRequest(
        request("POST", token, body),
      );
      expect(invalidBody.status).toBe(400);
      expect(await invalidBody.json()).toEqual({ error: "invalid-body" });
    }

    for (const recipeId of ["1", 1.5, 0, -1]) {
      const invalidId = await post(token, { recipeId });
      expect(invalidId.status).toBe(400);
      expect(await invalidId.json()).toEqual({ error: "invalid-recipe-id" });
    }
  });

  it("lists backfill targets on GET", async () => {
    const recipeId = makeRecipe();
    const token = mintToken("backfill http list").secret;
    const response = await handleBackfillScanOcrRequest(request("GET", token));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await response.json()).toEqual({
      targets: [{ id: recipeId, title: "Module recipe" }],
      skipped: [],
    });
  });

  it("lists column-split targets on GET when requested", async () => {
    const recipeId = makeRecipe();
    const token = mintToken("column split http list").secret;
    const response = await handleBackfillScanOcrRequest(
      new Request("http://localhost/api/backfill/scan-ocr?mode=column-split", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      targets: [{ id: recipeId, title: "Module recipe" }],
      skipped: [],
    });
  });

  it("answers dry runs for both modes from a single code path", async () => {
    const token = mintToken("backfill http dry run").secret;
    const targetId = makeRecipe();
    expect(
      await (await post(token, { recipeId: targetId, dryRun: true })).json(),
    ).toEqual({ recipeId: targetId, status: "would-backfill" });
    expect(
      await (
        await post(token, {
          recipeId: targetId,
          mode: "column-split",
          dryRun: true,
        })
      ).json(),
    ).toEqual({ recipeId: targetId, status: "would-column-split" });
    expect(
      await (
        await post(token, { recipeId: targetId, mode: "reparse", dryRun: true })
      ).json(),
    ).toEqual({ recipeId: targetId, status: "would-reparse" });

    const reviewedId = makeRecipe();
    markReviewed(reviewedId);
    expect(
      await (await post(token, { recipeId: reviewedId, dryRun: true })).json(),
    ).toEqual({ recipeId: reviewedId, status: "skipped-reviewed" });
    expect(
      await (
        await post(token, {
          recipeId: reviewedId,
          mode: "reparse",
          dryRun: true,
        })
      ).json(),
    ).toEqual({ recipeId: reviewedId, status: "skipped", reason: "reviewed" });
    // A forced dry run classifies like the live path: the reviewed skip no
    // longer shadows a forced scan target.
    expect(
      await (
        await post(token, { recipeId: reviewedId, force: true, dryRun: true })
      ).json(),
    ).toEqual({ recipeId: reviewedId, status: "would-backfill" });

    const manualId = makeRecipe("manual");
    expect(
      await (await post(token, { recipeId: manualId, dryRun: true })).json(),
    ).toEqual({ recipeId: manualId, status: "skipped-not-scan" });
  });

  it("reports unknown recipes as 404 before mode dispatch", async () => {
    const token = mintToken("backfill http 404").secret;
    for (const body of [
      { recipeId: 999_999 },
      { recipeId: 999_999, dryRun: true },
      { recipeId: 999_999, mode: "reparse" },
    ]) {
      const response = await post(token, body);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not-found" });
    }
  });

  it("live paths fail before OCR when a scan recipe has no sources", async () => {
    const token = mintToken("backfill http live").secret;
    const scanId = makeRecipe();
    getDb()
      .update(recipes)
      .set({ rawOcrText: null })
      .where(eq(recipes.id, scanId))
      .run();
    const backfill = await post(token, { recipeId: scanId });
    expect(backfill.status).toBe(200);
    expect(await backfill.json()).toEqual({
      recipeId: scanId,
      status: "failed",
      error: "missing-image",
    });
    const columnSplit = await post(token, {
      recipeId: scanId,
      mode: "column-split",
    });
    expect(columnSplit.status).toBe(200);
    expect(await columnSplit.json()).toEqual({
      recipeId: scanId,
      status: "error",
      error: "missing-image",
    });

    const manualId = makeRecipe("manual");
    const reparse = await post(token, { recipeId: manualId, mode: "reparse" });
    expect(reparse.status).toBe(200);
    expect(await reparse.json()).toEqual({
      recipeId: manualId,
      status: "skipped",
      reason: "not-scan",
    });
  });

  it("live column-split parses stored OCR and returns parsed field counts", async () => {
    const token = mintToken("column split http live").secret;
    const recipeId = makeRecipe();
    getDb()
      .insert(recipePages)
      .values({
        recipeId,
        pageNo: 1,
        imageFilename: null,
        rawOcrText:
          "Stored stew\nIngredients\n2 cups lentils\nInstructions\n1. Simmer",
      })
      .run();

    const response = await post(token, {
      recipeId,
      mode: "column-split",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      recipeId,
      status: "reparsed",
      fieldsParsed: { title: "Stored stew", ingredientCount: 1, stepCount: 1 },
    });
  });

  it("maps reprocess outcomes to each HTTP response shape", async () => {
    const token = mintToken("backfill http response mapping").secret;
    const recipeId = makeRecipe();
    const reprocess = vi.spyOn(reprocessModule, "reprocessScan");

    try {
      reprocess.mockResolvedValueOnce({
        recipeId,
        status: "failed",
        reason: "not-found",
      });
      const racedNotFound = await post(token, { recipeId });
      expect(racedNotFound.status).toBe(404);
      expect(await racedNotFound.json()).toEqual({ error: "not-found" });

      reprocess.mockResolvedValueOnce({
        recipeId,
        status: "failed",
        error: "OCR unavailable",
      });
      expect(
        await (
          await post(token, { recipeId, mode: "reparse" })
        ).json(),
      ).toEqual({ recipeId, status: "error", error: "OCR unavailable" });

      reprocess.mockResolvedValueOnce({
        recipeId,
        status: "skipped",
        reason: "empty-ocr",
      });
      expect(
        await (
          await post(token, { recipeId, mode: "column-split" })
        ).json(),
      ).toEqual({ recipeId, status: "skipped", reason: "empty-ocr" });

      reprocess.mockResolvedValueOnce({
        recipeId,
        status: "skipped",
        reason: "empty-ocr",
        pageCount: 2,
      });
      expect(await (await post(token, { recipeId })).json()).toEqual({
        recipeId,
        status: "skipped-empty-ocr",
        pageCount: 2,
      });

      reprocess.mockResolvedValueOnce({
        recipeId,
        status: "failed",
        error: "OCR unavailable",
      });
      expect(await (await post(token, { recipeId })).json()).toEqual({
        recipeId,
        status: "failed",
        error: "OCR unavailable",
      });

      reprocess.mockResolvedValueOnce({
        recipeId,
        status: "revised",
        pageCount: 2,
        confidence: 0.75,
      });
      expect(await (await post(token, { recipeId })).json()).toEqual({
        recipeId,
        status: "backfilled",
        pageCount: 2,
        confidence: 0.75,
      });
    } finally {
      reprocess.mockRestore();
    }
  });
});
