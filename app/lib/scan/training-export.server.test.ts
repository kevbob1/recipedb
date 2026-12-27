import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { collectTrainingExport } from "./training-export.server";

describe("collectTrainingExport", () => {
  it("exports an empty ground-truth file when accepted text is null", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "training-export-"));
    const sqlite = new Database(":memory:");
    try {
      sqlite.exec(`
        CREATE TABLE ocr_training_samples (
          recipe_id INTEGER NOT NULL,
          page_no INTEGER NOT NULL,
          image_filename TEXT,
          corrected_text TEXT,
          accepted_at INTEGER
        );
      `);
      sqlite
        .prepare(
          `INSERT INTO ocr_training_samples
           (recipe_id, page_no, image_filename, corrected_text, accepted_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(9, 1, "9/page.png", null, 1);
      const imageDir = path.join(dataDir, "images", "9");
      fs.mkdirSync(imageDir, { recursive: true });
      fs.writeFileSync(path.join(imageDir, "page.png"), Buffer.from("image"));

      const result = collectTrainingExport(dataDir, sqlite);
      expect(result.counts.exported).toBe(1);
      expect(
        result.entries.find((entry) => entry.path === "ground-truth/9_page1.gt.txt")
          ?.contents.toString(),
      ).toBe("");
    } finally {
      sqlite.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
