#!/usr/bin/env node
/**
 * Usage: RECIPEDB_TOKEN=rdb_... npm run reprocess:column-split -- [--dry-run]
 * Run against a port-forward. See docs/runbook-column-split.md.
 */

const base = (process.env.RECIPEDB_BASE ?? "http://localhost:3000").replace(/\/+$/, "");
const token = process.env.RECIPEDB_TOKEN;
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--dry-run") || args.filter((arg) => arg === "--dry-run").length > 1) {
  console.error("usage: reprocess:column-split [--dry-run]");
  process.exit(1);
}
const dryRun = args.includes("--dry-run");

function fatal(message) {
  console.error(message);
  process.exit(1);
}

if (!token?.startsWith("rdb_")) {
  fatal("authentication failed; set RECIPEDB_TOKEN to an rdb_-prefixed API token");
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...options.headers, authorization: `Bearer ${token}` },
  });
  if (response.status === 401) fatal("authentication failed; check RECIPEDB_TOKEN");
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`HTTP ${response.status}: invalid JSON response`);
  }
  return { response, data };
}

let listing;
try {
  const result = await requestJson(`${base}/api/backfill/scan-ocr?mode=column-split`);
  if (!result.response.ok) fatal(`could not list targets (HTTP ${result.response.status})`);
  listing = result.data;
} catch (error) {
  fatal(`could not list targets: ${error instanceof Error ? error.message : "request failed"}`);
}
if (!Array.isArray(listing?.targets) || !Array.isArray(listing?.skipped)) {
  fatal("could not list targets (invalid JSON response)");
}

console.log(`Targets (${listing.targets.length}):`);
for (const target of listing.targets) console.log(`  ${target.id}\t${target.title}`);
console.log(`Skipped (${listing.skipped.length}):`);
for (const item of listing.skipped) console.log(`  ${item.id}\t${item.reason}`);
if (dryRun) process.exit(0);

let revised = 0;
let failed = 0;
let skipped = 0;
for (const target of listing.targets) {
  try {
    const { response, data } = await requestJson(`${base}/api/backfill/scan-ocr`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ recipeId: target.id, mode: "column-split" }),
      signal: AbortSignal.timeout(5 * 60 * 1000),
    });
    const detail = data?.error ?? data?.reason;
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
    }
    const status = data?.status ?? "completed";
    console.log(
      `${target.id}\t${target.title}\t${status}${
        (status === "error" || status === "failed") && detail ? `: ${detail}` : ""
      }`,
    );
    if (status === "skipped") skipped += 1;
    else if (status === "error" || status === "failed") failed += 1;
    else revised += 1;
  } catch (error) {
    console.error(`${target.id}\t${target.title}\terror: ${error instanceof Error ? error.message : "request failed"}`);
    failed += 1;
  }
}
console.log(`Summary: revised=${revised} skipped=${skipped} failed=${failed}`);
if (failed > 0) process.exitCode = 1;
