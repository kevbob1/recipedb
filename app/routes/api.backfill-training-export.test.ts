import { describe, expect, it } from "vitest";
import { mintToken } from "../lib/tokens.server";
import { withDb } from "../lib/testing/with-db";
import { action, loader } from "./api.backfill-training-export";

withDb();

function args(request: Request) {
  return {
    request,
    params: {},
    context: {},
    url: new URL(request.url),
    pattern: new URL(request.url).pathname,
  };
}

function request(method: string, token?: string): Request {
  return new Request("http://localhost/api/backfill/training-export", {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function expectUnauthorized(): void {
  try {
    action(args(request("POST")));
  } catch (error) {
    if (!(error instanceof Response)) throw error;
    expect(error.status).toBe(401);
    return;
  }
  throw new Error("Expected the route to reject unauthenticated requests.");
}

describe("training export route", () => {
  it("requires authentication and rejects GET with 405", async () => {
    expectUnauthorized();
    const response = loader();
    expect(response.status).toBe(405);
    expect(await response.json()).toEqual({ error: "method-not-allowed" });
    const token = mintToken("method test").secret;
    expect(action(args(request("GET", token))).status).toBe(405);
  });

  it("returns the authenticated export response", async () => {
    const token = mintToken("training export test").secret;
    const response = action(args(request("POST", token)));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/gzip");
    await response.body?.cancel();
  });
});
