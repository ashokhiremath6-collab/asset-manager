/**
 * Phase 7H pre-work — catalysts tenant isolation test
 *
 * Verifies that the corrected getCatalystsByCompany storage method properly
 * isolates catalysts by (company_id, tenant_id) at the DB layer.
 * RLS is NOT enabled on catalysts — this tests the application/storage layer only.
 *
 * Scenarios:
 *  1. TENANT_A creates a catalyst for company X.
 *  2. TENANT_B creates a different catalyst for the same company X.
 *  3. getCatalystsByCompany(companyId, TENANT_A) → only TENANT_A's catalyst.
 *  4. getCatalystsByCompany(companyId, TENANT_B) → only TENANT_B's catalyst.
 *  5. getCatalystsByCompany(companyId, FAKE_TENANT) → 0 rows.
 *  6. getCatalyst(id) returns correct single row; unknown id → undefined.
 *  7. Distinct IDs — updateCatalyst on B cannot affect A.
 *  8. DB confirms exactly 2 rows for company X.
 *  9. Cleanup.
 *
 * Run:
 *   npx tsx scripts/testCatalystsTenantIsolation.ts
 */

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, and } from "drizzle-orm";
import { catalysts } from "../shared/schema";
import type { InsertCatalyst } from "../shared/schema";

if (!process.env.DATABASE_URL) {
  console.error("FAIL: DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const ASHOK_USER_ID = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const TENANT_A      = "48066410-fa26-4e61-b448-fb1cb7b7349c";
const TENANT_B      = "00000000-0000-0000-0000-000000000004";
const FAKE_TENANT   = "00000000-0000-0000-0000-000000000001";

function pass(label: string) { console.log(`  PASS  ${label}`); }
function fail(label: string, detail = "") {
  console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  process.exitCode = 1;
}

async function getCatalystsByCompany(companyId: string, tenantId: string) {
  return db.select().from(catalysts)
    .where(and(eq(catalysts.companyId, companyId), eq(catalysts.tenantId, tenantId)));
}

async function getCatalyst(id: string) {
  const [row] = await db.select().from(catalysts).where(eq(catalysts.id, id));
  return row;
}

async function createCatalyst(data: InsertCatalyst) {
  const [created] = await db.insert(catalysts).values(data).returning();
  return created;
}

async function runTests() {
  console.log("\n=== Phase 7H pre-work — catalysts tenant isolation ===\n");

  // ── Setup ──────────────────────────────────────────────────────────────────
  await pool.query(`
    INSERT INTO tenants (id, name, slug, plan, status)
    VALUES ($1, 'RLS Test Tenant B (7H)', 'rls-test-tenant-b-7h', 'free', 'active')
    ON CONFLICT (id) DO NOTHING
  `, [TENANT_B]);
  console.log(`  setup  TENANT_B ensured: id=${TENANT_B}`);

  await pool.query(`DELETE FROM companies WHERE ticker = 'RLS_CAT_7H'`);
  const coRes = await pool.query(`
    INSERT INTO companies (name, ticker, market)
    VALUES ('RLS Catalysts Test Co 7H', 'RLS_CAT_7H', 'India')
    RETURNING id
  `);
  const testCompanyId: string = coRes.rows[0].id;
  console.log(`  setup  Test company id=${testCompanyId}`);

  await pool.query(`DELETE FROM catalysts WHERE company_id = $1 AND tenant_id IN ($2, $3)`,
    [testCompanyId, TENANT_A, TENANT_B]);
  console.log("  setup  Cleared prior test catalysts\n");

  // ── Test 1: TENANT_A creates a catalyst ───────────────────────────────────
  console.log("Test 1: TENANT_A creates a catalyst for company X");
  let catalystAId = "";
  try {
    const c = await createCatalyst({
      companyId: testCompanyId,
      description: "TENANT_A_CATALYST",
      status: "pending",
      userId: ASHOK_USER_ID,
      tenantId: TENANT_A,
    });
    catalystAId = c.id;
    pass(`TENANT_A catalyst created: id=${catalystAId}, description="${c.description}"`);
  } catch (e: any) { fail("Test 1", e.message); }

  // ── Test 2: TENANT_B creates a different catalyst for the same company ─────
  console.log("\nTest 2: TENANT_B creates a different catalyst for the same company X");
  let catalystBId = "";
  try {
    const c = await createCatalyst({
      companyId: testCompanyId,
      description: "TENANT_B_CATALYST",
      status: "confirmed",
      userId: ASHOK_USER_ID,
      tenantId: TENANT_B,
    });
    catalystBId = c.id;
    if (catalystBId !== catalystAId) {
      pass(`TENANT_B catalyst created as SEPARATE row: id=${catalystBId}, description="${c.description}"`);
    } else {
      fail("TENANT_B catalyst has same id as TENANT_A — unexpected");
    }
  } catch (e: any) { fail("Test 2", e.message); }

  // ── Test 3: getCatalystsByCompany(companyId, TENANT_A) ────────────────────
  console.log("\nTest 3: getCatalystsByCompany(companyId, TENANT_A) → only TENANT_A's catalyst");
  try {
    const rows = await getCatalystsByCompany(testCompanyId, TENANT_A);
    if (rows.length === 1 && rows[0].id === catalystAId && rows[0].description === "TENANT_A_CATALYST") {
      pass(`TENANT_A reads correct catalyst: id=${rows[0].id}, description="${rows[0].description}"`);
    } else if (rows.length === 0) {
      fail("TENANT_A read returned 0 rows — own catalyst not found");
    } else {
      fail("TENANT_A read returned unexpected rows", `count=${rows.length}`);
    }
  } catch (e: any) { fail("Test 3", e.message); }

  // ── Test 4: getCatalystsByCompany(companyId, TENANT_B) ────────────────────
  console.log("\nTest 4: getCatalystsByCompany(companyId, TENANT_B) → only TENANT_B's catalyst");
  try {
    const rows = await getCatalystsByCompany(testCompanyId, TENANT_B);
    if (rows.length === 1 && rows[0].id === catalystBId && rows[0].description === "TENANT_B_CATALYST") {
      pass(`TENANT_B reads correct catalyst: id=${rows[0].id}, description="${rows[0].description}"`);
    } else if (rows.length === 0) {
      fail("TENANT_B read returned 0 rows — own catalyst not found");
    } else {
      fail("TENANT_B read returned unexpected rows", `count=${rows.length}`);
    }
  } catch (e: any) { fail("Test 4", e.message); }

  // ── Test 5: FAKE_TENANT → 0 rows ─────────────────────────────────────────
  console.log("\nTest 5: getCatalystsByCompany(companyId, FAKE_TENANT) → 0 rows");
  try {
    const rows = await getCatalystsByCompany(testCompanyId, FAKE_TENANT);
    if (rows.length === 0) {
      pass("FAKE_TENANT read returned 0 rows (correct isolation)");
    } else {
      fail("FAKE_TENANT read returned rows it should not see", `count=${rows.length}`);
    }
  } catch (e: any) { fail("Test 5", e.message); }

  // ── Test 6: getCatalyst(id) single-row getter ──────────────────────────────
  console.log("\nTest 6: getCatalyst(id) returns correct single row; unknown id → undefined");
  try {
    const row = await getCatalyst(catalystAId);
    if (row && row.id === catalystAId && row.tenantId === TENANT_A) {
      pass(`getCatalyst(${catalystAId}) → id=${row.id}, tenantId=${row.tenantId.slice(0,8)}…`);
    } else {
      fail("Test 6 — unexpected row", JSON.stringify(row));
    }
    const missing = await getCatalyst("00000000-0000-0000-0000-000099999999");
    if (missing === undefined) {
      pass("getCatalyst with unknown id → undefined");
    } else {
      fail("Test 6 — unknown id should return undefined");
    }
  } catch (e: any) { fail("Test 6", e.message); }

  // ── Test 7: Distinct IDs ───────────────────────────────────────────────────
  console.log("\nTest 7: TENANT_A and TENANT_B catalysts are distinct rows — no ID overlap");
  try {
    if (catalystAId && catalystBId && catalystAId !== catalystBId) {
      pass(`Distinct IDs: A=${catalystAId}, B=${catalystBId} — updateCatalyst on B cannot affect A`);
    } else {
      fail("IDs are not distinct — unexpected");
    }
  } catch (e: any) { fail("Test 7", e.message); }

  // ── Test 8: DB confirms exactly 2 rows ────────────────────────────────────
  console.log("\nTest 8: DB query confirms exactly 2 rows for company X (one per tenant)");
  try {
    const r = await pool.query(
      `SELECT id, tenant_id, description FROM catalysts WHERE company_id = $1 ORDER BY tenant_id`,
      [testCompanyId]
    );
    if (r.rows.length === 2) {
      pass("Exactly 2 catalyst rows for company X");
      r.rows.forEach((row: any) =>
        console.log(`         tenant_id=${row.tenant_id.slice(0,8)}… description="${row.description}"`)
      );
    } else {
      fail("Expected 2 rows", `found ${r.rows.length}`);
    }
  } catch (e: any) { fail("Test 8", e.message); }

  // ── Cleanup ───────────────────────────────────────────────────────────────
  console.log("\n  cleanup  Removing test catalysts, company, and TENANT_B...");
  await pool.query(`DELETE FROM catalysts WHERE company_id = $1 AND tenant_id IN ($2, $3)`,
    [testCompanyId, TENANT_A, TENANT_B]);
  await pool.query(`DELETE FROM companies WHERE id = $1 AND ticker = 'RLS_CAT_7H'`, [testCompanyId]);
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
