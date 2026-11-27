import type { Route } from "./+types/openapi";
import openApiSpec from "../../docs/openapi.yaml?raw";
import { apiFailure } from "../lib/api-error.server";

export function loader(_args: Route.LoaderArgs) {
  return new Response(openApiSpec, {
    headers: { "content-type": "text/yaml; charset=utf-8" },
  });
}

export function action() {
  return apiFailure(405, "method-not-allowed");
}

export default function OpenApiRoute() {
  return null;
}
