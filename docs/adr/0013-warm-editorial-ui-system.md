# ADR-0013: Warm editorial UI system

Date: 2026-12-27
Status: Accepted

## Context

The app had no shared navigation, no design tokens, and per-route inline
style literals with duplicated colors, shells, buttons, and spacing. Home
stacked search, five filter surfaces, the cook-now input, category cards,
and the recipe list; Review was the only two-column screen. The result felt
cluttered and inconsistent across routes.

## Decision

- `app/lib/theme.ts` is the single source for palette, font stacks, radii,
  layout widths, and shared style objects (`inputStyle`, `primaryBtn`,
  `ghostBtn`, `dangerBtn`, `cardStyle`, `fieldLabelStyle`, `pageStyle`).
  Fonts are local stacks only (no external webfonts/assets).
- `app/components/AppShell.tsx` owns the persistent chrome: slim sticky top
  bar on desktop, mobile bottom tab bar (`Home`, `Add`, `Cook` pointing at
  `/#cook-now`), and the minimal document reset. `/login` hides the chrome.
  `app/root.tsx` wraps `<Outlet />` in `AppShell`; `links` stays `() => []`.
- Styles remain inline objects by default. Route-local `<style>` blocks stay
  the exception for properties a media query changes (the ADR-0009 pattern);
  a component-owned `<style>` block is allowed for the shell classes
  (`.app-*`). No global stylesheet file.
- Direction: warm editorial cookbook — cream page `#fdfcf8`, rust accent
  `#b04a2f`, serif display headings, system-ui controls.
- Home: one search row with a `<details>` Filters disclosure (inline panel
  on desktop, fixed bottom sheet on mobile; active-filter count badge),
  always-visible Favorites/Cook-now quick chips, compact category tiles,
  and typographic recipe rows.
- Review: keeps the 1120px two-column rail from ADR-0009, adds mobile
  `Edit` / `Scanned pages` pane tabs, and applies the editorial tokens to
  the route, `ReviewEditor`, and `ScanRail`.

## Consequences

- Shared tokens and chrome replace duplicated per-route literals; later UI
  work should extend `theme.ts` and `AppShell` rather than re-hardcoding.
- Responsive behavior in new screens follows the route-local `<style>`
  class pattern; media-query-controlled properties must not also be inline.
- Route tests keep accessible roles/labels while markup assertions follow
  the redesigned layout; patch coverage remains gated at 95%.
