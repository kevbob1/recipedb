# Runbook — Reprocess unreviewed scans for Column split

This operation applies the scan-only ingredient line parser to retained scans
without changing accepted training data or human review history. It targets
`sourceType='scan'` recipes with no accepted training sample and no
`save_events.capture_mode='revise'` event. Bare PDF uploads with no page rows
are included.

The reprocessor uses stored page OCR text when present. For legacy scans with no
page records, it uses non-empty recipe-level `raw_ocr_text` without running OCR;
otherwise recipes without page records are rasterized from the retained
`source.pdf` and OCR'd. A reprocess creates/replaces only machine-origin scan
state: samples remain unaccepted, and its save event is `reparse`, not `revise`.

## Preview, then execute

With the production image containing this feature deployed, start a port-forward
and set `RECIPEDB_TOKEN` to a minted bearer token (`RECIPEDB_PASSWORD=... npm run
token:create --silent -- "column split"`):

```bash
kubectl port-forward deploy/recipedb 3000:3000
RECIPEDB_TOKEN=<API_TOKEN> npm run reprocess:column-split -- --dry-run
RECIPEDB_TOKEN=<API_TOKEN> npm run reprocess:column-split
```

The dry run lists all planned targets and skipped accepted/revised recipes and
does not OCR or write data. Review that list before running the second command.
The execute command reports each result and exits nonzero if any recipe fails.
