import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-router", () => ({
  Links: () => null,
  Meta: () => null,
  Outlet: () => null,
  Scripts: () => null,
  ScrollRestoration: () => null,
  isRouteErrorResponse: () => false,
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

  it("renders the route outlet", () => {
    expect(renderToStaticMarkup(createElement(App))).toBe("");
  });
});
