import assert from "node:assert/strict";
import test from "node:test";
import {
  MARKET_REFRESH_COOLDOWN_MS,
  MARKET_REFRESH_LEASE_MS,
  advanceRefreshCursor,
  datedFeedProgress,
  orderRefreshSymbols,
  refreshCooldownRemaining,
  refreshWorkerStatus,
} from "./market-data-refresh";

test("fair ordering gives an unattempted tail symbol a turn", () => {
  const symbols = Array.from({ length: 60 }, (_, index) => `S${index}.NS`);
  const attemptedAtBySymbol = Object.fromEntries(
    symbols.slice(0, 40).map((symbol) => [symbol, "2026-09-15T15:00:00.000Z"]),
  );
  const order = orderRefreshSymbols(symbols, attemptedAtBySymbol);
  assert.equal(order[0], "S40.NS");
  assert.equal(order.slice(0, 20).every((symbol) => Number(symbol.slice(1, -3)) >= 40), true);
});

test("fair ordering rotates equal-age symbols with the durable cursor", () => {
  const symbols = ["A.NS", "B.NS", "C.NS"];
  assert.deepEqual(orderRefreshSymbols(symbols, {}, 0), ["A.NS", "B.NS", "C.NS"]);
  assert.deepEqual(orderRefreshSymbols(symbols, {}, 1), ["B.NS", "C.NS", "A.NS"]);
  assert.equal(advanceRefreshCursor(1, 2, 3), 0);
});

test("worker lease distinguishes active and abandoned attempts", () => {
  const now = new Date("2026-09-15T15:10:00.000Z");
  assert.equal(refreshWorkerStatus({
    status: "in_progress",
    heartbeatAt: new Date(now.getTime() - MARKET_REFRESH_LEASE_MS + 1).toISOString(),
  }, now), "in_progress");
  assert.equal(refreshWorkerStatus({
    status: "in_progress",
    heartbeatAt: new Date(now.getTime() - MARKET_REFRESH_LEASE_MS - 1).toISOString(),
  }, now), "abandoned");
  assert.equal(refreshCooldownRemaining(
    new Date(now.getTime() - MARKET_REFRESH_COOLDOWN_MS + 1).toISOString(),
    now,
  ) > 0, true);
});

test("dated feed progress separates missing and stale values", () => {
  const progress = datedFeedProgress(
    {
      "A.NS": { date: "2026-09-15" },
      "B.NS": { date: "2026-09-07" },
    },
    ["A.NS", "B.NS", "C.NS"],
    (value) => value?.date || null,
    () => "2026-09-15",
  );
  assert.deepEqual(progress, {
    expected: 3,
    observed: 2,
    current: 1,
    missing: 1,
    stale: 1,
    latestDate: "2026-09-15",
    expectedDate: "2026-09-15",
  });
});