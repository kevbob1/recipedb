# ADR-0011: Features deliberately declined for v1

Date: 2026-11-28
Status: Accepted

## Context

A feature-gap review against Mealie, Tandoor, Paprika, Mela, SuperCook, Copy
Me That, RecipeSage, KitchenOwl, Cookidoo, Samsung Food/Whisk and Nextcloud
Cookbook found features that are not a fit for this household. The household
is single, cooks from memory, and runs on a LAN. This record makes clear that
these features are not silently re-proposed without new household evidence.

## Decision

Declined 2026-11-01; reopen only with new household evidence.

| Feature | Why not |
|---|---|
| Shopping list | Noted as table-stakes everywhere, but this household cooks from memory; declined. |
| Meal planner | Same. No weekly grid, no ICS. |
| Pantry inventory | Data-entry burden kills pantry apps; declined before design. |
| In-app export/import | A deployment-level backup covers disaster recovery; export is a feature, declined. |
| Step-text timers | Cook mode + wake-lock is enough; no auto-parsed countdowns. |
| Ratings | Favorite boolean suffices for one household. |
| Offline / PWA | LAN-first usage; SSR is fine. |
| Nutrition auto-calc | Food-DB maintenance cost outweighs value; eyeballing works. |
| Exclusion filters ("without X") | Declined for v1 reverse search. |
| User-editable staples list | Rejected in favour of a hard-coded list (ADR-0003 C). |
| Duplicate merge | Still out of scope per GLOSSARY. |

## Consequences

- Re-proposal needs new evidence, not a new argument.
- Where a decline already has a canonical home, that home wins: duplicate
  merge is defined in `GLOSSARY.md`, and the hard-coded staples list plus
  "no exclusion filters" live in ADR-0003 §C.
- The competitive rationale is recorded here once and not maintained as
  market commentary.
