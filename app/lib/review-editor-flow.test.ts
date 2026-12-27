import { describe, expect, it, vi } from "vitest";
import { createDraft } from "./import";
import type { DraftIngredient, DraftStep } from "./draft";
import { CATEGORIES } from "./draft";
import {
  addIngredientHandler,
  addStepHandler,
  applyQtyEdit,
  categoryChangeHandler,
  customMultiplierHandler,
  favoriteChangeHandler,
  ingredientRowHandlers,
  ingredientsChangeHandler,
  ocrApplyHandler,
  ocrDiscardHandler,
  ocrRunHandler,
  pageTextChangeHandler,
  presetMultiplierHandler,
  reparseFieldsHandler,
  stepRowHandlers,
  stepsChangeHandler,
  systemSelectHandler,
  tagKeydownHandler,
  tagRemoveHandler,
  tagsChangeHandler,
  textValueHandler,
  titleChangeHandler,
  updateIngredientAt,
  updateStepTextAt,
  yieldChangeHandler,
} from "./review-editor-flow";

/** Structural change event, as the editors read it. */
const change = (value: string) => ({ target: { value } });
const checked = (value: boolean) => ({ target: { checked: value } });
const key = (k: string) => ({ key: k, preventDefault: vi.fn() });

function manualDraft() {
  return createDraft({ kind: "manual" });
}

describe("top-level draft field handlers", () => {
  it("edits the title and re-derives its confidence from the trimmed value", () => {
    for (const [value, confidence] of [
      ["Cookies", "ok"],
      ["   ", "bad"],
    ] as const) {
      const draft = manualDraft();
      const setDraft = vi.fn();
      titleChangeHandler(draft, setDraft)(change(value));
      const next = setDraft.mock.calls[0]![0]!;
      expect(next.title).toBe(value);
      expect(next.titleConfidence).toBe(confidence);
      expect(next.steps).toBe(draft.steps);
    }
  });

  it("picking a category is always a confident choice", () => {
    const draft = manualDraft();
    const setDraft = vi.fn();
    categoryChangeHandler(draft, setDraft)(change(CATEGORIES[0]!));
    const next = setDraft.mock.calls[0]![0]!;
    expect(next.category).toBe(CATEGORIES[0]);
    expect(next.categoryConfidence).toBe("ok");
  });

  it("edits the yield and re-derives its confidence from the trimmed value", () => {
    for (const [value, confidence] of [
      ["4 servings", "ok"],
      ["", "bad"],
    ] as const) {
      const draft = manualDraft();
      const setDraft = vi.fn();
      yieldChangeHandler(draft, setDraft)(change(value));
      const next = setDraft.mock.calls[0]![0]!;
      expect(next.yield).toBe(value);
      expect(next.yieldConfidence).toBe(confidence);
    }
  });

  it("replaces the tags, ingredients, and steps without touching the rest", () => {
    const draft = manualDraft();
    const tags = ["dessert"];
    const setTags = vi.fn();
    tagsChangeHandler(draft, setTags)(tags);
    expect(setTags.mock.calls[0]![0]!.tags).toBe(tags);
    expect(setTags.mock.calls[0]![0]!.ingredients).toBe(draft.ingredients);

    const ingredients: DraftIngredient[] = [
      { text: "1 cup flour", qty: "1", unit: "cup", item: "flour", note: null, confidence: "ok" },
    ];
    const setIngredients = vi.fn();
    ingredientsChangeHandler(draft, setIngredients)(ingredients);
    expect(setIngredients.mock.calls[0]![0]!.ingredients).toBe(ingredients);
    expect(setIngredients.mock.calls[0]![0]!.tags).toBe(draft.tags);

    const steps: DraftStep[] = [{ position: 1, text: "Mix" }];
    const setSteps = vi.fn();
    stepsChangeHandler(draft, setSteps)(steps);
    expect(setSteps.mock.calls[0]![0]!.steps).toBe(steps);
  });

  it("toggles favorite from the checkbox state", () => {
    for (const value of [true, false]) {
      const draft = manualDraft();
      const setDraft = vi.fn();
      favoriteChangeHandler(draft, setDraft)(checked(value));
      expect(setDraft.mock.calls[0]![0]!.favorite).toBe(value);
    }
  });
});

describe("ocrRunHandler", () => {
  it("is a no-op without a reOcr seam", () => {
    const dispatch = vi.fn();
    const run = ocrRunHandler(undefined, dispatch);
    expect(run()).toBeUndefined();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("dispatches started then succeeded with the fresh text", async () => {
    const dispatch = vi.fn();
    const run = ocrRunHandler(async () => "fresh text", dispatch);
    await run();
    expect(dispatch.mock.calls.map((call) => call[0])).toEqual([
      { type: "ocr-started" },
      { type: "ocr-succeeded", text: "fresh text" },
    ]);
  });

  it("dispatches a failure message when the re-read throws", async () => {
    const dispatch = vi.fn();
    const run = ocrRunHandler(
      () => Promise.reject(new Error("tesseract exploded")),
      dispatch,
    );
    await run();
    expect(dispatch.mock.calls.map((call) => call[0])).toEqual([
      { type: "ocr-started" },
      { type: "ocr-failed", message: "tesseract exploded" },
    ]);
  });
});

describe("ocrApplyHandler", () => {
  const previewDraft = () =>
    createDraft({
      kind: "scan",
      text: "Old title\n1 cup old ingredient",
      imageFilename: "12/source.png",
    });

  it("replaces the draft with the preview parse and signals applied", () => {
    const draft = previewDraft();
    const setDraft = vi.fn();
    const dispatch = vi.fn();
    ocrApplyHandler(
      draft,
      { status: "preview", text: "Fresh title\n2 cups flour" },
      setDraft,
      dispatch,
    )();
    expect(setDraft).toHaveBeenCalledTimes(1);
    const next = setDraft.mock.calls[0]![0]!;
    expect(next.rawOcrText).toBe("Fresh title\n2 cups flour");
    expect(next).not.toBe(draft);
    expect(dispatch).toHaveBeenCalledWith({ type: "ocr-applied" });
  });

  it("is a no-op unless the session holds a preview", () => {
    for (const ocr of [
      { status: "idle" },
      { status: "running" },
      { status: "failed", message: "boom" },
    ] as const) {
      const setDraft = vi.fn();
      const dispatch = vi.fn();
      ocrApplyHandler(previewDraft(), ocr, setDraft, dispatch)();
      expect(setDraft).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
    }
  });
});

describe("ocrDiscardHandler", () => {
  it("drops the preview without touching the draft", () => {
    const dispatch = vi.fn();
    ocrDiscardHandler(dispatch)();
    expect(dispatch).toHaveBeenCalledWith({ type: "ocr-discarded" });
  });
});

describe("scanned-page handlers", () => {
  const pagedDraft = () =>
    createDraft({
      kind: "scan",
      text: "First page\n\nSecond page",
      pages: [
        { pageNo: 1, imageFilename: "12/page-1.png", text: "First page" },
        { pageNo: 2, imageFilename: null, text: "Second page" },
      ],
    });

  it("rebuilds the fields from the edited page text on demand", () => {
    const draft = pagedDraft();
    const setDraft = vi.fn();
    reparseFieldsHandler(draft, setDraft)();
    const next = setDraft.mock.calls[0]![0]!;
    expect(next.rawOcrText).toBe("First page\n\nSecond page");
    expect(next.pages).toEqual(draft.pages);
  });

  it("edits one page's text and keeps raw OCR text in step", () => {
    const draft = pagedDraft();
    const setDraft = vi.fn();
    pageTextChangeHandler(draft, 2, setDraft)(change("Edited second page"));
    const next = setDraft.mock.calls[0]![0]!;
    expect(next.pages).toEqual([
      { pageNo: 1, imageFilename: "12/page-1.png", text: "First page" },
      { pageNo: 2, imageFilename: null, text: "Edited second page" },
    ]);
    expect(next.rawOcrText).toBe("First page\n\nEdited second page");
  });
});

describe("applyQtyEdit", () => {
  const flour: DraftIngredient = {
    text: "1 cup flour, sifted",
    qty: "1",
    unit: "cup",
    item: "flour",
    note: "sifted",
    confidence: "ok",
  };

  it("keeps the line's unit when only the qty is edited", () => {
    const next = applyQtyEdit(flour, "2");
    expect(next.qty).toBe("2");
    expect(next.unit).toBe("cup");
  });

  it("takes the whole (qty, unit) pair when both are edited", () => {
    const next = applyQtyEdit(flour, "2", "tbsp");
    expect(next.qty).toBe("2");
    expect(next.unit).toBe("tbsp");
  });

  it("clears the unit through an explicit null", () => {
    const next = applyQtyEdit(flour, "a pinch", null);
    expect(next.qty).toBe("a pinch");
    expect(next.unit).toBeNull();
  });
});

describe("tag entry handlers", () => {
  it("removes the pill at the clicked index", () => {
    const onChange = vi.fn();
    tagRemoveHandler(["dessert", "vegan", "quick"], 1, onChange)();
    expect(onChange).toHaveBeenCalledWith(["dessert", "quick"]);
  });

  it("forwards the input's live value to the text setter", () => {
    const setText = vi.fn();
    textValueHandler(setText)(change("Des"));
    expect(setText).toHaveBeenCalledWith("Des");
  });

  it("commits on Enter: trimmed, lower-cased, and the box clears", () => {
    const onChange = vi.fn();
    const setText = vi.fn();
    const event = key("Enter");
    tagKeydownHandler({ tags: ["dessert"], text: "  Vegan  ", setText, onChange })(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(["dessert", "vegan"]);
    expect(setText).toHaveBeenCalledWith("");
  });

  it("commits on comma the same way", () => {
    const onChange = vi.fn();
    const setText = vi.fn();
    tagKeydownHandler({ tags: [], text: "Dessert", setText, onChange })(key(","));
    expect(onChange).toHaveBeenCalledWith(["dessert"]);
    expect(setText).toHaveBeenCalledWith("");
  });

  it("skips a duplicate tag but still clears the box", () => {
    const onChange = vi.fn();
    const setText = vi.fn();
    tagKeydownHandler({ tags: ["dessert"], text: "Dessert ", setText, onChange })(key("Enter"));
    expect(onChange).not.toHaveBeenCalled();
    expect(setText).toHaveBeenCalledWith("");
  });

  it("ignores empty pending text and unrelated keys", () => {
    for (const [text, eventKey] of [
      ["   ", "Enter"],
      ["Vegan", "x"],
    ] as const) {
      const onChange = vi.fn();
      const setText = vi.fn();
      const event = key(eventKey);
      tagKeydownHandler({ tags: [], text, setText, onChange })(event);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
      expect(setText).not.toHaveBeenCalled();
    }
  });
});

describe("scaled-view handlers", () => {
  it("activates only a finite positive custom multiplier", () => {
    for (const [value, factor] of [
      ["2.5", 2.5],
      ["abc", null],
      ["0", null],
      ["", null],
    ] as const) {
      const setCustom = vi.fn();
      const setFactor = vi.fn();
      customMultiplierHandler(setCustom, setFactor)(change(value));
      expect(setCustom).toHaveBeenCalledWith(value);
      if (factor === null) {
        expect(setFactor).not.toHaveBeenCalled();
      } else {
        expect(setFactor).toHaveBeenCalledWith(factor);
      }
    }
  });

  it("selects the unit system per option button", () => {
    const setSystem = vi.fn();
    const select = systemSelectHandler(setSystem);
    select("metric")();
    select("us")();
    expect(setSystem.mock.calls.map((call) => call[0])).toEqual([
      "metric",
      "us",
    ]);
  });

  it("a preset click activates the factor and clears the custom box", () => {
    const setFactor = vi.fn();
    const setCustom = vi.fn();
    presetMultiplierHandler(0.5, setFactor, setCustom)();
    expect(setFactor).toHaveBeenCalledWith(0.5);
    expect(setCustom).toHaveBeenCalledWith("");
  });
});

describe("ingredient row handlers", () => {
  const flour: DraftIngredient = {
    text: "1 cup flour, sifted",
    qty: "1",
    unit: "cup",
    item: "flour",
    note: "sifted",
    confidence: "ok",
  };
  const eggs: DraftIngredient = {
    text: "2 eggs",
    qty: "2",
    unit: null,
    item: "eggs",
    note: null,
    confidence: "ok",
  };

  it("updateIngredientAt replaces one row and keeps the others by reference", () => {
    const out = updateIngredientAt([flour, eggs], 1, { ...eggs, item: "egg" });
    expect(out[0]).toBe(flour);
    expect(out[1]!.item).toBe("egg");
  });

  it("edits the row text without disturbing the other rows", () => {
    const onChange = vi.fn();
    ingredientRowHandlers({ ingredients: [flour, eggs], index: 0, ing: flour, onChange }).onTextChange(change("1 cup flour, extra"));
    const out = onChange.mock.calls[0]![0] as DraftIngredient[];
    expect(out[0]!.text).toBe("1 cup flour, extra");
    expect(out[1]).toBe(eggs);
  });

  it("a qty edit re-enters the (qty, unit) seam", () => {
    const onChange = vi.fn();
    ingredientRowHandlers({ ingredients: [flour], index: 0, ing: flour, onChange }).onQtyChange(change("2"));
    const out = onChange.mock.calls[0]![0] as DraftIngredient[];
    expect(out[0]!.qty).toBe("2");
    expect(out[0]!.unit).toBe("cup");
  });

  it("an empty unit edit means no unit; a value replaces it", () => {
    for (const [value, unit] of [
      ["", null],
      ["tbsp", "tbsp"],
    ] as const) {
      const onChange = vi.fn();
      ingredientRowHandlers({ ingredients: [flour], index: 0, ing: flour, onChange }).onUnitChange(change(value));
      const out = onChange.mock.calls[0]![0] as DraftIngredient[];
      expect(out[0]!.unit).toBe(unit);
      expect(out[0]!.qty).toBe("1");
    }
  });

  it("edits the item, and an empty note edit means no note", () => {
    const onChange = vi.fn();
    const handlers = ingredientRowHandlers({ ingredients: [flour], index: 0, ing: flour, onChange });
    handlers.onItemChange(change("bread flour"));
    handlers.onNoteChange(change(""));
    handlers.onNoteChange(change("chilled"));
    const calls = onChange.mock.calls.map((call) => call[0] as DraftIngredient[]);
    expect(calls[0]![0]!.item).toBe("bread flour");
    expect(calls[1]![0]!.note).toBeNull();
    expect(calls[2]![0]!.note).toBe("chilled");
  });

  it("removes the row at the index", () => {
    const onChange = vi.fn();
    ingredientRowHandlers({ ingredients: [flour, eggs], index: 0, ing: flour, onChange }).onRemove();
    expect(onChange).toHaveBeenCalledWith([eggs]);
  });

  it("appends a blank bad-confidence row", () => {
    for (const ingredients of [[], [flour]] as const) {
      const onChange = vi.fn();
      addIngredientHandler([...ingredients], onChange)();
      const out = onChange.mock.calls[0]![0] as DraftIngredient[];
      expect(out).toHaveLength(ingredients.length + 1);
      if (ingredients.length > 0) expect(out[0]).toBe(flour);
      expect(out[out.length - 1]).toEqual({
        text: "",
        qty: "",
        unit: null,
        item: "",
        note: null,
        confidence: "bad",
      });
    }
  });
});

describe("step row handlers", () => {
  const steps: DraftStep[] = [
    { position: 1, text: "Mix" },
    { position: 2, text: "Bake" },
    { position: 3, text: "Cool" },
  ];

  it("updateStepTextAt replaces the text and keeps the position", () => {
    const out = updateStepTextAt(steps, 1, "Stir");
    expect(out[0]).toBe(steps[0]);
    expect(out[1]).toEqual({ position: 2, text: "Stir" });
    expect(out[2]).toBe(steps[2]);
  });

  it("edits one step's text in place", () => {
    const onChange = vi.fn();
    stepRowHandlers({ steps, index: 1, onChange }).onTextChange(change("Stir gently"));
    const out = onChange.mock.calls[0]![0] as DraftStep[];
    expect(out[1]).toEqual({ position: 2, text: "Stir gently" });
    expect(out[0]).toBe(steps[0]);
  });

  it("removes a step and renumbers the survivors to visual order", () => {
    const onChange = vi.fn();
    stepRowHandlers({ steps, index: 1, onChange }).onRemove();
    expect(onChange).toHaveBeenCalledWith([
      { position: 1, text: "Mix" },
      { position: 2, text: "Cool" },
    ]);
  });

  it("appends a blank step positioned at the end", () => {
    for (const existing of [[], steps] as const) {
      const onChange = vi.fn();
      addStepHandler([...existing], onChange)();
      const out = onChange.mock.calls[0]![0] as DraftStep[];
      expect(out[out.length - 1]).toEqual({
        position: existing.length + 1,
        text: "",
      });
    }
  });
});
