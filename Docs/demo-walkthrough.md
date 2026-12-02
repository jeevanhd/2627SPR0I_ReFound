# Demo walkthrough — what each step does, and why

Companion to [demo-commands.md](demo-commands.md). That page is the command
sheet; this one explains each step, what you should see, and what breaks if you
skip it. Read this once before the demo, then paste from the other page.

---

## Step 0 — the tools you need, and why only these

```
docker --version && docker compose version && node --version
```

The application runs in three containers, so Docker is the only thing that must
be installed for the app itself: PostgreSQL is a container, not something you
install on the laptop. Node on the host is only needed for the helper scripts
(`scripts/db-backup.sh`, `scripts/check-secrets.sh`), which run outside Docker.

This matters for a demo on someone else's machine: there is no "install Postgres
and create a database first" step to get wrong. The container brings its own.

## Step 1 — configuration, then start the stack

```
cp .env.example .env
```

`.env` is git-ignored, so the passwords never enter the repository. The template
holds placeholders that **must** be replaced:

| Variable | What it is, and why it matters |
|---|---|
| `POSTGRES_PASSWORD` | Password for the `db` container. Compose refuses to start without it. |
| `JWT_SECRET` | Signs every session token. The API refuses to boot with fewer than 32 characters, so a weak placeholder cannot silently ship. |
| `STAFF_PASSWORD` | Password for the desk account seeded on start. If it is missing, seeding fails and the API will not come up. |
| `PORT` / `WEB_PORT` | Host ports: 3000 for the API, 8080 for the web UI. |
| `VITE_API_URL` | Compiled into the web bundle at build time — the browser is what calls it, so it is the host's `localhost`, never the `db` or `api` service name. |

```
docker compose up --build -d
docker compose ps
```

Three services start:

- **`db`** — `postgres:16`, with a healthcheck running `pg_isready`. Data lives on
  the named volume `refound-local-db`, so stopping the stack does not lose rows.
- **`api`** — built from `backend/`. Its command applies the schema
  (`npm run db:init`), seeds the staff account (`npm run seed:staff`), then
  `exec`s the server. `exec` matters: it makes `node` PID 1, so `docker stop`
  reaches the server's shutdown handler instead of killing a shell.
- **`web`** — the built React app served by a small Node static server on 8080.

`api` waits for `db` to be **healthy**, and `web` waits for `api` to be healthy —
not merely started. Without that ordering the first page load can land on an API
that is still creating tables. The API's healthcheck calls `/api/health`, which
runs `SELECT 1`, so "healthy" here means "the database answers", not "the process
is alive".

`-d` runs it in the background so your terminal stays free for the demo.

## Step 2 — the demo records

```
docker compose exec api npm run seed:items
```

The stack seeds the schema and the staff account, but deliberately **not** the
sample items: your local database is yours to experiment in, and a reset should
give you an empty register rather than silently restoring rows you deleted.

`seed:items` loads the 24 records in `backend/db/sample-items.json` — the same
ones the UI was built against — and then moves the reference sequence past any
ref it just used, so the next item you register in the demo cannot collide with a
seeded `RF-…` code. It is idempotent: running it twice adds nothing the second
time.

Skip this and the student listing is empty, which is the first thing a viewer
sees. That is why it is a numbered step and not a footnote.

## Step 3 — a supervisor, for the audit trail

```
docker compose exec -e STAFF_ROLE=supervisor ... api npm run seed:staff
```

Two things this makes visible:

- **Staff accounts are never created through the API.** There is no "sign up as
  staff" endpoint, and the signup route hard-codes the `student` role, so nobody
  can promote themselves from the browser. Accounts come from a script that only
  runs where the environment variables are.
- **The logbook is supervisor-only.** A desk volunteer can act on records but
  cannot read the history of who did what; the API returns 403 to a `staff`
  account on `/api/audit`. Without a supervisor account, step 9 of the demo has
  nothing to show.

`-e` overrides the container's environment for that one command, so you can add a
supervisor without editing `.env` and restarting.

## Step 4 — prove it is up before anyone is watching

```
curl -s http://127.0.0.1:3000/api/health
curl -s http://127.0.0.1:3000/api/items | head -c 200
```

- `{"ok":true,"db":"up"}` means the API reached the database. If the database is
  gone this returns **503** with `"db":"down"` — the same path Render uses as its
  health check, so a dead database is never reported as healthy.
- The items call returning `{"items":[` with real rows proves step 2 worked and
  that the public endpoint does not need a login.

Opening http://localhost:8080 confirms the browser bundle was built with the right
API URL. A blank page or failed network calls at this point almost always mean
`VITE_API_URL` was wrong when the `web` image was built.

## Step 5 — the demo path, and the story each screen tells

| Screen | What the viewer should notice |
|---|---|
| `/signup` | Students create their own account; the role is not a field they can set. |
| `/items?q=bottle` | Public search by keyword, with category and location filters. No sign-in needed. |
| `/items/RF-0142` | Public detail. Only safe fields are shown — no owner names, no serial numbers. |
| Claim form | The answers (what it is, what only the owner would know) are **private**: they go to staff only. |
| `/staff/items/new` | Registering an item allocates the next `RF-…` reference from a database sequence inside the same transaction as the insert. |
| `/staff/claims` | The review queue shows the private answers, and approving one claim automatically closes the competing claims on that item with a reason the student can read. A rejection cannot be saved without a reason. |
| Handover | Refused unless the claim is approved **and** the identity check is recorded. That is the rule the incident is about. |
| `/claims` (student) | The student sees the outcome and the reason, not the internal notes. |
| `/staff/logbook` | Every action above is an audit row: who, what, when. |

The privacy claim is the one worth saying out loud: the public list and the
private claim answers come from different endpoints with different guards, so
there is no "hide it in the UI" step that a viewer has to trust.

## Step 6 — checks you can run live

```
docker compose exec api npm test
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/items       # 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/staff/items # 401
```

`npm test` runs the whole backend suite against the real PostgreSQL in the stack:
the staff slice, the student slice, and unit tests for validation. It prints the
count at the end; read the number off the run rather than trusting a figure in a
document, because it grows with every test someone adds. The two `curl`s
are the shortest possible proof that privacy is enforced server-side — the public
route answers without a token, the staff route refuses one.

`bash scripts/check-secrets.sh` scans the Git history for anything that looks
like a credential, which is worth showing once if the viewer asks whether
passwords are in the repository.

## Step 7 — reset, and why it is safe

```
docker compose down -v
```

This deletes only the volumes declared in `compose.yaml` — the local
`refound-local-db` on your machine. The deployed demo database on Render is a
different server, its URL is not in this repository, and no local command has it,
so a reset here cannot reach it. Use `down` without `-v` to stop and keep the
rows.

## Step 8 — a backup before anything risky

```
bash scripts/db-backup.sh
```

Free Render Postgres keeps no backups of its own and expires 30 days after
creation, so the dump is the only copy. Take one before a bulk change or a demo
you care about; [backups.md](backups.md) has the restore steps and the drill.

## Step 9 — when something is wrong

The symptom table in [demo-commands.md](demo-commands.md#9-if-something-is-wrong)
covers the failures that actually happen: a blank listing (step 2 skipped), an
API stuck unhealthy (the database is not up yet), a missing logbook (no
supervisor account), and a port already in use (`PORT=3001 WEB_PORT=8081 VITE_API_URL=http://localhost:3001` —
all three together, because the port is compiled into the web bundle).

The first thing to read is always `docker compose ps` — it distinguishes "not
started" from "started but failing its healthcheck" — and then
`docker compose logs api`.
