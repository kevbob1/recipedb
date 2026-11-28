import { describe, expect, it, vi } from "vitest";
import { createDraft } from "./import";
import { joinPageText } from "./scan/page-text";
import {
  applyOcrPreview,
  createReviewSavePayload,
  initialReviewSession,
  reparseDraft,
  reviewFlowReducer,
  reviewSaveHandler,
  runReviewOcr,
  setPageText,
  type OcrSession,
  type ReviewFlowEvent,
  type ReviewSession,
} from "./review-flow";

describe("createReviewSavePayload", () => {
  it("pairs the edited draft with the original recognized snapshot", () => {
    const initial = createDraft({ kind: "scan", text: "Original title" });
    const edited = { ...initial, title: "Edited title" };
    const payload = createReviewSavePayload(initial)(edited);

    expect(payload).toEqual({ draft: edited, recognized: initial });
    expect(payload.draft).toBe(edited);
  });

  it("isolates the snapshot from later initial and returned-payload mutations", () => {
    const initial = createDraft({ kind: "scan", text: "Original title" });
    const buildPayload = createReviewSavePayload(initial);
    initial.title = "Mutated initial";
    const first = buildPayload({ ...initial, title: "Edited" });
    first.recognized.title = "Mutated output";

    expect(buildPayload(initial).recognized.title).toBe("Original title");
  });
});

describe("reviewSaveHandler", () => {
  it("saves the paired payload and signals success", async () => {
    const initial = createDraft({ kind: "scan", text: "Original title" });
    const edited = { ...initial, title: "Edited title" };
    const save = vi.fn(async () => 7);
    const onSaved = vi.fn();
    const handler = reviewSaveHandler(
      createReviewSavePayload(initial),
      save,
      edited,
      onSaved,
    );

    await handler();

    expect(save).toHaveBeenCalledWith(edited, null, { recognized: initial });
    expect(onSaved).toHaveBeenCalledWith(true);
  });

  it("keeps the save error in the save seam without signaling success", async () => {
    const initial = createDraft({ kind: "scan", text: "Original title" });
    const save = vi.fn(async () => {
      throw new Error("Save failed");
    });
    const onSaved = vi.fn();

    await reviewSaveHandler(
      createReviewSavePayload(initial),
      save,
      initial,
      onSaved,
    )();

    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("joinPageText", () => {
  it("joins page texts with a blank line", () => {
    expect(
      joinPageText([
        { pageNo: 1, imageFilename: null, text: "First page" },
        { pageNo: 2, imageFilename: null, text: "Second page" },
      ]),
    ).toBe("First page\n\nSecond page");
  });
});

describe("setPageText", () => {
  it("replaces only the matching page text and updates raw OCR text", () => {
    const draft = createDraft({
      kind: "scan",
      text: "First page\n\nSecond page",
      pages: [
        { pageNo: 1, imageFilename: "12/page-1.png", text: "First page" },
        { pageNo: 2, imageFilename: null, text: "Second page" },
      ],
    });

    const updated = setPageText(draft, 2, "Edited second page");

    expect(updated.pages).toEqual([
      { pageNo: 1, imageFilename: "12/page-1.png", text: "First page" },
      { pageNo: 2, imageFilename: null, text: "Edited second page" },
    ]);
    expect(updated.rawOcrText).toBe("First page\n\nEdited second page");
  });

  it("sets pages to an empty array when the draft has no pages", () => {
    const draft = createDraft({ kind: "scan", text: "Single page" });

    const updated = setPageText(draft, 1, "Updated text");

    expect(updated.pages).toEqual([]);
    expect(updated.rawOcrText).toBe("");
  });
});

describe("reparseDraft", () => {
  it("rebuilds fields from edited page text and retains page provenance", () => {
    const pages = [
      {
        pageNo: 1,
        imageFilename: "12/page-1.png",
        text: "Oat Cookies\nIngredients\n2 cups oats",
      },
      {
        pageNo: 2,
        imageFilename: null,
        text: "Instructions\nBake until golden.",
      },
    ];
    const draft = createDraft({
      kind: "scan",
      text: "Old title\n1 cup old ingredient",
      imageFilename: "12/original.pdf",
      pages,
    });

    const reparsed = reparseDraft(draft);

    expect(reparsed.title).toBe("Oat Cookies");
    expect(reparsed.ingredients.map((ingredient) => ingredient.text)).toContain(
      "2 cups oats",
    );
    expect(reparsed.rawOcrText).toBe(
      "Oat Cookies\nIngredients\n2 cups oats\n\nInstructions\nBake until golden.",
    );
    expect(reparsed.pages).toEqual(pages);
    expect(reparsed.pages?.map((page) => page.imageFilename)).toEqual([
      "12/page-1.png",
      null,
    ]);
  });
});

describe("reviewFlowReducer", () => {
  const startingSessions: Array<[string, ReviewSession]> = [
    ["idle", initialReviewSession],
    ["running", { ocr: { status: "running" } }],
    ["preview", { ocr: { status: "preview", text: "Existing preview" } }],
    ["failed", { ocr: { status: "failed", message: "Previous error" } }],
  ];
  const events: Array<[ReviewFlowEvent, OcrSession]> = [
    [{ type: "ocr-started" }, { status: "running" }],
    [{ type: "ocr-succeeded", text: "Fresh text" }, { status: "preview", text: "Fresh text" }],
    [{ type: "ocr-failed", message: "OCR failed" }, { status: "failed", message: "OCR failed" }],
    [{ type: "ocr-discarded" }, { status: "idle" }],
    [{ type: "ocr-applied" }, { status: "idle" }],
  ];

  for (const [startName, session] of startingSessions) {
    for (const [event, expectedOcr] of events) {
      it(`${event.type} from ${startName}`, () => {
        expect(reviewFlowReducer(session, event)).toEqual({
          ...session,
          ocr: expectedOcr,
        });
      });
    }
  }
});

describe("runReviewOcr", () => {
  it("dispatches started then succeeded with fresh text", async () => {
    const dispatch = vi.fn();

    await runReviewOcr(async () => "Recognized text", dispatch);

    expect(dispatch.mock.calls).toEqual([
      [{ type: "ocr-started" }],
      [{ type: "ocr-succeeded", text: "Recognized text" }],
    ]);
  });

  it("dispatches a failure message for an Error", async () => {
    const dispatch = vi.fn();

    await runReviewOcr(async () => {
      throw new Error("Recognition failed");
    }, dispatch);

    expect(dispatch.mock.calls).toEqual([
      [{ type: "ocr-started" }],
      [{ type: "ocr-failed", message: "Recognition failed" }],
    ]);
  });

  it("stringifies a non-Error failure", async () => {
    const dispatch = vi.fn();

    await runReviewOcr(async () => {
      throw "unavailable";
    }, dispatch);

    expect(dispatch.mock.calls).toEqual([
      [{ type: "ocr-started" }],
      [{ type: "ocr-failed", message: "unavailable" }],
    ]);
  });
});

describe("applyOcrPreview", () => {
  it("replaces the draft with a fresh scan draft and retains its capture", () => {
    const previous = {
      ...createDraft({ kind: "manual" }),
      imageFilename: "45/original.png",
      title: "Old title",
      tags: ["keep?"],
    };

    const applied = applyOcrPreview(previous, "Fresh recipe\n2 cups oats");

    expect(applied).toEqual(
      createDraft({
        kind: "scan",
        text: "Fresh recipe\n2 cups oats",
        imageFilename: "45/original.png",
      }),
    );
    expect(applied.sourceType).toBe("scan");
    expect(applied.title).toBe("Fresh recipe");
    expect(applied.imageFilename).toBe("45/original.png");
    expect(applied.tags).toEqual([]);
  });
});
