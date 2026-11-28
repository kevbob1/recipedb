# ADR-0007: One Scan reprocessing seam for backfill and reparse

Date: 2026-11-28
Status: Accepted — does not amend ADR-0004; inherits its rules

## Context

Three architecture reviews left scan reprocessing split across
`app/lib/backfill.server.ts` and `app/lib/scan/reparse.server.ts`. The split
was not a design: both files defined a byte-identical private `pageSources`
helper, both ran the same sequence — resolve page sources, resolve each stored
image, recognise, `createDraft({ kind: "scan" })`, `executeSave({ kind:
"revise" })` — and both were reached only through
`app/lib/backfill-http.server.ts`. Their differences are policy, not shape:
backfill rasterizes a retained source PDF and captures accepted samples;
reparse replaces edited page text without capturing acceptance.

The duplication cost more than lines. "What is a page source" and "reviewed
recipes need force" each had two owners, so the two workflows could drift
apart without either test failing. At the same time
`app/lib/scan/index.server.ts` described itself as the scan module's "sole
public entry" while not covering reparse at all, and backfill imported scan
submodules directly.

## Decision

Scan reprocessing is one module: `app/lib/scan/reprocess.server.ts`,
re-exported through `app/lib/scan/index.server.ts` so the barrel's claim is
true.

- **One entry, one result.** `reprocessScan({ recipeId, mode, force, dryRun })`
  runs the shared lifecycle. `mode` (`"backfill" | "reparse"`) selects policy:
  backfill rasterizes a source PDF when a recipe has no page rows, stamps
  `acceptedAt`, attaches page rows only on that branch, and verifies samples;
  reparse replaces page text and leaves review acceptance alone. The result is
  normalised to `revised | skipped | failed | planned` with an enumerated
  `reason`; `backfill-http.server.ts` maps that back onto the existing wire
  strings, so no client contract changes.
- **Eligibility has one owner.** `listReprocessTargets()` and the `dryRun`
  branch of `reprocessScan` apply the same not-a-scan, reviewed, and
  empty-OCR rules the live path applies. The HTTP adapter no longer
  re-derives dry-run status from a listing.
- **The old modules are gone.** `backfill.server.ts` and
  `reparse.server.ts` are deleted, not left as re-export shims.
- **The barrel stays acyclic.** `draft-store.server.ts` and
  `save-draft-http.server.ts` import the scan leaf modules
  (`storage.server`, `limits`) rather than the barrel. Internal modules import
  leaves; routes and tests import the barrel.
- **Inherited rules are unchanged.** One recipe per scanned PDF, per-page
  identity, a single revise per backfill, reviewed recipes requiring explicit
  force, one save event per `executeSave`, and the server-stamped recognized
  snapshot all still hold (ADR-0004, ADR-0006).

## Consequences

- Page-source resolution and the reviewed/force policy have one owner, so a
  change in one workflow cannot silently diverge from the other.
- Backfill and reparse read as modes of Reprocess rather than parallel flows;
  `GLOSSARY.md` defines the umbrella term and keeps Backfill as its
  machine-origin mode.
- Transport vocabulary (HTTP statuses, wire error strings, the fixed
  `/api/backfill/scan-ocr` route) lives only in the adapter.
- The consolidated `reprocess.server.test.ts` exercises both modes through the
  same interface and shares the recipe/page/recognise fixtures the two old
  test files duplicated.
- No behaviour change for the UI, the backfill script, or saved data.
