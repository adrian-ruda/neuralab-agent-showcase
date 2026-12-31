#!/usr/bin/env bash
# Applies the schema to an empty database and runs the workflow's queries on it.
# Connection comes from the usual PG* variables. Use a disposable database.
set -euo pipefail
cd "$(dirname "$0")/.."

actual=$(mktemp)
trap 'rm -f "$actual"' EXIT

psql -X -q -v ON_ERROR_STOP=1 -f sql/schema.sql
{ node test/print-queries.js; cat test/integration.sql; } |
  psql -X -q -A -t -v ON_ERROR_STOP=1 >"$actual"

diff -u test/integration.expected "$actual"
echo "integration: ok"
