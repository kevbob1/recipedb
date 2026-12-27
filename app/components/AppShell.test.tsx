import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { AppShell } from "./AppShell";

function renderAt(path: string) {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(AppShell, { children: "Screen content" }),
    ),
  );
}

describe("AppShell", () => {
  it("renders the primary desktop links and mobile tabs", () => {
    const markup = renderAt("/");

    expect(markup).toContain('aria-label="Primary navigation"');
    expect(markup).toContain('href="/"');
    expect(markup).toContain('href="/add"');
    expect(markup).toContain('href="/#cook-now"');
    expect(markup).toMatch(/<a[^>]*aria-current="page"[^>]*>Home<\/a>/);
    expect(markup).toContain("app-mobile-tabs");
    expect(markup).toContain("Screen content");
  });

  it("marks the matching Add navigation item as current", () => {
    const markup = renderAt("/add");

    expect(markup).toContain('class="app-nav-link app-nav-link-active"');
    expect(markup).toMatch(
      /<a[^>]*aria-current="page"[^>]*href="\/add"[^>]*>Add recipe<\/a>/,
    );
  });

  it("marks Cook current when the cook section is targeted", () => {
    const markup = renderAt("/#cook-now");

    expect(markup).toMatch(
      /<a[^>]*aria-current="location"[^>]*href="\/#cook-now"[^>]*>Cook<\/a>/,
    );
  });

  it("omits all shell chrome on the login route", () => {
    const markup = renderAt("/login");

    expect(markup).toContain("Screen content");
    expect(markup).toContain("margin: 0");
    expect(markup).not.toContain("app-header");
    expect(markup).not.toContain("app-mobile-tabs");
  });
});
