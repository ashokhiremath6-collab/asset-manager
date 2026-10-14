import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@shared/schema";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set");
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Bound connection establishment AND waiting for a free pooled client.
  // SQL/import duration is unchanged.
  connectionTimeoutMillis: 10_000,
  // Keep connections across 15-second workspace polls without keeping CLI
  // test processes alive after their work finishes.
  idleTimeoutMillis: 60_000,
  keepAlive: true,
  allowExitOnIdle: true,
});

// Prevent unhandled 'error' events (e.g. connection terminated by DB server
// during deployment restarts) from crashing the Node process. pg-pool emits
// an error event on idle clients; without a listener the process exits.
pool.on("error", (err) => {
  console.error("[db] idle client error — connection will be recycled:", err.message);
});

export const db = drizzle(pool, { schema });

// Reserve a small pool for public NAV cache reads/refreshes. Tenant imports and
// portfolio queries must not exhaust every connection available to NAV updates.
export const navCachePool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 2,
  connectionTimeoutMillis: 10_000,
  // The worker polls every 60 seconds; a 10-second idle lifetime discarded
  // every connection between polls and forced repeated cold handshakes.
  idleTimeoutMillis: 120_000,
  keepAlive: true,
  allowExitOnIdle: true,
  query_timeout: 15_000,
});
navCachePool.on("error", () => console.warn("[amfi] NAV cache connection recycled"));
