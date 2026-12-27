import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/session.server", () => ({
  readSessionFromRequest: vi.fn(),
  shouldUseSecureCookie: vi.fn(() => false),
}));

vi.mock("../lib/auth.server", () => ({
  assertHashIsArgon2id: vi.fn(),
  buildSessionCookie: vi.fn(() => "session=test"),
  verifyPassword: vi.fn(),
}));

import {
  assertHashIsArgon2id,
  buildSessionCookie,
  verifyPassword,
} from "../lib/auth.server";
import { readSessionFromRequest } from "../lib/session.server";
import { action, default as LoginRoute, loader, meta } from "./login";

function args(request: Request) {
  return { request } as never;
}

function loginRequest(fields: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new Request("http://localhost/login", { method: "POST", body: form });
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe("login route", () => {
  it("defines the sign-in page title", () => {
    expect(meta({} as never)).toEqual([{ title: "Sign in — recipedb" }]);
  });

  it("keeps an unauthenticated request on the login page and redirects a session", async () => {
    vi.mocked(readSessionFromRequest).mockReturnValueOnce(null);
    expect(await loader(args(new Request("http://localhost/login")))).toBeNull();

    vi.mocked(readSessionFromRequest).mockReturnValueOnce({} as never);
    const response = await loader(args(new Request("http://localhost/login")));
    if (!response) throw new Error("Expected an authenticated-session redirect");
    expect(response).toMatchObject({ status: 302, headers: expect.any(Headers) });
    expect(response.headers.get("Location")).toBe("/");
  });

  it("renders the password form and safely carries the requested path", () => {
    const router = createMemoryRouter(
      [{ path: "/login", element: <LoginRoute /> }],
      { initialEntries: ["/login?next=%2Frecipes%2F42"] },
    );
    const html = renderToStaticMarkup(<RouterProvider router={router} />);
    expect(html).toContain("Enter the family password to continue.");
    expect(html).toContain('name="next" value="/recipes/42"');
    expect(html).toContain('type="password"');
  });

  it.each([
    ["bad-password", "Bad password", "#805b00"],
    ["auth-not-configured", "FAMILY_PASSWORD_HASH is not set.", "#9a3030"],
  ] as const)("renders the %s action message", async (error, message, color) => {
    const formData = new FormData();
    const router = createMemoryRouter(
      [{
        path: "/login",
        element: <LoginRoute />,
        action: () => ({
          ok: false,
          error,
          message,
        }),
      }],
      { initialEntries: ["/login"] },
    );
    await router.navigate("/login", { formMethod: "post", formData });

    const html = renderToStaticMarkup(<RouterProvider router={router} />);
    expect(html).toContain(message);
    expect(html).toContain(color);
  });

  it("reports missing and invalid server password configuration", async () => {
    vi.stubEnv("FAMILY_PASSWORD_HASH", "");
    const missing = await action(args(loginRequest({ password: "x" })));
    expect(missing).toMatchObject({
      ok: false,
      error: "auth-not-configured",
    });

    vi.stubEnv("FAMILY_PASSWORD_HASH", "not-an-argon-hash");
    vi.mocked(assertHashIsArgon2id).mockImplementationOnce(() => {
      throw new Error("Invalid password hash");
    });
    const invalid = await action(args(loginRequest({ password: "x" })));
    expect(invalid).toMatchObject({
      ok: false,
      error: "auth-not-configured",
      message: "Invalid password hash",
    });
    expect(verifyPassword).not.toHaveBeenCalled();
  });

  it("rejects a bad password", async () => {
    vi.stubEnv("FAMILY_PASSWORD_HASH", "$argon2id$valid");
    vi.mocked(verifyPassword).mockResolvedValueOnce(false);

    await expect(
      action(args(loginRequest({ password: "wrong", next: "/recipes" }))),
    ).resolves.toMatchObject({
      ok: false,
      error: "bad-password",
      message: "That password didn't match. Try again.",
    });
  });

  it.each([
    ["/recipes/42", "/recipes/42"],
    ["", "/"],
    ["https://evil.example", "/"],
    ["//evil.example", "/"],
  ])("redirects valid credentials from next=%s to %s", async (next, location) => {
    vi.stubEnv("FAMILY_PASSWORD_HASH", "$argon2id$valid");
    vi.mocked(verifyPassword).mockResolvedValueOnce(true);

    let thrown: unknown;
    try {
      await action(args(loginRequest({ password: "correct", next })));
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).status).toBe(302);
    expect((thrown as Response).headers.get("Location")).toBe(location);
    expect((thrown as Response).headers.get("Set-Cookie")).toBe("session=test");
    expect(buildSessionCookie).toHaveBeenCalledWith(
      expect.any(Number),
      { secure: false },
    );
  });
});
