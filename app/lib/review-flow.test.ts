import { describe, expect, it, vi } from "vitest";
import { createDraft } from "./import";
import { joinPageText } from "./scan/page-text";
import {
  applyOcrPreview,
  createReviewSavePayload,
  initialReviewSession,
  moveIngredientLine,
  moveIngredientLineHandler,
  moveStep,
  moveStepHandler,
  reparseDraft,
  reorderDragEndHandler,
  resolveReorderDrop,
  reviewFlowReducer,
  reviewSaveHandler,
  runReviewOcr,
  setPageText,
  sortableAccessibility,
  type OcrSession,
  type ReviewFlowEvent,
  type ReviewSession,
} from "./review-flow";

describe("review-flow reordering", () => {
  it("moves ingredient lines without changing their content", () => {
    const first = { text: "flour", qty: "1", unit: "cup", item: "flour", note: null, confidence: "ok" as const };
    const second = { text: "salt", qty: "1", unit: "tsp", item: "salt", note: null, confidence: "ok" as const };
    const draft = createDraft({ kind: "manual" });
    draft.ingredients = [first, second];

    const moved = moveIngredientLine(draft, 0, 1);

    expect(moved.ingredients).toEqual([second, first]);
    expect(moved.ingredients[0]).toBe(second);
    expect(moved.ingredients[1]).toBe(first);
    expect(draft.ingredients).toEqual([first, second]);
  });

  it("moves steps and renumbers their positions to match visual order", () => {
    const first = { position: 1, text: "Mix ingredients" };
    const second = { position: 2, text: "Bake" };
    const third = { position: 3, text: "Cool" };
    const draft = createDraft({ kind: "manual" });
    draft.steps = [first, second, third];

    const moved = moveStep(draft, 2, 0);

    expect(moved.steps).toEqual([
      { position: 1, text: "Cool" },
      { position: 2, text: "Mix ingredients" },
      { position: 3, text: "Bake" },
    ]);
    expect(draft.steps).toEqual([first, second, third]);
  });

  it("leaves the draft unchanged for an invalid or same-position move", () => {
    const draft = createDraft({ kind: "manual" });
    draft.steps = [{ position: 1, text: "Mix" }];
    expect(moveStep(draft, 0, 0)).toBe(draft);
    expect(moveStep(draft, 0, 1)).toBe(draft);
    expect(moveIngredientLine(draft, -1, 0)).toBe(draft);
  });

  it("binds ingredient and step reorder callbacks to the current draft", () => {
    const draft = createDraft({ kind: "manual" });
    draft.ingredients = [
      { text: "flour", qty: "1", unit: "cup", item: "flour", note: null, confidence: "ok" },
      { text: "salt", qty: "1", unit: "tsp", item: "salt", note: null, confidence: "ok" },
    ];
    draft.steps = [
      { position: 1, text: "Mix" },
      { position: 2, text: "Bake" },
    ];
    const setDraft = vi.fn();

    moveIngredientLineHandler(draft, setDraft)(0, 1);
    moveStepHandler(draft, setDraft)(1, 0);

    expect(setDraft).toHaveBeenNthCalledWith(1, {
      ...draft,
      ingredients: [draft.ingredients[1], draft.ingredients[0]],
    });
    expect(setDraft).toHaveBeenNthCalledWith(2, {
      ...draft,
      steps: [
        { position: 1, text: "Bake" },
        { position: 2, text: "Mix" },
      ],
    });
  });
});

describe("sortable reorder wiring", () => {
  const ids = ["step-0", "step-1", "step-2"];

  it("announces pickup, move, drop, and cancel with row names and positions", () => {
    const a = sortableAccessibility("Step", ids);
    expect(a.screenReaderInstructions.draggable).toBe(
      "To reorder a step, press Space or Enter to pick it up. Use the up and down arrow keys to move it. Press Space or Enter to drop it, or Escape to cancel.",
    );
    expect(a.announcements.onDragStart({ active: { id: "step-1" } })).toBe(
      "Picked up Step 2, position 2 of 3.",
    );
    expect(
      a.announcements.onDragOver({ active: { id: "step-1" }, over: { id: "step-2" } }),
    ).toBe("Step 2 moved to position 3 of 3.");
    expect(
      a.announcements.onDragEnd({ active: { id: "step-1" }, over: { id: "step-0" } }),
    ).toBe("Dropped Step 2 at position 1 of 3.");
    expect(a.announcements.onDragCancel({ active: { id: "step-1" } })).toBe(
      "Reordering Step 2 canceled.",
    );
  });

  it("announces invalid drops and outside drops as canceled reorders", () => {
    const a = sortableAccessibility("Ingredient line", [
      "ingredient-0",
      "ingredient-1",
    ]);
    expect(a.screenReaderInstructions.draggable).toBe(
      "To reorder an ingredient line, press Space or Enter to pick it up. Use the up and down arrow keys to move it. Press Space or Enter to drop it, or Escape to cancel.",
    );
    expect(
      a.announcements.onDragOver({ active: { id: "ingredient-0" }, over: null }),
    ).toBe("No valid drop position. The reorder will be canceled.");
    expect(
      a.announcements.onDragEnd({ active: { id: "ingredient-0" }, over: null }),
    ).toBe("Reordering Ingredient line 1 canceled.");
  });

  it("resolves a drag end to indexes only for a real within-list move", () => {
    expect(
      resolveReorderDrop(ids, { active: { id: "step-2" }, over: { id: "step-0" } }),
    ).toEqual({ fromIndex: 2, toIndex: 0 });
    expect(
      resolveReorderDrop(ids, { active: { id: "step-0" }, over: { id: "step-0" } }),
    ).toBeNull();
    expect(resolveReorderDrop(ids, { active: { id: "step-0" }, over: null })).toBeNull();
    expect(resolveReorderDrop(ids, { active: { id: "step-0" } })).toBeNull();
    expect(
      resolveReorderDrop(ids, { active: { id: "step-9" }, over: { id: "step-0" } }),
    ).toBeNull();
    expect(
      resolveReorderDrop(ids, { active: { id: "step-0" }, over: { id: "ingredient-0" } }),
    ).toBeNull();
  });

  it("commits valid drops through the drag-end handler and ignores the rest", () => {
    const moves: [number, number][] = [];
    const onDragEnd = reorderDragEndHandler(ids, (fromIndex, toIndex) =>
      moves.push([fromIndex, toIndex]),
    );
    onDragEnd({ active: { id: "step-2" }, over: { id: "step-0" } });
    onDragEnd({ active: { id: "step-0" }, over: null });
    onDragEnd({ active: { id: "step-1" }, over: { id: "step-1" } });
    onDragEnd({ active: { id: "step-1" }, over: { id: "ingredient-1" } });
    expect(moves).toEqual([[2, 0]]);
  });
});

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
