# recipedb

Single-household recipe organizer — MVP scaffold (ticket #9).

## Stack

- React Router v7 (framework mode, single `node server.js` process)
- TypeScript
- Drizzle ORM + better-sqlite3
- Vitest

## Layout

- `app/` — React Router app code
  - `db/schema.server.ts` — Drizzle schema (source of truth alongside GLOSSARY.md)
  - `db/client.server.ts` — better-sqlite3 + drizzle client
  - `db/migrate.server.ts` — migration runner (called before listen)
  - `db/schema.test.ts`, `db/migrate.test.ts` — Vitest tests
  - `lib/auth.server.ts` — reserved auth env (gate implemented in #12)
  - `lib/env.server.ts` — PORT/NODE_ENV
  - `routes/_index.tsx`, `routes/health.tsx` — minimal routes
- `drizzle/` — hand-written SQL migrations (incl. FTS5 virtual table)
- `server.js` — production entrypoint (runs migrations, then listens)
- `Dockerfile` — single-image build (full deploy lives in #13)

## /data layout

`DATA_DIR` (default `/data`, fall back to `./data` for local dev) holds:

- `recipes.db` — the SQLite database file (FTS5 index lives inside it)
- `images/` — recipe images (future ticket)
- `migrations-applied.json` — migration journal

The DB file path can be overridden with `RECIPEDB_DB_PATH`.

## Backup & restore

Backup is owned by the cluster deployment, not by this app: the release ships no
backup job, image tooling or chart values for it. Whatever backs up the
`recipedb-data` PVC must honour two app invariants:

- Restore `migrations-applied.json` beside `recipes.db`. Without it the server
  replays `0000_init` on boot and dies.
- Restore `images/` alongside the database, and delete any stale `recipes.db-wal`
  / `recipes.db-shm` in the restore target before starting. A raw copy taken
  over a live WAL is not a consistent backup.

## Auth env (reserved for ticket #12)

- `FAMILY_PASSWORD_HASH` — required in production
- `SESSION_SECRET` — required in production

Both are validated at startup; the app boots with a warning in dev if either is missing.

## Scripts

```
npm run dev          # react-router dev
npm run build        # react-router build
npm start            # node server.js (runs migrations first)
npm test             # vitest run
npm run typecheck    # tsc --noEmit
npm run db:generate  # drizzle-kit generate
npm run token:create --silent -- <name>  # mint an API token (RECIPEDB_PASSWORD, RECIPEDB_BASE)
```

### Minting an API token

API tokens have no UI — mint one with the family password. The script logs in
via `POST /login`, calls `POST /api/tokens`, and prints the `rdb_...` secret
**once** to stdout (set `RECIPEDB_PASSWORD` or enter it at the hidden prompt;
status messages go to stderr so `--silent` yields only the token). The name is a
label, max 64 chars, default `cli`. Target a server with `--base` or
`RECIPEDB_BASE`; the default is `http://localhost:3000`.

```bash
# against production (Node fetch needs the mkcert CA for *.k.pd.o)
NODE_EXTRA_CA_CERTS=~/.local/share/mkcert/rootCA.pem \
RECIPEDB_PASSWORD=<family-password> \
npm run token:create --silent -- --base https://recipedb.k.pd.o "scan backfill"

# or against a port-forward on a free local port
kubectl port-forward deploy/recipedb 3001:3000
RECIPEDB_PASSWORD=<family-password> \
npm run token:create --silent -- --base http://localhost:3001 "scan backfill"

# capture into a shell variable
TOKEN=$(RECIPEDB_PASSWORD=... npm run token:create --silent -- <name>)
```

`login failed (HTTP 404)` means the base URL is not recipedb (something else,
such as another app, is listening on that port) — point `--base` at the right
server, or use a different port-forward port. `login failed: incorrect password`
means the family password was rejected.

## Dev container (Docker)

Node/TS commands run in the container (`make help` lists all targets; VS Code
users can reopen in the container via `.devcontainer/devcontainer.json`):

```bash
make up        # dev server on http://127.0.0.1:3000 (Ctrl-C stops)
make test      # vitest run          make typecheck   # typegen + tsc
make build     # production build    make shell       # container shell
make down      # stop (dev DB + node_modules volumes persist)
```

Production still deploys only via `helm/recipedb` — this stack is dev-only.

## Domain source of truth

`GLOSSARY.md` defines the canonical domain terms. The schema, the FTS5
indexing choices, and the URL/import flows are all written to match.
