import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { initialAddFlowState } from "../lib/add-flow";
import type { RecipeDraft } from "../lib/draft";
import ReadRoute, { meta } from "./recipes.$id";

vi.mock("../lib/recipe-read.server", () => ({
  loadRecipeForRoute: vi.fn(),
}));
vi.mock("../lib/auth.server", () => ({ requireAuth: vi.fn() }));

describe("/recipes/:id rendering", () => {
  it("uses a fallback title when loader data is absent", () => {
    expect(meta({ data: undefined } as never)).toEqual([
      { title: "Recipe — recipedb" },
    ]);
  });

  it("renders a complete recipe with ordered steps and optional details", () => {
    const draft: RecipeDraft = {
      ...initialAddFlowState().draft,
      title: "Tomato Soup",
      category: "one-dish",
      yield: "4 servings",
      favorite: true,
      tags: ["quick", "comfort food"],
      sourceUrl: "https://example.com/soup",
      ingredients: [],
      steps: [
        { position: 2, text: "Simmer." },
        { position: 1, text: "Chop the tomatoes." },
      ],
    };
    const loaderData = { draft, recipeId: 42 };
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <ReadRoute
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
              id: "routes/recipes.$id",
              params: { id: "42" },
              pathname: "/recipes/42",
              data: loaderData,
              loaderData,
              handle: undefined,
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(meta({ data: loaderData } as never)).toEqual([
      { title: "Tomato Soup — recipedb" },
    ]);
    expect(markup).toContain("★ Favorite");
    expect(markup).toContain("one-dish · 4 servings · 0 ingredients · 2 steps");
    expect(markup).toContain('aria-label="Tags"');
    expect(markup).toContain("quick");
    expect(markup).toContain("comfort food");
    expect(markup).toContain('href="https://example.com/soup"');
    expect(markup.indexOf("Chop the tomatoes.")).toBeLessThan(
      markup.indexOf("Simmer."),
    );
    expect(markup).toContain("/recipes/42/review");
    expect(markup).toContain("/recipes/42/cook");
  });

  it("renders empty-state copy for a non-favorite draft without optional details", () => {
    const draft = {
      ...initialAddFlowState().draft,
      title: "",
      favorite: false,
      tags: [],
      sourceUrl: "",
      ingredients: [],
      steps: [],
    };
    const loaderData = { draft, recipeId: 7 };
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <ReadRoute
          loaderData={loaderData}
          params={{ id: "7" }}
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
              id: "routes/recipes.$id",
              params: { id: "7" },
              pathname: "/recipes/7",
              data: loaderData,
              loaderData,
              handle: undefined,
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(markup).toContain("<h1");
    expect(markup).toContain("Untitled recipe");
    expect(markup).toContain(">Recipe</p>");
    expect(markup).toContain("No ingredients listed for this recipe yet.");
    expect(markup).toContain("No steps written yet");
    expect(markup).not.toContain('aria-label="Tags"');
    expect(markup).not.toContain("Source:");
  });
});
