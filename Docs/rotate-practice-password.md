# Rotating the practice database password

**Target: the local practice database only.** That is the Compose service `db`, stored in the
named volume `refound-local-db` on your own laptop. It is not the showcase copy: the mentor's
demo data lives in `refound-demo-db` on Render (see the README, "Data stores"). Nothing here
can reach Render. The API's database host in `compose.yaml` is always `db`.

No password appears in this file. You type the new one yourself, at a hidden prompt.

## Why editing `.env` and restarting is not a rotation

The `postgres` image reads `POSTGRES_PASSWORD` **only when it first creates the data directory**.
On an existing volume, a new value in `.env` changes nothing inside the database.

We tried it (volume kept, `.env` changed, everything restarted):

| Check | Result |
|---|---|
| Old password | **still accepted** |
| The "new" password from `.env` | rejected |
| API `GET /api/items` | down. The API now sends a password the database never heard of |

So rotation has two halves: change the role **in the database** (`ALTER ROLE`), and change the
store the app reads (`.env`). Then prove it with a login, not by looking at the file.

## Steps (any teammate)

From the repo root, with the stack running (`docker compose up -d`):

```
bash scripts/rotate-local-db-password.sh
```

What [the script](../scripts/rotate-local-db-password.sh) does, step by step. You can also do
these by hand:

1. **Confirm the target is practice data.** It checks that the Compose project is `refound`, the
   volume is `refound-local-db`, the API's database host is `db`, and `db` is running. Otherwise
   it stops before changing anything.
2. **Ask for the new password** twice at a hidden prompt. It isn't echoed, logged or saved
   anywhere except `.env`. Use at least 12 characters and avoid `@ : / #`, quotes and spaces,
   because it goes inside a URL.
3. **Change the role in the database:**
   `ALTER ROLE "refound" WITH PASSWORD '…';`
   The SQL goes to `psql` over stdin, so the password is never on a command line, in the process
   list or in a file. `psql` runs inside the `db` container over its local socket, which is the
   image's own authorised admin method, so the old password isn't needed.
   By hand: `docker compose exec db psql -U refound -d refound`, then type `\password refound`.
4. **Update the store the app reads:** it replaces the `POSTGRES_PASSWORD=` line in `.env`
   (git-ignored). Compose builds the API's `DATABASE_URL` from it.
5. **Restart only the API:** `docker compose up -d --no-deps --force-recreate api`. The database
   keeps running, and no data is touched.
6. **Prove both sides:**
   - a login as `refound` with the **old** password over the network address `db` must be **rejected**
   - a login with the **new** password must be **accepted**
   - `GET /api/items`, a route that reads the database, must return **200**

   The test connects to host `db`, not `localhost`. The image *trusts* the local socket and
   `127.0.0.1` with no password at all, so a check there would pass whatever the password is.

## Result of our drill

Run on a fresh local practice stack (2026-12-01):

```
1. Target check
   compose project: refound | volume: refound-local-db | API database host: db
   OK: local practice database (Compose service 'db'), not the Render demo database.
2. New password taken from NEW_DB_PASSWORD (not printed)
3. ALTER ROLE refound in the practice database
   done
4. Update POSTGRES_PASSWORD in .env, restart only the api service
   done
5. Proof
   old password: rejected
   new password: accepted
   API back on the new password: GET /api/items -> 200 (this route reads the database)
Rotation complete. Neither password was printed.
```

## The demo database (Render)

This is a different procedure, and it isn't drilled here because that is the showcase copy. On
Render, use the database's own credential reset in the dashboard. Render then updates the
`DATABASE_URL` it injects into `refound-api`, so the store and the role change together.
Redeploy the API, then check `/api/health`.
