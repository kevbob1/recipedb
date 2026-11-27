import type { Route } from "./+types/api.tokens";
import { apiFailure } from "../lib/api-error.server";
import { readSessionFromRequest } from "../lib/session.server";
import { listTokens, mintToken, revokeToken } from "../lib/tokens.server";

function unauthorized(): Response {
  return apiFailure(401, "unauthorized");
}

function hasCookieSession(request: Request): boolean {
  return readSessionFromRequest(request) !== null;
}

export function loader({ request }: Route.LoaderArgs) {
  if (!hasCookieSession(request)) return unauthorized();
  return Response.json(listTokens());
}

export async function action({ request }: Route.ActionArgs) {
  if (!hasCookieSession(request)) return unauthorized();

  if (request.method === "DELETE") {
    const rawId = new URL(request.url).searchParams.get("id");
    const id = rawId === null ? Number.NaN : Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      return apiFailure(400, "invalid-id");
    }
    if (!revokeToken(id)) {
      return apiFailure(404, "not-found");
    }
    return Response.json({ revoked: true });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiFailure(400, "invalid-json");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return apiFailure(400, "invalid-body");
  }
  const name = "name" in body && typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 64) {
    return apiFailure(400, "invalid-name");
  }
  return Response.json(mintToken(name), { status: 201 });
}

// Resource route: exporting no `default`/`ErrorBoundary` component keeps React
// Router's handleResourceRequest in charge, which passes every loader/action
// Response through verbatim — JSON 200/201/400/401/404 as-is — instead of
// rendering them through the document/error pipeline (which would turn the
// 401 into an HTML error page for clients like Restfox).
