import { describe, expect, it } from "vitest";
import { blankDraft } from "./draft";
import { parseSaveBody } from "./save-draft-http.server";
import { MAX_SCAN_UPLOAD_BYTES } from "./scan/limits";

function request(body: unknown): Request {
  return new Request("http://localhost/api/save-draft", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("parseSaveBody recognized snapshots", () => {
  it("reads recognized from JSON and preserves omission", async () => {
    const draft = { ...blankDraft(), title: "Saved" };
    const recognized = { ...blankDraft(), title: "Recognized" };
    const parsed = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft, recognized }),
      }),
    );
    expect(parsed).toMatchObject({ kind: "new", draft, recognized });

    const omitted = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft }),
      }),
    );
    expect(omitted).toMatchObject({ kind: "new", draft });
    expect("recognized" in omitted && omitted.recognized).toBe(false);
  });

  it("reads recognized from multipart and rejects malformed values", async () => {
    const draft = { ...blankDraft(), title: "Saved" };
    const recognized = { ...blankDraft(), title: "Recognized" };
    const form = new FormData();
    form.set("draft", JSON.stringify(draft));
    form.set("recognized", JSON.stringify(recognized));
    const parsed = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        body: form,
      }),
    );
    expect(parsed).toMatchObject({
      kind: "new",
      draft: JSON.stringify(draft),
      recognized,
    });

    form.set("recognized", "{not json");
    const malformed = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        body: form,
      }),
    );
    expect("error" in malformed && malformed.error.status).toBe(400);
  });

  it("rejects malformed JSON recognized snapshots", async () => {
    const parsed = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft: blankDraft(), recognized: [] }),
      }),
    );
    expect("error" in parsed && parsed.error.status).toBe(400);
  });
});

describe("parseSaveBody validation and routing", () => {
  it("returns structured errors for bad JSON and invalid wrapper fields", async () => {
    const badJson = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );
    expect("error" in badJson && badJson.error.status).toBe(400);

    for (const body of [null, [], "draft", { recipeId: "nope" }, { draft: null }]) {
      const result = await parseSaveBody(request(body));
      expect("error" in result && result.error.status).toBe(400);
    }
  });

  it("supports legacy payloads, integer ids, revise commands, and deletes", async () => {
    const legacy = { ...blankDraft(), title: "Legacy" };
    expect(await parseSaveBody(request(legacy))).toMatchObject({
      kind: "new",
      draft: legacy,
      imageBytes: null,
    });
    expect(await parseSaveBody(request({ recipeId: "12", draft: legacy }))).toMatchObject({
      kind: "revise",
      recipeId: 12,
    });
    expect(await parseSaveBody(request({ intent: "delete", recipeId: 12 }))).toEqual({
      kind: "delete",
      recipeId: 12,
    });
    expect(await parseSaveBody(request({ intent: "delete" }))).toMatchObject({
      error: { status: 400 },
    });
  });

  it("rejects malformed multipart forms, ids, drafts, and image fields", async () => {
    const malformedForm = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        headers: { "content-type": "multipart/form-data" },
        body: "not a form",
      }),
    );
    expect("error" in malformedForm && malformedForm.error.status).toBe(400);

    const form = new FormData();
    form.set("recipeId", "0");
    form.set("draft", JSON.stringify(blankDraft()));
    const invalidId = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: form }),
    );
    expect("error" in invalidId && invalidId.error.status).toBe(400);

    form.set("recipeId", "");
    form.set("draft", "");
    const missingDraft = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: form }),
    );
    expect("error" in missingDraft && missingDraft.error.status).toBe(400);

    form.set("draft", JSON.stringify(blankDraft()));
    form.set("recognized", "null");
    form.set("image", "not a file");
    const badImage = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: form }),
    );
    expect("error" in badImage && badImage.error.status).toBe(400);
  });

  it("sorts multipart page uploads, carries a valid PDF, and drops captures on revise", async () => {
    const form = new FormData();
    form.set("draft", JSON.stringify(blankDraft()));
    form.set("image", new File(["cover"], "cover.png"));
    form.set("page-2", new File(["second"], "page-2.png"));
    form.set("page-1", new File(["first"], "page-1.png"));
    form.set("pdf", new File(["%PDF-1.7\nsource"], "source.pdf"));

    const fresh = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: form }),
    );
    expect(fresh).toMatchObject({
      kind: "new",
      pageFiles: [{ pageNo: 1 }, { pageNo: 2 }],
      pdfBytes: Buffer.from("%PDF-1.7\nsource"),
    });
    expect("imageBytes" in fresh && fresh.imageBytes).toEqual(Buffer.from("cover"));

    form.set("recipeId", "9");
    const revise = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: form }),
    );
    expect(revise).toMatchObject({ kind: "revise", recipeId: 9 });
    expect("pageFiles" in revise).toBe(false);
    expect("pdfBytes" in revise).toBe(false);
  });

  it("rejects duplicate, invalid, non-file, and oversized page uploads", async () => {
    const duplicate = new FormData();
    duplicate.set("draft", JSON.stringify(blankDraft()));
    duplicate.append("page-1", new File(["a"], "a.png"));
    duplicate.append("page-1", new File(["b"], "b.png"));
    const duplicateResult = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: duplicate }),
    );
    expect("error" in duplicateResult && duplicateResult.error.status).toBe(400);

    for (const [name, value] of [
      ["page-0", new File(["a"], "a.png")],
      ["page-1", "not a file"],
    ] as const) {
      const invalid = new FormData();
      invalid.set("draft", JSON.stringify(blankDraft()));
      invalid.set(name, value);
      const result = await parseSaveBody(
        new Request("http://localhost/api/save-draft", { method: "POST", body: invalid }),
      );
      expect("error" in result && result.error.status).toBe(400);
    }

    const tooBig = new FormData();
    tooBig.set("draft", JSON.stringify(blankDraft()));
    tooBig.set("page-1", new File([new Uint8Array(MAX_SCAN_UPLOAD_BYTES + 1)], "large.png"));
    const result = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: tooBig }),
    );
    expect("error" in result && result.error.status).toBe(413);
  });

  it("rejects malformed or oversized PDF uploads and supports multipart deletes", async () => {
    const badPdf = new FormData();
    badPdf.set("draft", JSON.stringify(blankDraft()));
    badPdf.set("pdf", new File(["not pdf"], "source.pdf"));
    const badPdfResult = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: badPdf }),
    );
    expect("error" in badPdfResult && badPdfResult.error.status).toBe(400);

    const bigPdf = new FormData();
    bigPdf.set("draft", JSON.stringify(blankDraft()));
    bigPdf.set(
      "pdf",
      new File([`%PDF-${"x".repeat(MAX_SCAN_UPLOAD_BYTES)}`], "large.pdf"),
    );
    const tooLarge = await parseSaveBody(
      new Request("http://localhost/api/save-draft", { method: "POST", body: bigPdf }),
    );
    expect("error" in tooLarge && tooLarge.error.status).toBe(413);

    const del = new FormData();
    del.set("intent", "delete");
    del.set("recipeId", "5");
    expect(
      await parseSaveBody(new Request("http://localhost/api/save-draft", { method: "POST", body: del })),
    ).toEqual({ kind: "delete", recipeId: 5 });
  });
});
