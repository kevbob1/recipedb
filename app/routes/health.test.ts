import { describe, expect, it } from "vitest";
import { withDb } from "../lib/testing/with-db";
import { loader } from "./health";

describe("health route", () => {
  withDb();

  it("returns healthy status when the database responds", async () => {
    const response = await loader({} as never);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", db: "ok" });
  });
});
