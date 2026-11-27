/**
 * Action endpoint: URL import.
 *
 * POST { url: string } -> { draft: RecipeDraft, imageFilename: string|null }
 *
 * The Add flow fetches the page on the server, runs recipe-scrapers (or
 * falls back to JSON-LD), and returns the parsed draft. The browser never
 * sees the raw HTML.
 */
import type { Route } from "./+types/api.import-url";
import { importUrl } from "../lib/import.server";
import { requireAuth } from "../lib/auth.server";
import { apiErrorResponse, apiFailure } from "../lib/api-error.server";

export async function action({ request }: Route.ActionArgs) {
  // Auth gate: no valid session -> 401, before we touch the network.
  requireAuth(request, { isApi: true });
  if (request.method !== "POST") {
    return apiFailure(405, "method-not-allowed");
  }
  let body: { url?: string };
  try {
    body = (await request.json()) as { url?: string };
  } catch {
    return apiFailure(400, "bad-json");
  }
  const url = (body.url ?? "").trim();
  if (!url) {
    return apiFailure(400, "missing-url");
  }
  try {
    const result = await importUrl(url);
    return Response.json({
      draft: result.draft,
      imageFilename: result.imageFilename,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export function loader() {
  return apiFailure(405, "method-not-allowed");
}
