# ADR-0010: Backup is a deployment concern, not an app feature

Date: 2026-11-28
Status: Accepted

## Context

The release keeps SQLite on a single `recipedb-data` PersistentVolumeClaim
annotated `helm.sh/resource-policy: keep`. A raw file copy taken over a live WAL
is not a consistent backup, so some snapshot mechanism is required.

An earlier pass made that the app's job: a chart CronJob and ssh Secret, an
orchestrator script, an online-backup helper, `openssh-client` and `rsync` in
the runtime image, and a seam test asserting the wiring. It worked, but it made
every app image carry tooling for a cluster-level concern and made this
repository the owner of retention, key handling and restore drills for one
workload.

## Decision

Backup, retention and restore drills are owned by the cluster deployment's
backup solution, once for all workloads. This app ships no backup job, no backup
chart values, no backup scripts, and no ssh or rsync in its images.

The app's contribution is documentation, not machinery: two restore invariants
that any backup of `recipedb-data` must honour.

- `migrations-applied.json` must be restored beside `recipes.db`; without it the
  server replays `0000_init` on boot and dies.
- `images/` must be restored with the database, and any stale
  `recipes.db-wal`/`recipes.db-shm` must be deleted from the restore target
  first.

## Consequences

- The runtime image carries only what serving needs; `poppler-utils` stays
  because PDF scans are rasterized server-side.
- The PVC keeps `resource-policy: keep`, so `helm uninstall` cannot delete
  recipes — and the chart implies no backup regime either way.
- Restore verification and drills belong to the deployment solution; an
  unconfigured cluster is that solution's gap to surface, not this app's.
- The seam test and its guarantees are gone with the feature. The invariants
  above are documented, not asserted.
- If the deployment solution ever needs app cooperation — quiescing, an
  endpoint, a pre-backup hook — that is a new decision and a new ADR.
