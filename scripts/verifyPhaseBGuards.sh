#!/usr/bin/env bash
# Phase B verification — confirms global write routes are guarded.
#
# Run:
#   bash scripts/verifyPhaseBGuards.sh
#
# Read-only HTTP probes (anonymous). Sends {} bodies; never reaches storage
# because the guard short-circuits with 401.

set -u
BASE="${BASE_URL:-http://localhost:5000}"
PASS=0
FAIL=0

check() {
  local method="$1" path="$2" expected="$3"
  local code
  code=$(curl -s -o /dev/null -w "%{http_code}" -X "$method" -H "Content-Type: application/json" -d '{}' "$BASE$path")
  if [ "$code" = "$expected" ]; then
    printf "  OK  %-7s %-65s -> %s\n" "$method" "$path" "$code"
    PASS=$((PASS+1))
  else
    printf "  FAIL %-6s %-65s -> %s (expected %s)\n" "$method" "$path" "$code" "$expected"
    FAIL=$((FAIL+1))
  fi
}

echo "=== Phase B: anonymous writes to global reference routes should return 401 ==="
check POST   "/api/companies"                                                  401
check POST   "/api/entity-aliases"                                             401
check DELETE "/api/entity-aliases/00000000-0000-0000-0000-000000000000"        401
check POST   "/api/companies/auto-resolve-tickers"                             401
check POST   "/api/companies/00000000-0000-0000-0000-000000000000/resolve-ticker" 401
check PATCH  "/api/companies/00000000-0000-0000-0000-000000000000"             401
check POST   "/api/pms-industry-schemes"                                       401
check POST   "/api/pms-industry-schemes/bulk"                                  401
check PATCH  "/api/pms-industry-schemes/00000000-0000-0000-0000-000000000000"  401
check DELETE "/api/pms-industry-schemes/00000000-0000-0000-0000-000000000000"  401
check POST   "/api/mf-manager-history"                                         401
check DELETE "/api/mf-manager-history/00000000-0000-0000-0000-000000000000"    401

echo ""
echo "=== Phase A regression: admin user-management routes still anonymous-401 ==="
check GET    "/api/admin/users"                                                401
check POST   "/api/admin/users/00000000-0000-0000-0000-000000000000/reset-password" 401
check DELETE "/api/admin/users/00000000-0000-0000-0000-000000000000"           401

echo ""
echo "Passed: $PASS   Failed: $FAIL"
exit $FAIL
