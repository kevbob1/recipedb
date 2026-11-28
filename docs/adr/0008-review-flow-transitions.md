# ADR-0008: One review-flow module for editor transitions

Date: 2026-11-28
Status: Accepted

## Context

The shared review editor serves both the Add flow and the saved-recipe review
route. OCR preview state, per-page text transitions, re-parsing, and save
payload construction were spread between the editor component, route helpers,
and a helper module named for page editing. This obscured which layer owned
interaction decisions and which layer owned the editable Draft.

## Decision

`app/lib/review-flow.ts` owns review interaction decisions and pure Draft
transitions. The reducer models OCR as idle, running, preview, or failed;
separate pure functions apply OCR, edit page text, and explicitly reparse page
text. The editor renders the flow and dispatches its events.

`ReviewEditor` keeps its existing `{ draft, setDraft, reOcr? }` props. The Add
flow and the review route continue to own the Draft and provide it to the
editor; review state does not absorb Draft ownership. Save payload creation
and the review save handler also live in the review-flow module.

The shared `joinPageText` helper lives in `app/lib/scan/page-text.ts`, where
both review transitions and server-side scan reprocessing can use it without
coupling server code to the editor's former helper module.

## Consequences

- OCR lifecycle and draft transitions have one client-safe, independently
  testable home.
- The editor remains a rendering surface, while Add and the review route keep
  their existing ownership and integration contracts.
- Scan reprocessing no longer imports a review-editor helper to join page
  text.
- Save payload construction and success handling can be tested without route
  or component rendering.
