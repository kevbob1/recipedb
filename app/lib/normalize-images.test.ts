import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { getDb, getImagesDir, getRawSqlite } from "../db/client.server";
import { ocrTrainingSamples, recipePages, recipes } from "../db/schema.server";
import { executeSave } from "./draft-store.server";
import { createDraft } from "./import";
import { normalizeImages } from "./normalize-images.server";
import { withDb } from "./testing/with-db";

withDb();

function makeRecipe(): number {
  return executeSave({
    kind: "new",
    draft: createDraft({ kind: "scan", text: "Test recipe" }),
  }).recipeId;
}

describe("normalizeImages", () => {
  it("moves flat cover names and deletes unreferenced files", () => {
    const recipeId = makeRecipe();
    fs.writeFileSync(path.join(getImagesDir(), "legacy.png"), "cover");
    getDb()
      .update(recipes)
      .set({ imageFilename: "legacy.png" })
      .where(eq(recipes.id, recipeId))
      .run();
    fs.mkdirSync(path.join(getImagesDir(), "_staging"), { recursive: true });
    fs.writeFileSync(path.join(getImagesDir(), "_staging", "orphan.webp"), "orphan");
    fs.writeFileSync(path.join(getImagesDir(), "unused.jpg"), "unused");

    const result = normalizeImages();
    expect(result).toEqual({
      moved: [{ recipeId, from: "legacy.png", to: `${recipeId}/original.png` }],
      failed: [],
      orphans: { deleted: ["_staging/orphan.webp", "unused.jpg"] },
    });
    expect(
      getDb()
        .select({ imageFilename: recipes.imageFilename })
        .from(recipes)
        .where(eq(recipes.id, recipeId))
        .get()?.imageFilename,
    ).toBe(`${recipeId}/original.png`);
    expect(fs.readFileSync(path.join(getImagesDir(), String(recipeId), "original.png"), "utf8"))
      .toBe("cover");
  });

  it("previews moves and orphans without changing files or database rows", () => {
    const recipeId = makeRecipe();
    fs.writeFileSync(path.join(getImagesDir(), "legacy.webp"), "cover");
    fs.writeFileSync(path.join(getImagesDir(), "orphan.png"), "orphan");
    getDb()
      .update(recipes)
      .set({ imageFilename: "legacy.webp" })
      .where(eq(recipes.id, recipeId))
      .run();

    const result = normalizeImages({ dryRun: true });
    expect(result).toMatchObject({
      moved: [{ recipeId, from: "legacy.webp", to: `${recipeId}/original.webp` }],
      failed: [],
      orphans: { reported: ["orphan.png"] },
    });
    expect(fs.existsSync(path.join(getImagesDir(), "legacy.webp"))).toBe(true);
    expect(fs.existsSync(path.join(getImagesDir(), "orphan.png"))).toBe(true);
    expect(
      getDb()
        .select({ imageFilename: recipes.imageFilename })
        .from(recipes)
        .where(eq(recipes.id, recipeId))
        .get()?.imageFilename,
    ).toBe("legacy.webp");
  });

  it("reports missing flat images and preserves orphans when requested", () => {
    const recipeId = makeRecipe();
    getDb()
      .update(recipes)
      .set({ imageFilename: "missing.jpeg" })
      .where(eq(recipes.id, recipeId))
      .run();
    fs.writeFileSync(path.join(getImagesDir(), "stray.jpeg"), "stray");

    const result = normalizeImages({ keepOrphans: true });
    expect(result.failed).toEqual([
      { recipeId, from: "missing.jpeg", reason: "source-missing" },
    ]);
    expect(result.orphans).toEqual({ reported: ["stray.jpeg"] });
    expect(fs.existsSync(path.join(getImagesDir(), "stray.jpeg"))).toBe(true);
    expect(
      getDb()
        .select({ imageFilename: recipes.imageFilename })
        .from(recipes)
        .where(eq(recipes.id, recipeId))
        .get()?.imageFilename,
    ).toBe("missing.jpeg");
  });

  it("reports a move failure without losing the source file", () => {
    const recipeId = makeRecipe();
    const source = path.join(getImagesDir(), "legacy.png");
    fs.writeFileSync(source, "cover");
    getDb()
      .update(recipes)
      .set({ imageFilename: "legacy.png" })
      .where(eq(recipes.id, recipeId))
      .run();
    const rename = vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw new Error("read-only filesystem");
    });

    try {
      const result = normalizeImages();
      expect(result.failed).toEqual([
        { recipeId, from: "legacy.png", reason: "read-only filesystem" },
      ]);
      expect(fs.readFileSync(source, "utf8")).toBe("cover");
    } finally {
      rename.mockRestore();
    }
  });

  it("rolls a moved image back when updating its database pointer fails", () => {
    const recipeId = makeRecipe();
    const source = path.join(getImagesDir(), "legacy.png");
    fs.writeFileSync(source, "cover");
    getDb()
      .update(recipes)
      .set({ imageFilename: "legacy.png" })
      .where(eq(recipes.id, recipeId))
      .run();
    const trigger = `fail_normalize_${recipeId}`;
    getRawSqlite().exec(
      `CREATE TRIGGER ${trigger} BEFORE UPDATE ON recipes BEGIN SELECT RAISE(FAIL, 'update blocked'); END`,
    );

    try {
      expect(normalizeImages().failed).toEqual([
        { recipeId, from: "legacy.png", reason: "update blocked" },
      ]);
      expect(fs.readFileSync(source, "utf8")).toBe("cover");
      expect(fs.existsSync(path.join(getImagesDir(), String(recipeId), "original.png"))).toBe(false);
    } finally {
      getRawSqlite().exec(`DROP TRIGGER ${trigger}`);
    }
  });

  it("ignores non-file directory entries and handles a missing images directory", () => {
    fs.writeFileSync(path.join(getImagesDir(), "target.png"), "target");
    fs.symlinkSync(
      path.join(getImagesDir(), "target.png"),
      path.join(getImagesDir(), "link.png"),
    );

    expect(normalizeImages({ keepOrphans: true }).orphans).toEqual({
      reported: ["target.png"],
    });

    fs.rmSync(getImagesDir(), { recursive: true, force: true });
    expect(normalizeImages().orphans).toEqual({ deleted: [] });
    fs.mkdirSync(getImagesDir(), { recursive: true });
  });

  it("keeps recipe-page and OCR-training captures referenced", () => {
    const recipeId = makeRecipe();
    getDb()
      .insert(recipePages)
      .values({
        recipeId,
        pageNo: 1,
        imageFilename: "page.png",
        rawOcrText: "page text",
      })
      .run();
    getDb()
      .insert(ocrTrainingSamples)
      .values({
        recipeId,
        pageNo: 1,
        imageFilename: "sample.png",
        rawOcrText: "sample text",
      })
      .run();
    fs.writeFileSync(path.join(getImagesDir(), "page.png"), "page");
    fs.writeFileSync(path.join(getImagesDir(), "sample.png"), "sample");
    fs.writeFileSync(path.join(getImagesDir(), "orphan.png"), "orphan");

    expect(normalizeImages({ keepOrphans: true }).orphans).toEqual({
      reported: ["orphan.png"],
    });
  });

  it("continues after an orphan unlink failure and records it", () => {
    const orphan = path.join(getImagesDir(), "orphan.png");
    fs.writeFileSync(orphan, "orphan");
    const unlink = vi.spyOn(fs, "unlinkSync").mockImplementation(() => {
      throw new Error("permission denied");
    });

    try {
      const result = normalizeImages();
      expect(result.failed).toContainEqual({
        recipeId: 0,
        from: "orphan.png",
        reason: "permission denied",
      });
      expect(result.orphans.deleted).toEqual([]);
      expect(fs.existsSync(orphan)).toBe(true);
    } finally {
      unlink.mockRestore();
    }
  });

  it("records non-Error orphan delete failures", () => {
    const orphan = path.join(getImagesDir(), "orphan.png");
    fs.writeFileSync(orphan, "orphan");
    const unlink = vi.spyOn(fs, "unlinkSync").mockImplementation(() => {
      throw "denied";
    });

    try {
      expect(normalizeImages().failed).toContainEqual({
        recipeId: 0,
        from: "orphan.png",
        reason: "orphan-delete-failed",
      });
    } finally {
      unlink.mockRestore();
    }
  });
});
