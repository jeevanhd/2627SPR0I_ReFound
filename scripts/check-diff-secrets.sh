#!/usr/bin/env bash
# Commit check: fail if the lines a change ADDS look like a real secret. Free, plain git + grep.
#
#   bash scripts/check-diff-secrets.sh [base]     # base defaults to origin/main
#
# Runs in CI on every pull request (.github/workflows/ci.yml, job "Secret check").
# It catches:
#   1. a database URL with an inline password that isn't a known placeholder
#      e.g. postgres://refound:<the-real-password>@db:5432/refound
#   2. NAME=value where NAME ends in PASSWORD / SECRET / TOKEN / API_KEY and the value isn't
#      a placeholder (replace-..., change-..., <...>, ${...}, ci-only-..., empty)
#   3. a real .env file being added (only *.example is allowed)
#   4. a private key block
# It never prints the value it found, so the CI log doesn't become the leak.
#
# It MISSES: a secret that doesn't match these shapes (a bare token in a comment, a password
# under another variable name, base64 blobs), secrets already in older commits (use
# scripts/check-secrets.sh for history), and anything in images, logs or chat.
# A green check is not proof that no secret is in the repo.
#
# A fake value that has to be in a test can carry the marker  secret-scan: allow  on its line.
set -uo pipefail

BASE="${1:-origin/main}"
RANGE="$(git merge-base "$BASE" HEAD 2>/dev/null || echo "$BASE")"

# Lines added by this change (not removed or unchanged ones), without Windows line endings.
added() {
  git diff --unified=0 "$RANGE" HEAD -- . ':!*package-lock.json' \
    | grep -E '^[+][^+]' | grep -v 'secret-scan: allow' | cut -c2- | tr -d '\015'
}

# Values we know are not secrets.
is_placeholder() {
  case "$1" in
    ""|'${'*|'<'*|'...'|'***'|replace-*|change-*|your-*|ci-only-*|*placeholder*) return 0 ;;
    DEMO_PASSWORD|PASSWORD|password|refound) return 0 ;;  # refound = documented local default
  esac
  return 1
}

fail=0
say() { echo "FAIL: $*"; fail=1; }

# 1. database URLs with an inline password
while IFS= read -r pw; do
  is_placeholder "$pw" || say "a database URL with a real-looking password was added (value not shown)"
done < <(added | grep -oE 'postgres(ql)?://[^:/@ ]+:[^@ ]+@' | sed -E 's#^[^:]+://[^:]+:##; s#@$##')

# 2. secret-named variables given a real-looking value
while IFS= read -r pair; do
  name="${pair%%=*}"; value="${pair#*=}"; value="${value%\"}"; value="${value#\"}"
  is_placeholder "$value" || say "$name was given a real-looking value (value not shown)"
done < <(added | grep -oE '\b[A-Z_]*(PASSWORD|SECRET|TOKEN|API_KEY)[A-Z_]*=[^ ]*')

# 3. real .env files
for f in $(git diff --name-only --diff-filter=A "$RANGE" HEAD | grep -E '(^|/)[.]env' | grep -v '[.]example$'); do
  say "$f is an env file; commit a .example with placeholders instead"
done

# 4. private keys
if added | grep -qE 'BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY'; then say "a private key block was added"; fi

[ "$fail" -eq 0 ] && echo "Secret check passed: no secret-looking values in the lines added since $(git rev-parse --short "$RANGE")."
exit "$fail"
