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
