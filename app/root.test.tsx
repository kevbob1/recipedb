import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-router", () => ({
  Links: () => null,
  Link: ({ to, children }: { to: string; children?: React.ReactNode }) =>
    createElement("a", { href: to }, children),
  Meta: () => null,
  Outlet: () => null,
  Scripts: () => null,
  ScrollRestoration: () => null,
  isRouteErrorResponse: () => false,
  useLocation: () => ({ pathname: "/", hash: "" }),
}));

import App, { Layout } from "./root";

describe("root route shell", () => {
  it("renders the document layout around route content", () => {
    const markup = renderToStaticMarkup(
      createElement(Layout, { children: "Route content" }),
    );

    expect(markup).toContain('<html lang="en">');
    expect(markup).toContain('<meta charSet="utf-8"/>');
    expect(markup).toContain("Route content");
  });

  it("wraps route content in the persistent navigation shell", () => {
    const markup = renderToStaticMarkup(createElement(App));

    expect(markup).toContain('aria-label="Primary navigation"');
    expect(markup).toContain('href="/"');
    expect(markup).toContain('href="/add"');
    expect(markup).toContain('href="/#cook-now"');
    expect(markup).toContain("app-mobile-tabs");
    expect(markup).toContain("Home");
    expect(markup).toContain("Add recipe");
    expect(markup).toContain("Cook");
  });
});
