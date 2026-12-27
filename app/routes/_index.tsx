/**
 * / — Home: search + browse (#11)
 */
import { useEffect, useRef, useState } from "react";
import {
  useNavigation,
  useSearchParams,
  useSubmit,
} from "react-router";
import type { Route } from "./+types/_index";
import { type Category } from "../lib/categories";
import {
  categoryCounts,
  listRecipes,
  suggestTags,
} from "../lib/search.server";
import { parseChips, serializeChips } from "../lib/cook-now";
import { requireAuth } from "../lib/auth.server";
import { HomeScreen } from "./_index-ui";

export function meta(_args: Route.MetaArgs) {
  return [
    { title: "recipedb" },
    {
      name: "description",
      content: "Find a recipe in seconds.",
    },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  requireAuth(request);
  const url = new URL(request.url);
  const sp = url.searchParams;
  const query = sp.get("q") ?? "";
  const category = sp.get("cat") ?? "";
  const tag = sp.get("tag") ?? "";
  const favoriteOnly = sp.get("fav") === "1";
  const unreviewedScans = isUnreviewedScanFilterEnabled(sp);
  const ingredientInclude = sp.get("ing") ?? "";
  const cook = sp.get("cook") ?? "";
  const acPrefix = sp.get("ac") ?? "";

  const result = listRecipes(
    {
      query: query || null,
      category: category || null,
      tag: tag || null,
      favoriteOnly: favoriteOnly || null,
      unreviewedScans: unreviewedScans || null,
      ingredientInclude: ingredientInclude || null,
      cook: cook || null,
    },
    { limit: 50 },
  );
  const counts = categoryCounts();
  const tagSuggestions =
    acPrefix.length > 0 ? suggestTags(acPrefix, { limit: 8 }) : [];

  return {
    query,
    category,
    tag,
    favoriteOnly,
    unreviewedScans,
    ingredientInclude,
    cook,
    chips: parseChips(cook),
    result,
    counts,
    tagSuggestions,
  };
}

type HomeActionsOptions = {
  params: URLSearchParams;
  submit: (
    target: URLSearchParams | HTMLFormElement,
    options: { method?: "get"; replace?: boolean },
  ) => void;
  chips: string[];
  favoriteOnly: boolean;
  queryRef: { readonly current: { focus: () => void } | null };
  setTagDraft: (tag: string) => void;
};

export function createHomeActions({
  params,
  submit,
  chips,
  favoriteOnly,
  queryRef,
  setTagDraft,
}: HomeActionsOptions) {
  const submitParams = (next: URLSearchParams) =>
    submit(next, { method: "get", replace: true });

  return {
    onQuery: (query: string) => {
      const next = new URLSearchParams(params);
      if (query) next.set("q", query);
      else next.delete("q");
      submitParams(next);
    },
    onClearQuery: () => {
      const next = new URLSearchParams(params);
      next.delete("q");
      submitParams(next);
      queryRef.current?.focus();
    },
    onFilterChange: (form: HTMLFormElement) =>
      submit(form, { replace: true }),
    onToggleFavorite: () => {
      const next = new URLSearchParams(params);
      if (favoriteOnly) next.delete("fav");
      else next.set("fav", "1");
      submitParams(next);
    },
    onPickCategory: (category: Category | "") => {
      const next = new URLSearchParams(params);
      if (category) next.set("cat", category);
      else next.delete("cat");
      submitParams(next);
    },
    onPickTag: (tag: string) => {
      setTagDraft(tag);
      const next = new URLSearchParams(params);
      next.set("tag", tag);
      submitParams(next);
    },
    onClearFilters: () => {
      const next = new URLSearchParams(params);
      for (const key of ["cat", "tag", "ing", "unreviewed", "ac"]) {
        next.delete(key);
      }
      submitParams(next);
    },
    onAddChip: (term: string) => {
      const next = new URLSearchParams(params);
      const serialized = serializeChips([...chips, term]);
      if (serialized) next.set("cook", serialized);
      else next.delete("cook");
      submitParams(next);
    },
    onRemoveChip: (term: string) => {
      const next = new URLSearchParams(params);
      const serialized = serializeChips(chips.filter((chip) => chip !== term));
      if (serialized) next.set("cook", serialized);
      else next.delete("cook");
      submitParams(next);
    },
  };
}

export default function Index({ loaderData }: Route.ComponentProps) {
  const {
    query,
    category,
    tag,
    favoriteOnly,
    unreviewedScans,
    ingredientInclude,
    chips,
    result,
    counts,
    tagSuggestions,
  } = loaderData;
  const [params] = useSearchParams();
  const navigation = useNavigation();
  const submit = useSubmit();
  const isSearching = navigation.state !== "idle";
  const queryInputRef = useRef<HTMLInputElement | null>(null);
  const [tagDraft, setTagDraft] = useState(tag);

  useEffect(() => {
    setTagDraft(tag);
  }, [tag]);

  const actions = createHomeActions({
    params,
    submit,
    chips,
    favoriteOnly,
    queryRef: queryInputRef,
    setTagDraft,
  });

  return (
    <HomeScreen
      query={query}
      category={category}
      tag={tag}
      favoriteOnly={favoriteOnly}
      unreviewedScans={unreviewedScans}
      ingredientInclude={ingredientInclude}
      chips={chips}
      result={result}
      counts={counts}
      tagSuggestions={tagSuggestions}
      tagDraft={tagDraft}
      autocompletePrefix={params.get("ac") ?? ""}
      submitting={isSearching}
      queryRef={queryInputRef}
      onTagDraftChange={setTagDraft}
      {...actions}
    />
  );
}

export function isUnreviewedScanFilterEnabled(
  params: URLSearchParams,
): boolean {
  return params.get("unreviewed") === "1";
}

export function UnreviewedScanBadge({
  unreviewedScan,
}: {
  unreviewedScan: boolean;
}) {
  return unreviewedScan ? (
    <span className="home-unreviewed-badge">Unreviewed scan</span>
  ) : null;
}
