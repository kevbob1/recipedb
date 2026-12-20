import type { RecipeDraft } from "./draft";
import { joinPageText } from "./scan/page-text";
import { createDraft } from "./import";

export type OcrSession =
  | { status: "idle" }
  | { status: "running" }
  | { status: "preview"; text: string }
  | { status: "failed"; message: string };

export interface ReviewSession {
  ocr: OcrSession;
}

export const initialReviewSession: ReviewSession = {
  ocr: { status: "idle" },
};

export type ReviewFlowEvent =
  | { type: "ocr-started" }
  | { type: "ocr-succeeded"; text: string }
  | { type: "ocr-failed"; message: string }
  | { type: "ocr-discarded" }
  | { type: "ocr-applied" };

export function reviewFlowReducer(
  session: ReviewSession,
  event: ReviewFlowEvent,
): ReviewSession {
  switch (event.type) {
    case "ocr-started":
      return { ...session, ocr: { status: "running" } };
    case "ocr-succeeded":
      return { ...session, ocr: { status: "preview", text: event.text } };
    case "ocr-failed":
      return { ...session, ocr: { status: "failed", message: event.message } };
    case "ocr-discarded":
    case "ocr-applied":
      return { ...session, ocr: { status: "idle" } };
  }
}

export async function runReviewOcr(
  reOcr: () => Promise<string>,
  dispatch: (event: ReviewFlowEvent) => void,
): Promise<void> {
  dispatch({ type: "ocr-started" });
  try {
    dispatch({ type: "ocr-succeeded", text: await reOcr() });
  } catch (error) {
    dispatch({
      type: "ocr-failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export function applyOcrPreview(
  draft: RecipeDraft,
  text: string,
): RecipeDraft {
  return createDraft({
    kind: "scan",
    text,
    imageFilename: draft.imageFilename ?? null,
  });
}

/**
 * One page's text edited in review. Provenance follows the pages: the
 * recipe's rawOcrText is the concatenated page text, so the raw drawer and
 * the per-page editor can never disagree.
 */
export function setPageText(
  draft: RecipeDraft,
  pageNo: number,
  text: string,
): RecipeDraft {
  const pages = (draft.pages ?? []).map((page) =>
    page.pageNo === pageNo ? { ...page, text } : page,
  );
  return { ...draft, pages, rawOcrText: joinPageText(pages) };
}

/**
 * Rebuild the structured fields from the (edited) page texts, exactly like a
 * fresh OCR parse. Pages and retained-capture provenance are kept. The
 * re-parse is EXPLICIT — page edits never silently rewrite the fields a
 * person may have hand-corrected already.
 */
export function reparseDraft(draft: RecipeDraft): RecipeDraft {
  const pages = draft.pages ?? [];
  const reparsed = createDraft({
    kind: "scan",
    text: joinPageText(pages),
    imageFilename: draft.imageFilename,
    pages,
  });
  return { ...reparsed, pages };
}

/**
 * Capture the load-time version once and pair it with each edited save draft.
 * The recognized snapshot is cloned both when captured and when emitted so a
 * caller cannot mutate the reference used for later saves.
 */
export function createReviewSavePayload(
  initial: RecipeDraft,
): (draft: RecipeDraft) => { draft: RecipeDraft; recognized: RecipeDraft } {
  const recognized = structuredClone(initial);
  return (draft) => ({
    draft,
    recognized: structuredClone(recognized),
  });
}

/** Bind the current edited draft and save seam to the review button. */
export function reviewSaveHandler(
  buildPayload: (
    draft: RecipeDraft,
  ) => { draft: RecipeDraft; recognized: RecipeDraft },
  save: (
    draft: RecipeDraft,
    photoFile: null,
    extras: { recognized: RecipeDraft },
  ) => Promise<unknown>,
  draft: RecipeDraft,
  onSaved: (saved: boolean) => void,
): () => Promise<void> {
  return async () => {
    try {
      const payload = buildPayload(draft);
      await save(payload.draft, null, { recognized: payload.recognized });
      onSaved(true);
    } catch {
      // The save seam owns the displayable error state.
    }
  };
}

/** Move one ingredient line within the staged draft. */
export function moveIngredientLine(
  draft: RecipeDraft,
  fromIndex: number,
  toIndex: number,
): RecipeDraft {
  const ingredients = moveItem(draft.ingredients, fromIndex, toIndex);
  return ingredients === draft.ingredients ? draft : { ...draft, ingredients };
}

/** Move one step within the staged draft and keep positions in visual order. */
export function moveStep(
  draft: RecipeDraft,
  fromIndex: number,
  toIndex: number,
): RecipeDraft {
  const steps = moveItem(draft.steps, fromIndex, toIndex);
  return steps === draft.steps
    ? draft
    : {
        ...draft,
        steps: steps.map((step, index) => ({ ...step, position: index + 1 })),
      };
}

/** Bind an ingredient-list reorder callback to the current draft. */
export function moveIngredientLineHandler(
  draft: RecipeDraft,
  setDraft: (draft: RecipeDraft) => void,
): (fromIndex: number, toIndex: number) => void {
  return (fromIndex, toIndex) =>
    setDraft(moveIngredientLine(draft, fromIndex, toIndex));
}

/** Bind a step-list reorder callback to the current draft. */
export function moveStepHandler(
  draft: RecipeDraft,
  setDraft: (draft: RecipeDraft) => void,
): (fromIndex: number, toIndex: number) => void {
  return (fromIndex, toIndex) => setDraft(moveStep(draft, fromIndex, toIndex));
}

function moveItem<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    // Nothing moves: hand back the same list so the caller keeps the draft
    // reference (and the row state that goes with it).
    return items as T[];
  }
  const moved = [...items];
  const [item] = moved.splice(fromIndex, 1);
  moved.splice(toIndex, 0, item!);
  return moved;
}

// ---------------------------------------------------------------------------
// Shared drag-reorder surface (review editor). Everything that decides
// strings or indexes is pure and lives here so it is unit-tested; the editor
// only renders rows and hands dnd-kit events to these helpers.
// ---------------------------------------------------------------------------

/** Which kind of row a sortable list shows. */
export type ReorderItemName = "Ingredient line" | "Step";

/**
 * The slice of a dnd-kit drag event the reorder wiring reads: the dragged
 * row's id and, once it hovers or drops, the row it is over. Structural so
 * this module stays free of dnd-kit imports and stays unit-testable with
 * plain objects.
 */
export interface ReorderDragEvent {
  active: { id: string | number };
  over?: { id: string | number } | null;
}

function reorderLabel(itemName: ReorderItemName, index: number): string {
  return index < 0 ? itemName : `${itemName} ${index + 1}`;
}

/**
 * Screen-reader instructions and live announcements for one sortable list.
 * Every announcement names the row and its position so a reorder never
 * passes silently, and an invalid or canceled drop says so.
 */
export function sortableAccessibility(
  itemName: ReorderItemName,
  ids: readonly string[],
): {
  announcements: {
    onDragStart(event: ReorderDragEvent): string;
    onDragOver(event: ReorderDragEvent): string;
    onDragEnd(event: ReorderDragEvent): string;
    onDragCancel(event: ReorderDragEvent): string;
  };
  screenReaderInstructions: { draggable: string };
} {
  const indexOf = (id: string | number) => ids.indexOf(String(id));
  const positionOf = (id: string | number) => indexOf(id) + 1;
  const article = /^[aeiou]/i.test(itemName) ? "an" : "a";
  return {
    announcements: {
      onDragStart({ active }) {
        const index = indexOf(active.id);
        return `Picked up ${reorderLabel(itemName, index)}, position ${index + 1} of ${ids.length}.`;
      },
      onDragOver({ active, over }) {
        if (!over) return "No valid drop position. The reorder will be canceled.";
        return `${reorderLabel(itemName, indexOf(active.id))} moved to position ${positionOf(over.id)} of ${ids.length}.`;
      },
      onDragEnd({ active, over }) {
        if (!over) return `Reordering ${reorderLabel(itemName, indexOf(active.id))} canceled.`;
        return `Dropped ${reorderLabel(itemName, indexOf(active.id))} at position ${positionOf(over.id)} of ${ids.length}.`;
      },
      onDragCancel({ active }) {
        return `Reordering ${reorderLabel(itemName, indexOf(active.id))} canceled.`;
      },
    },
    screenReaderInstructions: {
      draggable: `To reorder ${article} ${itemName.toLowerCase()}, press Space or Enter to pick it up. Use the up and down arrow keys to move it. Press Space or Enter to drop it, or Escape to cancel.`,
    },
  };
}

/**
 * Resolve a drag end into list indexes, or null when there is nothing to
 * commit: no drop target, an unknown id, or a drop in place (a canceled or
 * outside drop leaves the staged draft alone).
 */
export function resolveReorderDrop(
  ids: readonly string[],
  event: ReorderDragEvent,
): { fromIndex: number; toIndex: number } | null {
  const { over } = event;
  if (!over) return null;
  const fromIndex = ids.indexOf(String(event.active.id));
  const toIndex = ids.indexOf(String(over.id));
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return null;
  return { fromIndex, toIndex };
}

/** dnd-kit onDragEnd adapter: commit only a valid within-list move. */
export function reorderDragEndHandler(
  ids: readonly string[],
  onMove: (fromIndex: number, toIndex: number) => void,
): (event: ReorderDragEvent) => void {
  return (event) => {
    const drop = resolveReorderDrop(ids, event);
    if (drop) onMove(drop.fromIndex, drop.toIndex);
  };
}
