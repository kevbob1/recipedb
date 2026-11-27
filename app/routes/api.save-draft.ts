/**
 * Action endpoint: save review state.
 *
 *   POST JSON      { draft, recipeId?            } -> { recipeId }
 *   POST JSON      { recipeId, intent: "delete"  } -> { recipeId, deleted: true }
 *   POST multipart { draft, image?, recipeId?    } -> { recipeId }
 *
 * New recipes come from URL/manual entries and from a scan whose ORIGINAL
 * capture still rides in the page (#28). Existing recipes come from the review
 * screen; its delete intent travels through the same endpoint.
 *
 * The pipeline is parse -> dispatch: app/lib/save-draft-http.server.ts turns
 * the body into a SaveCommand, app/lib/draft-store.server.ts owns validation
 * and persistence through executeSave. This module is the auth gate, the error
 * mapper, and nothing else — it never re-reads intent or a recipe id.
 */
import type { Route } from "./+types/api.save-draft";
import { requireAuth } from "../lib/auth.server";
import { executeSave } from "../lib/draft-store.server";
import { parseSaveBody } from "../lib/save-draft-http.server";
import { apiErrorResponse, apiFailure } from "../lib/api-error.server";

export async function action({ request }: Route.ActionArgs) {
  requireAuth(request, { isApi: true });
  if (request.method !== "POST") {
    return apiFailure(405, "method-not-allowed");
  }

  const command = await parseSaveBody(request);
  if ("error" in command) return command.error;

  try {
    return Response.json(executeSave(command));
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export function loader() {
  return apiFailure(405, "method-not-allowed");
}
