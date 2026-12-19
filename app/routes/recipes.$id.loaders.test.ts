import { beforeEach, describe, expect, it, vi } from "vitest";
import { executeSave } from "../lib/draft-store.server";
import { createDraft } from "../lib/import";
import { withDb } from "../lib/testing/with-db";

vi.mock("../lib/auth.server", () => ({ requireAuth: vi.fn() }));

import { loader as readLoader } from "./recipes.$id";
import { loader as cookLoader } from "./recipes.$id.cook";
import { loader as reviewLoader } from "./recipes.$id.review";

withDb();

let recipeId: number;

beforeEach(() => {
  const draft = { ...createDraft({ kind: "manual" }), title: "Loader Soup" };
  recipeId = executeSave({ kind: "new", draft }).recipeId;
});

function args(id: string) {
  const url = new URL(`http://localhost/recipes/${id}`);
  return {
    request: new Request(url),
    params: { id },
    context: {},
    url,
    pattern: "/recipes/:id",
  };
}

async function rejection(promise: Promise<unknown>): Promise<Response> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
  throw new Error("Expected the loader to throw a Response.");
}

const loaders = [
  ["read", readLoader],
  ["cook", cookLoader],
  ["review", reviewLoader],
] as const;

describe.each(loaders)("%s route loader", (_name, loader) => {
  it("returns the stored recipe and its id", async () => {
    const result = await loader(args(String(recipeId)) as never);
    expect(result).toMatchObject({
      recipeId,
      draft: { title: "Loader Soup" },
    });
  });

  it("maps a malformed id to 400 and a missing id to 404", async () => {
    const malformed = await rejection(
      Promise.resolve(loader(args("abc") as never)),
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.text()).toBe("Not a recipe id");

    const missing = await rejection(
      Promise.resolve(loader(args("9999") as never)),
    );
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("Not found");
  });
});
