import { afterEach, describe, expect, it } from "vitest";
import path from "node:path";
import { getDataDir, getDbPath, getImagesDir, getMigrationsAppliedPath } from "./client.server";

const originalDataDir = process.env.DATA_DIR;
const originalDbPath = process.env.RECIPEDB_DB_PATH;

afterEach(() => {
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
  if (originalDbPath === undefined) delete process.env.RECIPEDB_DB_PATH;
  else process.env.RECIPEDB_DB_PATH = originalDbPath;
});

describe("database path configuration", () => {
  it("uses DATA_DIR for storage and falls back to the default filename", () => {
    process.env.DATA_DIR = "/tmp/recipes-data";
    delete process.env.RECIPEDB_DB_PATH;

    expect(getDataDir()).toBe("/tmp/recipes-data");
    expect(getDbPath()).toBe(path.join("/tmp/recipes-data", "recipes.db"));
    expect(getImagesDir()).toBe(path.join("/tmp/recipes-data", "images"));
    expect(getMigrationsAppliedPath()).toBe(
      path.join("/tmp/recipes-data", "migrations-applied.json"),
    );
  });

  it("uses a non-empty explicit database path and ignores an empty override", () => {
    process.env.DATA_DIR = "/tmp/recipes-data";
    process.env.RECIPEDB_DB_PATH = "/var/lib/recipes.sqlite";
    expect(getDbPath()).toBe("/var/lib/recipes.sqlite");

    process.env.RECIPEDB_DB_PATH = "";
    expect(getDbPath()).toBe(path.join("/tmp/recipes-data", "recipes.db"));
  });
});
