import { navCachePool } from "./db";
import { boundedPoolQuery } from "./bounded-pool-query";

/** Public, exact-scheme market evidence only; no investor or holding data. */
export const datedNavCache = {
  async read(key: string): Promise<string | null> {
    try {
      const result = await boundedPoolQuery(navCachePool,
        "SELECT value FROM system_cache WHERE key=$1", [key], 750);
      return result.rows[0]?.value ?? null;
    } catch {
      console.warn("[dated-nav-cache] Historical NAV cache read unavailable");
      return null;
    }
  },
  async write(key: string, value: string): Promise<void> {
    try {
      await boundedPoolQuery(navCachePool,
        "INSERT INTO system_cache (key,value,updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()",
        [key, value], 750);
    } catch {
      console.warn("[dated-nav-cache] Historical NAV cache save unavailable");
    }
  },
};
