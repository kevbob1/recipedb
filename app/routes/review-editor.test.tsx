import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createDraft } from "../lib/import";
import { ReviewEditor } from "./review-editor";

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
