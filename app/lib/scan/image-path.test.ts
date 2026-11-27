import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  isStagedPath,
  isStoredPath,
  retainedName,
  resolveStoredFilePath,
  stagedName,
} from "./image-path";

const tempDirs: string[] = [];

function makeImagesDir(): string {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "recipedb-image-path-"));
  tempDirs.push(tempDir);
  const imagesDir = path.join(tempDir, "images");
  fs.mkdirSync(imagesDir);
  return imagesDir;
}

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("image path contract", () => {
  it("recognizes staged WebP import paths only", () => {
    expect(isStagedPath("_staging/abc-123.webp")).toBe(true);
    expect(isStagedPath("_staging/.webp")).toBe(false);
    expect(isStagedPath("42/original.webp")).toBe(false);
    expect(isStagedPath("_staging/abc.jpg")).toBe(false);
    expect(isStagedPath("_staging/nested/abc.webp")).toBe(false);
  });

  it("creates fresh staged WebP paths", () => {
    const first = stagedName();
    const second = stagedName();

    expect(first).toMatch(/^_staging\/[0-9a-f-]+\.webp$/i);
    expect(second).toMatch(/^_staging\/[0-9a-f-]+\.webp$/i);
    expect(second).not.toBe(first);
  });

  it("builds recipe-relative retained names", () => {
    expect(retainedName(42, "webp")).toBe("42/original.webp");
    expect(retainedName(7, "jpg")).toBe("7/original.jpg");
  });

  it("recognizes recipe-relative stored paths", () => {
    expect(isStoredPath("42/original.webp")).toBe(true);
    expect(isStoredPath("7/page-1.png")).toBe(true);
    expect(isStoredPath("42/")).toBe(false);
    expect(isStoredPath("original.webp")).toBe(false);
    expect(isStoredPath("_staging/abc.webp")).toBe(false);
    expect(isStoredPath("42/../secret.png")).toBe(false);
    expect(isStoredPath("42/nested/../../secret.png")).toBe(false);
    expect(isStoredPath("42\\secret.png")).toBe(false);
    expect(isStoredPath("42/pages/page-1.png")).toBe(true);
  });
});

describe("resolveStoredFilePath", () => {
  it.each(["../recipes.db", "42/../../secret.png", "", "/etc/passwd"])(
    "rejects unsafe path %j",
    (filename) => {
      expect(resolveStoredFilePath(makeImagesDir(), filename)).toBeNull();
    },
  );

  it("resolves flat missing names and staging paths lexically", () => {
    const imagesDir = makeImagesDir();

    expect(resolveStoredFilePath(imagesDir, "42.jpg")).toBe(
      path.join(imagesDir, "42.jpg"),
    );
    expect(resolveStoredFilePath(imagesDir, "_staging/abc.webp")).toBe(
      path.join(imagesDir, "_staging", "abc.webp"),
    );
  });

  it("resolves missing nested files when their existing parent is contained", () => {
    const imagesDir = makeImagesDir();
    fs.mkdirSync(path.join(imagesDir, "42"));

    expect(resolveStoredFilePath(imagesDir, "42/page-1.png")).toBe(
      path.join(imagesDir, "42", "page-1.png"),
    );
  });

  it("rejects an existing file symlink to a file outside the root", () => {
    const imagesDir = makeImagesDir();
    const outside = path.join(path.dirname(imagesDir), "outside.png");
    const link = path.join(imagesDir, "42.png");
    fs.writeFileSync(outside, "outside");
    fs.symlinkSync(outside, link);

    expect(resolveStoredFilePath(imagesDir, "42.png")).toBeNull();
  });

  it("rejects a child path through a recipe-directory symlink outside the root", () => {
    const imagesDir = makeImagesDir();
    const outsideDir = path.join(path.dirname(imagesDir), "outside");
    fs.mkdirSync(outsideDir);
    fs.symlinkSync(outsideDir, path.join(imagesDir, "42"), "dir");

    expect(resolveStoredFilePath(imagesDir, "42/page-1.png")).toBeNull();
  });

  it("rejects a nonexistent images root", () => {
    const imagesDir = path.join(os.tmpdir(), "recipedb-image-path-missing", "images");

    expect(resolveStoredFilePath(imagesDir, "42.jpg")).toBeNull();
  });
});
