/**
 * Phase 7C RLS test — goals
 *
 * Mirrors testRlsRebalanceTargets.ts exactly.
 * Uses SET LOCAL ROLE within a single pool connection to impersonate
 * a non-owner role subject to RLS — no separate connection auth required.
 *
 * Tests:
 *  1.  RLS enabled on goals AND rebalance_targets (exactly 2 tables)
 *  2.  All 4 goals policies present
 *  3.  App user (table owner) INSERT succeeds
 *  4.  Non-owner — SELECT without context → 0 rows
 *  5.  Non-owner — SELECT with correct tenant context → 1 row
 *  6.  Non-owner — SELECT with wrong tenant context → 0 rows
 *  7.  Non-owner — INSERT with mismatched tenant_id → rejected by RLS WITH CHECK
 *  8.  Non-owner — UPDATE own-tenant row → 1 row affected
 *  9.  Non-owner — UPDATE cross-tenant row → 0 rows affected
 * 10.  Non-owner — DELETE cross-tenant row → 0 rows affected
 * 11.  Non-owner — DELETE own-tenant test row → 1 row affected
 * 12.  Context does not leak after transaction ends
 *
 * Run:
 *   npx tsx scripts/testRlsGoals.ts
 */

import { Pool, PoolClient } from "pg";

if (!process.env.DATABASE_URL) {
  console.error("FAIL: DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10_000,
});

const ASHOK_USER_ID     = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const DEFAULT_TENANT_ID = "48066410-fa26-4e61-b448-fb1cb7b7349c";
const FAKE_TENANT_ID    = "00000000-0000-0000-0000-000000000001";
const TEST_ROLE         = "rls_test_role_phase7c";

// ── helpers ──────────────────────────────────────────────────────────────────

function pass(label: string) { console.log(`  PASS  ${label}`); }
function fail(label: string, detail?: string) {
  console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  process.exitCode = 1;
}

async function asRole<T>(
  client: PoolClient,
  tenantId: string,
  userId: string,
  fn: () => Promise<T>
): Promise<T> {
  await client.query("BEGIN");
  await client.query(`SET LOCAL ROLE ${TEST_ROLE}`);
  await client.query("SELECT set_config('app.active_tenant_id', $1, true)", [tenantId]);
  await client.query("SELECT set_config('app.current_user_id',  $1, true)", [userId]);
  try {
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  }
}

async function asRoleNoCtx<T>(client: PoolClient, fn: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  await client.query(`SET LOCAL ROLE ${TEST_ROLE}`);
  await client.query("SELECT set_config('app.active_tenant_id', '', true)");
  await client.query("SELECT set_config('app.current_user_id',  '', true)");
  try {
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  }
}

// ── role lifecycle ────────────────────────────────────────────────────────────

async function setupTestRole() {
  await pool.query(`DROP OWNED BY ${TEST_ROLE}`).catch(() => {});
  await pool.query(`DROP ROLE IF EXISTS ${TEST_ROLE}`);
  await pool.query(`CREATE ROLE ${TEST_ROLE}`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON goals TO ${TEST_ROLE}`);
  await pool.query(`GRANT EXECUTE ON FUNCTION current_app_tenant_id() TO ${TEST_ROLE}`);
  await pool.query(`GRANT EXECUTE ON FUNCTION current_app_user_id()   TO ${TEST_ROLE}`);
  await pool.query(`GRANT ${TEST_ROLE} TO CURRENT_USER`);
}

async function teardownTestRole() {
  await pool.query(`REVOKE ${TEST_ROLE} FROM CURRENT_USER`).catch(() => {});
  await pool.query(`DROP OWNED BY ${TEST_ROLE}`).catch(() => {});
  await pool.query(`DROP ROLE IF EXISTS ${TEST_ROLE}`).catch(() => {});
}

// ── test suite ────────────────────────────────────────────────────────────────

let insertedId: string | null = null;

async function runTests() {
  console.log("\n=== Phase 7C — RLS pilot: goals ===\n");

  try {
    await setupTestRole();
    console.log(`  setup  ${TEST_ROLE} created and granted\n`);
  } catch (e: any) {
    console.error(`  FATAL  Could not set up test role: ${e.message}`);
    await pool.end();
    process.exit(1);
  }

  const client = await pool.connect();

  try {
    // ── Test 1: RLS enabled on exactly goals + notes + rebalance_targets + watchlist ─
    // Updated Phase 7E: notes is the 4th RLS-enabled table.
    console.log("Test 1: RLS is enabled on goals, notes, rebalance_targets, and watchlist only");
    try {
      const r = await pool.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public' AND rowsecurity=true ORDER BY tablename"
      );
      const tables: string[] = r.rows.map((row: any) => row.tablename);
      const expected = ["goals", "notes", "rebalance_targets", "watchlist"];
      const ok = JSON.stringify(tables) === JSON.stringify(expected);
      if (ok) {
        pass("Exactly 4 tables have RLS enabled: " + tables.join(", "));
      } else {
        fail("Unexpected RLS state", `tables: ${JSON.stringify(tables)}`);
      }
    } catch (e: any) { fail("Test 1 threw", e.message); }

    // ── Test 2: All 4 goals policies present ─────────────────────────────
    console.log("\nTest 2: All 4 goals policies exist");
    try {
      const r = await pool.query(
        "SELECT policyname FROM pg_policies WHERE tablename='goals' ORDER BY policyname"
      );
      const policies: string[] = r.rows.map((row: any) => row.policyname);
      const expected = [
        "goals_delete_policy",
        "goals_insert_policy",
        "goals_select_policy",
        "goals_update_policy",
      ];
      const missing = expected.filter(p => !policies.includes(p));
      if (missing.length === 0) {
        pass("All 4 policies present (SELECT / INSERT / UPDATE / DELETE)");
      } else {
        fail("Missing policies", JSON.stringify(missing));
      }
    } catch (e: any) { fail("Test 2 threw", e.message); }

    // ── Test 3: App user (table owner) INSERT succeeds ────────────────────
    console.log("\nTest 3: INSERT succeeds via app user (table owner bypasses RLS)");
    try {
      const r = await pool.query(
        `INSERT INTO goals (name, target_amount, currency, priority, tenant_id, user_id)
         VALUES ('RLS_TEST_GOAL', 1000000, 'INR', 'Medium', $1, $2) RETURNING id`,
        [DEFAULT_TENANT_ID, ASHOK_USER_ID]
      );
      insertedId = r.rows[0].id;
      pass(`Inserted test goal id=${insertedId}`);
    } catch (e: any) { fail("Test 3 threw", e.message); }

    // ── Test 4: Non-owner, no context → 0 rows ────────────────────────────
    console.log("\nTest 4: Non-owner role — SELECT without tenant context → 0 rows");
    try {
      await asRoleNoCtx(client, async () => {
        const r = await client.query("SELECT id FROM goals WHERE id = $1", [insertedId]);
        if (r.rows.length === 0) {
          pass("Non-owner: 0 rows without tenant context (RLS SELECT enforced)");
        } else {
          fail("Non-owner: row visible without context", `count=${r.rows.length}`);
        }
      });
    } catch (e: any) { fail("Test 4 threw", e.message); }

    // ── Test 5: Non-owner, correct context → 1 row ────────────────────────
    console.log("\nTest 5: Non-owner role — SELECT with correct tenant context → 1 row");
    try {
      await asRole(client, DEFAULT_TENANT_ID, ASHOK_USER_ID, async () => {
        const r = await client.query("SELECT id FROM goals WHERE id = $1", [insertedId]);
        if (r.rows.length === 1) {
          pass("Non-owner: test goal visible with correct tenant context");
        } else {
          fail("Non-owner: test goal NOT visible with correct context", `count=${r.rows.length}`);
        }
      });
    } catch (e: any) { fail("Test 5 threw", e.message); }

    // ── Test 6: Non-owner, wrong context → 0 rows ─────────────────────────
    console.log("\nTest 6: Non-owner role — SELECT with wrong tenant context → 0 rows");
    try {
      await asRole(client, FAKE_TENANT_ID, ASHOK_USER_ID, async () => {
        const r = await client.query("SELECT id FROM goals WHERE id = $1", [insertedId]);
        if (r.rows.length === 0) {
          pass("Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)");
        } else {
          fail("Non-owner: row leaked to wrong tenant context", `count=${r.rows.length}`);
        }
      });
    } catch (e: any) { fail("Test 6 threw", e.message); }

    // ── Test 7: Non-owner INSERT with mismatched tenant_id → rejected ──────
    console.log("\nTest 7: Non-owner role — INSERT with mismatched tenant_id → rejected");
    try {
      let rejected = false;
      try {
        await asRole(client, DEFAULT_TENANT_ID, ASHOK_USER_ID, async () => {
          // tenant_id in row differs from current_app_tenant_id() in context
          await client.query(
            `INSERT INTO goals (name, target_amount, currency, priority, tenant_id, user_id)
             VALUES ('BAD_INSERT', 500000, 'INR', 'Low', $1, $2)`,
            [FAKE_TENANT_ID, ASHOK_USER_ID]
          );
        });
      } catch (e: any) {
        rejected = true;
        pass(`Non-owner: INSERT with mismatched tenant_id rejected — ${e.message.split("\n")[0]}`);
      }
      if (!rejected) fail("Non-owner: INSERT with mismatched tenant_id was NOT rejected");
    } catch (e: any) { fail("Test 7 threw unexpectedly", e.message); }

    // ── Test 8: Non-owner UPDATE own-tenant row → succeeds ────────────────
    console.log("\nTest 8: Non-owner role — UPDATE own-tenant row → succeeds");
    try {
      await asRole(client, DEFAULT_TENANT_ID, ASHOK_USER_ID, async () => {
        const r = await client.query(
          "UPDATE goals SET target_amount = 1500000 WHERE id = $1 RETURNING id",
          [insertedId]
        );
        if (r.rows.length === 1) {
          pass("Non-owner: UPDATE own-tenant row succeeded");
        } else {
          fail("Non-owner: UPDATE own-tenant row affected 0 rows");
        }
      });
    } catch (e: any) { fail("Test 8 threw", e.message); }

    // ── Test 9: Non-owner UPDATE cross-tenant row → 0 rows ────────────────
    console.log("\nTest 9: Non-owner role — UPDATE cross-tenant row → 0 rows affected");
    try {
      await asRole(client, FAKE_TENANT_ID, ASHOK_USER_ID, async () => {
        const r = await client.query(
          "UPDATE goals SET target_amount = 9999999 WHERE id = $1 RETURNING id",
          [insertedId]
        );
        if (r.rows.length === 0) {
          pass("Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)");
        } else {
          fail("Non-owner: UPDATE cross-tenant row affected a row — isolation broken");
        }
      });
    } catch (e: any) { fail("Test 9 threw", e.message); }

    // ── Test 10: Non-owner DELETE cross-tenant row → 0 rows ───────────────
    console.log("\nTest 10: Non-owner role — DELETE cross-tenant row → 0 rows affected");
    try {
      await asRole(client, FAKE_TENANT_ID, ASHOK_USER_ID, async () => {
        const r = await client.query(
          "DELETE FROM goals WHERE id = $1 RETURNING id",
          [insertedId]
        );
        if (r.rows.length === 0) {
          pass("Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)");
        } else {
          fail("Non-owner: DELETE cross-tenant row deleted a row — isolation broken");
          insertedId = null;
        }
      });
    } catch (e: any) { fail("Test 10 threw", e.message); }

    // ── Test 11: Non-owner DELETE own-tenant row → 1 row ─────────────────
    console.log("\nTest 11: Non-owner role — DELETE own-tenant test row → 1 row affected");
    try {
      await asRole(client, DEFAULT_TENANT_ID, ASHOK_USER_ID, async () => {
        const r = await client.query(
          "DELETE FROM goals WHERE id = $1 RETURNING id",
          [insertedId]
        );
        if (r.rows.length === 1) {
          pass("Non-owner: DELETE own-tenant row succeeded (cleanup done)");
          insertedId = null;
        } else {
          fail("Non-owner: DELETE own-tenant row affected 0 rows");
        }
      });
    } catch (e: any) { fail("Test 11 threw", e.message); }

    // ── Test 12: Context does not leak after transaction ───────────────────
    console.log("\nTest 12: Context does not leak after transaction ends");
    try {
      const r = await client.query(
        "SELECT current_app_tenant_id() AS tid, current_app_user_id() AS uid"
      );
      const { tid, uid } = r.rows[0];
      if (tid === "" || tid === null) {
        pass("app.active_tenant_id is '' outside transaction (no leakage)");
      } else {
        fail("app.active_tenant_id leaked outside transaction", `value: '${tid}'`);
      }
      if (uid === "" || uid === null) {
        pass("app.current_user_id is '' outside transaction (no leakage)");
      } else {
        fail("app.current_user_id leaked outside transaction", `value: '${uid}'`);
      }
    } catch (e: any) { fail("Test 12 threw", e.message); }

  } finally {
    client.release();
  }

  // ── Cleanup ────────────────────────────────────────────────────────────────
  if (insertedId) {
    await pool.query("DELETE FROM goals WHERE id = $1", [insertedId]).catch(() => {});
  }
  await teardownTestRole();
  await pool.end();

  console.log("\n=== Test run complete ===");
  if (process.exitCode === 1) {
    console.error("One or more tests FAILED. See above.\n");
  } else {
    console.log("All 12 tests PASSED.\n");
  }
}

runTests().catch((e) => {
  console.error("Unhandled error:", e);
  pool.end().catch(() => {});
  process.exit(1);
});
