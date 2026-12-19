import type { Route } from "./+types/api.recipes.$id";
import { apiFailure } from "../lib/api-error.server";
import { requireAuth } from "../lib/auth.server";
import { loadRecipeForRoute } from "../lib/recipe-read.server";

export function loader({ request, params }: Route.LoaderArgs) {
  requireAuth(request, { isApi: true });
  const result = loadRecipeForRoute(params.id);
  if (!result.ok) {
    return apiFailure(404, "not-found");
  }
  return Response.json(result.draft);
}

export function action({ request }: Route.ActionArgs) {
  requireAuth(request, { isApi: true });
  return apiFailure(405, "method-not-allowed");
}

// Resource route: exporting no `default`/`ErrorBoundary` component keeps React
// Router's handleResourceRequest in charge, which passes every loader/action
// Response through verbatim instead of rendering it through the document/error
// pipeline.
