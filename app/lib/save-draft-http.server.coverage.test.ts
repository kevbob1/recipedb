import { describe, expect, it } from "vitest";

import { parseSaveBody } from "./save-draft-http.server";

describe("parseSaveBody optional recognized draft", () => {
  it("omits recognized when absent and preserves explicit null", async () => {
    const withoutRecognized = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft: { title: "Soup" } }),
      }),
    );
    expect(withoutRecognized).toMatchObject({ kind: "new", draft: { title: "Soup" } });
    expect("recognized" in withoutRecognized).toBe(false);

    const withNull = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft: { title: "Soup" }, recognized: null }),
      }),
    );
    expect(withNull).toMatchObject({
      kind: "new",
      draft: { title: "Soup" },
      recognized: null,
    });
  });

  it("rejects a multipart recognized field that is uploaded as a file", async () => {
    const form = new FormData();
    form.set("draft", JSON.stringify({ title: "Soup" }));
    form.set("recognized", new Blob(["not a draft"]));
    const result = await parseSaveBody(
      new Request("http://localhost/api/save-draft", {
        method: "POST",
        body: form,
      }),
    );

    expect("error" in result).toBe(true);
    if ("error" in result) {
      expect(result.error.status).toBe(400);
      expect(await result.error.json()).toMatchObject({ error: "bad-draft" });
    }
  });
});
