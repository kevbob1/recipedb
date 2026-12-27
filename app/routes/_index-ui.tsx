import {
  useEffect,
  useState,
} from "react";
import { Form, Link } from "react-router";
import { CATEGORIES, type Category } from "../lib/categories";
import { summarizeMissing } from "../lib/cook-now";
import type {
  CategoryCount,
  SearchHit,
  SearchResult,
} from "../lib/search.server";
import {
  colors,
  fonts,
  layout,
  pageStyle,
  radii,
} from "../lib/theme";

type HomeScreenProps = {
  query: string;
  category: string;
  tag: string;
  favoriteOnly: boolean;
  unreviewedScans: boolean;
  ingredientInclude: string;
  chips: string[];
  result: SearchResult;
  counts: CategoryCount[];
  tagSuggestions: string[];
  tagDraft: string;
  autocompletePrefix: string;
  submitting: boolean;
  queryRef: React.MutableRefObject<HTMLInputElement | null>;
  onTagDraftChange: (value: string) => void;
  onQuery: (query: string) => void;
  onClearQuery: () => void;
  onFilterChange: (form: HTMLFormElement) => void;
  onToggleFavorite: () => void;
  onPickCategory: (category: Category | "") => void;
  onPickTag: (tag: string) => void;
  onClearFilters: () => void;
  onAddChip: (term: string) => void;
  onRemoveChip: (term: string) => void;
};

export function activeSecondaryFilterCount(filters: {
  category: string;
  tag: string;
  ingredientInclude: string;
  unreviewedScans: boolean;
}): number {
  return [
    filters.category.trim().length > 0,
    filters.tag.trim().length > 0,
    filters.ingredientInclude.trim().length > 0,
    filters.unreviewedScans,
  ].filter(Boolean).length;
}

export function bindSearchSubmit(
  onSubmit: (query: string) => void,
  value: string,
): (event: { preventDefault: () => void }) => void {
  return (event) => {
    event.preventDefault();
    onSubmit(value);
  };
}

export function bindInputChange(
  setValue: (value: string) => void,
): (event: { target: { value: string } }) => void {
  return (event) => setValue(event.target.value);
}

export function bindSearchClear(
  setValue: (value: string) => void,
  onClear: () => void,
): () => void {
  return () => {
    setValue("");
    onClear();
  };
}

export function bindFormChange(
  onChange: (form: HTMLFormElement) => void,
): (event: { currentTarget: HTMLFormElement }) => void {
  return (event) => onChange(event.currentTarget);
}

export function bindCookChipAdd(
  draft: string,
  onAdd: (term: string) => void,
  setDraft: (value: string) => void,
): () => void {
  return () => {
    const term = draft.trim();
    if (!term) return;
    onAdd(term);
    setDraft("");
  };
}

export function bindCookChipKeyDown(
  addChip: () => void,
): (event: { key: string; preventDefault: () => void }) => void {
  return (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      addChip();
    }
  };
}

export function scheduleDebouncedSubmit(
  value: string,
  defaultValue: string,
  onSubmit: (query: string) => void,
): (() => void) | undefined {
  if (value === defaultValue) return undefined;
  const timer = setTimeout(() => onSubmit(value), 250);
  return () => clearTimeout(timer);
}

export function HomeScreen(props: HomeScreenProps) {
  const isBrowse = props.result.mode === "browse";
  const activeFilterCount = activeSecondaryFilterCount(props);
  const countText = isBrowse
    ? `${props.result.total} recipe${props.result.total === 1 ? "" : "s"}`
    : `${props.result.total} match${props.result.total === 1 ? "" : "es"} for “${props.query}”`;

  return (
    <>
      <style>{`
        .home-page {
          max-width: ${layout.page}px;
        }
        .home-heading {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 20px;
          margin: 4px 0 18px;
        }
        .home-title {
          margin: 0;
          color: ${colors.ink};
          font: 500 clamp(32px, 5vw, 42px)/1.08 ${fonts.display};
          letter-spacing: -0.035em;
        }
        .home-count {
          margin: 8px 0 0;
          color: ${colors.muted};
          font-size: 14px;
        }
        .home-add-link {
          flex-shrink: 0;
          color: ${colors.accent};
          font-size: 14px;
          font-weight: 600;
          text-decoration: none;
        }
        .home-add-link:hover { color: ${colors.accentDark}; }
        .home-search-sticky {
          position: sticky;
          top: 64px;
          z-index: 15;
          padding: 8px 0 10px;
          background: ${colors.bg};
        }
        .home-search-row {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          align-items: start;
          gap: 10px;
        }
        .home-search-form {
          display: flex;
          gap: 8px;
          min-width: 0;
        }
        .home-search-input {
          min-height: 50px;
          padding: 12px 18px;
          border: 1px solid ${colors.lineStrong};
          border-radius: ${radii.pill}px;
          background: ${colors.surface};
          color: ${colors.ink};
          font: 16px ${fonts.body};
        }
        .home-search-input:focus, .home-filter-control:focus {
          outline: 3px solid rgba(176, 74, 47, 0.2);
          border-color: ${colors.accent};
        }
        .home-clear-search {
          width: 46px;
          min-height: 46px;
          flex-shrink: 0;
          border: 1px solid ${colors.line};
          border-radius: ${radii.pill}px;
          background: ${colors.surface};
          color: ${colors.muted};
          font-size: 22px;
          cursor: pointer;
        }
        .home-filter-details {
          position: relative;
          width: min(440px, 42vw);
        }
        .home-filter-summary, .home-quick-chip {
          display: inline-flex;
          min-height: 46px;
          align-items: center;
          justify-content: center;
          gap: 7px;
          padding: 0 16px;
          border: 1px solid ${colors.lineStrong};
          border-radius: ${radii.pill}px;
          background: ${colors.surface};
          color: ${colors.ink};
          font: 550 14px ${fonts.body};
          white-space: nowrap;
          cursor: pointer;
          list-style: none;
          text-decoration: none;
        }
        .home-filter-summary { margin-left: auto; }
        .home-filter-summary::-webkit-details-marker,
        .home-cook-summary::-webkit-details-marker { display: none; }
        .home-filter-summary:hover, .home-quick-chip:hover {
          border-color: ${colors.accent};
          color: ${colors.accentDark};
        }
        .home-active-count {
          display: inline-grid;
          width: 21px;
          height: 21px;
          place-items: center;
          border-radius: ${radii.pill}px;
          background: ${colors.accentSoft};
          color: ${colors.accentDark};
          font-size: 12px;
          font-weight: 700;
        }
        .home-filter-panel {
          position: static;
          width: 100%;
          margin-top: 8px;
          padding: 20px;
          border: 1px solid ${colors.line};
          border-radius: ${radii.large}px;
          background: ${colors.surface};
          box-shadow: 0 18px 48px rgba(31, 29, 26, 0.15);
        }
        .home-filter-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 14px;
        }
        .home-filter-field {
          display: grid;
          position: relative;
          gap: 6px;
          color: ${colors.muted};
          font-size: 12px;
          font-weight: 650;
          letter-spacing: 0.035em;
          text-transform: uppercase;
        }
        .home-filter-control {
          min-height: 42px;
          width: 100%;
          padding: 8px 11px;
          border: 1px solid ${colors.lineStrong};
          border-radius: ${radii.small}px;
          background: ${colors.surface};
          color: ${colors.ink};
          font: 15px ${fonts.body};
          letter-spacing: normal;
          text-transform: none;
        }
        .home-filter-checkbox {
          display: flex;
          grid-column: 1 / -1;
          align-items: center;
          gap: 10px;
          min-height: 38px;
          color: ${colors.ink};
          font-size: 14px;
        }
        .home-filter-checkbox input {
          width: 18px;
          height: 18px;
          accent-color: ${colors.accent};
        }
        .home-filter-actions {
          display: flex;
          justify-content: flex-end;
          margin-top: 14px;
          padding-top: 12px;
          border-top: 1px solid ${colors.line};
        }
        .home-text-action {
          border: 0;
          background: transparent;
          color: ${colors.accent};
          font: 600 14px ${fonts.body};
          cursor: pointer;
        }
        .home-suggestions {
          position: absolute;
          top: calc(100% + 2px);
          right: 0;
          left: 0;
          z-index: 3;
          max-height: 200px;
          overflow: auto;
          margin: 0;
          padding: 4px;
          border: 1px solid ${colors.line};
          border-radius: ${radii.small}px;
          background: ${colors.surface};
          box-shadow: 0 8px 18px rgba(31, 29, 26, 0.12);
          list-style: none;
        }
        .home-suggestion {
          width: 100%;
          padding: 8px 10px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: ${colors.ink};
          font: 14px ${fonts.body};
          text-align: left;
          cursor: pointer;
        }
        .home-suggestion:hover { background: ${colors.surfaceMuted}; }
        .home-quick-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          margin: 4px 0 18px;
        }
        .home-quick-chip { min-height: 36px; padding: 0 14px; }
        .home-quick-chip-active {
          border-color: ${colors.accent};
          background: ${colors.accentSoft};
          color: ${colors.accentDark};
        }
        .home-cook-details { position: relative; }
        .home-cook-summary {
          display: inline-flex;
          min-height: 36px;
          align-items: center;
          gap: 7px;
          padding: 0 14px;
          border: 1px solid ${colors.lineStrong};
          border-radius: ${radii.pill}px;
          background: ${colors.surface};
          color: ${colors.ink};
          font: 550 14px ${fonts.body};
          cursor: pointer;
          list-style: none;
        }
        .home-cook-summary-active {
          border-color: ${colors.accent};
          background: ${colors.accentSoft};
          color: ${colors.accentDark};
        }
        .home-cook-panel {
          position: absolute;
          top: calc(100% + 8px);
          left: 0;
          z-index: 10;
          display: grid;
          width: min(460px, calc(100vw - 32px));
          gap: 9px;
          padding: 16px;
          border: 1px solid ${colors.line};
          border-radius: ${radii.medium}px;
          background: ${colors.surface};
          box-shadow: 0 12px 32px rgba(31, 29, 26, 0.12);
        }
        .home-cook-label {
          color: ${colors.muted};
          font-size: 12px;
          font-weight: 650;
          letter-spacing: 0.04em;
          text-transform: uppercase;
        }
        .home-chip-entry { display: flex; gap: 8px; }
        .home-chip-input {
          flex: 1;
          min-width: 0;
          min-height: 40px;
          padding: 8px 10px;
          border: 1px solid ${colors.lineStrong};
          border-radius: ${radii.small}px;
          background: ${colors.surface};
          color: ${colors.ink};
          font: 15px ${fonts.body};
        }
        .home-chip-add {
          display: inline-flex;
          min-height: 40px;
          align-items: center;
          justify-content: center;
          padding: 0 16px;
          border: 1px solid ${colors.accent};
          border-radius: ${radii.pill}px;
          background: ${colors.accentSoft};
          color: ${colors.accentDark};
          font: 600 14px ${fonts.body};
          cursor: pointer;
        }
        .home-chip-list {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          margin: 0;
          padding: 0;
          list-style: none;
        }
        .home-chip {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 4px 7px 4px 10px;
          border: 1px solid ${colors.accent};
          border-radius: ${radii.pill}px;
          background: ${colors.accentSoft};
          color: ${colors.accentDark};
          font-size: 13px;
          text-transform: lowercase;
        }
        .home-chip-remove {
          padding: 0 3px;
          border: 0;
          background: transparent;
          color: ${colors.accentDark};
          font: 16px ${fonts.body};
          cursor: pointer;
        }
        .home-chip-hint {
          margin: 0;
          color: ${colors.muted};
          font-size: 12px;
          line-height: 1.45;
        }
        .home-categories {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
          gap: 4px 12px;
          margin: 0 0 16px;
          padding: 0 0 12px;
          border-bottom: 1px solid ${colors.line};
        }
        .home-category {
          display: flex;
          min-height: 44px;
          align-items: center;
          gap: 9px;
          padding: 5px 7px;
          border: 0;
          border-radius: ${radii.small}px;
          background: transparent;
          color: ${colors.muted};
          font: 14px ${fonts.body};
          text-align: left;
          text-transform: capitalize;
          cursor: pointer;
        }
        .home-category:hover { background: ${colors.surfaceMuted}; color: ${colors.ink}; }
        .home-category-active { color: ${colors.accentDark}; font-weight: 650; }
        .home-category-icon {
          display: inline-grid;
          width: 25px;
          height: 25px;
          place-items: center;
          color: ${colors.accent};
          font-size: 17px;
        }
        .home-category-count { margin-left: auto; color: ${colors.faint}; font-size: 12px; }
        .home-recipe-list {
          margin: 0;
          padding: 0;
          list-style: none;
        }
        .home-recipe-item { border-bottom: 1px solid ${colors.line}; }
        .home-recipe-link {
          display: flex;
          min-height: 78px;
          align-items: center;
          gap: 14px;
          padding: 13px 8px;
          color: ${colors.ink};
          text-decoration: none;
          transition: background-color 120ms ease, padding 120ms ease;
        }
        .home-recipe-link:hover, .home-recipe-link:focus-visible {
          padding-right: 12px;
          padding-left: 12px;
          background: ${colors.surfaceMuted};
        }
        .home-recipe-main { display: grid; flex: 1; min-width: 0; gap: 3px; }
        .home-recipe-title {
          overflow: hidden;
          color: ${colors.ink};
          font: 500 21px/1.2 ${fonts.display};
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .home-recipe-meta { color: ${colors.muted}; font-size: 12px; text-transform: lowercase; }
        .home-recipe-missing {
          overflow: hidden;
          color: ${colors.faint};
          font-size: 12px;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .home-missing-badge, .home-unreviewed-badge {
          flex-shrink: 0;
          padding: 4px 9px;
          border-radius: ${radii.pill}px;
          background: ${colors.accentSoft};
          color: ${colors.accentDark};
          font-size: 12px;
          font-weight: 650;
          white-space: nowrap;
        }
        .home-missing-ready { background: ${colors.readyBg}; color: ${colors.readyInk}; }
        .home-unreviewed-badge { align-self: start; background: ${colors.warnBg}; color: ${colors.warnInk}; }
        .home-recipe-chevron { color: ${colors.lineStrong}; font-size: 24px; }
        .home-empty {
          padding: 24px 4px;
          color: ${colors.muted};
          line-height: 1.5;
        }
        .home-empty p { margin: 0 0 10px; }
        .home-empty-link { color: ${colors.accent}; font-weight: 600; }
        .home-updating { margin: 10px 0 0; color: ${colors.muted}; font-size: 12px; }
        @media (max-width: 720px) {
          .home-heading { align-items: flex-start; margin-top: 0; }
          .home-title { font-size: 34px; }
          .home-heading-copy { min-width: 0; }
          .home-add-link { padding-top: 10px; }
          .home-search-sticky { top: 56px; padding-top: 6px; }
          .home-search-row { gap: 7px; }
          .home-search-input { min-height: 46px; }
          .home-filter-summary { min-height: 46px; padding: 0 12px; }
          .home-filter-details { width: auto; }
          .home-filter-panel {
            position: fixed;
            top: auto;
            right: 0;
            bottom: 0;
            left: 0;
            z-index: 40;
            width: 100%;
            max-height: min(78dvh, 680px);
            overflow-y: auto;
            padding: 24px 20px calc(24px + env(safe-area-inset-bottom));
            border: 1px solid ${colors.line};
            border-bottom: 0;
            border-radius: 20px 20px 0 0;
            box-shadow: 0 -12px 38px rgba(31, 29, 26, 0.2);
          }
          .home-filter-grid { grid-template-columns: 1fr; gap: 12px; }
          .home-filter-checkbox { grid-column: auto; }
          .home-categories { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 6px; }
          .home-recipe-link { gap: 9px; padding-right: 2px; padding-left: 2px; }
          .home-recipe-title { font-size: 20px; }
          .home-missing-badge { padding: 4px 7px; font-size: 11px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .home-recipe-link { transition: none; }
        }
      `}</style>
      <main className="home-page" style={pageStyle}>
        <header className="home-heading">
          <div className="home-heading-copy">
            <h1 className="home-title">
              {isBrowse ? "Your recipes" : "Search results"}
            </h1>
            <p className="home-count">
              {countText}
              {props.chips.length > 0
                ? " · ranked by fewest missing ingredients"
                : ""}
            </p>
          </div>
          <Link className="home-add-link" to="/add">+ Add a recipe</Link>
        </header>

        <div className="home-search-sticky">
          <div className="home-search-row">
            <SearchInput
              queryRef={props.queryRef}
              defaultValue={props.query}
              submitting={props.submitting}
              onSubmit={props.onQuery}
              onClear={props.onClearQuery}
            />
            <FiltersDisclosure
              {...props}
              activeFilterCount={activeFilterCount}
              onChange={props.onFilterChange}
            />
          </div>
        </div>

        <div className="home-quick-row">
          <button
            type="button"
            className={props.favoriteOnly
              ? "home-quick-chip home-quick-chip-active"
              : "home-quick-chip"}
            aria-pressed={props.favoriteOnly}
            onClick={props.onToggleFavorite}
          >
            <span aria-hidden="true">★</span> Favorites
          </button>
          <CookNowDisclosure
            chips={props.chips}
            onAdd={props.onAddChip}
            onRemove={props.onRemoveChip}
          />
        </div>

        <CategoryTiles
          counts={props.counts}
          activeCategory={props.category as Category | ""}
          onPick={props.onPickCategory}
        />

        <section aria-label="Recipes">
          {props.result.hits.length === 0 ? (
            <EmptyState
              isSearch={!isBrowse}
              hasFilters={
                Boolean(
                  props.category || props.tag || props.favoriteOnly ||
                    props.unreviewedScans || props.ingredientInclude,
                ) || props.chips.length > 0
              }
            />
          ) : (
            <ul className="home-recipe-list">
              {props.result.hits.map((hit) => (
                <EditorialRecipeRow key={hit.id} hit={hit} />
              ))}
            </ul>
          )}
        </section>
        {props.submitting ? <p className="home-updating">Updating…</p> : null}
      </main>
    </>
  );
}

function SearchInput(props: {
  queryRef: React.MutableRefObject<HTMLInputElement | null>;
  defaultValue: string;
  submitting: boolean;
  onSubmit: (query: string) => void;
  onClear: () => void;
}) {
  const [value, setValue] = useState(props.defaultValue);
  useEffect(() => setValue(props.defaultValue), [props.defaultValue]);
  useEffect(
    () => scheduleDebouncedSubmit(value, props.defaultValue, props.onSubmit),
    [value, props.defaultValue, props.onSubmit],
  );

  return (
    <form
      className="home-search-form"
      role="search"
      onSubmit={bindSearchSubmit(props.onSubmit, value)}
    >
      <input
        ref={props.queryRef}
        className="home-search-input"
        type="search"
        name="q"
        value={value}
        onChange={bindInputChange(setValue)}
        placeholder="Search recipes, ingredients, tags…"
        autoComplete="off"
        enterKeyHint="search"
        inputMode="search"
        aria-label="Search recipes"
      />
      {value ? (
        <button
          type="button"
          className="home-clear-search"
          onClick={bindSearchClear(setValue, props.onClear)}
          aria-label="Clear search"
        >
          ×
        </button>
      ) : null}
      {props.submitting ? <span aria-hidden="true">…</span> : null}
    </form>
  );
}

function FiltersDisclosure(
  props: HomeScreenProps & {
    activeFilterCount: number;
    onChange: (form: HTMLFormElement) => void;
  },
) {
  return (
    <details
      className="home-filter-details"
      open={props.activeFilterCount > 0}
    >
      <summary className="home-filter-summary">
        Filters
        {props.activeFilterCount > 0 ? (
          <span className="home-active-count" aria-label={`${props.activeFilterCount} active filters`}>
            {props.activeFilterCount}
          </span>
        ) : null}
      </summary>
      <div className="home-filter-panel">
        <Form
          method="get"
          action="/"
          onChange={bindFormChange(props.onChange)}
        >
          {props.query ? <input type="hidden" name="q" value={props.query} /> : null}
          {props.chips.length > 0 ? (
            <input type="hidden" name="cook" value={props.chips.join(",")} />
          ) : null}
          {props.favoriteOnly ? <input type="hidden" name="fav" value="1" /> : null}
          {props.autocompletePrefix ? (
            <input type="hidden" name="ac" value={props.autocompletePrefix} />
          ) : null}
          <div className="home-filter-grid">
            <label className="home-filter-field">
              Category
              <select
                className="home-filter-control"
                name="cat"
                defaultValue={props.category}
              >
                <option value="">All categories</option>
                {CATEGORIES.map((entry) => (
                  <option key={entry} value={entry}>{entry}</option>
                ))}
              </select>
            </label>
            <label className="home-filter-field">
              Tag
              <input
                className="home-filter-control"
                type="text"
                name="tag"
                value={props.tagDraft}
                onChange={bindInputChange(props.onTagDraftChange)}
                placeholder="e.g. weekend"
                autoComplete="off"
              />
              {props.tagSuggestions.length > 0 ? (
                <ul className="home-suggestions">
                  {props.tagSuggestions.map((suggestion) => (
                    <li key={suggestion}>
                      <button
                        type="button"
                        className="home-suggestion"
                        onClick={props.onPickTag.bind(null, suggestion)}
                      >
                        {suggestion}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </label>
            <label className="home-filter-field">
              Ingredient
              <input
                className="home-filter-control"
                type="text"
                name="ing"
                defaultValue={props.ingredientInclude}
                placeholder="e.g. basil"
              />
            </label>
            <label className="home-filter-checkbox">
              <input
                type="checkbox"
                name="unreviewed"
                value="1"
                defaultChecked={props.unreviewedScans}
              />
              <span>Unreviewed scans only</span>
            </label>
          </div>
          <div className="home-filter-actions">
            <button type="button" className="home-text-action" onClick={props.onClearFilters}>
              Clear filters
            </button>
          </div>
        </Form>
      </div>
    </details>
  );
}

function CookNowDisclosure(props: {
  chips: string[];
  onAdd: (term: string) => void;
  onRemove: (term: string) => void;
}) {
  return (
    <details
      id="cook-now"
      className="home-cook-details"
      aria-label="What can I cook"
      open={props.chips.length > 0}
    >
      <summary className={props.chips.length > 0
        ? "home-cook-summary home-cook-summary-active"
        : "home-cook-summary"}
      >
        Cook now
        {props.chips.length > 0 ? <span className="home-active-count">{props.chips.length}</span> : null}
      </summary>
      <div className="home-cook-panel">
        <CookNowContents {...props} />
      </div>
    </details>
  );
}

function CookNowContents(props: {
  chips: string[];
  onAdd: (term: string) => void;
  onRemove: (term: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = bindCookChipAdd(draft, props.onAdd, setDraft);
  return (
    <>
      <span className="home-cook-label">What can I cook?</span>
      <div className="home-chip-entry">
        <input
          className="home-chip-input"
          type="text"
          value={draft}
          onChange={bindInputChange(setDraft)}
          onKeyDown={bindCookChipKeyDown(add)}
          placeholder="e.g. chicken, rice"
          autoComplete="off"
          enterKeyHint="done"
          aria-label="Add an ingredient you have"
        />
        <button type="button" className="home-chip-add" onClick={add}>Add</button>
      </div>
      {props.chips.length > 0 ? (
        <ul className="home-chip-list">
          {props.chips.map((chip) => (
            <li className="home-chip" key={chip}>
              <span>{chip}</span>
              <button
                type="button"
                className="home-chip-remove"
                onClick={props.onRemove.bind(null, chip)}
                aria-label={`Remove ${chip}`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="home-chip-hint">
          Add the ingredients you have — every recipe stays listed, sorted by fewest missing.
        </p>
      )}
    </>
  );
}

const CATEGORY_GLYPHS: Record<Category, string> = {
  "one-dish": "◉",
  soup: "◡",
  salad: "❋",
  bread: "▱",
  dessert: "◇",
  cookies: "◍",
  cake: "⌂",
  pie: "◔",
  other: "✳",
};

export function CategoryTiles(props: {
  counts: CategoryCount[];
  activeCategory: Category | "";
  onPick: (category: Category | "") => void;
}) {
  const total = props.counts.reduce((sum, item) => sum + item.count, 0);
  return (
    <nav className="home-categories" aria-label="Browse by category">
      <button
        type="button"
        className={props.activeCategory === ""
          ? "home-category home-category-active"
          : "home-category"}
        onClick={props.onPick.bind(null, "")}
        aria-pressed={props.activeCategory === ""}
      >
        <span className="home-category-icon" aria-hidden="true">⌕</span>
        <strong>All</strong>
        <span className="home-category-count">{total}</span>
      </button>
      {props.counts.map(({ category, count }) => (
        <button
          key={category}
          type="button"
          className={props.activeCategory === category
            ? "home-category home-category-active"
            : "home-category"}
          onClick={props.onPick.bind(null, category)}
          aria-pressed={props.activeCategory === category}
        >
          <span className="home-category-icon" aria-hidden="true">
            {CATEGORY_GLYPHS[category]}
          </span>
          <strong>{category}</strong>
          <span className="home-category-count">{count}</span>
        </button>
      ))}
    </nav>
  );
}

export function EditorialRecipeRow({ hit }: { hit: SearchHit }) {
  const ranked = typeof hit.missingCount === "number";
  const missingItems = hit.missingItems ?? [];
  const summary = summarizeMissing(missingItems, 3);
  const missingText = summary.more > 0
    ? `${summary.shown.join(", ")} +${summary.more} more`
    : summary.shown.join(", ");
  return (
    <li className="home-recipe-item">
      <Link
        to={`/recipes/${hit.id}`}
        className="home-recipe-link"
        aria-label={`${hit.title}, category ${hit.category}${
          hit.favorite ? ", favorite" : ""
        }${ranked ? `, missing ${hit.missingCount} ingredients` : ""}`}
      >
        <span className="home-recipe-main">
          <span className="home-recipe-title">
            {hit.favorite ? <span aria-hidden="true" style={{ color: colors.accent }}>★ </span> : null}
            {hit.title}
          </span>
          <span className="home-recipe-meta">{hit.category}</span>
          {hit.unreviewedScan ? (
            <span className="home-unreviewed-badge">Unreviewed scan</span>
          ) : null}
          {ranked ? (
            <span className="home-recipe-missing">
              {hit.missingCount === 0 ? "nothing missing" : missingText}
            </span>
          ) : null}
        </span>
        {ranked ? (
          <span className={hit.missingCount === 0
            ? "home-missing-badge home-missing-ready"
            : "home-missing-badge"}
          >
            missing {hit.missingCount}
          </span>
        ) : null}
        <span className="home-recipe-chevron" aria-hidden="true">›</span>
      </Link>
    </li>
  );
}

export function EmptyState(props: {
  isSearch: boolean;
  hasFilters: boolean;
}) {
  if (props.isSearch) {
    return (
      <p className="home-empty">
        No matches. Try a shorter word, or clear the filters.
      </p>
    );
  }
  if (props.hasFilters) {
    return (
      <p className="home-empty">
        Nothing here with those filters. Try clearing one.
      </p>
    );
  }
  return (
    <div className="home-empty">
      <p>No recipes yet.</p>
      <Link className="home-empty-link" to="/add">+ Add your first recipe</Link>
    </div>
  );
}
