# ADR-0009: Review page image rail

Date: 2026-11-28
Status: Accepted

## Context

The review page (`/recipes/:id/review`) rendered per-page Scan images inline,
below all form fields and above the OCR textareas, inside a single 720px
column. Comparing OCR text against the scanned ink meant scrolling back and
forth.

## Decision

The review route, not the shared `ReviewEditor`, owns the two-column layout.
`.re-layout` is one column below 1120px and `minmax(0, 1fr) 360px` at 1120px
and above; the page container widens from 720px to 1120px.

`app/routes/scan-rail.tsx` (`ScanRail`) renders images in a sticky right-hand
rail (`position: sticky`, `top: 12px`, `max-height: calc(100dvh - 24px)`,
with its own scroll). Each image sits in a fixed `aspectRatio: "210 / 297"`
box and links to the raw image for zoom. `PageReviewEditor` keeps only the
per-page OCR textareas; page text and images never share a component again.

The Add flow is deliberately excluded. It uses the same `ReviewEditor` inside
a 640px column, and its photo path builds pages with `imageFilename: ""`, so
it has no images to show.

This is the repository's first CSS. It is a route-local `<style>` island, not
a global stylesheet; `app/root.tsx` keeps `links: () => []`. Inline styles
outrank class selectors, so a property that a media query must change cannot
stay inline.

The names here are "review layout" and "scan rail". This is unrelated to the
on-disk "image layout" in ADR-0004 and the backfill runbook.

## Consequences

- Images sit beside the text on wide screens; on narrow screens they follow
  the page content instead of sitting mid-form.
- The review page is the only 1120px-wide page in an app whose other pages
  are 720px or 640px.
- OCR text and its page image are no longer adjacent; comparison is by
  scrolling the sticky rail. Scroll-synced highlighting was considered and
  not built.
- Layout uses classes for the two containers and inline style objects for
  everything else. A future UI change needing a breakpoint follows this
  pattern or writes a new ADR.
- Tests pin the rail markup (`app/routes/scan-rail.test.tsx`) and that
  `ReviewEditor` renders no `<img>`; the breakpoint itself has no automated
  test.
