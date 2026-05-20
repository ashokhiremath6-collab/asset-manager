/**
 * Phase A verification — confirms system-admin model is correctly wired.
 *
 * Run:
 *   npx tsx scripts/verifySystemAdminGuard.ts
 *
 * Safe to run multiple times. Read-only against the database except for
 * reporting. Does not modify any data.
 */

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "../shared/schema";

const ASHOK_USER_ID = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const PREVIOUS_HARDCODED_ADMIN_UUID = "c06e9493-9ccd-4578-aa88-276bed0fa12c";

async function run() {
  if (!process.env.DATABASE_URL) {
    console.error("[verify] DATABASE_URL not set");
    process.exit(1);
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema });

  let failures = 0;

  // 1) Column exists and is NOT NULL DEFAULT false
  const colCheck = await pool.query(`
    SELECT column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_name = 'users' AND column_name = 'is_system_admin'
  `);
  if (colCheck.rowCount !== 1) {
    console.error("[verify] FAIL: users.is_system_admin column missing");
    failures++;
  } else {
    const c = colCheck.rows[0];
    console.log(`[verify] OK: users.is_system_admin (${c.data_type}, nullable=${c.is_nullable}, default=${c.column_default})`);
    if (c.is_nullable !== "NO") { console.error("[verify] FAIL: column should be NOT NULL"); failures++; }
    if (!String(c.column_default).startsWith("false")) { console.error("[verify] FAIL: default should be false"); failures++; }
  }

  // 2) Ashok is marked as system admin
  const [ashok] = await db.select().from(schema.users).where(eq(schema.users.id, ASHOK_USER_ID));
  if (!ashok) {
    console.error(`[verify] FAIL: Ashok (${ASHOK_USER_ID}) not found`);
    failures++;
  } else if (ashok.username !== "Ashok") {
    console.error(`[verify] FAIL: user ${ASHOK_USER_ID} has unexpected username '${ashok.username}'`);
    failures++;
  } else if (ashok.isSystemAdmin !== true) {
    console.error(`[verify] FAIL: Ashok is_system_admin should be true, got ${ashok.isSystemAdmin}`);
    failures++;
  } else {
    console.log(`[verify] OK: Ashok (username='Ashok', id=${ASHOK_USER_ID}) is_system_admin=true`);
  }

  // 3) No other user has is_system_admin = true
  const allAdmins = await db.select().from(schema.users).where(eq(schema.users.isSystemAdmin, true));
  const unexpectedAdmins = allAdmins.filter((u) => u.id !== ASHOK_USER_ID);
  if (unexpectedAdmins.length > 0) {
    console.error(`[verify] WARN: additional system admins found:`, unexpectedAdmins.map((u) => `${u.username} (${u.id})`));
  } else {
    console.log(`[verify] OK: exactly 1 system admin in DB (Ashok)`);
  }

  // 4) Previously hardcoded ADMIN_USER_ID does not correspond to any current admin
  const prev = await db.select().from(schema.users).where(eq(schema.users.id, PREVIOUS_HARDCODED_ADMIN_UUID));
  if (prev.length === 0) {
    console.log(`[verify] OK: previously hardcoded UUID ${PREVIOUS_HARDCODED_ADMIN_UUID} does not exist as a user (authorization no longer depends on it)`);
  } else {
    console.log(`[verify] INFO: previously hardcoded UUID ${PREVIOUS_HARDCODED_ADMIN_UUID} matches user '${prev[0].username}'; is_system_admin=${prev[0].isSystemAdmin}`);
  }

  // 5) Full user table summary
  const all = await db.select().from(schema.users);
  console.log("[verify] Current users:");
  for (const u of all) {
    console.log(`         - ${u.username.padEnd(28)} id=${u.id}  is_system_admin=${u.isSystemAdmin}`);
  }

  await pool.end();

  if (failures > 0) {
    console.error(`\n[verify] FAILED with ${failures} failure(s)`);
    process.exit(1);
  }
  console.log(`\n[verify] All checks passed.`);
}

run().catch((err) => {
  console.error("[verify] Unexpected error:", err);
  process.exit(1);
});
