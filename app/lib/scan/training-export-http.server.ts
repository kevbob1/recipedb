import type Database from "better-sqlite3";
import { createGzip } from "node:zlib";
import tar from "tar-stream";
import { getDataDir, getRawSqlite } from "../../db/client.server";
import {
  appendTrainingExportToTar,
  collectTrainingExport,
} from "./training-export.server";

/**
 * Keep the binary response transport in the Scan module so the resource route
 * can stay component-free and preserve the archive response.
 */
export function trainingExportResponse(
  dataDir: string = getDataDir(),
  sqlite: Database.Database = getRawSqlite(),
): Response {
  const exportData = collectTrainingExport(dataDir, sqlite);
  const archive = tar.pack();
  const gzip = createGzip();
  archive.on("error", (error: Error) => gzip.destroy(error));
  archive.pipe(gzip);
  appendTrainingExportToTar(archive, exportData);
  archive.finalize();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      gzip.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
      gzip.on("end", () => controller.close());
      gzip.on("error", (error: Error) => controller.error(error));
    },
    cancel() {
      archive.destroy();
      gzip.destroy();
    },
  });

  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return new Response(body, {
    headers: {
      "content-type": "application/gzip",
      "content-disposition": `attachment; filename="recipedb-training-export-${stamp}.tar.gz"`,
      "cache-control": "no-store",
    },
  });
}
