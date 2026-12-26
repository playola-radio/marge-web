#!/usr/bin/env bash
# Brings up the local demo environment described in factory/DEMO.md.
# Safe to re-run: each run rebuilds the demo database from scratch.
#
# Data: with MARGE_PROD_DATABASE_URL set, a read-only copy of production;
# otherwise the sample factory push in scripts/demo-seed.json.
set -euo pipefail
cd "$(dirname "$0")/.."

SECRETS_FILE="$HOME/factory/secrets.env"
if [ -z "${MARGE_PROD_DATABASE_URL:-}" ] && [ -f "$SECRETS_FILE" ]; then
  # Pick out the one line; the file is never sourced, so no other secret in it
  # (such as a GitHub App key) is evaluated or passed on.
  MARGE_PROD_DATABASE_URL=$(sed -n -E \
    "s/^(export[[:space:]]+)?MARGE_PROD_DATABASE_URL=[\"']?([^\"']*)[\"']?[[:space:]]*$/\2/p" \
    "$SECRETS_FILE" | tail -n 1)
fi

compose() { docker compose -p marge-demo -f docker-compose.demo.yml "$@"; }

echo "==> Starting demo Postgres (localhost:5433)"
compose up -d --wait postgres

echo "==> Recreating database marge_demo"
compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres \
  -c "DROP DATABASE IF EXISTS marge_demo WITH (FORCE)" \
  -c "CREATE DATABASE marge_demo"

if [ -n "${MARGE_PROD_DATABASE_URL:-}" ]; then
  echo "==> Copying production into marge_demo (read-only on production)"
  # Every production command runs in a read-only session. Relay sessions in
  # kv_store (sealed sign-in codes) are left out; only the factory snapshot row
  # is copied, and the PR reviewer's tables come over empty (no private pull
  # request content). Nothing is written to disk.
  # shellcheck disable=SC2016 # $PROD_URL expands inside the container
  PROD_URL="$MARGE_PROD_DATABASE_URL" compose exec -T -e PROD_URL postgres sh -c '
    set -eo pipefail
    RO="-c default_transaction_read_only=on"
    PGOPTIONS="$RO" pg_dump --format=custom --no-owner --no-acl \
      --exclude-table-data=kv_store --exclude-table-data='"'"'pr_reviewer_*'"'"' \
      --dbname="$PROD_URL" |
      pg_restore --no-owner --no-acl --exit-on-error -U postgres -d marge_demo
    PGOPTIONS="$RO" psql "$PROD_URL" -qAt -v ON_ERROR_STOP=1 \
      -c "COPY (SELECT key, val, expires_at FROM kv_store WHERE key = '"'"'factory:snapshot'"'"') TO STDOUT" |
      psql -q -v ON_ERROR_STOP=1 -U postgres -d marge_demo -c "COPY kv_store FROM STDIN"
  '
  DATA_SOURCE="production copy"
else
  echo "==> MARGE_PROD_DATABASE_URL not set; using sample data"
  DATA_SOURCE="sample data"
fi

echo "==> Building, migrating and starting server + client"
compose up -d --build --wait server client

if [ "$DATA_SOURCE" = "sample data" ]; then
  echo "==> Seeding a sample factory push"
  # The repos' checkedAt times are written as if it were 2026-12-03T18:42:31Z;
  # move them to now, keeping their offsets, so Repos reads "checked 3 min ago".
  compose exec -T server node -e '
    let text = "";
    process.stdin.on("data", (chunk) => (text += chunk));
    process.stdin.on("end", () => {
      const seed = JSON.parse(text);
      const shift = Date.now() - Date.parse("2026-12-03T18:42:31.000Z");
      for (const repo of seed.snapshot.repos ?? []) {
        if (repo.checkedAt) {
          repo.checkedAt = new Date(Date.parse(repo.checkedAt) + shift).toISOString();
        }
      }
      process.stdout.write(JSON.stringify(seed));
    });
  ' <scripts/demo-seed.json |
    curl -fsS -X POST http://localhost:3030/v1/factory/sync \
      -H "Authorization: Bearer demo-factory-token" \
      -H "Content-Type: application/json" \
      --data-binary @-
fi

curl -fsS -o /dev/null http://localhost:3030/v1/healthCheck
curl -fsS -o /dev/null http://localhost:5180/

echo "==> Resetting the PR reviewer's canned GitHub, git cache and LLM outage switch"
compose exec -T server rm -rf /tmp/marge-pr-reviewer-github /tmp/marge-pr-reviewer /tmp/marge-demo-llm-outage

PR_PATH="playola-demo/station-scheduler/pulls/42"
TOKEN=$(curl -fsS -X POST http://localhost:3030/v1/auth/dev-login |
  sed -n 's/.*"margeToken":"\([^"]*\)".*/\1/p')
# Fails the bring-up unless the route answers as expected (200 by default;
# 503 means off) and, when given, its body contains the expected text.
check_route() {
  local what=$1 path=$2 expect=${3:-200} expect_body=${4:-} body status
  echo "==> Checking $what (GET $path)"
  body=$(mktemp)
  status=$(curl -sS -o "$body" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" \
    "http://localhost:3030$path" || true)
  if [ "$status" != "$expect" ] ||
    { [ -n "$expect_body" ] && ! grep -qF "$expect_body" "$body"; }; then
    echo >&2
    echo "ERROR: $what answered HTTP $status, not $expect${expect_body:+ with $expect_body}:" >&2
    cat "$body" >&2
    echo >&2
    echo "The reviewer logs why it is off at startup:" >&2
    compose logs server | grep pr_reviewer >&2 || true
    rm -f "$body"
    exit 1
  fi
  rm -f "$body"
}
check_route "the PR reviewer is on" "/v1/pr-reviewer/$PR_PATH/runs/latest"
check_route "PR reviewer questions are on" "/v1/pr-reviewer/$PR_PATH/threads"
check_route "the factory list carries owner answers" "/v1/factory/snapshot" 200 \
  '"answers":'
check_route "the factory's repos are on" "/v1/factory/repos"
# No such check, so the route's own 404 (not 503, and not Express's 404 for a
# missing route) shows the repo-check routes are on.
check_route "repo checks are on" \
  "/v1/factory/repo-checks/00000000-0000-4000-8000-000000000000" 404 \
  '"error":"not_found"'

echo
echo "Demo environment ready ($DATA_SOURCE)."
echo "Record at: http://localhost:5180/dev-user  (signs in as dev@marge.local)"
echo "PR reviewer: http://localhost:5180/pr-reviewer/$PR_PATH"
echo "Repos:       http://localhost:5180/factory/repos"
echo "Add a repo:  http://localhost:5180/factory/repos/add  (answer with: make demo-factory-answer)"
echo "  (second user: http://localhost:5180/dev-user?as=second in another browser profile)"
echo "API:       http://localhost:3030"
echo "Postgres:  postgres://postgres:demo@localhost:5433/marge_demo"
