import { ImportSeamError } from "./import";
import { ImportError } from "./recipe-scrapers.server";
import { SaveError } from "./save-command";
import { ScanImageError } from "./scan/storage.server";

export function apiFailure(
  status: number,
  error: string,
  message?: string,
): Response {
  return Response.json(
    message === undefined ? { error } : { error, message },
    { status },
  );
}

export function apiErrorResponse(failure: unknown): Response {
  try {
    if (failure instanceof Response) return failure;
    if (failure instanceof ScanImageError) {
      const status =
        failure.code === "image-too-large" || failure.code === "pdf-too-large"
          ? 413
          : failure.code === "image-write-failed"
            ? 500
            : failure.code === "not-found" ||
                failure.code === "no-image" ||
                failure.code === "image-missing"
              ? 404
              : 400;
      return apiFailure(status, failure.code, failure.message);
    }
    if (failure instanceof SaveError) {
      return apiFailure(
        failure.code === "not-found" ? 404 : 400,
        failure.code,
        failure.message,
      );
    }
    if (failure instanceof ImportError) {
      return apiFailure(400, failure.code, failure.message);
    }
    if (failure instanceof ImportSeamError) {
      return apiFailure(400, failure.code, failure.message);
    }
    console.error(failure);
  } catch {
    try {
      console.error(failure);
    } catch {
      // Logging must not prevent returning the fallback response.
    }
  }

  try {
    return apiFailure(500, "internal");
  } catch {
    return new Response('{"error":"internal"}', {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
}
