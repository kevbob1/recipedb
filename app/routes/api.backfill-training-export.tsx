import type { Route } from "./+types/api.backfill-training-export";
import { requireAuth } from "../lib/auth.server";
import { trainingExportResponse } from "../lib/scan/training-export-http.server";

export function loader() {
  return Response.json({ error: "method-not-allowed" }, { status: 405 });
}

export function action({ request }: Route.ActionArgs) {
  requireAuth(request, { isApi: true });
  if (request.method !== "POST") {
    return Response.json({ error: "method-not-allowed" }, { status: 405 });
  }

  return trainingExportResponse();
}

// Resource route: keeping the module component-free preserves the action's
// binary response instead of sending it through the document pipeline.
