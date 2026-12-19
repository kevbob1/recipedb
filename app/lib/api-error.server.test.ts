import { describe, expect, it, vi } from "vitest";
import { ImportSeamError } from "./import";
import { ImportError } from "./recipe-scrapers.server";
import { SaveError } from "./save-command";
import { apiErrorResponse, apiFailure } from "./api-error.server";
import { ScanImageError } from "./scan/storage.server";
import { handleReOcrRequest } from "./scan/http.server";
import { getRecipeHistory } from "./adjustments-http.server";
import { importUrl } from "./import.server";
import { action as importUrlAction, loader as importUrlLoader } from "../routes/api.import-url";
import { loader as recipeLoader } from "../routes/api.recipes.$id";
import { action as saveDraftAction, loader as saveDraftLoader } from "../routes/api.save-draft";
import { loader as reOcrLoader } from "../routes/api.re-ocr";

vi.mock("./auth.server", () => ({ requireAuth: vi.fn() }));
vi.mock("./import.server", () => ({ importUrl: vi.fn() }));

describe("apiFailure", () => {
  it("omits the message when it is undefined", async () => {
    const response = apiFailure(400, "invalid");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid" });
  });

  it("includes a supplied message", async () => {
    const response = apiFailure(400, "invalid", "Details");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "invalid",
      message: "Details",
    });
  });
});

describe("apiErrorResponse", () => {
  it.each([
    ["bad-image", 400],
    ["image-too-large", 413],
    ["bad-pdf", 400],
    ["pdf-too-large", 413],
    ["not-found", 404],
    ["no-image", 404],
    ["image-missing", 404],
    ["image-write-failed", 500],
  ] as const)("maps ScanImageError %s", async (code, status) => {
    const failure = new ScanImageError(code, `message for ${code}`);
    const response = apiErrorResponse(failure);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      error: code,
      message: `message for ${code}`,
    });
  });

  it.each([
    ["title-required", 400],
    ["invalid-category", 400],
    ["insert-failed", 400],
    ["not-found", 404],
    ["bad-draft", 400],
    ["bad-recipe-id", 400],
    ["bad-json", 400],
  ] as const)("maps SaveError %s", async (code, status) => {
    const failure = new SaveError(code, `message for ${code}`);
    const response = apiErrorResponse(failure);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      error: code,
      message: `message for ${code}`,
    });
  });

  it.each(["invalid-url", "no-recipe-found", "fetch-failed"] as const)(
    "maps ImportError %s",
    async (code) => {
      const failure = new ImportError(code, `message for ${code}`);
      const response = apiErrorResponse(failure);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: code,
        message: `message for ${code}`,
      });
    },
  );

  it("normalizes ImportSeamError(message, code)", async () => {
    const response = apiErrorResponse(new ImportSeamError("Readable", "bad-url"));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "bad-url",
      message: "Readable",
    });
  });

  it("returns a thrown Response by identity", () => {
    const failure = apiFailure(401, "unauthorized");

    expect(apiErrorResponse(failure)).toBe(failure);
  });

  it("logs and maps non-Error failures to internal", async () => {
    const failure = { reason: "unexpected" };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = apiErrorResponse(failure);

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "internal" });
      expect(error).toHaveBeenCalledWith(failure);
    } finally {
      error.mockRestore();
    }
  });

  it("still returns internal if logging and Response.json both throw", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {
      throw new Error("logger failed");
    });
    const responseJson = vi
      .spyOn(Response, "json")
      .mockImplementation(() => {
        throw new Error("json failed");
      });

    try {
      const response = apiErrorResponse({ reason: "unexpected" });

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "internal" });
      expect(error).toHaveBeenCalledTimes(2);
    } finally {
      error.mockRestore();
      responseJson.mockRestore();
    }
  });
});

function routeArgs<T extends (...args: never[]) => unknown>(
  _route: T,
  request: Request,
): Parameters<T>[0] {
  return { request } as Parameters<T>[0];
}

describe("centralized API error adapters", () => {
  it("uses shared failures for URL-import wire errors", async () => {
    const wrongMethod = await importUrlAction(
      routeArgs(importUrlAction, new Request("http://recipe.test/api/import-url", { method: "GET" })),
    );
    const invalidJson = await importUrlAction(
      routeArgs(
        importUrlAction,
        new Request("http://recipe.test/api/import-url", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{",
        }),
      ),
    );
    const missingUrl = await importUrlAction(
      routeArgs(
        importUrlAction,
        new Request("http://recipe.test/api/import-url", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      ),
    );

    expect(wrongMethod.status).toBe(405);
    expect(await wrongMethod.json()).toEqual({ error: "method-not-allowed" });
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toEqual({ error: "bad-json" });
    expect(missingUrl.status).toBe(400);
    expect(await missingUrl.json()).toEqual({ error: "missing-url" });

    vi.mocked(importUrl).mockRejectedValueOnce(
      new ImportError("fetch-failed", "Fetch failed."),
    );
    const importFailure = await importUrlAction(
      routeArgs(
        importUrlAction,
        new Request("http://recipe.test/api/import-url", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: "https://recipe.test" }),
        }),
      ),
    );
    expect(importFailure.status).toBe(400);
    expect(await importFailure.json()).toEqual({
      error: "fetch-failed",
      message: "Fetch failed.",
    });

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(importUrl).mockRejectedValueOnce(new Error("unexpected"));
    try {
      const unexpected = await importUrlAction(
        routeArgs(
          importUrlAction,
          new Request("http://recipe.test/api/import-url", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ url: "https://recipe.test" }),
          }),
        ),
      );
      expect(unexpected.status).toBe(500);
      expect(await unexpected.json()).toEqual({ error: "internal" });
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }

    const loader = importUrlLoader();
    expect(loader.status).toBe(405);
  });

  it("covers save and re-OCR method-not-allowed responses", async () => {
    const saveFailure = await saveDraftAction(
      routeArgs(
        saveDraftAction,
        new Request("http://recipe.test/api/save-draft", { method: "GET" }),
      ),
    );

    expect(saveFailure.status).toBe(405);
    expect(await saveFailure.json()).toEqual({ error: "method-not-allowed" });
    expect(saveDraftLoader().status).toBe(405);
    expect(reOcrLoader().status).toBe(405);
  });

  it("uses shared failures for invalid re-OCR requests and invalid recipe ids", async () => {
    const wrongMethod = await handleReOcrRequest(
      new Request("http://recipe.test/api/re-ocr", { method: "GET" }),
    );
    const invalidJson = await handleReOcrRequest(
      new Request("http://recipe.test/api/re-ocr", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );

    expect(wrongMethod.status).toBe(405);
    expect(await wrongMethod.json()).toEqual({ error: "method-not-allowed" });
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toEqual({ error: "bad-json" });
    const missingRecipe = recipeLoader({
      request: new Request("http://recipe.test/api/recipes/abc"),
      params: { id: "abc" },
    } as Parameters<typeof recipeLoader>[0]);
    expect(missingRecipe.status).toBe(404);
    expect(await missingRecipe.json()).toEqual({ error: "not-found" });
    expect(getRecipeHistory(undefined).status).toBe(404);
  });
});
