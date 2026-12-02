# Demo runbook — every command, in order

The command sheet. Each step is explained in
[demo-walkthrough.md](demo-walkthrough.md); this page is only the commands, so it
can be pasted while someone is watching.

Run everything from the repository root unless a step says otherwise.

## 0. Before you start (once per machine)

```
docker --version && docker compose version && node --version
```

You need Docker running, and Node 20 or newer for the scripts outside the
containers. Nothing else — no local PostgreSQL.

## 1. Start the stack

```
cp .env.example .env
```

Then edit `.env` and replace the three placeholders:
`POSTGRES_PASSWORD`, `JWT_SECRET`, `STAFF_PASSWORD`.

```
docker compose up --build -d
docker compose ps
```

Expected: `db` **healthy**, `api` **healthy**, `web` **running**.

## 2. Load the demo records

The stack seeds the schema and the staff account, but **not** the 24 sample
items. Without this step the student listing is empty.

```
docker compose exec api npm run seed:items
```

Expected: `Sample items: 24 added, 0 already present.`

## 3. Add a supervisor (only needed for the logbook)

```
docker compose exec \
  -e STAFF_EMAIL=supervisor@campus.edu \
  -e STAFF_PASSWORD='SupervisorPass123' \
  -e STAFF_NAME='Desk Supervisor' \
  -e STAFF_ROLE=supervisor \
  api npm run seed:staff
```

Expected: `Staff account ready: supervisor@campus.edu (role supervisor, …)`.

## 4. Prove it is alive

```
curl -s http://127.0.0.1:3000/api/health
curl -s http://127.0.0.1:3000/api/items | head -c 200
open http://localhost:8080
```

Expected: `{"ok":true,"db":"up"}`, a JSON list starting with `{"items":[`, and the
landing page in the browser.

## 5. The demo path

| # | Open | Sign in as | Do |
|---|---|---|---|
| 1 | http://localhost:8080 | — | Landing page |
| 2 | http://localhost:8080/signup | new student | Register with any email + 8-character password |
| 3 | http://localhost:8080/items?q=bottle | that student | Search the register |
| 4 | http://localhost:8080/items/RF-0142 | that student | Open the item, submit a claim |
| 5 | http://localhost:8080/login | Staff tab, `staff@campus.edu` | Staff desk |
| 6 | http://localhost:8080/staff/items/new | staff | Register a found item, note its new `RF-…` code |
| 7 | http://localhost:8080/staff/claims | staff | Approve the claim, then record the handover |
| 8 | http://localhost:8080/claims | student | The claim now reads approved / returned |
| 9 | http://localhost:8080/staff/logbook | supervisor | Every action above is in the audit trail |

## 6. Checks you can run while it is up

```
docker compose exec api npm test                        # the whole backend suite
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/items   # 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/staff/items  # 401 — staff only
bash scripts/check-secrets.sh                           # no secrets in Git history
```

## 7. Reset, or stop

```
docker compose down          # stop, keep the data
docker compose down -v       # stop and delete the local database volume
docker compose up --build -d # fresh, empty local database
```

The demo store on Render is a different database and is never touched by these.

## 8. Back up before anything risky

```
bash scripts/db-backup.sh
```

Writes `backups/refound-<timestamp>.sql.gz`. Restore and the drill are in
[backups.md](backups.md).

## 9. If something is wrong

| Symptom | Fix |
|---|---|
| `api` restarts in a loop, log says `Missing required environment variables` | `.env` was not created or a placeholder is blank — redo step 1 |
| `api` unhealthy, log says `database is unavailable` | `docker compose ps` — `db` is not healthy yet; wait, or `docker compose logs db` |
| Student listing is empty | step 2 was skipped |
| `/staff/logbook` is not visible | the account is not a supervisor — redo step 3 |
| `bind: address already in use` | something else holds 3000 or 8080: `PORT=3001 WEB_PORT=8081 VITE_API_URL=http://localhost:3001 docker compose up --build -d` |
| Staff login fails | the password is `STAFF_PASSWORD` from `.env`, not a guess |
