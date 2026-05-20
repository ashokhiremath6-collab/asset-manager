/**
 * Phase 7H — catalysts RLS test
 *
 * Verifies PostgreSQL Row Level Security on the catalysts table.
 * Run AFTER RLS has been enabled on catalysts.
 *
 * 14 scenarios:
 *  1.  Exactly 7 tables have RLS enabled (catalysts now included).
 *  2.  All 4 catalysts policies exist.
 *  3.  Owner (postgres) INSERT bypasses RLS — row visible to owner.
 *  4.  Non-owner SELECT without tenant context → 0 rows.
 *  5.  Non-owner SELECT with correct tenant context → 1 row.
 *  6.  Non-owner SELECT with wrong tenant context → 0 rows.
 *  7.  Non-owner INSERT with mismatched tenant_id → rejected by INSERT policy.
 *  8.  Non-owner UPDATE own-tenant row → 1 row updated.
 *  9.  Non-owner UPDATE cross-tenant row → 0 rows (USING blocks).
 * 10.  Non-owner DELETE cross-tenant row → 0 rows (USING blocks).
 * 11.  Non-owner DELETE own-tenant row → 1 row deleted.
 * 12.  Two tenants can each have separate catalysts for the same global company.
 * 13a. app.active_tenant_id is empty after transaction ends (no leak).
 * 13b. app.current_user_id is empty after transaction ends (no leak).
 *
 * Run:
 *   npx tsx scripts/testRlsCatalysts.ts
 */

import { Pool } from "pg";

if (!process.env.DATABASE_URL) {
  console.error("FAIL: DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const ASHOK_USER_ID = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const TENANT_A      = "48066410-fa26-4e61-b448-fb1cb7b7349c";
const TENANT_B      = "00000000-0000-0000-0000-000000000004";
const FAKE_TENANT   = "00000000-0000-0000-0000-000000000001";
const EXPECTED_RLS_COUNT = 7;
const EXPECTED_RLS_TABLES = [
  "catalysts", "decisions", "goals", "notes",
  "rebalance_targets", "triggers", "watchlist"
].sort();

function pass(label: string) { console.log(`  PASS  ${label}`); }
function fail(label: string, detail = "") {
  console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  process.exitCode = 1;
}

async function runTests() {
  console.log("\n=== Phase 7H — catalysts RLS test ===\n");

  // ── Setup ─────────────────────────────────────────────────────────────────
  await pool.query(`
    INSERT INTO tenants (id, name, slug, plan, status)
    VALUES ($1, 'RLS Test Tenant B (7H RLS)', 'rls-test-tenant-b-7h-rls', 'free', 'active')
    ON CONFLICT (id) DO NOTHING
  `, [TENANT_B]);

  // Create a non-owner role that obeys RLS — revoke before drop in case a prior run left it
  try {
    await pool.query(`REVOKE CONNECT ON DATABASE "${pool.options.database || 'postgres'}" FROM rls_test_role_phase7h`);
    await pool.query(`REVOKE ALL ON catalysts FROM rls_test_role_phase7h`);
    await pool.query(`REVOKE ALL ON companies FROM rls_test_role_phase7h`);
    await pool.query(`REVOKE ALL ON tenants FROM rls_test_role_phase7h`);
    await pool.query(`REVOKE EXECUTE ON FUNCTION current_app_tenant_id() FROM rls_test_role_phase7h`);
  } catch { /* role may not exist yet — ignore */ }
  await pool.query(`DROP ROLE IF EXISTS rls_test_role_phase7h`);
  await pool.query(`CREATE ROLE rls_test_role_phase7h`);
  await pool.query(`GRANT CONNECT ON DATABASE ${pool.options.database || "postgres"} TO rls_test_role_phase7h`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON catalysts TO rls_test_role_phase7h`);
  await pool.query(`GRANT SELECT ON companies, tenants TO rls_test_role_phase7h`);
  await pool.query(`GRANT EXECUTE ON FUNCTION current_app_tenant_id() TO rls_test_role_phase7h`);
  console.log("  setup  rls_test_role_phase7h created");

  // Pre-clean test company
  await pool.query(`DELETE FROM companies WHERE ticker = 'RLS_CAT_7H_RLS'`);
  const coRes = await pool.query(`
    INSERT INTO companies (name, ticker, market)
    VALUES ('RLS Catalysts Test Co 7H RLS', 'RLS_CAT_7H_RLS', 'India')
    RETURNING id
  `);
  const testCompanyId: string = coRes.rows[0].id;
  console.log(`  setup  Test company id=${testCompanyId}`);

  // Pre-insert owner row for TENANT_A (bypasses RLS — postgres role)
  await pool.query(`DELETE FROM catalysts WHERE company_id = $1`, [testCompanyId]);
  const ownerInsert = await pool.query(`
    INSERT INTO catalysts (company_id, description, status, user_id, tenant_id)
    VALUES ($1, 'OWNER_INSERTED_CATALYST', 'pending', $2, $3)
    RETURNING id
  `, [testCompanyId, ASHOK_USER_ID, TENANT_A]);
  const ownerRowId: string = ownerInsert.rows[0].id;
  console.log(`  setup  Owner row for TENANT_A: id=${ownerRowId}\n`);

  // ── Test 1: Exactly N tables have RLS ─────────────────────────────────────
  console.log("Test 1: Exactly 7 tables have RLS enabled");
  {
    const r = await pool.query(`
      SELECT tablename FROM pg_tables
      WHERE schemaname='public' AND rowsecurity=true
      ORDER BY tablename
    `);
    const names = r.rows.map((x: any) => x.tablename).sort();
    if (r.rows.length === EXPECTED_RLS_COUNT && JSON.stringify(names) === JSON.stringify(EXPECTED_RLS_TABLES)) {
      pass(`${r.rows.length} RLS tables: ${names.join(", ")}`);
    } else {
      fail("RLS table count or names mismatch", `got [${names.join(", ")}]`);
    }
  }

  // ── Test 2: All 4 policies exist ──────────────────────────────────────────
  console.log("\nTest 2: All 4 catalysts policies exist");
  {
    const r = await pool.query(`
      SELECT policyname FROM pg_policies WHERE tablename='catalysts' ORDER BY policyname
    `);
    const names = r.rows.map((x: any) => x.policyname).sort();
    const expected = ["catalysts_delete_policy","catalysts_insert_policy","catalysts_select_policy","catalysts_update_policy"];
    if (JSON.stringify(names) === JSON.stringify(expected)) {
      pass(`4 policies: ${names.join(", ")}`);
    } else {
      fail("Policy names mismatch", `got [${names.join(", ")}]`);
    }
  }

  // ── Test 3: Owner INSERT bypasses RLS ────────────────────────────────────
  console.log("\nTest 3: Owner (postgres) INSERT bypasses RLS");
  {
    const r = await pool.query(`SELECT id FROM catalysts WHERE id = $1`, [ownerRowId]);
    if (r.rows.length === 1) {
      pass(`Owner can see own row: id=${r.rows[0].id}`);
    } else {
      fail("Owner cannot see own row");
    }
  }

  // ── Tests 4–11 in a single connection (SET LOCAL ROLE) ───────────────────
  const client = await pool.connect();
  try {
    // Test 4: No tenant context → 0 rows
    console.log("\nTest 4: Non-owner SELECT without tenant context → 0 rows");
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rls_test_role_phase7h");
    const t4 = await client.query(`SELECT id FROM catalysts WHERE company_id = $1`, [testCompanyId]);
    if (t4.rows.length === 0) {
      pass("No tenant context → 0 rows (RLS blocked)");
    } else {
      fail("Expected 0 rows without tenant context", `got ${t4.rows.length}`);
    }
    await client.query("ROLLBACK");

    // Test 5: Correct tenant context → 1 row
    console.log("\nTest 5: Non-owner SELECT with correct TENANT_A context → 1 row");
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rls_test_role_phase7h");
    await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [TENANT_A]);
    const t5 = await client.query(`SELECT id FROM catalysts WHERE company_id = $1`, [testCompanyId]);
    if (t5.rows.length === 1 && t5.rows[0].id === ownerRowId) {
      pass(`Correct tenant context → 1 row: id=${t5.rows[0].id}`);
    } else {
      fail("Expected 1 row with correct tenant context", `got ${t5.rows.length}`);
    }
    await client.query("ROLLBACK");

    // Test 6: Wrong tenant context → 0 rows
    console.log("\nTest 6: Non-owner SELECT with wrong tenant context → 0 rows");
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rls_test_role_phase7h");
    await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [FAKE_TENANT]);
    const t6 = await client.query(`SELECT id FROM catalysts WHERE company_id = $1`, [testCompanyId]);
    if (t6.rows.length === 0) {
      pass("Wrong tenant context → 0 rows (RLS blocked)");
    } else {
      fail("Expected 0 rows with wrong tenant context", `got ${t6.rows.length}`);
    }
    await client.query("ROLLBACK");

    // Test 7: Mismatched tenant_id INSERT → rejected
    console.log("\nTest 7: Non-owner INSERT with mismatched tenant_id → rejected");
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rls_test_role_phase7h");
    await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [TENANT_A]);
    await client.query("SAVEPOINT sp7");
    let t7Rejected = false;
    try {
      await client.query(`
        INSERT INTO catalysts (company_id, description, status, user_id, tenant_id)
        VALUES ($1, 'MISMATCH_INSERT', 'pending', $2, $3)
      `, [testCompanyId, ASHOK_USER_ID, TENANT_B]);
    } catch {
      t7Rejected = true;
      await client.query("ROLLBACK TO SAVEPOINT sp7");
    }
    if (t7Rejected) {
      pass("Mismatched tenant INSERT correctly rejected by INSERT policy");
    } else {
      fail("Mismatched tenant INSERT was not rejected — RLS INSERT policy not working");
    }
    await client.query("ROLLBACK");

    // Insert a TENANT_B row as owner for update/delete cross-tenant tests
    const tenantBInsert = await pool.query(`
      INSERT INTO catalysts (company_id, description, status, user_id, tenant_id)
      VALUES ($1, 'TENANT_B_RLS_CATALYST', 'pending', $2, $3)
      RETURNING id
    `, [testCompanyId, ASHOK_USER_ID, TENANT_B]);
    const tenantBRowId: string = tenantBInsert.rows[0].id;
    console.log(`\n  setup  TENANT_B row for cross-tenant tests: id=${tenantBRowId}`);

    // Test 8: UPDATE own row → 1 row
    console.log("\nTest 8: Non-owner UPDATE own-tenant row → succeeds");
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rls_test_role_phase7h");
    await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [TENANT_A]);
    const t8 = await client.query(`
      UPDATE catalysts SET description='TENANT_A_UPDATED' WHERE id=$1
    `, [ownerRowId]);
    if (t8.rowCount === 1) {
      pass("UPDATE own-tenant row → 1 row updated");
    } else {
      fail("UPDATE own-tenant row returned unexpected rowCount", `${t8.rowCount}`);
    }
    await client.query("ROLLBACK");

    // Test 9: UPDATE cross-tenant row → 0 rows
    console.log("\nTest 9: Non-owner UPDATE cross-tenant row → 0 rows");
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rls_test_role_phase7h");
    await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [TENANT_A]);
    const t9 = await client.query(`
      UPDATE catalysts SET description='TENANT_A_CROSS_UPDATE' WHERE id=$1
    `, [tenantBRowId]);
    if (t9.rowCount === 0) {
      pass("UPDATE cross-tenant row → 0 rows (RLS USING blocked)");
    } else {
      fail("UPDATE cross-tenant row affected rows it should not", `rowCount=${t9.rowCount}`);
    }
    await client.query("ROLLBACK");

    // Test 10: DELETE cross-tenant row → 0 rows
    console.log("\nTest 10: Non-owner DELETE cross-tenant row → 0 rows");
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rls_test_role_phase7h");
    await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [TENANT_A]);
    const t10 = await client.query(`DELETE FROM catalysts WHERE id=$1`, [tenantBRowId]);
    if (t10.rowCount === 0) {
      pass("DELETE cross-tenant row → 0 rows (RLS USING blocked)");
    } else {
      fail("DELETE cross-tenant row affected rows it should not", `rowCount=${t10.rowCount}`);
    }
    await client.query("ROLLBACK");

    // Test 11: DELETE own row → 1 row
    console.log("\nTest 11: Non-owner DELETE own-tenant row → 1 row");
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rls_test_role_phase7h");
    await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [TENANT_A]);
    const t11 = await client.query(`DELETE FROM catalysts WHERE id=$1`, [ownerRowId]);
    if (t11.rowCount === 1) {
      pass("DELETE own-tenant row → 1 row deleted");
    } else {
      fail("DELETE own-tenant row returned unexpected rowCount", `${t11.rowCount}`);
    }
    await client.query("ROLLBACK"); // restore ownerRow for cleanup

    // Clean up tenantBRow
    await pool.query(`DELETE FROM catalysts WHERE id=$1`, [tenantBRowId]);

  } finally {
    client.release();
  }

  // Test 12: Two tenants, same company, separate rows
  console.log("\nTest 12: Two tenants can each have separate catalysts for the same global company");
  {
    const rA = await pool.query(`SELECT id FROM catalysts WHERE company_id=$1 AND tenant_id=$2`, [testCompanyId, TENANT_A]);
    const rB = await pool.query(`
      INSERT INTO catalysts (company_id, description, status, user_id, tenant_id)
      VALUES ($1, 'T12_TENANT_B', 'pending', $2, $3)
      RETURNING id
    `, [testCompanyId, ASHOK_USER_ID, TENANT_B]);
    const t12B = rB.rows[0].id;
    const rCheck = await pool.query(`SELECT id, tenant_id FROM catalysts WHERE company_id=$1 ORDER BY tenant_id`, [testCompanyId]);
    if (rCheck.rows.length === 2) {
      pass(`Exactly 2 separate rows for same company, different tenants`);
      rCheck.rows.forEach((row: any) => console.log(`         tenant_id=${row.tenant_id.slice(0,8)}… id=${row.id}`));
    } else {
      fail("Expected 2 rows for Test 12", `got ${rCheck.rows.length}`);
    }
    await pool.query(`DELETE FROM catalysts WHERE id=$1`, [t12B]);
  }

  // Tests 13a/13b: Context does not leak after transaction
  console.log("\nTest 13a: app.active_tenant_id is empty after transaction ends");
  {
    const freshClient = await pool.connect();
    try {
      const r = await freshClient.query(`SELECT current_setting('app.active_tenant_id', true) AS v`);
      const val = r.rows[0].v;
      if (!val || val === "") {
        pass("app.active_tenant_id empty in fresh connection");
      } else {
        fail("app.active_tenant_id leaked", val);
      }
    } finally { freshClient.release(); }
  }

  console.log("\nTest 13b: app.current_user_id is empty after transaction ends");
  {
    const freshClient = await pool.connect();
    try {
      const r = await freshClient.query(`SELECT current_setting('app.current_user_id', true) AS v`);
      const val = r.rows[0].v;
      if (!val || val === "") {
        pass("app.current_user_id empty in fresh connection");
      } else {
        fail("app.current_user_id leaked", val);
      }
    } finally { freshClient.release(); }
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────
  console.log("\n  cleanup  Removing test rows, company, TENANT_B, and test role...");
  await pool.query(`DELETE FROM catalysts WHERE company_id = $1`, [testCompanyId]);
  await pool.query(`DELETE FROM companies WHERE id = $1 AND ticker = 'RLS_CAT_7H_RLS'`, [testCompanyId]);
  await pool.query(`DELETE FROM tenants WHERE id = $1`, [TENANT_B]);
  // Must REVOKE grants before DROP ROLE
  await pool.query(`REVOKE CONNECT ON DATABASE "${pool.options.database || 'postgres'}" FROM rls_test_role_phase7h`);
  await pool.query(`REVOKE ALL ON catalysts FROM rls_test_role_phase7h`);
  await pool.query(`REVOKE ALL ON companies FROM rls_test_role_phase7h`);
  await pool.query(`REVOKE ALL ON tenants FROM rls_test_role_phase7h`);
  await pool.query(`REVOKE EXECUTE ON FUNCTION current_app_tenant_id() FROM rls_test_role_phase7h`);
  await pool.query(`DROP ROLE IF EXISTS rls_test_role_phase7h`);
  console.log("  cleanup  Done\n");

  await pool.end();

  console.log("=== Test run complete ===");
  if (process.exitCode === 1) {
    console.error("One or more tests FAILED. See above.\n");
  } else {
    console.log("All 14 tests PASSED.\n");
  }
}

runTests().catch((e) => {
  console.error("Unhandled error:", e);
  pool.end().catch(() => {});
  process.exit(1);
});
