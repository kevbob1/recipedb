/**
 * /recipes/:id/review — the shared, editable review screen.
 *
 * Both URL and photo imports land here after saving (the /add stepper
 * redirects to this route on success). The same screen is also the place
 * to keep editing an existing draft.
 *
 * The editor itself is the same `ReviewEditor` component used by /add, so
 * URL, photo, and manual entries all share one review surface.
 */
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { Route } from "./+types/recipes.$id.review";
import { ReviewEditor } from "./review-editor";
import { ScanRail } from "./scan-rail";
import {
  CATEGORIES,
  type Category,
  type RecipeDraft,
  countNeedEyes,
} from "../lib/draft";
import { loadRecipeForRoute } from "../lib/recipe-read.server";
import { createReviewSavePayload, reviewSaveHandler } from "../lib/review-flow";
import { createReviewDeleteHandler } from "../lib/review-delete";
import { useSaveDraft } from "../lib/use-save-draft";
import { requireAuth } from "../lib/auth.server";
import {
  colors,
  dangerBtn,
  fonts,
  ghostBtn,
  layout,
  pageStyle,
  primaryBtn,
} from "../lib/theme";

export function meta({ data }: Route.MetaArgs) {
  if (!data) return [{ title: "Review — recipedb" }];
  return [{ title: `Review: ${data.draft.title || "untitled"} — recipedb` }];
}

export async function loader({ params, request }: Route.LoaderArgs) {
  requireAuth(request);
  const result = loadRecipeForRoute(params.id);
  if (!result.ok) {
    throw new Response(result.message, { status: result.status });
  }
  return { draft: result.draft, recipeId: result.recipeId };
}

export default function ReviewRoute({ loaderData }: Route.ComponentProps) {
  const initial = loaderData.draft;
  const [draft, setDraft] = useState<RecipeDraft>(initial);
  const [buildSavePayload] = useState(() => createReviewSavePayload(initial));
  const [params] = useSearchParams();
  const [saved, setSaved] = useState(params.get("saved") === "1");
  const [mobileView, setMobileView] = useState<"edit" | "pages">("edit");
  // The save seam owns the endpoint, the busy flag, and the error message.
  const {
    save: saveDraft,
    remove: removeDraft,
    saving,
    error,
  } = useSaveDraft({ recipeId: loaderData.recipeId });

  const need = countNeedEyes(draft);
  const pages = draft.pages;
  const hasPageImages = pages?.some((page) => Boolean(page.imageFilename)) ?? false;

  // Explicit re-run against the retained capture (#28). The endpoint returns
  // fresh text only; ReviewEditor stages it until the person approves.
  const reOcr =
    initial.imageFilename && initial.sourceType === "scan"
      ? async (): Promise<string> => {
        const res = await fetch("/api/re-ocr", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: loaderData.recipeId }),
        });
        const json = (await res.json().catch(() => null)) as
          | { text?: string; error?: string; message?: string }
          | null;
        if (!res.ok || !json || typeof json.text !== "string") {
          throw new Error(json?.message ?? json?.error ?? "Couldn't re-run OCR.");
        }
        return json.text;
      }
      : undefined;

  const save = reviewSaveHandler(
    buildSavePayload,
    saveDraft,
    draft,
    setSaved,
  );

  const remove = createReviewDeleteHandler(
    removeDraft,
  );

  return (
    <main style={{ ...pageStyle, maxWidth: layout.wide, padding: "28px 20px 8rem" }}>
      <style>{`.re-layout { display: grid; gap: 28px; }
.re-editor-pane, .re-rail-pane { min-width: 0; }
.re-mobile-tabs { display: none; }
.re-page-header { margin-bottom: 24px; }
.re-back-link { color: ${colors.accentDark}; font-size: 13px; font-weight: 650; text-decoration: none; }
.re-page-header h1 { margin: 8px 0 6px; color: ${colors.ink}; font: 700 2.2rem/1.1 ${fonts.display}; letter-spacing: -0.035em; }
.re-meta, .re-source { color: ${colors.muted}; font-size: 13px; }
.re-source { margin: 5px 0 0; }
.re-source a { color: ${colors.accentDark}; }
.re-saved { color: ${colors.readyInk}; background: ${colors.readyBg}; border: 1px solid #b9d9be; border-radius: 10px; padding: 10px 12px; font-size: 13px; }
.re-action-bar { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 24px; position: sticky; bottom: 0; z-index: 4; background: ${colors.bg}; padding: 14px 0; border-top: 1px solid ${colors.line}; }
.re-action-link { text-decoration: none; display: inline-flex; }
@media (min-width: 1120px) {
  .re-layout { grid-template-columns: minmax(0, 1fr) 360px; align-items: start; }
  .re-rail { position: sticky; top: 12px; max-height: calc(100dvh - 24px); overflow-y: auto; }
  .re-mobile-tabs { display: none; }
}
@media (max-width: 1119px) {
  .re-mobile-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 0 0 20px; }
  .re-mobile-tab { min-height: 44px; border: 1px solid ${colors.lineStrong}; border-radius: 999px; background: ${colors.surface}; color: ${colors.muted}; font: 600 14px ${fonts.body}; }
  .re-mobile-tab[aria-pressed="true"] { border-color: ${colors.accent}; background: ${colors.accentSoft}; color: ${colors.accentDark}; }
  .re-editor-pane[data-mobile-hidden="true"], .re-rail-pane[data-mobile-hidden="true"] { display: none; }
}
@media (max-width: 720px) {
  .re-action-bar { bottom: 68px; flex-wrap: nowrap; overflow-x: auto; }
}
@media (min-width: 1120px) { .re-editor-pane, .re-rail-pane { display: block !important; } }
`}</style>
      <header className="re-page-header">
        <Link className="re-back-link" to={`/recipes/${loaderData.recipeId}`}>← Back to recipe</Link>
        <h1>Review draft #{loaderData.recipeId}</h1>
        <div className="re-meta">
          <strong>Draft</strong> · {need.total} fields · {need.need} need eyes
        </div>
        <p className="re-source">
          Source: {draft.sourceType}
          {draft.sourceUrl ? <> · <a href={draft.sourceUrl} target="_blank" rel="noreferrer">{draft.sourceUrl}</a></> : null}
        </p>
      </header>
      {hasPageImages ? (
        <div className="re-mobile-tabs" role="tablist" aria-label="Review panes">
          <button className="re-mobile-tab" type="button" role="tab" aria-selected={mobileView === "edit"} aria-pressed={mobileView === "edit"} aria-controls="review-editor-pane" onClick={setMobileView.bind(null, "edit")}>Edit</button>
          <button className="re-mobile-tab" type="button" role="tab" aria-selected={mobileView === "pages"} aria-pressed={mobileView === "pages"} aria-controls="review-pages-pane" onClick={setMobileView.bind(null, "pages")}>Scanned pages</button>
        </div>
      ) : null}
      <div className="re-layout">
        <div id="review-editor-pane" className="re-editor-pane" data-mobile-hidden={hasPageImages && mobileView === "pages" ? "true" : undefined}>
          {saved ? (
            <p
              role="status"
              className="re-saved"
            >
              Saved — your changes are now the stored recipe.
            </p>
          ) : null}
          <ReviewEditor draft={draft} setDraft={setDraft} reOcr={reOcr} />
          {error ? <p style={{ color: colors.danger, fontSize: 13 }}>{error}</p> : null}
          <div className="re-action-bar">
            <Link className="re-action-link" to="/add" style={ghostBtn}>+ Add another</Link>
            <Link
              className="re-action-link"
              to={`/recipes/${loaderData.recipeId}/cook`}
              style={ghostBtn}
            >
              Cook this →
            </Link>
            <button type="button" onClick={remove} style={dangerBtn} disabled={saving}>
              Delete recipe
            </button>
            <button type="button" onClick={save} style={{ ...primaryBtn, marginLeft: "auto" }} disabled={saving || !draft.title.trim()}>
              {saving ? "Saving…" : "Save draft"}
            </button>
          </div>
        </div>
        {pages && hasPageImages ? (
          <div id="review-pages-pane" className="re-rail-pane" data-mobile-hidden={mobileView === "edit" ? "true" : undefined}>
            <ScanRail pages={pages} />
          </div>
        ) : null}
      </div>
    </main>
  );
}
