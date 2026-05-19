/**
 * Phase 7A pilot test — withTenantDbContext
 *
 * Verifies that:
 *   1. app.active_tenant_id and app.current_user_id are correctly set
 *      via SET LOCAL (implemented as set_config(..., true)) inside a transaction.
 *   2. Both values are absent (empty string) after the transaction ends —
 *      confirming SET LOCAL scoping and zero connection-pool leakage.
 *   3. Two independent transactions with different contexts do not bleed
 *      into each other.
 *
 * Run:
 *   npx tsx scripts/testTenantDbContext.ts
 *
 * No RLS policies exist at this stage. The set_config calls are pre-wired
 * infrastructure for Phase 7B+ when RLS policies will read these values.
 */

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import * as schema from "../shared/schema";

// ---------------------------------------------------------------------------
// Inline minimal versions of the helpers so the script is self-contained
// and does not depend on the Express storage layer being fully booted.
// ---------------------------------------------------------------------------

if (!process.env.DATABASE_URL) {
  console.error("FAIL: DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema });

// Real IDs from this database instance
const ASHOK_USER_ID = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const DEFAULT_WORKSPACE_TENANT_ID = "48066410-fa26-4e61-b448-fb1cb7b7349c";

// A second user (Chitra) for the isolation test
const CHITRA_USER_ID = "a781c831-066f-4b79-9fde-6263b890467a";

// ---- helpers ---------------------------------------------------------------

function pass(label: string) {
  console.log(`  PASS  ${label}`);
}

function fail(label: string, detail?: string) {
  console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  process.exitCode = 1;
}

async function readContextOutsideTransaction(): Promise<{
  tenantId: string;
  userId: string;
}> {
  const rows = await db.execute<{ tenant_id: string; user_id: string }>(
    sql`SELECT current_setting('app.active_tenant_id', true) AS tenant_id,
               current_setting('app.current_user_id',  true) AS user_id`
  );
  const row = (rows as any).rows?.[0] ?? rows[0];
  return { tenantId: row.tenant_id ?? "", userId: row.user_id ?? "" };
}

async function verifyMembership(userId: string, tenantId: string): Promise<boolean> {
  const rows = await db.execute<{ status: string }>(
    sql`SELECT status FROM tenant_members
        WHERE user_id = ${userId} AND tenant_id = ${tenantId}`
  );
  const arr = (rows as any).rows ?? rows;
  return arr.length > 0 && arr[0].status === "active";
}

async function withTenantDbContext<T>(
  userId: string,
  tenantId: string,
  callback: (tx: any) => Promise<T>
): Promise<T> {
  if (!userId || !tenantId) throw new Error("userId and tenantId are required");

  const isMember = await verifyMembership(userId, tenantId);
  if (!isMember) {
    throw new Error(`User ${userId} is not an active member of tenant ${tenantId}`);
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.current_user_id',  ${userId},   true)`);
    return callback(tx);
  });
}

// ---- test suite ------------------------------------------------------------

async function runTests() {
  console.log("\n=== Phase 7A — withTenantDbContext test suite ===\n");

  // ------------------------------------------------------------------
  // Test 1: values are set correctly inside the transaction
  // ------------------------------------------------------------------
  console.log("Test 1: Context variables are set correctly inside transaction");
  try {
    await withTenantDbContext(ASHOK_USER_ID, DEFAULT_WORKSPACE_TENANT_ID, async (tx) => {
      const rows = await tx.execute<{ tenant_id: string; user_id: string }>(
        sql`SELECT current_setting('app.active_tenant_id', true) AS tenant_id,
                   current_setting('app.current_user_id',  true) AS user_id`
      );
      const arr = (rows as any).rows ?? rows;
      const row = arr[0];

      if (row.tenant_id === DEFAULT_WORKSPACE_TENANT_ID) {
        pass("app.active_tenant_id matches expected tenant inside transaction");
      } else {
        fail("app.active_tenant_id mismatch", `got '${row.tenant_id}' expected '${DEFAULT_WORKSPACE_TENANT_ID}'`);
      }

      if (row.user_id === ASHOK_USER_ID) {
        pass("app.current_user_id matches expected user inside transaction");
      } else {
        fail("app.current_user_id mismatch", `got '${row.user_id}' expected '${ASHOK_USER_ID}'`);
      }
    });
  } catch (e: any) {
    fail("Test 1 threw unexpectedly", e.message);
  }

  // ------------------------------------------------------------------
  // Test 2: values are absent (empty string) after transaction ends
  // ------------------------------------------------------------------
  console.log("\nTest 2: Context variables are cleared after transaction (SET LOCAL scoping)");
  try {
    // Run a transaction to populate the GUCs on some connection in the pool
    await withTenantDbContext(ASHOK_USER_ID, DEFAULT_WORKSPACE_TENANT_ID, async () => {});

    // Now read outside any transaction — value should be empty
    const after = await readContextOutsideTransaction();

    if (after.tenantId === "") {
      pass("app.active_tenant_id is empty string outside transaction (no leakage)");
    } else {
      fail("app.active_tenant_id leaked outside transaction", `value: '${after.tenantId}'`);
    }

    if (after.userId === "") {
      pass("app.current_user_id is empty string outside transaction (no leakage)");
    } else {
      fail("app.current_user_id leaked outside transaction", `value: '${after.userId}'`);
    }
  } catch (e: any) {
    fail("Test 2 threw unexpectedly", e.message);
  }

  // ------------------------------------------------------------------
  // Test 3: two different user/tenant contexts do not bleed
  // ------------------------------------------------------------------
  console.log("\nTest 3: Two sequential transactions carry independent contexts");
  try {
    let insideFirstTx = { tenantId: "", userId: "" };
    let insideSecondTx = { tenantId: "", userId: "" };

    await withTenantDbContext(ASHOK_USER_ID, DEFAULT_WORKSPACE_TENANT_ID, async (tx) => {
      const rows = await tx.execute<{ tenant_id: string; user_id: string }>(
        sql`SELECT current_setting('app.active_tenant_id', true) AS tenant_id,
                   current_setting('app.current_user_id',  true) AS user_id`
      );
      const arr = (rows as any).rows ?? rows;
      insideFirstTx = { tenantId: arr[0].tenant_id, userId: arr[0].user_id };
    });

    await withTenantDbContext(CHITRA_USER_ID, DEFAULT_WORKSPACE_TENANT_ID, async (tx) => {
      const rows = await tx.execute<{ tenant_id: string; user_id: string }>(
        sql`SELECT current_setting('app.active_tenant_id', true) AS tenant_id,
                   current_setting('app.current_user_id',  true) AS user_id`
      );
      const arr = (rows as any).rows ?? rows;
      insideSecondTx = { tenantId: arr[0].tenant_id, userId: arr[0].user_id };
    });

    if (insideFirstTx.userId === ASHOK_USER_ID) {
      pass("First transaction: correct user_id (Ashok)");
    } else {
      fail("First transaction: wrong user_id", `got '${insideFirstTx.userId}'`);
    }

    if (insideSecondTx.userId === CHITRA_USER_ID) {
      pass("Second transaction: correct user_id (Chitra)");
    } else {
      fail("Second transaction: wrong user_id", `got '${insideSecondTx.userId}'`);
    }

    if (insideFirstTx.userId !== insideSecondTx.userId) {
      pass("User context does not bleed between transactions");
    } else {
      fail("User context bled between transactions");
    }
  } catch (e: any) {
    fail("Test 3 threw unexpectedly", e.message);
  }

  // ------------------------------------------------------------------
  // Test 4: membership check rejects unknown user/tenant combination
  // ------------------------------------------------------------------
  console.log("\nTest 4: Membership check rejects invalid user/tenant combination");
  const FAKE_TENANT_ID = "00000000-0000-0000-0000-000000000000";
  try {
    await withTenantDbContext(ASHOK_USER_ID, FAKE_TENANT_ID, async () => {
      fail("Should not reach callback with invalid tenant");
    });
    fail("Should have thrown for invalid tenant");
  } catch (e: any) {
    if (e.message.includes("not an active member")) {
      pass("Correctly rejected: user is not an active member of fake tenant");
    } else {
      fail("Threw with unexpected message", e.message);
    }
  }

  // ------------------------------------------------------------------
  // Test 5: SQL helper functions exist and return correct values
  // ------------------------------------------------------------------
  console.log("\nTest 5: current_app_tenant_id() and current_app_user_id() SQL functions");
  try {
    await withTenantDbContext(ASHOK_USER_ID, DEFAULT_WORKSPACE_TENANT_ID, async (tx) => {
      const rows = await tx.execute<{ fn_tenant: string; fn_user: string }>(
        sql`SELECT current_app_tenant_id() AS fn_tenant,
                   current_app_user_id()   AS fn_user`
      );
      const arr = (rows as any).rows ?? rows;
      const row = arr[0];

      if (row.fn_tenant === DEFAULT_WORKSPACE_TENANT_ID) {
        pass("current_app_tenant_id() returns correct tenant");
      } else {
        fail("current_app_tenant_id() mismatch", `got '${row.fn_tenant}'`);
      }

      if (row.fn_user === ASHOK_USER_ID) {
        pass("current_app_user_id() returns correct user");
      } else {
        fail("current_app_user_id() mismatch", `got '${row.fn_user}'`);
      }
    });
  } catch (e: any) {
    fail("Test 5 threw unexpectedly", e.message);
  }

  // ------------------------------------------------------------------
  // Test 6: SQL helpers return empty string outside transaction
  // ------------------------------------------------------------------
  console.log("\nTest 6: SQL helper functions return empty string outside transaction");
  try {
    const rows = await db.execute<{ fn_tenant: string; fn_user: string }>(
      sql`SELECT current_app_tenant_id() AS fn_tenant,
                 current_app_user_id()   AS fn_user`
    );
    const arr = (rows as any).rows ?? rows;
    const row = arr[0];

    if (row.fn_tenant === "") {
      pass("current_app_tenant_id() returns '' outside transaction");
    } else {
      fail("current_app_tenant_id() leaked value outside transaction", `value: '${row.fn_tenant}'`);
    }

    if (row.fn_user === "") {
      pass("current_app_user_id() returns '' outside transaction");
    } else {
      fail("current_app_user_id() leaked value outside transaction", `value: '${row.fn_user}'`);
    }
  } catch (e: any) {
    fail("Test 6 threw unexpectedly", e.message);
  }

  // ------------------------------------------------------------------
  // Summary
  // ------------------------------------------------------------------
  console.log("\n=== Test run complete ===");
  if (process.exitCode === 1) {
    console.error("One or more tests FAILED. See above.\n");
  } else {
    console.log("All tests PASSED.\n");
  }

  await pool.end();
}

runTests().catch((e) => {
  console.error("Unhandled error:", e);
  process.exit(1);
});
