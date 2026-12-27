import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../db/client.server";
import { ocrTrainingSamples, recipes, saveEvents } from "../db/schema.server";
import { withDb } from "../lib/testing/with-db";

const routerMocks = vi.hoisted(() => ({
  useNavigation: vi.fn(),
  useSearchParams: vi.fn(),
  useSubmit: vi.fn(),
}));

vi.mock("../lib/auth.server", () => ({ requireAuth: vi.fn() }));
vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>(
    "react-router",
  );
  return {
    ...actual,
    Form: ({
      children,
      ...props
    }: import("react").ComponentProps<"form">) =>
      createElement("form", props, children),
    Link: ({
      to,
      children,
      ...props
    }: import("react-router").LinkProps) =>
      createElement("a", { ...props, href: to }, children),
    useNavigation: routerMocks.useNavigation,
    useSearchParams: routerMocks.useSearchParams,
    useSubmit: routerMocks.useSubmit,
  };
});

import {
  createHomeActions,
  isUnreviewedScanFilterEnabled,
  default as Index,
  loader,
  UnreviewedScanBadge,
} from "./_index";
import {
  activeSecondaryFilterCount,
  bindCookChipAdd,
  bindCookChipKeyDown,
  bindFormChange,
  bindInputChange,
  bindSearchClear,
  bindSearchSubmit,
  scheduleDebouncedSubmit,
  CategoryTiles,
  EditorialRecipeRow,
  EmptyState,
  HomeScreen,
} from "./_index-ui";
import type { CategoryCount, SearchHit } from "../lib/search.server";

afterEach(() => {
  vi.useRealTimers();
});

const categoryCounts: CategoryCount[] = [
  { category: "soup", count: 2 },
  { category: "salad", count: 1 },
];

const recipeHit: SearchHit = {
  id: 12,
  title: "Tomato soup",
  category: "soup",
  favorite: true,
  unreviewedScan: true,
  updatedAt: 1,
  missingCount: 2,
  missingItems: ["basil", "cream", "pepper", "salt"],
};

function homeScreenProps(
  overrides: Partial<React.ComponentProps<typeof HomeScreen>> = {},
): React.ComponentProps<typeof HomeScreen> {
  return {
    query: "tomato",
    category: "soup",
    tag: "weeknight",
    favoriteOnly: true,
    unreviewedScans: true,
    ingredientInclude: "basil",
    chips: ["rice"],
    result: { mode: "search", total: 1, hits: [recipeHit] },
    counts: categoryCounts,
    tagSuggestions: ["weeknight", "weekday"],
    tagDraft: "week",
    autocompletePrefix: "week",
    submitting: true,
    queryRef: { current: null },
    onTagDraftChange: vi.fn(),
    onQuery: vi.fn(),
    onClearQuery: vi.fn(),
    onFilterChange: vi.fn(),
    onToggleFavorite: vi.fn(),
    onPickCategory: vi.fn(),
    onPickTag: vi.fn(),
    onClearFilters: vi.fn(),
    onAddChip: vi.fn(),
    onRemoveChip: vi.fn(),
    ...overrides,
  };
}

/**
 * Seed a machine-only scan with an accepted sample, a human-reviewed scan,
 * and a legacy scan with no recorded save history.
 */
function seedScans() {
  const db = getDb();
  const insertScan = (title: string) => {
    const now = new Date();
    const [recipe] = db
      .insert(recipes)
      .values({
        title,
        isDraft: true,
        category: "soup",
        sourceType: "scan",
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .all();
    if (!recipe) throw new Error("scan insert failed");
    return recipe.id;
  };
  const unreviewedId = insertScan("Unreviewed Tomato Soup");
  const reviewedId = insertScan("Reviewed Tomato Soup");
  const legacyId = insertScan("Legacy Tomato Soup");
  db.insert(saveEvents)
    .values({
      recipeId: unreviewedId,
      captureMode: "backfill",
      savedJson: "{}",
    })
    .run();
  db.insert(ocrTrainingSamples)
    .values({
      recipeId: unreviewedId,
      pageNo: 1,
      imageFilename: null,
      rawOcrText: "Tomato soup",
      correctedText: "Tomato soup",
      acceptedAt: new Date(),
    })
    .run();
  db.insert(saveEvents)
    .values({
      recipeId: reviewedId,
      captureMode: "revise",
      savedJson: "{}",
    })
    .run();
  return { unreviewedId, reviewedId, legacyId };
}

function loaderArgs(search: string) {
  return {
    request: new Request(`http://localhost/${search}`),
  } as never;
}

describe("home route loader", () => {
  withDb();

  it("drives the unreviewed=1 filter end to end", async () => {
    const { unreviewedId, reviewedId, legacyId } = seedScans();

    const filtered = await loader(loaderArgs("?unreviewed=1"));
    expect(filtered.unreviewedScans).toBe(true);
    expect(filtered.result.hits.map((hit) => hit.id)).toEqual([unreviewedId]);
    expect(filtered.result.hits[0]?.unreviewedScan).toBe(true);

    const unfiltered = await loader(loaderArgs("/"));
    expect(unfiltered.unreviewedScans).toBe(false);
    expect(unfiltered.result.hits.map((hit) => hit.id).sort()).toEqual(
      [unreviewedId, reviewedId, legacyId].sort(),
    );
  });
});

describe("home unreviewed scan filter", () => {
  it("enables only for the canonical unreviewed=1 parameter", () => {
    expect(isUnreviewedScanFilterEnabled(new URLSearchParams("unreviewed=1")))
      .toBe(true);
    expect(isUnreviewedScanFilterEnabled(new URLSearchParams("unreviewed=0")))
      .toBe(false);
    expect(isUnreviewedScanFilterEnabled(new URLSearchParams())).toBe(false);
  });

  it("renders the badge only for an unreviewed scan", () => {
    expect(
      renderToStaticMarkup(<UnreviewedScanBadge unreviewedScan={true} />),
    ).toContain("Unreviewed scan");
    expect(
      renderToStaticMarkup(<UnreviewedScanBadge unreviewedScan={false} />),
    ).not.toContain("Unreviewed scan");
  });
});

describe("home actions", () => {
  function makeActions(
    search = "",
    favoriteOnly = false,
    chips: string[] = [],
  ) {
    const submit = vi.fn();
    const focus = vi.fn();
    const queryInput: { current: { focus: () => void } | null } = {
      current: null,
    };
    const setTagDraft = vi.fn();
    const actions = createHomeActions({
      params: new URLSearchParams(search),
      submit,
      chips,
      favoriteOnly,
      queryRef: queryInput,
      setTagDraft,
    });
    return { actions, submit, queryInput, setTagDraft, focus };
  }

  function submittedParams(submit: ReturnType<typeof vi.fn>, index = 0) {
    const target = submit.mock.calls[index]?.[0];
    if (!(target instanceof URLSearchParams)) {
      throw new Error("expected URLSearchParams submission");
    }
    return target;
  }

  it("sets and deletes the query parameter, then clears and refocuses search", () => {
    const { actions, submit, queryInput, focus } = makeActions("q=old&cook=rice");
    actions.onQuery("tomato");
    expect(submittedParams(submit).toString()).toBe("q=tomato&cook=rice");
    actions.onQuery("");
    expect(submittedParams(submit, 1).toString()).toBe("cook=rice");

    queryInput.current = { focus };
    actions.onClearQuery();
    expect(submittedParams(submit, 2).toString()).toBe("cook=rice");
    expect(focus).toHaveBeenCalledOnce();

    queryInput.current = null;
    expect(() => actions.onClearQuery()).not.toThrow();
    expect(submit).toHaveBeenCalledTimes(4);
  });

  it("submits filter forms and toggles favorites in both directions", () => {
    const form = { requestSubmit: vi.fn() } as unknown as HTMLFormElement;
    const inactive = makeActions("q=pie&cook=rice", false);
    inactive.actions.onFilterChange(form);
    expect(inactive.submit).toHaveBeenCalledWith(form, { replace: true });
    inactive.actions.onToggleFavorite();
    expect(submittedParams(inactive.submit, 1).toString()).toBe("q=pie&cook=rice&fav=1");

    const active = makeActions("q=pie&fav=1", true);
    active.actions.onToggleFavorite();
    expect(submittedParams(active.submit).toString()).toBe("q=pie");
  });

  it("sets or clears category, selects a tag, and clears only secondary filters", () => {
    const { actions, submit, setTagDraft } = makeActions(
      "q=soup&cook=rice&cat=soup&tag=old&ing=peas&unreviewed=1&ac=we",
    );
    actions.onPickCategory("salad");
    expect(submittedParams(submit).get("cat")).toBe("salad");
    actions.onPickCategory("");
    expect(submittedParams(submit, 1).has("cat")).toBe(false);
    actions.onPickTag("weekday");
    expect(setTagDraft).toHaveBeenCalledWith("weekday");
    expect(submittedParams(submit, 2).get("tag")).toBe("weekday");
    actions.onClearFilters();
    expect(submittedParams(submit, 3).toString()).toBe("q=soup&cook=rice");
  });

  it("serializes added and removed cook chips", () => {
    const { actions, submit } = makeActions("cook=rice", false, ["rice"]);
    actions.onAddChip("  BASIL ");
    expect(submittedParams(submit).get("cook")).toBe("rice,basil");
    actions.onRemoveChip("rice");
    expect(submittedParams(submit, 1).has("cook")).toBe(false);

    const onlyChip = makeActions("cook=rice", false, ["rice"]);
    onlyChip.actions.onRemoveChip("rice");
    expect(submittedParams(onlyChip.submit).has("cook")).toBe(false);
  });
});

describe("home event binders", () => {
  it("binds search submit, input changes, clear clicks, and filter changes", () => {
    const onSubmit = vi.fn();
    const preventDefault = vi.fn();
    const submitEvent = { preventDefault };
    bindSearchSubmit(onSubmit, "tomato")(submitEvent);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onSubmit).toHaveBeenCalledWith("tomato");

    const setValue = vi.fn();
    bindInputChange(setValue)({ target: { value: "fresh" } });
    expect(setValue).toHaveBeenCalledWith("fresh");

    const onClear = vi.fn();
    bindSearchClear(setValue, onClear)();
    expect(setValue).toHaveBeenLastCalledWith("");
    expect(onClear).toHaveBeenCalledOnce();

    const onChange = vi.fn();
    const form = { requestSubmit: vi.fn() } as unknown as HTMLFormElement;
    bindFormChange(onChange)({ currentTarget: form });
    expect(onChange).toHaveBeenCalledWith(form);
  });

  it("adds trimmed cook chips only when non-empty and handles Enter", () => {
    const onAdd = vi.fn();
    const setDraft = vi.fn();
    bindCookChipAdd("  ", onAdd, setDraft)();
    expect(onAdd).not.toHaveBeenCalled();
    expect(setDraft).not.toHaveBeenCalled();
    const add = bindCookChipAdd("  basil  ", onAdd, setDraft);
    add();
    expect(onAdd).toHaveBeenCalledWith("basil");
    expect(setDraft).toHaveBeenCalledWith("");

    const onEnter = vi.fn();
    const keyDown = bindCookChipKeyDown(onEnter);
    const preventDefault = vi.fn();
    const enter = { key: "Enter", preventDefault };
    keyDown(enter);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onEnter).toHaveBeenCalledOnce();
    keyDown({ key: "a", preventDefault });
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it("debounces changed search values and cancels pending submissions", () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn();
    expect(scheduleDebouncedSubmit("same", "same", onSubmit)).toBeUndefined();
    const cancel = scheduleDebouncedSubmit("tomato", "", onSubmit);
    expect(cancel).toBeTypeOf("function");
    vi.advanceTimersByTime(249);
    expect(onSubmit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSubmit).toHaveBeenCalledWith("tomato");

    scheduleDebouncedSubmit("cancelled", "", onSubmit)?.();
    vi.advanceTimersByTime(250);
    expect(onSubmit).toHaveBeenCalledOnce();
  });
});

describe("home route component", () => {
  it("renders Index through its router hooks and HomeScreen", () => {
    const submit = vi.fn();
    routerMocks.useSearchParams.mockReturnValue([
      new URLSearchParams("ac=week"),
    ]);
    routerMocks.useNavigation.mockReturnValue({ state: "idle" });
    routerMocks.useSubmit.mockReturnValue(submit);
    const markup = renderToStaticMarkup(
      createElement(Index, {
        loaderData: {
          query: "",
          category: "",
          tag: "",
          favoriteOnly: false,
          unreviewedScans: false,
          ingredientInclude: "",
          cook: "",
          chips: [],
          result: { mode: "browse", total: 0, hits: [] },
          counts: categoryCounts,
          tagSuggestions: [],
        },
      } as never),
    );
    expect(markup).toContain("Your recipes");
    expect(markup).toContain("0 recipes");
    expect(markup).toContain('role="search"');
  });
});

describe("editorial home UI", () => {
  it("counts active secondary filters only", () => {
    expect(activeSecondaryFilterCount({
      category: "",
      tag: " ",
      ingredientInclude: "",
      unreviewedScans: false,
    })).toBe(0);
    expect(activeSecondaryFilterCount({
      category: "soup",
      tag: "weeknight",
      ingredientInclude: "basil",
      unreviewedScans: true,
    })).toBe(4);
  });

  it("renders the search header, filter disclosure, quick chips, and controls", () => {
    const markup = renderToStaticMarkup(
      <HomeScreen {...homeScreenProps()} />,
    );
    expect(markup).toContain("<h1");
    expect(markup).toContain("Search results");
    expect(markup).toContain("1 match for");
    expect(markup).toContain("+ Add a recipe");
    expect(markup).toContain('role="search"');
    expect(markup).toContain('aria-label="Search recipes"');
    expect(markup).toContain('aria-label="Clear search"');
    expect(markup).toContain("<details class=\"home-filter-details\" open=\"\">");
    expect(markup).toContain("4</span>");
    expect(markup).toContain('name="cat"');
    expect(markup).toContain('name="tag"');
    expect(markup).toContain('name="ing"');
    expect(markup).toContain('name="unreviewed"');
    expect(markup).toContain('name="cook"');
    expect(markup).toContain('name="fav"');
    expect(markup).toContain("Clear filters");
    expect(markup).toContain("weeknight");
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain('id="cook-now"');
    expect(markup).toContain('aria-label="What can I cook"');
    expect(markup).toContain('aria-label="Add an ingredient you have"');
    expect(markup).toContain('aria-label="Remove rice"');
    expect(markup).toContain("Updating…");
  });

  it("renders accessible category tiles and active selection", () => {
    const markup = renderToStaticMarkup(
      <CategoryTiles
        counts={categoryCounts}
        activeCategory="soup"
        onPick={vi.fn()}
      />,
    );
    expect(markup).toContain('aria-label="Browse by category"');
    expect(markup).toContain("All");
    expect(markup).toContain("soup");
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain("3</span>");
  });

  it("renders editorial recipe rows with ranking and scan badges", () => {
    const markup = renderToStaticMarkup(
      <EditorialRecipeRow hit={recipeHit} />,
    );
    expect(markup).toContain('href="/recipes/12"');
    expect(markup).toContain('aria-label="Tomato soup, category soup, favorite, missing 2 ingredients"');
    expect(markup).toContain("Unreviewed scan");
    expect(markup).toContain("basil, cream, pepper +1 more");
    expect(markup).toContain("missing 2");
    expect(markup).toContain("›");
    const unranked = renderToStaticMarkup(
      <EditorialRecipeRow hit={{ ...recipeHit, missingCount: undefined, unreviewedScan: false }} />,
    );
    expect(unranked).not.toContain("missing 2");
    expect(unranked).not.toContain("Unreviewed scan");
  });

  it("renders calm empty states for search, filters, and a new library", () => {
    expect(renderToStaticMarkup(
      <EmptyState isSearch hasFilters={false} />,
    )).toContain("No matches.");
    expect(renderToStaticMarkup(
      <EmptyState isSearch={false} hasFilters />,
    )).toContain("Nothing here with those filters.");
    const emptyLibrary = renderToStaticMarkup(
      <EmptyState isSearch={false} hasFilters={false} />,
    );
    expect(emptyLibrary).toContain("No recipes yet.");
    expect(emptyLibrary).toContain("+ Add your first recipe");
  });
});
