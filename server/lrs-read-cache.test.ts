import assert from "node:assert/strict";
import { test } from "node:test";
import { LrsReadCache } from "./lrs-read-cache";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("holdings, headline and category readers share one in-flight calculation", async () => {
  const cache = new LrsReadCache<number[]>();
  const pending = deferred<number[]>();
  let reads = 0;
  const load = () => { reads++; return pending.promise; };
  const requests = Array.from({ length: 3 }, () => cache.read("tenant", "user", "1", load));
  await Promise.resolve();
  assert.equal(reads, 1);
  pending.resolve([123]);
  assert.deepEqual(await Promise.all(requests), [[123], [123], [123]]);
  assert.deepEqual(await cache.read("tenant", "user", "1", load), [123]);
  assert.equal(reads, 1);
});

test("TTL starts at completion, and a slow pending read is not duplicated", async () => {
  let now = 0;
  const cache = new LrsReadCache<number>(5, 100, () => now);
  const pending = deferred<number>();
  let reads = 0;
  const first = cache.read("t", "u", "1", () => { reads++; return pending.promise; });
  now = 100;
  const second = cache.read("t", "u", "1", async () => { reads++; return 2; });
  pending.resolve(1);
  assert.deepEqual(await Promise.all([first, second]), [1, 1]);
  now = 104;
  assert.equal(await cache.read("t", "u", "1", async () => ++reads), 1);
  now = 105;
  assert.equal(await cache.read("t", "u", "1", async () => ++reads), 2);
});

test("tenants and users cannot share cached financial rows", async () => {
  const cache = new LrsReadCache<string>();
  assert.equal(await cache.read("a", "u1", "1", async () => "a/u1"), "a/u1");
  assert.equal(await cache.read("a", "u2", "1", async () => "a/u2"), "a/u2");
  assert.equal(await cache.read("b", "u1", "1", async () => "b/u1"), "b/u1");
  assert.equal(await cache.read("a", "u1", "1", async () => "wrong"), "a/u1");
});

test("a write on another server changes the durable revision and forces a fresh read", async () => {
  const cache = new LrsReadCache<number>();
  assert.equal(await cache.read("t", "u", "1", async () => 1), 1);
  assert.equal(await cache.read("t", "u", "2", async () => 2), 2);
});

test("local write invalidation refreshes all users, but not other workspaces", async () => {
  const cache = new LrsReadCache<number>();
  await cache.read("a", "u1", "1", async () => 1);
  await cache.read("a", "u2", "1", async () => 1);
  await cache.read("b", "u1", "1", async () => 1);
  cache.invalidateTenant("a");
  assert.equal(await cache.read("a", "u1", "1", async () => 2), 2);
  assert.equal(await cache.read("a", "u2", "1", async () => 2), 2);
  assert.equal(await cache.read("b", "u1", "1", async () => 2), 1);
});

test("a read spanning a write cannot repopulate or overwrite the new cache", async () => {
  const cache = new LrsReadCache<number>();
  const pending = deferred<number>();
  const old = cache.read("t", "u", "1", () => pending.promise);
  cache.invalidateTenant("t");
  assert.equal(await cache.read("t", "u", "1", async () => 2), 2);
  pending.resolve(1);
  assert.equal(await old, 1);
  assert.equal(await cache.read("t", "u", "1", async () => 3), 2);
});

test("a pending read from an older revision cannot overwrite the newer revision", async () => {
  const cache = new LrsReadCache<number>();
  const pending = deferred<number>();
  const old = cache.read("t", "u", "1", () => pending.promise);
  assert.equal(await cache.read("t", "u", "2", async () => 2), 2);
  pending.resolve(1);
  await old;
  assert.equal(await cache.read("t", "u", "2", async () => 3), 2);
});

test("failed calculations are not cached as missing or empty holdings", async () => {
  const cache = new LrsReadCache<number>();
  await assert.rejects(cache.read("t", "u", "1", async () => { throw new Error("read failed"); }), /read failed/);
  assert.equal(await cache.read("t", "u", "1", async () => 2), 2);
});

test("an older failed read cannot remove a successful newer read", async () => {
  const cache = new LrsReadCache<number>();
  const pending = deferred<number>();
  const old = cache.read("t", "u", "1", () => pending.promise);
  const assertion = assert.rejects(old, /old failed/);
  assert.equal(await cache.read("t", "u", "2", async () => 2), 2);
  pending.reject(new Error("old failed"));
  await assertion;
  assert.equal(await cache.read("t", "u", "2", async () => 3), 2);
});

test("each consumer gets independent nested rows and preserved Date values", async () => {
  const cache = new LrsReadCache<Array<{ amount: number; valuation: { date: Date } }>>();
  const load = async () => [{ amount: 10, valuation: { date: new Date("2026-09-30") } }];
  const first = await cache.read("t", "u", "1", load);
  first[0].amount = 999;
  first[0].valuation.date.setFullYear(2000);
  const second = await cache.read("t", "u", "1", load);
  assert.equal(second[0].amount, 10);
  assert.equal(second[0].valuation.date.getUTCFullYear(), 2026);
});

test("cache capacity is bounded and evicts the oldest entry", async () => {
  const cache = new LrsReadCache<number>(5_000, 2);
  await cache.read("a", "u", "1", async () => 1);
  await cache.read("b", "u", "1", async () => 2);
  await cache.read("c", "u", "1", async () => 3);
  assert.equal(await cache.read("a", "u", "1", async () => 4), 4);
});
