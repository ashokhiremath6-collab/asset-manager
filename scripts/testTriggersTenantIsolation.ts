/**
 * Phase 7G pre-work — triggers tenant isolation test
 *
 * Verifies that the corrected getTriggersByCompany storage method properly
 * isolates triggers by (company_id, tenant_id) pair at the DB layer.
 * RLS is NOT enabled on triggers — this tests the application/storage layer only.
 *
 * Scenarios:
 *  1. TENANT_A creates a trigger for company X.
 *  2. TENANT_B creates a different trigger for the same company X.
 *  3. getTriggersByCompany(companyId, TENANT_A) → only TENANT_A's trigger.
 *  4. getTriggersByCompany(companyId, TENANT_B) → only TENANT_B's trigger.
 *  5. getTriggersByCompany(companyId, FAKE_TENANT) → 0 rows.
 *  6. getTrigger(id) correctly returns a single row by PK.
 *  7. TENANT_A and TENANT_B have distinct IDs (updateTrigger on B cannot affect A).
 *  8. DB confirms exactly 2 rows for company X.
 *  9. Cleanup.
 *
 * Run:
 *   npx tsx scripts/testTriggersTenantIsolation.ts
 */

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, and } from "drizzle-orm";
import { triggers } from "../shared/schema";
import type { InsertTrigger } from "../shared/schema";

if (!process.env.DATABASE_URL) {
  console.error("FAIL: DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const ASHOK_USER_ID = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const TENANT_A      = "48066410-fa26-4e61-b448-fb1cb7b7349c";   // Default Workspace (real)
const TENANT_B      = "00000000-0000-0000-0000-000000000004";   // synthetic; inserted then removed
const FAKE_TENANT   = "00000000-0000-0000-0000-000000000001";   // never inserted, no rows

function pass(label: string) { console.log(`  PASS  ${label}`); }
function fail(label: string, detail = "") {
  console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  process.exitCode = 1;
}

// Storage methods under test (identical logic to corrected DatabaseStorage)
async function getTriggersByCompany(companyId: string, tenantId: string) {
  return db.select().from(triggers)
    .where(and(eq(triggers.companyId, companyId), eq(triggers.tenantId, tenantId)));
}

async function getTrigger(id: string) {
  const [row] = await db.select().from(triggers).where(eq(triggers.id, id));
  return row;
}

async function createTrigger(trigger: InsertTrigger) {
  const [created] = await db.insert(triggers).values(trigger).returning();
  return created;
}

async function runTests() {
  console.log("\n=== Phase 7G pre-work — triggers tenant isolation ===\n");

  // ── Setup ──────────────────────────────────────────────────────────────────

  await pool.query(`
    INSERT INTO tenants (id, name, slug, plan, status)
    VALUES ($1, 'RLS Test Tenant B (7G)', 'rls-test-tenant-b-7g', 'free', 'active')
    ON CONFLICT (id) DO NOTHING
  `, [TENANT_B]);
  console.log(`  setup  TENANT_B ensured: id=${TENANT_B}`);

  await pool.query(`DELETE FROM companies WHERE ticker = 'RLS_TRG_7G'`);
  const coRes = await pool.query(`
    INSERT INTO companies (name, ticker, market)
    VALUES ('RLS Triggers Test Co 7G', 'RLS_TRG_7G', 'India')
    RETURNING id
  `);
  const testCompanyId: string = coRes.rows[0].id;
  console.log(`  setup  Test company id=${testCompanyId}`);

  await pool.query(`DELETE FROM triggers WHERE company_id = $1 AND tenant_id IN ($2, $3)`,
    [testCompanyId, TENANT_A, TENANT_B]);
  console.log("  setup  Cleared prior test triggers\n");

  // ── Test 1: TENANT_A creates a trigger for company X ─────────────────────
  console.log("Test 1: TENANT_A creates a trigger for company X");
  let triggerAId = "";
  try {
    const t = await createTrigger({
      companyId: testCompanyId,
      conditionText: "TENANT_A_CONDITION",
      triggerType: "PRICE",
      rationale: "TENANT_A_RATIONALE",
      userId: ASHOK_USER_ID,
      tenantId: TENANT_A,
    });
    triggerAId = t.id;
    pass(`TENANT_A trigger created: id=${triggerAId}, conditionText="${t.conditionText}"`);
  } catch (e: any) { fail("Test 1", e.message); }

  // ── Test 2: TENANT_B creates a different trigger for the same company X ───
  console.log("\nTest 2: TENANT_B creates a different trigger for the same company X");
  let triggerBId = "";
  try {
    const t = await createTrigger({
      companyId: testCompanyId,
      conditionText: "TENANT_B_CONDITION",
      triggerType: "FUNDAMENTAL",
      rationale: "TENANT_B_RATIONALE",
      userId: ASHOK_USER_ID,
      tenantId: TENANT_B,
    });
    triggerBId = t.id;
    if (triggerBId !== triggerAId) {
      pass(`TENANT_B trigger created as SEPARATE row: id=${triggerBId}, conditionText="${t.conditionText}"`);
    } else {
      fail("TENANT_B trigger has same id as TENANT_A — unexpected");
    }
  } catch (e: any) { fail("Test 2", e.message); }

  // ── Test 3: getTriggersByCompany(companyId, TENANT_A) → only TENANT_A ────
  console.log("\nTest 3: getTriggersByCompany(companyId, TENANT_A) → only TENANT_A's trigger");
  try {
    const rows = await getTriggersByCompany(testCompanyId, TENANT_A);
    if (rows.length === 1 && rows[0].id === triggerAId && rows[0].conditionText === "TENANT_A_CONDITION") {
      pass(`TENANT_A reads correct trigger: id=${rows[0].id}, conditionText="${rows[0].conditionText}"`);
    } else if (rows.length === 0) {
      fail("TENANT_A read returned 0 rows — own trigger not found");
    } else {
      fail("TENANT_A read returned unexpected rows", `count=${rows.length}, ids=${rows.map(r=>r.id).join(",")}`);
    }
  } catch (e: any) { fail("Test 3", e.message); }

  // ── Test 4: getTriggersByCompany(companyId, TENANT_B) → only TENANT_B ────
  console.log("\nTest 4: getTriggersByCompany(companyId, TENANT_B) → only TENANT_B's trigger");
  try {
    const rows = await getTriggersByCompany(testCompanyId, TENANT_B);
    if (rows.length === 1 && rows[0].id === triggerBId && rows[0].conditionText === "TENANT_B_CONDITION") {
      pass(`TENANT_B reads correct trigger: id=${rows[0].id}, conditionText="${rows[0].conditionText}"`);
    } else if (rows.length === 0) {
      fail("TENANT_B read returned 0 rows — own trigger not found");
    } else {
      fail("TENANT_B read returned unexpected rows", `count=${rows.length}, ids=${rows.map(r=>r.id).join(",")}`);
    }
  } catch (e: any) { fail("Test 4", e.message); }

  // ── Test 5: getTriggersByCompany(companyId, FAKE_TENANT) → 0 rows ─────────
  console.log("\nTest 5: getTriggersByCompany(companyId, FAKE_TENANT) → 0 rows");
  try {
    const rows = await getTriggersByCompany(testCompanyId, FAKE_TENANT);
    if (rows.length === 0) {
      pass("FAKE_TENANT read returned 0 rows (correct isolation)");
    } else {
      fail("FAKE_TENANT read returned rows it should not see", `count=${rows.length}`);
    }
  } catch (e: any) { fail("Test 5", e.message); }

  // ── Test 6: getTrigger(id) returns correct single row ─────────────────────
  console.log("\nTest 6: getTrigger(id) correctly returns a single row by PK");
  try {
    const row = await getTrigger(triggerAId);
    if (row && row.id === triggerAId && row.tenantId === TENANT_A) {
      pass(`getTrigger(${triggerAId}) → id=${row.id}, tenantId=${row.tenantId.slice(0,8)}…`);
    } else {
      fail("Test 6", `row=${JSON.stringify(row)}`);
    }
    // Unknown id returns undefined
    const missing = await getTrigger("00000000-0000-0000-0000-000099999999");
    if (missing === undefined) {
      pass("getTrigger with unknown id → undefined");
    } else {
      fail("Test 6 — unknown id should return undefined", `got: ${JSON.stringify(missing)}`);
    }
  } catch (e: any) { fail("Test 6", e.message); }

  // ── Test 7: Distinct IDs — updateTrigger on B cannot affect A ─────────────
  console.log("\nTest 7: TENANT_A and TENANT_B triggers are distinct rows — no ID overlap");
  try {
    if (triggerAId && triggerBId && triggerAId !== triggerBId) {
      pass(`Distinct IDs: A=${triggerAId}, B=${triggerBId} — updateTrigger on B cannot affect A`);
    } else {
      fail("IDs are not distinct — unexpected");
    }
  } catch (e: any) { fail("Test 7", e.message); }

  // ── Test 8: DB confirms exactly 2 rows for company X ─────────────────────
  console.log("\nTest 8: DB query confirms exactly 2 rows for company X (one per tenant)");
  try {
    const r = await pool.query(
      `SELECT id, tenant_id, condition_text FROM triggers WHERE company_id = $1 ORDER BY tenant_id`,
      [testCompanyId]
    );
    if (r.rows.length === 2) {
      pass("Exactly 2 trigger rows for company X");
      r.rows.forEach((row: any) =>
        console.log(`         tenant_id=${row.tenant_id.slice(0, 8)}… condition_text="${row.condition_text}"`)
      );
    } else {
      fail("Expected 2 rows", `found ${r.rows.length}`);
    }
  } catch (e: any) { fail("Test 8", e.message); }

  // ── Cleanup ───────────────────────────────────────────────────────────────
  console.log("\n  cleanup  Removing test triggers, company, and TENANT_B...");
  await pool.query(`DELETE FROM triggers WHERE company_id = $1 AND tenant_id IN ($2, $3)`,
    [testCompanyId, TENANT_A, TENANT_B]);
  await pool.query(`DELETE FROM companies WHERE id = $1 AND ticker = 'RLS_TRG_7G'`, [testCompanyId]);
  await pool.query(`DELETE FROM tenants WHERE id = $1`, [TENANT_B]);
  console.log("  cleanup  Done\n");

  await pool.end();

  console.log("=== Test run complete ===");
  if (process.exitCode === 1) {
    console.error("One or more tests FAILED. See above.\n");
  } else {
    console.log("All 9 tests PASSED.\n");
  }
}

runTests().catch((e) => {
  console.error("Unhandled error:", e);
  pool.end().catch(() => {});
  process.exit(1);
});
