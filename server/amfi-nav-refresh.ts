import { randomUUID } from "node:crypto";
import { navCachePool } from "./db";
import { fetchAmfiCurrentNavs, type AmfiNavEntry } from "./mf-data";
import { createMeasuredPoolQuery } from "./measured-pool-query";

const LEASE_KEY = "amfi_nav_refresh:lease";
const CACHE_KEY = "amfi_nav_all_cache";
const query = createMeasuredPoolQuery(navCachePool, event =>
  console.warn("[amfi-db] " + JSON.stringify(event)));

/** Separate from stock discovery, its worker lease, and the tenant query pool. */
export function createNavRefreshWorker(deps: {
  query: typeof query;
  fetch: typeof fetchAmfiCurrentNavs;
  now?: () => number;
}) {
  let pending: Promise<void> | null = null;
  let nextCheck = 0;
  const now = deps.now || Date.now;
  async function refresh() {
    const owner = randomUUID();
    // DB time is authoritative across autoscale instances. A recent successful
    // save suppresses polling; incomplete feeds are retried every 15 minutes.
    const claim = await deps.query(`
      INSERT INTO system_cache (key, value, updated_at)
      SELECT $1, jsonb_build_object('ownerToken', $2::text,
        'expiresAt', NOW() + INTERVAL '2 minutes')::text, NOW()
      WHERE NOT EXISTS (SELECT 1 FROM app_settings
        WHERE key = $3 AND updated_at > NOW() - INTERVAL '15 minutes')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      WHERE (system_cache.value::jsonb ->> 'expiresAt')::timestamptz <= NOW()
      RETURNING key`, [LEASE_KEY, owner, CACHE_KEY]);
    if (!claim.rows.length) return;
    try {
      const navs = await deps.fetch({
        forceRefresh: true,
        persist: async (data) => {
          const saved = await deps.query(`
            WITH valid_lease AS MATERIALIZED (
              SELECT key FROM system_cache WHERE key = $1
                AND value::jsonb ->> 'ownerToken' = $2
                AND (value::jsonb ->> 'expiresAt')::timestamptz > NOW() FOR UPDATE
            )
            INSERT INTO app_settings (key, value_json, updated_at)
            SELECT $3, $4, NOW() WHERE EXISTS (SELECT 1 FROM valid_lease)
            ON CONFLICT (key) DO UPDATE
              SET value_json = EXCLUDED.value_json, updated_at = EXCLUDED.updated_at
            RETURNING key`, [LEASE_KEY, owner, CACHE_KEY, JSON.stringify(data)]);
          if (!saved.rows.length) throw new Error("NAV worker lease expired before save");
        },
      });
      console.log(`[amfi] Independent refresh saved ${navs.size} NAVs`);
    } finally {
      // A failed download retains the good snapshot, and retries after a minute.
      // Successful downloads are also protected by the cache timestamp above.
      await deps.query(`UPDATE system_cache SET value = jsonb_build_object(
        'ownerToken', $2::text, 'expiresAt', NOW() + INTERVAL '1 minute')::text,
        updated_at = NOW() WHERE key = $1 AND value::jsonb ->> 'ownerToken' = $2`,
      [LEASE_KEY, owner]);
    }
  }
  return function requestRefresh(): Promise<void> {
    if (pending) return pending;
    if (now() < nextCheck) return Promise.resolve();
    nextCheck = now() + 30_000;
    pending = refresh().catch(error => {
      console.warn("[amfi] Independent NAV refresh failed:", error?.message || "Unknown failure");
    }).finally(() => { pending = null; });
    return pending;
  };
}

export const requestAmfiNavRefresh = createNavRefreshWorker({ query, fetch: fetchAmfiCurrentNavs });

export async function loadAmfiNavSnapshot(): Promise<Record<string, AmfiNavEntry> | null> {
  const result = await query("SELECT value_json FROM app_settings WHERE key = $1", [CACHE_KEY], "nav-snapshot-read");
  const value = result.rows[0]?.value_json;
  return typeof value === "string" ? JSON.parse(value) : value || null;
}

export function startAmfiNavRefresh(): void {
  void requestAmfiNavRefresh();
  const timer = setInterval(() => void requestAmfiNavRefresh(), 60_000);
  timer.unref();
}