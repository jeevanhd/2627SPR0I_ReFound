#!/usr/bin/env bash
# Rotate the PRACTICE database password: the local Compose `db` (volume refound-local-db).
# Never the demo database on Render: this script only talks to the Compose service `db`.
#
#   bash scripts/rotate-local-db-password.sh
#
# Why a script and not "edit .env and restart": the postgres image reads POSTGRES_PASSWORD only
# when it FIRST creates the data directory. On an existing volume, a new .env value changes
# nothing in the database. The role password must be changed with ALTER ROLE.
#
# Neither password is printed, put on a command line, or written anywhere except your .env.
# The new one is typed at a hidden prompt (or passed as NEW_DB_PASSWORD for automation).
set -euo pipefail

ENV_FILE="${ENV_FILE:-.env}"                      # the local secret store the app reads (git-ignored)
compose() { docker compose --env-file "$ENV_FILE" "$@"; }

read_var() { { grep -E "^$1=" "$ENV_FILE" || true; } | tail -1 | cut -d= -f2-; }
DB_USER="$(read_var POSTGRES_USER)"; DB_USER="${DB_USER:-refound}"
DB_NAME="$(read_var POSTGRES_DB)";   DB_NAME="${DB_NAME:-refound}"
OLD_PW="$(read_var POSTGRES_PASSWORD)"

# 1. Confirm the target is practice data, not showcase data.
echo "1. Target check"
[ -f "$ENV_FILE" ] || { echo "   $ENV_FILE not found. Run from the repo root."; exit 1; }
[ -n "$OLD_PW" ] || { echo "   POSTGRES_PASSWORD is not set in $ENV_FILE."; exit 1; }
project="$(compose config --format json | grep -o '"name": *"[^"]*"' | head -1 | cut -d'"' -f4)"
volume="$(compose config --volumes)"
dbhost="$(compose config | grep -oE 'DATABASE_URL: postgres://[^ ]+' | sed -E 's#.*@([^:/]+).*#\1#')"
echo "   compose project: $project | volume: $volume | API database host: $dbhost"
[ "$dbhost" = "db" ] && [ "$volume" = "refound-local-db" ] || {
  echo "   Not the local practice database. Stopping."; exit 1; }
compose ps --status running db | grep -q db || { echo "   Start it first: docker compose up -d"; exit 1; }
echo "   OK: local practice database (Compose service 'db'), not the Render demo database."

# 2. New password: hidden prompt, never echoed or saved outside .env.
if [ -z "${NEW_DB_PASSWORD:-}" ]; then
  read -rsp "2. Type the new practice password (hidden): " NEW_DB_PASSWORD; echo
  read -rsp "   Type it again: " again; echo
  [ "$NEW_DB_PASSWORD" = "$again" ] || { echo "   They don't match. Nothing changed."; exit 1; }
else
  echo "2. New password taken from NEW_DB_PASSWORD (not printed)"
fi
[ "${#NEW_DB_PASSWORD}" -ge 12 ] || { echo "   Use at least 12 characters. Nothing changed."; exit 1; }
[ "$NEW_DB_PASSWORD" != "$OLD_PW" ] || { echo "   That is the current password. Nothing changed."; exit 1; }
case "$NEW_DB_PASSWORD" in *[@:/\ \#\'\"]*) echo "   Avoid @ : / # quotes and spaces (it goes in a URL). Nothing changed."; exit 1;; esac

# 3. Change the role IN THE DATABASE. The SQL goes over stdin, so the password is never in
#    a process list or a file. Inside the container, psql uses the local socket (the image's
#    own authorised method), so the old password isn't needed for this step.
echo "3. ALTER ROLE $DB_USER in the practice database"
printf "ALTER ROLE \"%s\" WITH PASSWORD '%s';\n" "$DB_USER" "$NEW_DB_PASSWORD" \
  | compose exec -T db psql -q -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" >/dev/null
echo "   done"

# 4. Update the store the app reads (.env), then restart ONLY the API.
echo "4. Update POSTGRES_PASSWORD in $ENV_FILE, restart only the api service"
tmp="$(mktemp)"; grep -vE '^POSTGRES_PASSWORD=' "$ENV_FILE" > "$tmp"
printf 'POSTGRES_PASSWORD=%s\n' "$NEW_DB_PASSWORD" >> "$tmp"; cat "$tmp" > "$ENV_FILE"; rm -f "$tmp"
compose up -d --no-deps --force-recreate api >/dev/null 2>&1
echo "   done"

# 5. Prove both sides. Connect to host `db`, the Docker network address the API uses. The image
#    TRUSTS the socket and 127.0.0.1 with no password at all, so testing those would prove nothing.
login() { PGPASSWORD="$1" compose exec -T -e PGPASSWORD db \
  psql -h db -U "$DB_USER" -d "$DB_NAME" -tAc 'select 1' >/dev/null 2>&1; }
echo "5. Proof"
if login "$OLD_PW"; then echo "   FAIL: the old password still works"; exit 1; fi
echo "   old password: rejected"
login "$NEW_DB_PASSWORD" || { echo "   FAIL: the new password does not work"; exit 1; }
echo "   new password: accepted"

port="$(read_var PORT)"; port="${port:-3000}"
for _ in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/api/items" || true)"
  [ "$code" = "200" ] && break; sleep 2
done
[ "$code" = "200" ] || { echo "   FAIL: API did not come back (GET /api/items -> $code)"; exit 1; }
echo "   API back on the new password: GET /api/items -> 200 (this route reads the database)"
echo "Rotation complete. Neither password was printed."
