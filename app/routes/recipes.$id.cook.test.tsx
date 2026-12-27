import { mkdirSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initialAddFlowState } from "../lib/add-flow";
import type { DraftIngredient, RecipeDraft } from "../lib/draft";
import type { Route } from "./+types/recipes.$id.cook";
import {
  loader,
  meta,
  CookResumeBanner,
  CookWakeStatus,
  default as CookRoute,
} from "./recipes.$id.cook";

const mocks = vi.hoisted(() => ({
  loadRecipe: vi.fn(),
  requireAuth: vi.fn(),
}));

vi.mock("../lib/recipe-read.server", () => ({
  loadRecipeForRoute: mocks.loadRecipe,
}));
vi.mock("../lib/auth.server", () => ({ requireAuth: mocks.requireAuth }));

/** A complete editable draft, shaped like composeDraft's output. */
const ing = (text: string): DraftIngredient => ({
  text,
  qty: "",
  unit: null,
  item: text,
  note: null,
  confidence: "ok",
});

function cookDraft(overrides: Partial<RecipeDraft> = {}): RecipeDraft {
  return { ...initialAddFlowState().draft, title: "Miso Soup", ...overrides };
}

const fullLoaderData = {
  draft: cookDraft({
    yield: "4 bowls",
    ingredients: [
      ing("2 tbsp miso paste"),
      ing("4 cups dashi"),
      ing("1 block tofu"),
    ],
    steps: [
      { position: 1, text: "Warm the dashi without boiling it." },
      { position: 2, text: "Whisk the miso into a ladle of broth." },
      { position: 3, text: "Add the tofu and serve." },
    ],
  }),
  recipeId: 42,
};

const bareLoaderData = {
  draft: cookDraft({
    title: "",
    yield: "",
    ingredients: [],
    steps: [],
  }),
  recipeId: 42,
};

/** Render the route like the review test does: real component, fake router. */
function renderCook(
  loaderData: { draft: RecipeDraft; recipeId: number },
  name: string,
): string {
  const markup = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/recipes/42/cook"]}>
      <CookRoute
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
            id: "routes/recipes.$id.cook",
            params: { id: "42" },
            pathname: "/recipes/42/cook",
            data: loaderData,
            loaderData,
            handle: undefined,
          },
        ]}
      />
    </MemoryRouter>,
  );
  const dir = process.env.COOK_MARKUP_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/${name}.html`, markup);
  }
  return markup;
}

beforeEach(() => {
  mocks.loadRecipe.mockReset();
  mocks.requireAuth.mockReset();
});

describe("recipes.$id.cook loader", () => {
  const request = new Request("http://localhost/recipes/42/cook");

  it("requires auth and hands back the loaded draft", async () => {
    mocks.loadRecipe.mockReturnValue({ ...fullLoaderData, ok: true });
    const data = await loader({
      params: { id: "42" },
      request,
    } as unknown as Route.LoaderArgs);
    expect(mocks.requireAuth).toHaveBeenCalledWith(request);
    expect(mocks.loadRecipe).toHaveBeenCalledWith("42");
    expect(data).toEqual(fullLoaderData);
  });

  it("throws the loader's failure response unchanged", async () => {
    mocks.loadRecipe.mockReturnValue({
      ok: false,
      status: 404,
      message: "Not found",
    });
    let thrown: unknown;
    try {
      await loader({
        params: { id: "999" },
        request,
      } as unknown as Route.LoaderArgs);
      expect.unreachable("loader should have thrown");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).status).toBe(404);
    expect((thrown as Response).text ? await (thrown as Response).text() : "").toContain("Not found");
  });
});

describe("recipes.$id.cook meta", () => {
  it("falls back to a generic title without data", () => {
    expect(meta({ data: undefined } as never)).toEqual([
      { title: "Cook — recipedb" },
    ]);
  });

  it("names the recipe in the title", () => {
    expect(
      meta({ data: { draft: { title: "Miso Soup" } } } as never),
    ).toEqual([{ title: "Cook: Miso Soup — recipedb" }]);
  });

  it("names untitled recipes honestly", () => {
    expect(
      meta({ data: { draft: { title: "" } } } as never),
    ).toEqual([{ title: "Cook: untitled — recipedb" }]);
  });
});

describe("/recipes/:id/cook render", () => {
  it("renders the full cook screen with the first step current", () => {
    const markup = renderCook(fullLoaderData, "full");
    expect(markup).toContain("Cook mode");
    expect(markup).toContain("Miso Soup");
    expect(markup).toContain("4 bowls");
    expect(markup).toContain("Step 1 / 3");
    // SSR truth: no effects have run, so nothing is checked yet.
    expect(markup).toContain("0/3 ingredients ready");
    expect(markup).toContain("2 tbsp miso paste");
    expect(markup).toContain("Whisk the miso into a ladle of broth.");
    expect(markup).toContain('aria-current="step"');
    expect(markup).toContain("Current step — tap another card to move on");
    expect(markup).toContain("Keep screen awake");
    expect(markup).toContain("Start over");
    expect(markup).toContain("Hide ingredients");
    expect(markup).toContain("Back to recipes");
    expect(markup).toContain('aria-label="Step 2 of 3. Whisk the miso');
  });

  it("renders the empty recipe without lying about progress", () => {
    const markup = renderCook(bareLoaderData, "bare");
    expect(markup).toContain("Untitled recipe");
    expect(markup).toContain("No steps");
    expect(markup).toContain("0/0 ingredients ready");
    expect(markup).toContain("No ingredients listed for this recipe.");
    expect(markup).toContain("No steps yet");
    expect(markup).toContain("Go to review");
    // The checklist starts open, so the chip offers to hide it.
    expect(markup).toContain("Hide ingredients");
    expect(markup).not.toContain("Current step");
  });

  it("renders no wake-lock status before the first effect run (SSR truth)", () => {
    const markup = renderCook(fullLoaderData, "wake-ssr");
    expect(markup).not.toContain("wake lock");
    expect(markup).not.toContain("No wake lock in this browser");
  });
});

describe("CookResumeBanner", () => {
  function bannerMarkup(overrides: Partial<Parameters<typeof CookResumeBanner>[0]> = {}) {
    return renderToStaticMarkup(
      <CookResumeBanner
        pending={{ checked: { 1: true }, index: 2, savedAt: Date.now() - 5 * 60_000 }}
        total={3}
        resumeCheckedCount={1}
        onResume={() => {}}
        onStartFresh={() => {}}
        {...overrides}
      />,
    );
  }

  it("offers the saved place, singularizes one checkmark and ages the save", () => {
    const markup = bannerMarkup();
    expect(markup).toContain("Resume where you left off?");
    expect(markup).toContain("Step 3 / 3");
    expect(markup).toContain("1 ingredient checked");
    expect(markup).toContain("5 min ago");
    expect(markup).toContain(">Resume<");
    expect(markup).toContain(">Start fresh<");
    expect(markup).toContain('aria-label="Dismiss resume offer and start fresh"');
  });

  it("pluralizes two checkmarks and clamps the step to the recipe", () => {
    const markup = bannerMarkup({
      pending: { checked: { 0: true, 2: true }, index: 9, savedAt: Date.now() },
      resumeCheckedCount: 2,
    });
    expect(markup).toContain("Step 3 / 3");
    expect(markup).toContain("2 ingredients checked");
    expect(markup).toContain("just now");
  });

  it("says No steps for a recipe without steps", () => {
    expect(bannerMarkup({ total: 0 })).toContain("No steps");
  });
});

describe("CookWakeStatus", () => {
  it("shows the live wake-lock message", () => {
    const markup = renderToStaticMarkup(
      <CookWakeStatus
        message="The browser refused the wake lock (battery saver?) — keep the screen on manually."
        supported={false}
      />,
    );
    expect(markup).toContain('role="status"');
    expect(markup).toContain("The browser refused the wake lock");
  });

  it("explains when the browser has no wake-lock API", () => {
    const markup = renderToStaticMarkup(
      <CookWakeStatus message={null} supported={false} />,
    );
    expect(markup).toContain("No wake lock in this browser");
    expect(markup).not.toContain('role="status"');
  });

  it("renders nothing while the first effect has not run", () => {
    const markup = renderToStaticMarkup(
      <CookWakeStatus message={null} supported={null} />,
    );
    expect(markup).toBe("");
  });
});
