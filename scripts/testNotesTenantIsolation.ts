/**
 * Phase 7E pre-work — notes tenant isolation test
 *
 * Verifies that the corrected getNotesByCompany + upsertNote storage methods
 * properly isolate notes by (company_id, tenant_id) pair.
 *
 * Scenarios:
 *  1. App user creates a note for Tenant A on company X.
 *  2. App user creates a different note for Tenant B on the same company X.
 *  3. Tenant A reads only Tenant A's note (correct thesis returned).
 *  4. Tenant B reads only Tenant B's note (correct thesis returned).
 *  5. Tenant B's upsert updates Tenant B's note — does NOT touch Tenant A's note.
 *  6. Tenant A's note is still intact after Tenant B's upsert.
 *  7. Direct DB read of all notes for company X returns exactly 2 rows.
 *  8. Cleanup: both test rows removed.
 *
 * Note: RLS is NOT enabled on notes at this stage. These tests verify the
 * application/storage layer isolation only. The app DB user owns the notes
 * table and bypasses any RLS that may be added later.
 *
 * Run:
 *   npx tsx scripts/testNotesTenantIsolation.ts
 */

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, and } from "drizzle-orm";
import { notes } from "../shared/schema";
import type { InsertNote } from "../shared/schema";

if (!process.env.DATABASE_URL) {
  console.error("FAIL: DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const ASHOK_USER_ID     = "8c94c2d7-2e55-42f6-a65b-19ddcbc73e00";
const TENANT_A          = "48066410-fa26-4e61-b448-fb1cb7b7349c";  // Default Workspace (real)
const TENANT_B          = "00000000-0000-0000-0000-000000000002";   // inserted as test tenant, cleaned up

// ── helpers ──────────────────────────────────────────────────────────────────

function pass(label: string) { console.log(`  PASS  ${label}`); }
function fail(label: string, detail?: string) {
  console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  process.exitCode = 1;
}

// Storage methods under test (copied from DatabaseStorage to avoid Express deps)
async function getNotesByCompany(companyId: string, tenantId?: string) {
  const condition = tenantId
    ? and(eq(notes.companyId, companyId), eq(notes.tenantId, tenantId))
    : eq(notes.companyId, companyId);
  const [note] = await db.select().from(notes).where(condition);
  return note;
}

async function upsertNote(note: InsertNote) {
  const existing = await getNotesByCompany(note.companyId, note.tenantId);
  if (existing) {
    const [updated] = await db.update(notes)
      .set({ ...note, updatedAt: new Date() })
      .where(and(eq(notes.id, existing.id), eq(notes.tenantId, note.tenantId!)))
      .returning();
    return updated;
  }
  const [created] = await db.insert(notes).values(note).returning();
  return created;
}

// ── test suite ────────────────────────────────────────────────────────────────

let testCompanyId: string | null = null;
let noteAId: string | null = null;
let noteBId: string | null = null;

async function runTests() {
  console.log("\n=== Phase 7E pre-work — notes tenant isolation ===\n");

  // ── Fixture: insert TENANT_B (needed for FK constraint on notes.tenant_id) ─
  await pool.query(`
    INSERT INTO tenants (id, name, slug, plan, status)
    VALUES ($1, 'RLS Test Tenant B', 'rls-test-tenant-b', 'free', 'active')
    ON CONFLICT (id) DO NOTHING
  `, [TENANT_B]);
  console.log(`  setup  TENANT_B ensured: id=${TENANT_B}`);

  // ── Fixture: find or create a test company ────────────────────────────────
  const companies = await pool.query(
    "SELECT id FROM companies WHERE ticker = 'RLS_NOTE_TEST_CO' LIMIT 1"
  );
  if (companies.rows.length > 0) {
    testCompanyId = companies.rows[0].id;
    console.log(`  setup  Reusing existing test company id=${testCompanyId}`);
  } else {
    const r = await pool.query(
      `INSERT INTO companies (name, ticker, market) VALUES ('RLS Note Test Co', 'RLS_NOTE_TEST_CO', 'India') RETURNING id`
    );
    testCompanyId = r.rows[0].id;
    console.log(`  setup  Created test company id=${testCompanyId}`);
  }

  // ── Clean up any leftover test notes from prior runs ──────────────────────
  await pool.query(
    "DELETE FROM notes WHERE company_id = $1 AND tenant_id IN ($2, $3)",
    [testCompanyId, TENANT_A, TENANT_B]
  );
  console.log("  setup  Cleared prior test notes\n");

  // ── Test 1: Tenant A creates a note for company X ─────────────────────────
  console.log("Test 1: Tenant A creates a note for company X");
  try {
    const noteA = await upsertNote({
      companyId: testCompanyId!,
      thesis: "TENANT_A_THESIS",
      bullCase: "Tenant A bull",
      bearCase: "Tenant A bear",
      userId: ASHOK_USER_ID,
      tenantId: TENANT_A,
    });
    noteAId = noteA.id;
    pass(`Tenant A note created: id=${noteAId}, thesis="${noteA.thesis}"`);
  } catch (e: any) { fail("Test 1 threw", e.message); }

  // ── Test 2: Tenant B creates a different note for the same company X ───────
  console.log("\nTest 2: Tenant B creates a different note for the same company X");
  try {
    const noteB = await upsertNote({
      companyId: testCompanyId!,
      thesis: "TENANT_B_THESIS",
      bullCase: "Tenant B bull",
      bearCase: "Tenant B bear",
      userId: ASHOK_USER_ID,
      tenantId: TENANT_B,
    });
    noteBId = noteB.id;
    if (noteBId !== noteAId) {
      pass(`Tenant B note created as a SEPARATE row: id=${noteBId}, thesis="${noteB.thesis}"`);
    } else {
      fail("Tenant B note has the same id as Tenant A — upsert overwrote the wrong row");
    }
  } catch (e: any) { fail("Test 2 threw", e.message); }

  // ── Test 3: Tenant A reads only Tenant A's note ───────────────────────────
  console.log("\nTest 3: Tenant A reads only Tenant A's note");
  try {
    const note = await getNotesByCompany(testCompanyId!, TENANT_A);
    if (note?.thesis === "TENANT_A_THESIS") {
      pass(`Tenant A reads correct note: thesis="${note.thesis}"`);
    } else if (!note) {
      fail("Tenant A read returned null — own note not found");
    } else {
      fail("Tenant A read returned wrong note", `thesis="${note.thesis}"`);
    }
  } catch (e: any) { fail("Test 3 threw", e.message); }

  // ── Test 4: Tenant B reads only Tenant B's note ───────────────────────────
  console.log("\nTest 4: Tenant B reads only Tenant B's note");
  try {
    const note = await getNotesByCompany(testCompanyId!, TENANT_B);
    if (note?.thesis === "TENANT_B_THESIS") {
      pass(`Tenant B reads correct note: thesis="${note.thesis}"`);
    } else if (!note) {
      fail("Tenant B read returned null — own note not found");
    } else {
      fail("Tenant B read returned wrong note", `thesis="${note.thesis}"`);
    }
  } catch (e: any) { fail("Test 4 threw", e.message); }

  // ── Test 5: Tenant B upsert updates Tenant B's note only ─────────────────
  console.log("\nTest 5: Tenant B upserts again — updates own note, not Tenant A's");
  try {
    const updated = await upsertNote({
      companyId: testCompanyId!,
      thesis: "TENANT_B_THESIS_UPDATED",
      bullCase: "Tenant B bull v2",
      bearCase: "Tenant B bear v2",
      userId: ASHOK_USER_ID,
      tenantId: TENANT_B,
    });
    if (updated.id === noteBId && updated.thesis === "TENANT_B_THESIS_UPDATED") {
      pass(`Tenant B's upsert updated the correct row: id=${updated.id}`);
    } else if (updated.id === noteAId) {
      fail("Tenant B's upsert updated Tenant A's row — cross-tenant overwrite bug still present");
    } else {
      fail("Unexpected upsert result", `id=${updated.id} thesis="${updated.thesis}"`);
    }
  } catch (e: any) { fail("Test 5 threw", e.message); }

  // ── Test 6: Tenant A's note is still intact after Tenant B's upsert ───────
  console.log("\nTest 6: Tenant A's note is still intact after Tenant B's upsert");
  try {
    const noteA = await getNotesByCompany(testCompanyId!, TENANT_A);
    if (noteA?.thesis === "TENANT_A_THESIS" && noteA.id === noteAId) {
      pass(`Tenant A's note untouched: id=${noteA.id}, thesis="${noteA.thesis}"`);
    } else if (!noteA) {
      fail("Tenant A's note was deleted by Tenant B's upsert");
    } else {
      fail("Tenant A's note was modified", `thesis="${noteA.thesis}"`);
    }
  } catch (e: any) { fail("Test 6 threw", e.message); }

  // ── Test 7: Two distinct rows exist for company X ─────────────────────────
  console.log("\nTest 7: DB query confirms exactly 2 rows for company X");
  try {
    const r = await pool.query(
      "SELECT id, tenant_id, thesis FROM notes WHERE company_id = $1 ORDER BY tenant_id",
      [testCompanyId]
    );
    if (r.rows.length === 2) {
      pass(`Exactly 2 note rows for company X (one per tenant)`);
      r.rows.forEach((row: any) =>
        console.log(`         tenant_id=${row.tenant_id.slice(0, 8)}… thesis="${row.thesis}"`)
      );
    } else {
      fail("Expected 2 rows", `found ${r.rows.length}`);
    }
  } catch (e: any) { fail("Test 7 threw", e.message); }

  // ── Test 8: Unfiltered lookup (no tenantId) returns one arbitrary row ─────
  console.log("\nTest 8: Unfiltered getNotesByCompany (no tenantId) returns exactly 1 row");
  try {
    const note = await getNotesByCompany(testCompanyId!);
    if (note) {
      pass(`Unfiltered lookup returns 1 row (arbitrary): id=${note.id}`);
    } else {
      fail("Unfiltered lookup returned null — unexpected");
    }
  } catch (e: any) { fail("Test 8 threw", e.message); }

  // ── Cleanup ────────────────────────────────────────────────────────────────
  console.log("\n  cleanup  Removing test notes and test company...");
  await pool.query(
    "DELETE FROM notes WHERE company_id = $1 AND tenant_id IN ($2, $3)",
    [testCompanyId, TENANT_A, TENANT_B]
  );
  // Only remove the company if we created it (ticker = RLS_NOTE_TEST_CO means it's ours)
  await pool.query(
    "DELETE FROM companies WHERE id = $1 AND ticker = 'RLS_NOTE_TEST_CO'",
    [testCompanyId]
  );
  // Remove the synthetic test tenant
  await pool.query("DELETE FROM tenants WHERE id = $1", [TENANT_B]);
  console.log("  cleanup  Done\n");

  await pool.end();

  console.log("=== Test run complete ===");
  if (process.exitCode === 1) {
    console.error("One or more tests FAILED. See above.\n");
  } else {
    console.log("All 8 tests PASSED.\n");
  }
}

runTests().catch((e) => {
  console.error("Unhandled error:", e);
  pool.end().catch(() => {});
  process.exit(1);
});
