/**
 * Phase 7E — RLS pilot: notes
 *
 * Verifies that PostgreSQL Row Level Security on the notes table correctly
 * isolates rows by tenant, using a dedicated non-owner test role that cannot
 * bypass RLS.
 *
 * Scenarios:
 *  1. RLS is enabled on notes, goals, rebalance_targets, and watchlist only
 *  2. All 4 notes policies exist (SELECT / INSERT / UPDATE / DELETE)
 *  3. INSERT succeeds via app user (table owner bypasses RLS)
 *  4. Non-owner — SELECT without tenant context → 0 rows
 *  5. Non-owner — SELECT with correct tenant context → 1 row
 *  6. Non-owner — SELECT with wrong tenant context → 0 rows
 *  7. Non-owner — INSERT with mismatched tenant_id → rejected
 *  8. Non-owner — UPDATE own-tenant row → succeeds
 *  9. Non-owner — UPDATE cross-tenant row → 0 rows affected
 * 10. Non-owner — DELETE cross-tenant row → 0 rows affected
 * 11. Non-owner — DELETE own-tenant test row → 1 row affected (cleanup)
 * 12. Two tenants can each have a separate note for the same global company
 * 13. Context does not leak after transaction ends
 *
 * Run:
 *   npx tsx scripts/testRlsNotes.ts
 */

import { Pool, PoolClient } from "pg";

if (!process.env.DATABASE_URL) {
  console.error("FAIL: DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const ASHOK_USER_ID  = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const TENANT_A       = "48066410-fa26-4e61-b448-fb1cb7b7349c";   // Default Workspace
const TENANT_B       = "00000000-0000-0000-0000-000000000003";   // synthetic; inserted then removed
const FAKE_TENANT    = "00000000-0000-0000-0000-000000000001";   // no rows, wrong tenant
const TEST_ROLE      = "rls_test_role_phase7e";

let pass = 0;
let fail = 0;

function ok(label: string)              { console.log(`  PASS  ${label}`); pass++; }
function ko(label: string, detail = "") { console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`); fail++; }

// ── helpers ───────────────────────────────────────────────────────────────────

async function setTenantCtx(client: PoolClient, tenantId: string, userId = ASHOK_USER_ID) {
  await client.query(`SELECT set_config('app.active_tenant_id', $1, true)`, [tenantId]);
  await client.query(`SELECT set_config('app.current_user_id',  $1, true)`, [userId]);
}

async function clearTenantCtx(client: PoolClient) {
  await client.query(`SELECT set_config('app.active_tenant_id', '', true)`);
  await client.query(`SELECT set_config('app.current_user_id',  '', true)`);
}

// ── main ──────────────────────────────────────────────────────────────────────

async function run() {
  console.log("\n=== Phase 7E — RLS pilot: notes ===\n");

  // ── Fixtures ──────────────────────────────────────────────────────────────

  // Ensure TENANT_B exists (FK constraint on notes.tenant_id → tenants.id)
  await pool.query(`
    INSERT INTO tenants (id, name, slug, plan, status)
    VALUES ($1, 'RLS Test Tenant B (7E)', 'rls-test-tenant-b-7e', 'free', 'active')
    ON CONFLICT (id) DO NOTHING
  `, [TENANT_B]);

  // Test company — delete any leftover from prior runs first, then insert fresh
  await pool.query(`DELETE FROM companies WHERE ticker = 'RLS_NOTE_7E'`);
  const coRes = await pool.query(`
    INSERT INTO companies (name, ticker, market)
    VALUES ('RLS Notes Test Co 7E', 'RLS_NOTE_7E', 'India')
    RETURNING id
  `);
  const TEST_COMPANY = coRes.rows[0].id;

  // Remove any leftover test notes
  await pool.query(`DELETE FROM notes WHERE company_id = $1`, [TEST_COMPANY]);

  // Create / reset the non-owner test role
  await pool.query(`DROP ROLE IF EXISTS ${TEST_ROLE}`);
  await pool.query(`CREATE ROLE ${TEST_ROLE}`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON notes TO ${TEST_ROLE}`);
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${TEST_ROLE}`);
  console.log(`  setup  ${TEST_ROLE} created and granted\n`);

  // ── Test 1: RLS enabled on exactly 4 tables ───────────────────────────────
  console.log("Test 1: RLS is enabled on notes, goals, rebalance_targets, and watchlist only");
  {
    const r = await pool.query(`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND rowsecurity = true
      ORDER BY tablename
    `);
    const tables = r.rows.map((x: any) => x.tablename).sort();
    const expected = ["goals", "notes", "rebalance_targets", "watchlist"];
    if (JSON.stringify(tables) === JSON.stringify(expected)) {
      ok(`Exactly 4 tables have RLS enabled: ${tables.join(", ")}`);
    } else {
      ko("Unexpected RLS table set", `got: ${tables.join(", ")}`);
    }
  }

  // ── Test 2: All 4 notes policies exist ────────────────────────────────────
  console.log("\nTest 2: All 4 notes policies exist");
  {
    const r = await pool.query(`
      SELECT policyname FROM pg_policies
      WHERE tablename = 'notes'
      ORDER BY policyname
    `);
    const policies = r.rows.map((x: any) => x.policyname);
    const need = ["notes_delete_policy","notes_insert_policy","notes_select_policy","notes_update_policy"];
    const missing = need.filter(p => !policies.includes(p));
    if (missing.length === 0) {
      ok("All 4 policies present (SELECT / INSERT / UPDATE / DELETE)");
    } else {
      ko("Missing policies", missing.join(", "));
    }
  }

  // ── Test 3: INSERT via app user (owner bypasses RLS) ─────────────────────
  console.log("\nTest 3: INSERT succeeds via app user (table owner bypasses RLS)");
  let ownNoteId = "";
  let crossNoteId = "";
  {
    try {
      const r = await pool.query(`
        INSERT INTO notes (company_id, tenant_id, user_id, thesis, bull_case, bear_case)
        VALUES ($1, $2, $3, 'PHASE7E_A', 'bull A', 'bear A')
        RETURNING id
      `, [TEST_COMPANY, TENANT_A, ASHOK_USER_ID]);
      ownNoteId = r.rows[0].id;
      // Cross-tenant row for isolation tests
      const r2 = await pool.query(`
        INSERT INTO notes (company_id, tenant_id, user_id, thesis, bull_case, bear_case)
        VALUES ($1, $2, $3, 'PHASE7E_B', 'bull B', 'bear B')
        RETURNING id
      `, [TEST_COMPANY, TENANT_B, ASHOK_USER_ID]);
      crossNoteId = r2.rows[0].id;
      ok(`Inserted 2 test notes — TENANT_A id=${ownNoteId}, TENANT_B id=${crossNoteId}`);
    } catch (e: any) { ko("Test 3", e.message); }
  }

  // ── Tests 4–11: non-owner role ────────────────────────────────────────────
  const rls = await pool.connect();
  try {
    await rls.query("BEGIN");
    await rls.query(`SET LOCAL ROLE ${TEST_ROLE}`);

    // Test 4: SELECT without context → 0 rows
    console.log("\nTest 4: Non-owner — SELECT without tenant context → 0 rows");
    {
      await clearTenantCtx(rls);
      const r = await rls.query(`SELECT id FROM notes WHERE company_id = $1`, [TEST_COMPANY]);
      if (r.rowCount === 0) ok("Non-owner: 0 rows without tenant context (RLS SELECT enforced)");
      else ko("Test 4", `expected 0 rows, got ${r.rowCount}`);
    }

    // Test 5: SELECT with correct context → 1 row (only TENANT_A row)
    console.log("\nTest 5: Non-owner — SELECT with correct tenant context → 1 row");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`SELECT id FROM notes WHERE company_id = $1`, [TEST_COMPANY]);
      if (r.rowCount === 1 && r.rows[0].id === ownNoteId) {
        ok("Non-owner: own note visible with correct tenant context");
      } else {
        ko("Test 5", `rowCount=${r.rowCount}`);
      }
    }

    // Test 6: SELECT with wrong context → 0 rows
    console.log("\nTest 6: Non-owner — SELECT with wrong tenant context → 0 rows");
    {
      await setTenantCtx(rls, FAKE_TENANT);
      const r = await rls.query(`SELECT id FROM notes WHERE company_id = $1`, [TEST_COMPANY]);
      if (r.rowCount === 0) ok("Non-owner: 0 rows with wrong tenant context (cross-tenant isolation)");
      else ko("Test 6", `expected 0 rows, got ${r.rowCount}`);
    }

    // Test 7: INSERT with mismatched tenant_id → rejected
    // Must SAVEPOINT before the INSERT so we can ROLLBACK TO it after the
    // expected policy violation, keeping the outer transaction alive.
    console.log("\nTest 7: Non-owner — INSERT with mismatched tenant_id → rejected");
    {
      await setTenantCtx(rls, FAKE_TENANT);
      await rls.query("SAVEPOINT sp7");
      try {
        await rls.query(`
          INSERT INTO notes (company_id, tenant_id, user_id, thesis, bull_case, bear_case)
          VALUES ($1, $2, $3, 'SHOULD_FAIL', 'x', 'x')
        `, [TEST_COMPANY, TENANT_A, ASHOK_USER_ID]);   // tenant_id ≠ context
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
        UPDATE notes SET thesis = 'PHASE7E_A_UPDATED'
        WHERE id = $1
      `, [ownNoteId]);
      if (r.rowCount === 1) ok("Non-owner: UPDATE own-tenant row succeeded");
      else ko("Test 8", `rowCount=${r.rowCount}`);
    }

    // Test 9: UPDATE cross-tenant row → 0 rows
    console.log("\nTest 9: Non-owner — UPDATE cross-tenant row → 0 rows affected");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`
        UPDATE notes SET thesis = 'SHOULD_NOT_UPDATE'
        WHERE id = $1
      `, [crossNoteId]);
      if (r.rowCount === 0) ok("Non-owner: UPDATE cross-tenant row affected 0 rows (RLS USING enforced)");
      else ko("Test 9", `rowCount=${r.rowCount}`);
    }

    // Test 10: DELETE cross-tenant row → 0 rows
    console.log("\nTest 10: Non-owner — DELETE cross-tenant row → 0 rows affected");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`DELETE FROM notes WHERE id = $1`, [crossNoteId]);
      if (r.rowCount === 0) ok("Non-owner: DELETE cross-tenant row affected 0 rows (RLS enforced)");
      else ko("Test 10", `rowCount=${r.rowCount}`);
    }

    // Test 11: DELETE own-tenant row → 1 row (cleanup)
    console.log("\nTest 11: Non-owner — DELETE own-tenant test row → 1 row affected");
    {
      await setTenantCtx(rls, TENANT_A);
      const r = await rls.query(`DELETE FROM notes WHERE id = $1`, [ownNoteId]);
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

  // ── Test 12: Two tenants — separate notes for same company ────────────────
  console.log("\nTest 12: Two tenants can each have a separate note for the same company");
  {
    // crossNoteId (TENANT_B) was not deleted — it still exists
    const r = await pool.query(
      `SELECT tenant_id FROM notes WHERE company_id = $1 ORDER BY tenant_id`,
      [TEST_COMPANY]
    );
    // Only TENANT_B row remains (TENANT_A was deleted in Test 11)
    if (r.rowCount === 1 && r.rows[0].tenant_id === TENANT_B) {
      ok("After cross-tenant isolation, TENANT_B's note is intact and TENANT_A's was deleted via RLS");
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
  await pool.query(`DELETE FROM notes WHERE company_id = $1`, [TEST_COMPANY]);
  await pool.query(`DELETE FROM companies WHERE id = $1 AND ticker = 'RLS_NOTE_7E'`, [TEST_COMPANY]);
  await pool.query(`DELETE FROM tenants WHERE id = $1`, [TENANT_B]);
  await pool.query(`DROP OWNED BY ${TEST_ROLE}`);
  await pool.query(`DROP ROLE IF EXISTS ${TEST_ROLE}`);
  console.log("  cleanup  Done\n");

  await pool.end();

  console.log("=== Test run complete ===");
  if (fail > 0) {
    console.error(`${pass} passed, ${fail} FAILED.\n`);
    process.exit(1);
  } else {
    console.log(`All ${pass} tests PASSED.\n`);
  }
}

run().catch((e) => {
  console.error("Unhandled error:", e);
  pool.end().catch(() => {});
  process.exit(1);
});
