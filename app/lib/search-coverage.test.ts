import { describe, expect, it } from "vitest";
import { getDb } from "../db/client.server";
import { recipes } from "../db/schema.server";
import { availableCategories, listRecipes } from "./search.server";
import { withDb } from "./testing/with-db";

withDb();

describe("search residual coverage", () => {
  it("projects distinct available categories and handles empty cook candidates", () => {
    const now = new Date();
    getDb()
      .insert(recipes)
      .values({
        title: "Only recipe",
        isDraft: true,
        category: "soup",
        favorite: false,
        sourceType: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    expect(availableCategories()).toEqual(["soup"]);
    expect(listRecipes({ category: "bread", cook: "salt" })).toMatchObject({
      hits: [],
      total: 0,
      mode: "browse",
    });
  });
});
