/**
 * Phase 7F — RLS pilot: decisions
 *
 * Verifies that PostgreSQL Row Level Security on the decisions table correctly
 * isolates rows by tenant, using a dedicated non-owner test role that cannot
 * bypass RLS.
 *
 * Scenarios:
 *  1. RLS is enabled on decisions, goals, notes, rebalance_targets, watchlist only
 *  2. All 4 decisions policies exist (SELECT / INSERT / UPDATE / DELETE)
 *  3. INSERT succeeds via app user (table owner bypasses RLS)
 *  4. Non-owner — SELECT without tenant context → 0 rows
 *  5. Non-owner — SELECT with correct tenant context → own rows only
 *  6. Non-owner — SELECT with wrong tenant context → 0 rows
 *  7. Non-owner — INSERT with mismatched tenant_id → rejected
 *  8. Non-owner — UPDATE own-tenant row → succeeds
 *  9. Non-owner — UPDATE cross-tenant row → 0 rows affected
 * 10. Non-owner — DELETE cross-tenant row → 0 rows affected
 * 11. Non-owner — DELETE own-tenant test row → 1 row affected (cleanup)
 * 12. Two tenants — separate decisions for same global company confirmed
 * 13. Context does not leak after transaction ends
 *
 * Run:
 *   npx tsx scripts/testRlsDecisions.ts
 */

import { Pool, PoolClient } from "pg";

if (!process.env.DATABASE_URL) {
  console.error("FAIL: DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const ASHOK_USER_ID = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const TENANT_A      = "48066410-fa26-4e61-b448-fb1cb7b7349c";   // Default Workspace
const TENANT_B      = "00000000-0000-0000-0000-000000000004";   // synthetic; inserted then removed
const FAKE_TENANT   = "00000000-0000-0000-0000-000000000001";   // no rows, wrong tenant
const TEST_ROLE     = "rls_test_role_phase7f";

let passed = 0;
let failed = 0;

function ok(label: string)              { console.log(`  PASS  ${label}`); passed++; }
function ko(label: string, detail = "") { console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`); failed++; }

async function setTenantCtx(client: PoolClient, tenantId: string, userId = ASHOK_USER_ID) {
  await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [tenantId]);
  await client.query(`SELECT set_config('app.current_user_id',  $1, true)`, [userId]);
}

async function clearTenantCtx(client: PoolClient) {
  await client.query(`SELECT set_config('app.active_tenant_id', '', true)`);
  await client.query(`SELECT set_config('app.current_user_id',  '', true)`);
}

async function run() {
  console.log("\n=== Phase 7F — RLS pilot: decisions ===\n");

  // ── Fixtures ──────────────────────────────────────────────────────────────

  // TENANT_B must exist (FK on decisions.tenant_id → tenants.id)
  await pool.query(`
    INSERT INTO tenants (id, name, slug, plan, status)
    VALUES ($1, 'RLS Test Tenant B (7F)', 'rls-test-tenant-b-7f', 'free', 'active')
    ON CONFLICT (id) DO NOTHING
  `, [TENANT_B]);

  // Test company — pre-clean then insert fresh (no unique constraint on ticker)
  await pool.query(`DELETE FROM companies WHERE ticker = 'RLS_DEC_7F_RLS'`);
  const coRes = await pool.query(`
    INSERT INTO companies (name, ticker, market)
    VALUES ('RLS Decisions Test Co 7F RLS', 'RLS_DEC_7F_RLS', 'India')
    RETURNING id
  `);
  const TEST_COMPANY = coRes.rows[0].id;
  await pool.query(`DELETE FROM decisions WHERE company_id = $1`, [TEST_COMPANY]);

  // Create / reset test role
  await pool.query(`DROP ROLE IF EXISTS ${TEST_ROLE}`);
  await pool.query(`CREATE ROLE ${TEST_ROLE}`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON decisions TO ${TEST_ROLE}`);
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${TEST_ROLE}`);
  console.log(`  setup  ${TEST_ROLE} created and granted\n`);

  // ── Test 1: RLS enabled on exactly 5 tables ───────────────────────────────
  console.log("Test 1: RLS is enabled on decisions, goals, notes, rebalance_targets, and watchlist only");
  {
    const r = await pool.query(`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND rowsecurity = true
      ORDER BY tablename
    `);
    const tables = r.rows.map((x: any) => x.tablename);
    const expected = ["decisions", "goals", "notes", "rebalance_targets", "watchlist"];
    if (JSON.stringify(tables) === JSON.stringify(expected)) {
      ok(`Exactly 5 tables have RLS enabled: ${tables.join(", ")}`);
    } else {
      ko("Unexpected RLS table set", `got: ${tables.join(", ")}`);
    }
  }

  // ── Test 2: All 4 decisions policies exist ────────────────────────────────
  console.log("\nTest 2: All 4 decisions policies exist");
  {
    const r = await pool.query(`
      SELECT policyname FROM pg_policies
      WHERE tablename = 'decisions'
      ORDER BY policyname
    `);
    const policies = r.rows.map((x: any) => x.policyname);
    const need = ["decisions_delete_policy","decisions_insert_policy","decisions_select_policy","decisions_update_policy"];
    const missing = need.filter(p => !policies.includes(p));
    if (missing.length === 0) {
      ok("All 4 policies present (SELECT / INSERT / UPDATE / DELETE)");
    } else {
      ko("Missing policies", missing.join(", "));
    }
  }

  // ── Test 3: INSERT via app user (owner bypasses RLS) ─────────────────────
  console.log("\nTest 3: INSERT succeeds via app user (table owner bypasses RLS)");
  let ownId = "";
  let crossId = "";
  {
    try {
      const r1 = await pool.query(`
        INSERT INTO decisions (company_id, tenant_id, user_id, decision_type, rationale, confidence)
        VALUES ($1, $2, $3, 'BUY', 'PHASE7F_A', 80)
        RETURNING id
      `, [TEST_COMPANY, TENANT_A, ASHOK_USER_ID]);
      ownId = r1.rows[0].id;

      const r2 = await pool.query(`
        INSERT INTO decisions (company_id, tenant_id, user_id, decision_type, rationale, confidence)
        VALUES ($1, $2, $3, 'HOLD', 'PHASE7F_B', 60)
        RETURNING id
      `, [TEST_COMPANY, TENANT_B, ASHOK_USER_ID]);
      crossId = r2.rows[0].id;
      ok(`Inserted 2 test decisions — TENANT_A id=${ownId}, TENANT_B id=${crossId}`);
    } catch (e: any) { ko("Test 3", e.message); }
  }

  // ── Tests 4–11: non-owner role within a single transaction ────────────────
  const rls = await pool.connect();
  try {
    await rls.query("BEGIN");
    await rls.query(`SET LOCAL ROLE ${TEST_ROLE}`);

    // Test 4: SELECT without context → 0 rows
    console.log("\nTest 4: Non-owner — SELECT without tenant context → 0 rows");
    {
      await clearTenantCtx(rls);
      const r = await rls.query(`SELECT id FROM decisions WHERE company_id = $1`, [TEST_COMPANY]);
      if (r.rowCount === 0) ok("Non-owner: 0 rows without tenant context (RLS SELECT enforced)");
      else ko("Test 4", `expected 0 rows, got ${r.rowCount}`);
    }

    // Test 5: SELECT with correct context → 1 row (TENANT_A's row)
    console.log("\nTest 5: Non-owner — SELECT with correct tenant context → 1 row");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`SELECT id FROM decisions WHERE company_id = $1`, [TEST_COMPANY]);
      if (r.rowCount === 1 && r.rows[0].id === ownId) {
        ok("Non-owner: own decision visible with correct tenant context");
      } else {
        ko("Test 5", `rowCount=${r.rowCount}`);
      }
    }

    // Test 6: SELECT with wrong context → 0 rows
    console.log("\nTest 6: Non-owner — SELECT with wrong tenant context → 0 rows");
    {
      await setTenantCtx(rls, FAKE_TENANT);
      const r = await rls.query(`SELECT id FROM decisions WHERE company_id = $1`, [TEST_COMPANY]);
      if (r.rowCount === 0) ok("Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)");
      else ko("Test 6", `expected 0 rows, got ${r.rowCount}`);
    }

    // Test 7: INSERT with mismatched tenant_id → rejected
    console.log("\nTest 7: Non-owner — INSERT with mismatched tenant_id → rejected");
    {
      await setTenantCtx(rls, FAKE_TENANT);
      await rls.query("SAVEPOINT sp7");
      try {
        await rls.query(`
          INSERT INTO decisions (company_id, tenant_id, user_id, decision_type, rationale, confidence)
          VALUES ($1, $2, $3, 'BUY', 'SHOULD_FAIL', 50)
        `, [TEST_COMPANY, TENANT_A, ASHOK_USER_ID]);  // tenant_id ≠ context
        ko("Test 7: INSERT should have been rejected but succeeded");
      } catch (e: any) {
        await rls.query("ROLLBACK TO SAVEPOINT sp7");
        if (e.message.includes("row-level security")) {
          ok(`Non-owner: INSERT with mismatched tenant_id rejected — ${e.message.split("\n")[0]}`);
        } else {
          ko("Test 7: unexpected error", e.message);
        }
      }
    }

    // Test 8: UPDATE own-tenant row → succeeds
    console.log("\nTest 8: Non-owner — UPDATE own-tenant row → succeeds");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`
        UPDATE decisions SET rationale = 'PHASE7F_A_UPDATED' WHERE id = $1
      `, [ownId]);
      if (r.rowCount === 1) ok("Non-owner: UPDATE own-tenant row succeeded");
      else ko("Test 8", `rowCount=${r.rowCount}`);
    }

    // Test 9: UPDATE cross-tenant row → 0 rows
    console.log("\nTest 9: Non-owner — UPDATE cross-tenant row → 0 rows affected");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`
        UPDATE decisions SET rationale = 'SHOULD_NOT_UPDATE' WHERE id = $1
      `, [crossId]);
      if (r.rowCount === 0) ok("Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)");
      else ko("Test 9", `rowCount=${r.rowCount}`);
    }

    // Test 10: DELETE cross-tenant row → 0 rows
    console.log("\nTest 10: Non-owner — DELETE cross-tenant row → 0 rows affected");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`DELETE FROM decisions WHERE id = $1`, [crossId]);
      if (r.rowCount === 0) ok("Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)");
      else ko("Test 10", `rowCount=${r.rowCount}`);
    }

    // Test 11: DELETE own-tenant row → 1 row (cleanup)
    console.log("\nTest 11: Non-owner — DELETE own-tenant test row → 1 row affected");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`DELETE FROM decisions WHERE id = $1`, [ownId]);
      if (r.rowCount === 1) ok("Non-owner: DELETE own-tenant row succeeded (cleanup done)");
      else ko("Test 11", `rowCount=${r.rowCount}`);
    }

    await rls.query("COMMIT");
  } catch (e: any) {
    await rls.query("ROLLBACK");
    ko("Transaction error", e.message);
  } finally {
    rls.release();
  }

  // ── Test 12: Two tenants — separate decisions for same company ─────────────
  console.log("\nTest 12: Two tenants can each have a separate decision for the same company");
  {
    // ownId was deleted in Test 11; crossId (TENANT_B) should still exist
    const r = await pool.query(
      `SELECT tenant_id FROM decisions WHERE company_id = $1 ORDER BY tenant_id`,
      [TEST_COMPANY]
    );
    if (r.rowCount === 1 && r.rows[0].tenant_id === TENANT_B) {
      ok("TENANT_B's decision is intact; TENANT_A's was deleted via RLS — two-tenant model confirmed");
    } else {
      ko("Test 12", `rows remaining: ${r.rowCount}`);
    }
  }

  // ── Test 13: Context does not leak after transaction ──────────────────────
  console.log("\nTest 13: Context does not leak after transaction ends");
  {
    const check = await pool.connect();
    try {
      const r1 = await check.query(`SELECT current_setting('app.active_tenant_id', true) AS v`);
      const r2 = await check.query(`SELECT current_setting('app.current_user_id',  true) AS v`);
      const t = r1.rows[0].v ?? "";
      const u = r2.rows[0].v ?? "";
      if (t === "") ok("app.active_tenant_id is '' outside transaction (no leakage)");
      else ko("Test 13 — tenant leaked", `value="${t}"`);
      if (u === "") ok("app.current_user_id is '' outside transaction (no leakage)");
      else ko("Test 13 — user leaked", `value="${u}"`);
    } finally {
      check.release();
    }
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────
  console.log("\n  cleanup  Removing test fixtures...");
  await pool.query(`DELETE FROM decisions WHERE company_id = $1`, [TEST_COMPANY]);
  await pool.query(`DELETE FROM companies WHERE id = $1 AND ticker = 'RLS_DEC_7F_RLS'`, [TEST_COMPANY]);
  await pool.query(`DELETE FROM tenants WHERE id = $1`, [TENANT_B]);
  await pool.query(`DROP OWNED BY ${TEST_ROLE}`);
  await pool.query(`DROP ROLE IF EXISTS ${TEST_ROLE}`);
  console.log("  cleanup  Done\n");

  await pool.end();

  console.log("=== Test run complete ===");
  if (failed > 0) {
    console.error(`${passed} passed, ${failed} FAILED.\n`);
    process.exit(1);
  } else {
    console.log(`All ${passed} tests PASSED.\n`);
  }
}

run().catch((e) => {
  console.error("Unhandled error:", e);
  pool.end().catch(() => {});
  process.exit(1);
});
