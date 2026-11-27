import type { Route } from "./+types/api.backfill-scan-ocr";
import { handleBackfillScanOcrRequest } from "../lib/backfill-http.server";

export function loader({ request }: Route.LoaderArgs) {
  return handleBackfillScanOcrRequest(request);
}

export function action({ request }: Route.ActionArgs) {
  return handleBackfillScanOcrRequest(request);
}

// Resource route: exporting no `default`/`ErrorBoundary` component keeps React
// Router's handleResourceRequest in charge, which passes every loader/action
// Response through verbatim — JSON 200/400/404 as-is — instead of rendering
// them through the document/error pipeline.
