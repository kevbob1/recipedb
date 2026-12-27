/**
 * Control factories for the shared review editor (review-editor.tsx).
 *
 * The OCR session state machine and draft rebuilds live in review-flow.ts;
 * this module owns the small handler closures the editor's JSX needs (field
 * edits, tag entry, scaling controls, ingredient/step rows) so their bodies
 * run in plain node tests. Everything DOM-shaped enters through structural
 * event adapters — the editor passes its React state setters straight in, so
 * no logic stays inline in the route's JSX.
 */

import type {
  Category,
  DraftIngredient,
  DraftStep,
  RecipeDraft,
} from "./draft";
import { setQty } from "./draft";
import {
  applyOcrPreview,
  reparseDraft,
  runReviewOcr,
  setPageText,
  type OcrSession,
  type ReviewFlowEvent,
} from "./review-flow";

/** Structural view of an input/change event the editors read. */
export interface ValueChangeEvent {
  target: { value: string };
}

/** Structural view of a checkbox change event. */
export interface CheckedChangeEvent {
  target: { checked: boolean };
}

/** Structural view of the tag box keydown. */
export interface TagKeyEvent {
  key: string;
  preventDefault(): void;
}

type SetDraft = (draft: RecipeDraft) => void;
type Dispatch = (event: ReviewFlowEvent) => void;

// ---------------------------------------------------------------------------
// Top-level draft fields
// ---------------------------------------------------------------------------

/** Title edits re-derive the confidence badge from the trimmed value. */
export function titleChangeHandler(draft: RecipeDraft, setDraft: SetDraft) {
  return (event: ValueChangeEvent) =>
    setDraft({
      ...draft,
      title: event.target.value,
      titleConfidence: event.target.value.trim() ? "ok" : "bad",
    });
}

/** Picking a category is always a confident choice. */
export function categoryChangeHandler(draft: RecipeDraft, setDraft: SetDraft) {
  return (event: ValueChangeEvent) =>
    setDraft({
      ...draft,
      category: event.target.value as Category,
      categoryConfidence: "ok",
    });
}

/** Yield edits re-derive the confidence badge from the trimmed value. */
export function yieldChangeHandler(draft: RecipeDraft, setDraft: SetDraft) {
  return (event: ValueChangeEvent) =>
    setDraft({
      ...draft,
      yield: event.target.value,
      yieldConfidence: event.target.value.trim() ? "ok" : "bad",
    });
}

export function tagsChangeHandler(draft: RecipeDraft, setDraft: SetDraft) {
  return (tags: string[]) => setDraft({ ...draft, tags });
}

export function ingredientsChangeHandler(
  draft: RecipeDraft,
  setDraft: SetDraft,
) {
  return (ingredients: RecipeDraft["ingredients"]) =>
    setDraft({ ...draft, ingredients });
}

export function stepsChangeHandler(draft: RecipeDraft, setDraft: SetDraft) {
  return (steps: RecipeDraft["steps"]) => setDraft({ ...draft, steps });
}

export function favoriteChangeHandler(draft: RecipeDraft, setDraft: SetDraft) {
  return (event: CheckedChangeEvent) =>
    setDraft({ ...draft, favorite: event.target.checked });
}

// ---------------------------------------------------------------------------
// OCR panel (#28)
// ---------------------------------------------------------------------------

/**
 * "Re-run OCR" button. Without a reOcr seam the panel is not rendered, but
 * the guard stays so the handler is safe to call in any state.
 */
export function ocrRunHandler(
  reOcr: (() => Promise<string>) | undefined,
  dispatch: Dispatch,
): () => Promise<void> | undefined {
  return () => {
    if (!reOcr) return undefined;
    return runReviewOcr(reOcr, dispatch);
  };
}

/**
 * Explicit approval: replace the editable fields with the fresh OCR parse.
 * Nothing here runs automatically — the preview is the staging area, and a
 * non-preview session (idle/running/failed) is a no-op.
 */
export function ocrApplyHandler(
  draft: RecipeDraft,
  ocr: OcrSession,
  setDraft: SetDraft,
  dispatch: Dispatch,
) {
  return () => {
    if (ocr.status !== "preview") return;
    // The import seam owns the parse stamping (sourceType/category guess);
    // the retained capture is the recipe's, not the fresh text's.
    setDraft(applyOcrPreview(draft, ocr.text));
    dispatch({ type: "ocr-applied" });
  };
}

/** "Keep my edits": drop the preview without touching the draft. */
export function ocrDiscardHandler(dispatch: Dispatch) {
  return () => dispatch({ type: "ocr-discarded" });
}

// ---------------------------------------------------------------------------
// Scanned pages (ADR-0004)
// ---------------------------------------------------------------------------

/** Explicit rebuild of the structured fields from the (edited) page texts. */
export function reparseFieldsHandler(draft: RecipeDraft, setDraft: SetDraft) {
  return () => setDraft(reparseDraft(draft));
}

/** One page's text edited in review; provenance follows the pages. */
export function pageTextChangeHandler(
  draft: RecipeDraft,
  pageNo: number,
  setDraft: SetDraft,
) {
  return (event: ValueChangeEvent) =>
    setDraft(setPageText(draft, pageNo, event.target.value));
}

// ---------------------------------------------------------------------------
// Ingredient quantity edits (#15)
// ---------------------------------------------------------------------------

/**
 * Hand-editing qty or unit rebuilds the line from its text. `setQty` takes the
 * whole (qty, unit) pair and re-derives the numeric view, so numbers derived
 * from text the person has since replaced can never linger: what "a manual qty
 * edit resets the derived fields" means in the decision on #15.
 */
export function applyQtyEdit(
  ing: DraftIngredient,
  qty: string,
  unit: string | null = ing.unit,
): DraftIngredient {
  return setQty(ing, qty, unit);
}

// ---------------------------------------------------------------------------
// Tag entry
// ---------------------------------------------------------------------------

/** Remove the tag pill at `index`. */
export function tagRemoveHandler(
  tags: string[],
  index: number,
  onChange: (tags: string[]) => void,
) {
  return () => onChange(tags.filter((_, j) => j !== index));
}

/** Forward an input's live value to a text setter. */
export function textValueHandler(setText: (value: string) => void) {
  return (event: ValueChangeEvent) => setText(event.target.value);
}

/**
 * Enter or comma commits the pending tag: trimmed, lower-cased, deduped
 * against the current pills, and the box always clears on a commit.
 */
export function tagKeydownHandler(options: {
  tags: string[];
  text: string;
  setText: (value: string) => void;
  onChange: (tags: string[]) => void;
}) {
  const { tags, text, setText, onChange } = options;
  return (event: TagKeyEvent) => {
    if ((event.key === "Enter" || event.key === ",") && text.trim()) {
      event.preventDefault();
      const tag = text.trim().toLowerCase();
      if (!tags.includes(tag)) onChange([...tags, tag]);
      setText("");
    }
  };
}

// ---------------------------------------------------------------------------
// Scaled view (display only, ADR-0003 §A)
// ---------------------------------------------------------------------------

/**
 * Custom multiplier box: the text is always kept, but only a finite positive
 * number becomes the active factor.
 */
export function customMultiplierHandler(
  setCustom: (value: string) => void,
  setFactor: (factor: number) => void,
) {
  return (event: ValueChangeEvent) => {
    const value = event.target.value;
    setCustom(value);
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) setFactor(parsed);
  };
}

/** US ⇄ metric is a render-time choice only: it never touches saved data. */
export function systemSelectHandler(
  setSystem: (system: "us" | "metric") => void,
) {
  return (option: "us" | "metric") => () => setSystem(option);
}

/** A preset click both activates the factor and clears the custom box. */
export function presetMultiplierHandler(
  factor: number,
  setFactor: (factor: number) => void,
  setCustom: (value: string) => void,
) {
  return () => {
    setFactor(factor);
    setCustom("");
  };
}

// ---------------------------------------------------------------------------
// Ingredient and step rows
// ---------------------------------------------------------------------------

/** Replace one row in a copy of the list (the review editor's update seam). */
export function updateIngredientAt(
  ingredients: RecipeDraft["ingredients"],
  index: number,
  next: DraftIngredient,
): RecipeDraft["ingredients"] {
  const out = ingredients.slice();
  out[index] = next;
  return out;
}

/** Replace one step's text in a copy of the list, keeping its position. */
export function updateStepTextAt(
  steps: RecipeDraft["steps"],
  index: number,
  text: string,
): RecipeDraft["steps"] {
  const out = steps.slice();
  out[index] = { ...out[index]!, text };
  return out;
}

/**
 * Per-row ingredient controls: text, qty (rebuilt through the qty seam), unit
 * (empty means null), item, note (empty means null), and row removal.
 */
export function ingredientRowHandlers(options: {
  ingredients: RecipeDraft["ingredients"];
  index: number;
  ing: DraftIngredient;
  onChange: (ingredients: RecipeDraft["ingredients"]) => void;
}) {
  const { ingredients, index, ing, onChange } = options;
  const commit = (next: DraftIngredient) =>
    onChange(updateIngredientAt(ingredients, index, next));
  return {
    onTextChange: (event: ValueChangeEvent) =>
      commit({ ...ing, text: event.target.value }),
    onQtyChange: (event: ValueChangeEvent) =>
      commit(applyQtyEdit(ing, event.target.value)),
    onUnitChange: (event: ValueChangeEvent) =>
      commit(applyQtyEdit(ing, ing.qty, event.target.value || null)),
    onItemChange: (event: ValueChangeEvent) =>
      commit({ ...ing, item: event.target.value }),
    onNoteChange: (event: ValueChangeEvent) =>
      commit({ ...ing, note: event.target.value || null }),
    onRemove: () => onChange(ingredients.filter((_, j) => j !== index)),
  };
}

/** Blank row appended by "+ Add ingredient" (confidence starts bad). */
export function addIngredientHandler(
  ingredients: RecipeDraft["ingredients"],
  onChange: (ingredients: RecipeDraft["ingredients"]) => void,
) {
  return () =>
    onChange([
      ...ingredients,
      {
        text: "",
        qty: "",
        unit: null,
        item: "",
        note: null,
        confidence: "bad",
      },
    ]);
}

/** Per-row step controls: text edit (position kept) and renumbering removal. */
export function stepRowHandlers(options: {
  steps: RecipeDraft["steps"];
  index: number;
  onChange: (steps: RecipeDraft["steps"]) => void;
}) {
  const { steps, index, onChange } = options;
  return {
    onTextChange: (event: ValueChangeEvent) =>
      onChange(updateStepTextAt(steps, index, event.target.value)),
    onRemove: () =>
      onChange(
        steps
          .filter((_, j) => j !== index)
          .map((step: DraftStep, j: number) => ({ ...step, position: j + 1 })),
      ),
  };
}

/** Blank step appended by "+ Add step", positioned at the end. */
export function addStepHandler(
  steps: RecipeDraft["steps"],
  onChange: (steps: RecipeDraft["steps"]) => void,
) {
  return () => onChange([...steps, { position: steps.length + 1, text: "" }]);
}
