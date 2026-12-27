import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initialAddFlowState } from "../lib/add-flow";
import type { RecipeDraft } from "../lib/draft";
import { meta, loader, default as ReviewRoute } from "./recipes.$id.review";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  loadRecipe: vi.fn(),
  invokeReOcr: false,
  reOcrResult: null as Promise<string> | null,
  saving: false,
  error: null as string | null,
}));

vi.mock("../lib/recipe-read.server", () => ({
  loadRecipeForRoute: mocks.loadRecipe,
}));
vi.mock("../lib/auth.server", () => ({ requireAuth: vi.fn() }));
vi.mock("../lib/use-save-draft", () => ({
  useSaveDraft: () => ({
    save: mocks.save,
    remove: mocks.remove,
    saving: mocks.saving,
    error: mocks.error,
    clearError: vi.fn(),
  }),
}));
vi.mock("./review-editor", () => ({
  ReviewEditor: ({
    reOcr,
    draft,
  }: {
    reOcr?: () => Promise<string>;
    draft: { title: string };
  }) => {
    if (reOcr && mocks.invokeReOcr) mocks.reOcrResult = reOcr();
    return <div>{draft.title}</div>;
  },
}));

function renderReview(
  draft: RecipeDraft,
  search = "",
): string {
  const loaderData = { draft, recipeId: 42 };
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/recipes/42/review${search}`]}>
      <ReviewRoute
        loaderData={loaderData}
        params={{ id: "42" }}
        matches={[
          {
            id: "root",
            params: {},
            pathname: "/",
            data: undefined,
            loaderData: undefined,
            handle: undefined,
          },
          {
            id: "routes/recipes.$id.review",
            params: { id: "42" },
            pathname: "/recipes/42/review",
            data: loaderData,
            loaderData,
            handle: undefined,
          },
        ]}
      />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.save.mockReset();
  mocks.remove.mockReset();
  mocks.loadRecipe.mockReset();
  mocks.invokeReOcr = false;
  mocks.reOcrResult = null;
  mocks.saving = false;
  mocks.error = null;
});

describe("/recipes/:id/review", () => {
  it("uses a fallback title when loader data is absent", () => {
    expect(meta({ data: undefined } as never)).toEqual([
      { title: "Review — recipedb" },
    ]);
  });

  it("uses the draft title or untitled fallback in the document title", () => {
    expect(meta({ data: { draft: { title: "Soup" } } } as Parameters<typeof meta>[0])).toEqual([
      { title: "Review: Soup — recipedb" },
    ]);
    expect(meta({ data: { draft: { title: "" } } } as Parameters<typeof meta>[0])).toEqual([
      { title: "Review: untitled — recipedb" },
    ]);
  });

  it("requires authentication and loads a recipe", async () => {
    const draft = { ...initialAddFlowState().draft, title: "Soup" };
    mocks.loadRecipe.mockReturnValue({ ok: true, recipeId: 42, draft });
    const request = new Request("http://localhost/recipes/42/review");
    await expect(
      loader({ params: { id: "42" }, request } as Parameters<typeof loader>[0]),
    ).resolves.toEqual({ draft, recipeId: 42 });
  });

  it("throws the loader response when the recipe is unavailable", async () => {
    mocks.loadRecipe.mockReturnValue({
      ok: false,
      message: "Recipe not found",
      status: 404,
    });
    const request = new Request("http://localhost/recipes/42/review");
    await expect(
      loader({ params: { id: "42" }, request } as Parameters<typeof loader>[0]),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("renders a basic review screen without optional content", () => {
    const markup = renderReview({
      ...initialAddFlowState().draft,
      title: "Soup",
    });

    expect(markup).toContain("Review draft #42");
    expect(markup).toContain("Save draft");
    expect(markup).toContain("Soup");
    expect(markup).not.toContain("Saved —");
  });

  it("renders optional source, saved state, error, and scan rail", () => {
    mocks.error = "Could not save";
    const markup = renderReview(
      {
        ...initialAddFlowState().draft,
        sourceType: "scan",
        sourceUrl: "https://example.test/recipe",
        imageFilename: "capture.pdf",
        pages: [{ pageNo: 1, imageFilename: "page-1.webp", text: "" }],
      },
      "?saved=1",
    );

    expect(markup).toContain("Saved — your changes are now the stored recipe.");
    expect(markup).toContain("Could not save");
    expect(markup).toContain("https://example.test/recipe");
    expect(markup).toContain("page-1.webp");
    expect(markup).toContain('role="tablist"');
    expect(markup).toContain('aria-controls="review-editor-pane"');
    expect(markup).toContain('aria-controls="review-pages-pane"');
    expect(markup).toContain("Scanned pages");
    expect(markup).toContain('class="re-editor-pane"');
    expect(markup).toContain('class="re-rail-pane"');
  });

  it("omits the scan rail when pages have no image filenames", () => {
    const markup = renderReview({
      ...initialAddFlowState().draft,
      pages: [{ pageNo: 1, imageFilename: "", text: "" }],
    });

    expect(markup).not.toContain("page-1.webp");
  });

  it("handles absent page data when rendering the scan rail", () => {
    const markup = renderReview({
      ...initialAddFlowState().draft,
      pages: undefined,
    });

    expect(markup).not.toContain("page-1.webp");
  });

  it("disables saving while a save is in progress or the title is blank", () => {
    mocks.saving = true;
    const markup = renderReview({
      ...initialAddFlowState().draft,
      title: "",
    });

    expect(markup).toContain("Saving…");
    expect(markup).toContain('disabled=""');
  });

  it("disables saving for a blank title when idle", () => {
    const markup = renderReview({
      ...initialAddFlowState().draft,
      title: "",
    });

    expect(markup).toContain("Save draft");
    expect(markup).toContain('disabled=""');
  });

  it("re-runs OCR for a retained scan and returns the fresh text", async () => {
    mocks.invokeReOcr = true;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ text: "Fresh OCR" }), { status: 200 }),
      ),
    );
    renderReview({
      ...initialAddFlowState().draft,
      sourceType: "scan",
      imageFilename: "capture.pdf",
    });

    await expect(mocks.reOcrResult).resolves.toBe("Fresh OCR");
    expect(fetch).toHaveBeenCalledWith(
      "/api/re-ocr",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ id: 42 }),
      }),
    );
    vi.unstubAllGlobals();
  });

  it("uses the OCR error returned by the endpoint", async () => {
    mocks.invokeReOcr = true;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "OCR unavailable" }), { status: 503 }),
      ),
    );
    renderReview({
      ...initialAddFlowState().draft,
      sourceType: "scan",
      imageFilename: "capture.pdf",
    });

    await expect(mocks.reOcrResult).rejects.toThrow("OCR unavailable");
    vi.unstubAllGlobals();
  });

  it("uses the fallback OCR error when the response is not valid JSON", async () => {
    mocks.invokeReOcr = true;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("invalid json", { status: 200 })),
    );
    renderReview({
      ...initialAddFlowState().draft,
      sourceType: "scan",
      imageFilename: "capture.pdf",
    });

    await expect(mocks.reOcrResult).rejects.toThrow("Couldn't re-run OCR.");
    vi.unstubAllGlobals();
  });
});
