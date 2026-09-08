import assert from "node:assert/strict";
import test from "node:test";
import { DashboardResponseCache, dashboardScopeKey } from "./dashboard-response-cache";

test("dashboard cache keys isolate tenants and canonicalize entity scope", () => {
  assert.notEqual(
    dashboardScopeKey("tenant-a", ["entity-1"], false),
    dashboardScopeKey("tenant-b", ["entity-1"], false),
  );
  assert.equal(
    dashboardScopeKey("tenant-a", ["entity-2", "entity-1", "entity-1"], true),
    dashboardScopeKey("tenant-a", ["entity-1", "entity-2"], true),
  );
  assert.notEqual(
    dashboardScopeKey("tenant-a", ["entity-1"], false),
    dashboardScopeKey("tenant-a", ["entity-1"], true),
  );
});

test("dashboard cache expires at its correction freshness boundary", () => {
  const cache = new DashboardResponseCache<{ total: number }>(2_000);
  const key = dashboardScopeKey("tenant-a", [], false);
  cache.set(key, { total: 10 }, 1_000);
  assert.deepEqual(cache.get(key, 2_999), { total: 10 });
  assert.equal(cache.get(key, 3_000), undefined);
});

test("tenant invalidation never removes another tenant's response", () => {
  const cache = new DashboardResponseCache<number>();
  const a = dashboardScopeKey("tenant-a", [], false);
  const b = dashboardScopeKey("tenant-b", [], false);
  cache.set(a, 1, 1_000);
  cache.set(b, 2, 1_000);
  cache.invalidateTenant("tenant-a");
  assert.equal(cache.get(a, 1_001), undefined);
  assert.equal(cache.get(b, 1_001), 2);
});

test("an in-flight response cannot repopulate the cache after a mutation", () => {
  const cache = new DashboardResponseCache<number>();
  const key = dashboardScopeKey("tenant-a", [], false);
  const beforeWrite = cache.generation;
  cache.invalidateTenant("tenant-a");
  cache.set(key, 100, 1_000, beforeWrite);
  assert.equal(cache.get(key, 1_001), undefined);
  cache.set(key, 75, 1_002, cache.generation);
  assert.equal(cache.get(key, 1_003), 75);
});

test("dashboard cache remains bounded and evicts the oldest scope", () => {
  const cache = new DashboardResponseCache<number>(2_000, 2);
  const first = dashboardScopeKey("tenant-a", ["one"], false);
  const second = dashboardScopeKey("tenant-a", ["two"], false);
  const third = dashboardScopeKey("tenant-a", ["three"], false);
  cache.set(first, 1, 1_000);
  cache.set(second, 2, 1_001);
  cache.set(third, 3, 1_002);
  assert.equal(cache.get(first, 1_003), undefined);
  assert.equal(cache.get(second, 1_003), 2);
  assert.equal(cache.get(third, 1_003), 3);
});