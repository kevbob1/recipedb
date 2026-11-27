/**
 * Scan module: HTTP transport for POST /api/re-ocr (#28).
 *
 * Kept inside the Scan module (and behind its `.server` entry) so the route
 * module stays a thin adapter and this helper — which drags `auth.server`
 * along — can never be pulled into the client bundle.
 */
import { requireAuth } from "../auth.server";
import { apiErrorResponse, apiFailure } from "../api-error.server";
import { ingest } from "./recognize-node.server";
import {
  readStoredImage,
  reocrRecipe,
} from "./storage.server";

export async function handleReOcrRequest(request: Request): Promise<Response> {
  requireAuth(request, { isApi: true });
  if (request.method !== "POST") {
    return apiFailure(405, "method-not-allowed");
  }

  let body: { id?: unknown };
  try {
    body = (await request.json()) as { id?: unknown };
  } catch {
    return apiFailure(400, "bad-json");
  }
  const id = typeof body.id === "number" ? body.id : Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return apiFailure(400, "bad-id");
  }

  try {
    const result = await reocrRecipe(id, ingest);
    return Response.json(result);
  } catch (err) {
    return apiErrorResponse(err);
  }
}

/**
 * Serve a retained scan artifact (page raster, original capture, or source
 * PDF) to the authenticated browser: the per-page review editor displays page
 * images straight from the store that retains them (ADR-0004). Read-only.
 */
export function handleScanImageRequest(
  request: Request,
  filename: string,
): Response {
  requireAuth(request, { isApi: true });
  if (request.method !== "GET") {
    return apiFailure(405, "method-not-allowed");
  }
  const image = readStoredImage(filename);
  if (!image) {
    return apiFailure(404, "not-found");
  }
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "content-type": image.contentType,
      // Same origin only; short TTL because a revise can replace the bytes.
      "cache-control": "private, max-age=300",
    },
  });
}
