import { describe, expect, it } from "vitest";
import { action, default as OpenApiRoute, loader } from "./openapi";

describe("OpenAPI route", () => {
  it("serves the specification as YAML", async () => {
    const response = loader({} as never);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/yaml; charset=utf-8");
    expect(await response.text()).toContain("openapi:");
  });

  it("rejects unsupported methods and does not render a page", async () => {
    const response = action();
    expect(response.status).toBe(405);
    expect(OpenApiRoute()).toBeNull();
  });
});
