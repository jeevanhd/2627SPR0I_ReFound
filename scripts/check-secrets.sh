#!/usr/bin/env sh
# History check for committed secrets. Free, no scanner: plain git.
# Searches EVERY commit on every branch (not just today's files), so a password that was
# committed and later deleted still shows up. Run from the repo root:  sh scripts/check-secrets.sh
#
# What it MISSES: a secret that does not look like VAR=value / a URL with a password / a key
# block (e.g. a bare token pasted into a comment), and anything in an image layer or chat log.
# It prints values it finds so you can judge them; never paste a REAL leak into a PR. Rotate first.

ALL=$(git rev-list --all)
echo "Commits scanned: $(echo "$ALL" | wc -l)"

echo; echo "1. .env files ever committed (only *.example is allowed):"
git log --all --name-only --pretty=format: | sort -u | grep -E '(^|/)\.env' | grep -v '\.example$' || echo "   none"

echo; echo "2. Values ever assigned to secret-named variables (should all be placeholders):"
git grep -hoE '(PASSWORD|SECRET|TOKEN|API_KEY)[A-Z_]*=[^ ]+' $ALL -- ':!*package-lock.json' 2>/dev/null \
  | sed 's/^[^:]*://' | sort -u | sed 's/^/   /'

echo; echo "3. Database URLs with an inline password:"
git grep -hoE 'postgres(ql)?://[^:/ ]+:[^@ ]+@[^ "]+' $ALL 2>/dev/null | sort -u | sed 's/^/   /'

echo; echo "4. Private keys:"
git grep -lE 'BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY' $ALL 2>/dev/null | sed 's/^/   /' || true
git grep -qE 'BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY' $ALL 2>/dev/null || echo "   none"
