import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createNavRefreshWorker } from "./amfi-nav-refresh";
import { navCachePool } from "./db";

const suffix = `nav-worker-test-${process.pid}`;
const cacheKey = `${suffix}:cache`;
const leaseKey = `${suffix}:lease`;
const query = (text: string, values: unknown[]) => navCachePool.query(text, values.map(value =>
  value === "amfi_nav_all_cache" ? cacheKey : value === "amfi_nav_refresh:lease" ? leaseKey : value));
after(async () => {
  await query("DELETE FROM app_settings WHERE key = $1", [cacheKey]);
  await query("DELETE FROM system_cache WHERE key = $1", [leaseKey]);
  await navCachePool.end();
});

test("independent NAV workers serialize globally, persist atomically, and respect publication polling", async () => {
  let calls = 0;
  const fresh = { "100033": { nav: 924.28, date: "15-Sep-2026", schemeName: "Test fund", isinGrowth: null, isinDiv: null } };
  const fetch = async (options: any) => {
    calls++;
    await options.persist(fresh);
    return new Map(Object.entries(fresh));
  };
  await Promise.all([
    createNavRefreshWorker({ query, fetch })(),
    createNavRefreshWorker({ query, fetch })(),
  ]);
  assert.equal(calls, 1);
  const saved = await query("SELECT value_json FROM app_settings WHERE key = $1", [cacheKey]);
  assert.deepEqual(JSON.parse(saved.rows[0].value_json), fresh);
  await createNavRefreshWorker({ query, fetch })();
  assert.equal(calls, 1, "A new autoscale instance must honor the shared 15-minute cooldown");
});

test("provider and expired-lease failures preserve the previous saved snapshot", async () => {
  const before = (await query("SELECT value_json FROM app_settings WHERE key = $1", [cacheKey])).rows[0].value_json;
  const allowRetry = async () => {
    await query("UPDATE app_settings SET updated_at = NOW() - INTERVAL '16 minutes' WHERE key = $1", [cacheKey]);
    await query("UPDATE system_cache SET value = jsonb_build_object('expiresAt', NOW() - INTERVAL '1 minute')::text WHERE key = $1", [leaseKey]);
  };
  await allowRetry();
  await createNavRefreshWorker({ query, fetch: async () => { throw new Error("Test provider failure"); } })();
  assert.deepEqual((await query("SELECT value_json FROM app_settings WHERE key = $1", [cacheKey])).rows[0].value_json, before);
  await allowRetry();
  await createNavRefreshWorker({ query, fetch: async options => {
    await query("UPDATE system_cache SET value = jsonb_set(value::jsonb, '{expiresAt}', to_jsonb(NOW() - INTERVAL '1 minute'))::text WHERE key = $1", [leaseKey]);
    await options!.persist!({});
    return new Map();
  } })();
  assert.deepEqual((await query("SELECT value_json FROM app_settings WHERE key = $1", [cacheKey])).rows[0].value_json, before);
});