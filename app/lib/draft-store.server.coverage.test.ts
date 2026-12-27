import { describe, expect, it } from "vitest";

import { getRawSqlite } from "../db/client.server";
import { executeSave } from "./draft-store.server";
import { createDraft } from "./import";
import { withDb } from "./testing/with-db";

withDb();

describe("draft store insert and empty-page fallbacks", () => {
  it("saves a recipe and accepts an explicit empty revised page list", () => {
    const initial = createDraft({ kind: "manual" });
    initial.title = "Original";
    const recipeId = executeSave({ kind: "new", draft: initial }).recipeId;

    const revised = createDraft({ kind: "manual" });
    revised.title = "Revised";
    expect(
      executeSave({ kind: "revise", recipeId, draft: revised, pages: [] }),
    ).toMatchObject({ recipeId });
  });

  it("reports an ignored recipe insert instead of returning an invalid id", () => {
    getRawSqlite().exec(
      `CREATE TRIGGER ignore_recipe_insert BEFORE INSERT ON recipes
       BEGIN SELECT RAISE(IGNORE); END;`,
    );
    const draft = createDraft({ kind: "manual" });
    draft.title = "Ignored insert";

    expect(() => executeSave({ kind: "new", draft })).toThrow(
      "Recipe insert failed.",
    );
  });
});
