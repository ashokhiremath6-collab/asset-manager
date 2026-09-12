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
});

// Prevent unhandled 'error' events (e.g. connection terminated by DB server
// during deployment restarts) from crashing the Node process. pg-pool emits
// an error event on idle clients; without a listener the process exits.
pool.on("error", (err) => {
  console.error("[db] idle client error — connection will be recycled:", err.message);
});

export const db = drizzle(pool, { schema });
