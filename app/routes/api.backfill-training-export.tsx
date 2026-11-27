import type { Route } from "./+types/api.backfill-training-export";
import { apiFailure } from "../lib/api-error.server";
import { requireAuth } from "../lib/auth.server";
import { trainingExportResponse } from "../lib/scan/training-export-http.server";

export function loader() {
  return apiFailure(405, "method-not-allowed");
}

export function action({ request }: Route.ActionArgs) {
  requireAuth(request, { isApi: true });
  if (request.method !== "POST") {
    return apiFailure(405, "method-not-allowed");
  }

  return trainingExportResponse();
}

// Resource route: keeping the module component-free preserves the action's
// binary response instead of sending it through the document pipeline.
