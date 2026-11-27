import type { Route } from "./+types/api.adjustments";
import { apiFailure } from "../lib/api-error.server";
import { requireAuth } from "../lib/auth.server";
import { exportRecipeAdjustments } from "../lib/adjustments-http.server";

export function loader({ request }: Route.LoaderArgs) {
  requireAuth(request, { isApi: true });
  return exportRecipeAdjustments(new URL(request.url));
}

export function action({ request }: Route.ActionArgs) {
  requireAuth(request, { isApi: true });
  return apiFailure(405, "method-not-allowed");
}

// Resource route: exporting no `default`/`ErrorBoundary` component keeps React
// Router's handleResourceRequest in charge, which passes every loader/action
// Response through verbatim instead of rendering it through the document/error
// pipeline.
