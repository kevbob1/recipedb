import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createDraft } from "../lib/import";
import type { OcrSession } from "../lib/review-flow";
import { OcrSourcePanel, ReviewEditor } from "./review-editor";

describe("ReviewEditor scanned pages", () => {
  it("renders page labels, text, and the re-parse action without images", () => {
    const draft = createDraft({
      kind: "scan",
      text: "Cookies\n1 cup flour",
      imageFilename: null,
    });
    draft.pages = [
      {
        pageNo: 1,
        imageFilename: "12/page-1.png",
        text: "Page one text",
      },
      {
        pageNo: 2,
        imageFilename: null,
        text: "Page two text",
      },
    ];

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).toContain("Page 1");
    expect(markup).toContain("Page 2");
    expect(markup).not.toContain("<img");
    expect(markup).toMatch(/<textarea[^>]*>Page one text<\/textarea>/);
    expect(markup).toMatch(/<textarea[^>]*>Page two text<\/textarea>/);
    expect(markup).toContain("Re-parse fields from page text");
  });

  it("does not render scanned-page markup when the draft has no pages", () => {
    const draft = createDraft({
      kind: "scan",
      text: "Cookies\n1 cup flour",
      imageFilename: null,
    });

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).not.toContain("Scanned pages");
    expect(markup).not.toContain("Page 1");
  });
});

describe("ReviewEditor reorder handles", () => {
  it("renders a named drag handle for each ingredient line and step", () => {
    const draft = createDraft({ kind: "manual" });
    draft.ingredients = [
      { text: "1 cup flour", qty: "1", unit: "cup", item: "flour", note: null, confidence: "ok" },
      { text: "2 eggs", qty: "2", unit: null, item: "eggs", note: null, confidence: "ok" },
    ];
    draft.steps = [
      { position: 1, text: "Mix ingredients" },
      { position: 2, text: "Bake" },
    ];

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).toContain('aria-label="Reorder ingredient line 1"');
    expect(markup).toContain('aria-label="Reorder ingredient line 2"');
    expect(markup).toContain('aria-label="Reorder step 1"');
    expect(markup).toContain('aria-label="Reorder step 2"');
    expect(markup).toContain("1.</span>");
    expect(markup).toContain("2.</span>");
  });
});

describe("ReviewEditor OCR panel", () => {
  it("renders the OCR source panel when a reOcr seam exists", () => {
    const draft = createDraft({
      kind: "scan",
      text: "Cookies\n1 cup flour",
      imageFilename: null,
    });

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, {
        draft,
        setDraft: () => undefined,
        reOcr: () => Promise.resolve("fresh text"),
      }),
    );

    expect(markup).toContain("OCR source");
    expect(markup).toContain("Re-run OCR");
    expect(markup).not.toContain("Use this text");
    expect(markup).not.toContain("Re-reading");
  });

  it("omits the OCR panel without a reOcr seam", () => {
    const draft = createDraft({
      kind: "scan",
      text: "Cookies\n1 cup flour",
      imageFilename: null,
    });

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).not.toContain("OCR source");
  });
});

describe("OcrSourcePanel session states", () => {
  const panel = (ocr: OcrSession) =>
    renderToStaticMarkup(
      createElement(OcrSourcePanel, {
        ocr,
        onRun: () => undefined,
        onApply: () => undefined,
        onDiscard: () => undefined,
      }),
    );

  it("disables the button and shows the busy label while running", () => {
    const markup = panel({ status: "running" });
    expect(markup).toContain("Re-reading…");
    expect(markup).toContain("disabled=");
    expect(markup).not.toContain("Use this text");
  });

  it("shows the failure message from the session", () => {
    expect(panel({ status: "failed", message: "OCR failed" })).toContain(
      "OCR failed",
    );
  });

  it("stages the preview text with approve and discard actions", () => {
    const markup = panel({ status: "preview", text: "fresh text" });
    expect(markup).toContain("fresh text");
    expect(markup).toContain("Use this text");
    expect(markup).toContain("Keep my edits");
    expect(markup).not.toContain("(no text recognized)");
  });

  it("marks a preview that recognized nothing", () => {
    expect(panel({ status: "preview", text: "" })).toContain(
      "(no text recognized)",
    );
  });
});

describe("ReviewEditor badges and tag pills", () => {
  it("shows needs-eyes and missing badges from draft confidence", () => {
    const draft = createDraft({ kind: "manual" });
    draft.titleConfidence = "warn";
    draft.categoryConfidence = "bad";

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).toContain("⚠ needs eyes");
    expect(markup).toContain("✗ missing");
  });

  it("counts tags in the badge and renders one remove button per pill", () => {
    const draft = createDraft({ kind: "manual" });
    draft.tags = ["dessert", "cookies"];

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).toContain("✓ 2");
    expect(markup).toContain('aria-label="remove tag dessert"');
    expect(markup).toContain('aria-label="remove tag cookies"');
    expect(markup).toContain("+ add tag");
  });
});

describe("ReviewEditor ingredient rows", () => {
  it("warns about an unparseable quantity in the row (the scaled-view badge needs a non-1× factor, which static render cannot reach)", () => {
    const draft = createDraft({ kind: "manual" });
    draft.ingredients = [
      { text: "a pinch of salt", qty: "a pinch", unit: null, item: "salt", note: null, confidence: "warn" },
    ];

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).toContain("⚠ could not read a number from “a pinch”");
    expect(markup).toContain("✓ 1");
  });

  it("renders a parsed row with its note and no scaling warning", () => {
    const draft = createDraft({ kind: "manual" });
    draft.ingredients = [
      { text: "1 cup flour, sifted", qty: "1", unit: "cup", item: "flour", note: "sifted", confidence: "ok" },
    ];

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).toContain("✓ parsed");
    expect(markup).toContain(", sifted");
    expect(markup).not.toContain("scaling not applied");
  });

  it("marks a qty-less line as needing eyes and an empty line as bad", () => {
    const draft = createDraft({ kind: "manual" });
    draft.ingredients = [
      { text: "salt to taste", qty: "", unit: null, item: "salt", note: null, confidence: "warn" },
      { text: "", qty: "", unit: null, item: "", note: null, confidence: "bad" },
    ];

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).toContain("⚠ no qty");
    expect(markup).toContain("✗ empty");
  });

  it("shows the empty-list hints for a fresh manual draft", () => {
    const draft = createDraft({ kind: "manual" });

    const markup = renderToStaticMarkup(
      createElement(ReviewEditor, { draft, setDraft: () => undefined }),
    );

    expect(markup).toContain("No ingredients yet");
    expect(markup).toContain("Nothing to scale yet");
    expect(markup).toContain("✗ none");
  });
});
