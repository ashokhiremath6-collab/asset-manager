import assert from "node:assert/strict";
import test from "node:test";
import {
  MARKET_REFRESH_COOLDOWN_MS,
  MARKET_REFRESH_LEASE_MS,
  advanceRefreshCursor,
  datedFeedProgress,
  isUnverifiedLegacyLondonGbp,
  leaseCanWrite,
  leaseIsActive,
  normalizeYahooCurrency,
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

test("bounded Screener runs carry the fair cursor to a deep tail", () => {
  const symbols = Array.from({ length: 48 }, (_, index) => `S${index}.NS`);
  const attempts: Record<string, string | null> = {};
  let cursor = 0;
  const visited: string[] = [];
  for (let run = 0; run < 8; run++) {
    const batch = orderRefreshSymbols(symbols, attempts, cursor).slice(0, 6);
    visited.push(...batch);
    batch.forEach((symbol) => { attempts[symbol] = `2026-09-15T15:00:0${run}.000Z`; });
    cursor = advanceRefreshCursor(cursor, batch.length, symbols.length);
  }
  assert.ok(visited.includes("S39.NS"), "a bounded healthy fallback must reach the tail");
  assert.equal(new Set(visited).size, visited.length, "fair batches must not repeat a prefix");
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

test("expired owner is fenced after a replacement lease claims progress", () => {
  const now = new Date("2026-09-15T15:10:00.000Z");
  const oldLease = {
    ownerToken: "old-worker",
    expiresAt: new Date(now.getTime() - 1).toISOString(),
  };
  const newLease = {
    ownerToken: "new-worker",
    expiresAt: new Date(now.getTime() + MARKET_REFRESH_LEASE_MS).toISOString(),
  };
  assert.equal(leaseIsActive(oldLease, now), false);
  assert.equal(leaseCanWrite(oldLease, "old-worker", now), false);
  assert.equal(leaseCanWrite(newLease, "old-worker", now), false);
  assert.equal(leaseCanWrite(newLease, "new-worker", now), true);
});

test("Yahoo London pence is normalized before currency upper-casing", () => {
  assert.deepEqual(normalizeYahooCurrency(55235, "GBp"), { price: 552.35, currency: "GBP" });
  assert.deepEqual(normalizeYahooCurrency(55235, "GBX"), { price: 552.35, currency: "GBP" });
  assert.deepEqual(normalizeYahooCurrency(552.35, "GBP"), { price: 552.35, currency: "GBP" });
});

test("legacy London GBP is rejected until a post-fix revision proves its unit", () => {
  assert.equal(isUnverifiedLegacyLondonGbp("VOD.L", "GBP", 15, 16), true);
  assert.equal(isUnverifiedLegacyLondonGbp("VOD.L", "GBP", 16, 16), false);
  assert.equal(isUnverifiedLegacyLondonGbp("VOD.L", "GBX", 15, 16), false);
  assert.equal(isUnverifiedLegacyLondonGbp("RELIANCE.NS", "GBP", 15, 16), false);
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