import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { gunzipSync } from "node:zlib";
import tar from "tar-stream";
import { afterEach, describe, expect, it } from "vitest";
import { trainingExportResponse } from "./training-export-http.server";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "recipedb-training-export-"));
  tempDirs.push(dir);
  return dir;
}

function createTrainingDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE ocr_training_samples (
      recipe_id INTEGER NOT NULL,
      page_no INTEGER NOT NULL,
      image_filename TEXT,
      corrected_text TEXT,
      accepted_at INTEGER
    )
  `);
  return db;
}

function unpackTar(contents: Buffer): Promise<Map<string, Buffer>> {
  const extractor = tar.extract();
  return new Promise((resolve, reject) => {
    const files = new Map<string, Buffer>();
    extractor.on("entry", (header, stream, next) => {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: unknown) => {
        if (!Buffer.isBuffer(chunk)) throw new Error("tar entry emitted non-buffer data");
        chunks.push(chunk);
      });
      stream.on("end", () => {
        files.set(header.name, Buffer.concat(chunks));
        next();
      });
    });
    extractor.on("finish", () => resolve(files));
    extractor.on("error", reject);
    extractor.write(contents);
    extractor.end(() => undefined);
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("trainingExportResponse", () => {
  it("streams the accepted export as a gzipped tar archive", async () => {
    const dataDir = tempDir();
    mkdirSync(path.join(dataDir, "images", "42"), { recursive: true });
    writeFileSync(path.join(dataDir, "images", "42", "page-1.png"), "image bytes");
    const db = createTrainingDb();
    db.prepare(
      `INSERT INTO ocr_training_samples
         (recipe_id, page_no, image_filename, corrected_text, accepted_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(42, 1, "42/page-1.png", "Corrected OCR\n", 1);
    db.prepare(
      `INSERT INTO ocr_training_samples
         (recipe_id, page_no, image_filename, corrected_text, accepted_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(42, 2, "42/page-2.png", "unreviewed", null);

    try {
      const response = trainingExportResponse(dataDir, db);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/gzip");
      expect(response.headers.get("content-disposition")).toMatch(
        /^attachment; filename="recipedb-training-export-\d{8}T\d{6}Z\.tar\.gz"$/,
      );
      expect(response.headers.get("cache-control")).toBe("no-store");

      const compressed = Buffer.from(await response.arrayBuffer());
      const files = await unpackTar(gunzipSync(compressed));
      expect([...files.keys()]).toEqual([
        "images/",
        "ground-truth/",
        "images/42_page1.png",
        "ground-truth/42_page1.gt.txt",
        "filelist.txt",
        "README.md",
      ]);
      expect(files.get("images/42_page1.png")?.toString()).toBe("image bytes");
      expect(files.get("ground-truth/42_page1.gt.txt")?.toString()).toBe(
        "Corrected OCR\n",
      );
      expect(files.get("filelist.txt")?.toString()).toBe("42_page1\n");
      expect(files.get("README.md")?.toString()).toContain(
        "1 unreviewed row(s) across 1 recipe(s)",
      );
    } finally {
      db.close();
    }
  });

  it("rejects a pre-0003 database with a missing training table", () => {
    const db = new Database(":memory:");
    try {
      expect(() => trainingExportResponse(tempDir(), db)).toThrow(
        "ocr_training_samples table (migration 0003)",
      );
    } finally {
      db.close();
    }
  });

  it("rejects a database with missing training columns", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE ocr_training_samples (recipe_id INTEGER)");
    try {
      expect(() => trainingExportResponse(tempDir(), db)).toThrow(
        "missing column(s) page_no, image_filename, corrected_text, accepted_at",
      );
    } finally {
      db.close();
    }
  });

  it("cancels both archive streams without throwing", async () => {
    const db = createTrainingDb();
    try {
      const response = trainingExportResponse(tempDir(), db);
      await expect(response.body?.cancel()).resolves.toBeUndefined();
    } finally {
      db.close();
    }
  });
});
