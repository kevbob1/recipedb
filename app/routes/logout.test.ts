import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/session.server", () => ({
  buildClearSessionCookie: vi.fn(() => "session=; Max-Age=0"),
  shouldUseSecureCookie: vi.fn(() => false),
}));

import {
  buildClearSessionCookie,
  shouldUseSecureCookie,
} from "../lib/session.server";
import { action, default as LogoutRoute, loader } from "./logout";

function args(request: Request) {
  return { request } as never;
}

describe("logout route", () => {
  it("clears the session and redirects to login on POST", async () => {
    const response = await action(args(new Request("http://localhost/logout", {
      method: "POST",
    })));

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/login");
    expect(response.headers.get("Set-Cookie")).toBe("session=; Max-Age=0");
    expect(shouldUseSecureCookie).toHaveBeenCalled();
    expect(buildClearSessionCookie).toHaveBeenCalledWith({ secure: false });
  });

  it("returns 405 for GET and has no renderable route body", async () => {
    const response = await loader({} as never);
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
    expect(await response.text()).toBe("Use POST to sign out.");
    expect(LogoutRoute()).toBeNull();
  });
});
