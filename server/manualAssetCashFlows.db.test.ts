// Database-level guards for the manual ledger. Requires DATABASE_URL and the
// normal db:push + db:rls test database setup.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { withTenantDbContext } from "./tenantContext";
import { selectLatestActiveManualValuation } from "./manual-asset-ledger";
import { assetValuationObservations, manualAssetCashFlows, tenantMembers, tenants, users } from "@shared/schema";

const TAG = `manual-ledger-db-${process.pid}-${Date.now()}`;
// PostgreSQL identifiers are unquoted below. Keep this generated role within
// the conservative identifier alphabet and include process/time entropy so
// parallel test workers cannot share a role.
const TEST_ROLE = `manual_ledger_test_${process.pid}_${Date.now()}`.replace(/[^A-Za-z0-9_]/g, "_");
let userA: string, userB: string, tenantA: string, tenantB: string;

const flowValues = (overrides: Record<string, unknown> = {}) => ({
  tenantId: tenantA,
  assetClass: "PRIVATE_INVESTMENT",
  assetId: `${TAG}-asset`,
  entityId: null,
  currency: "INR",
  date: "2024-01-01",
  amount: "100.00",
  type: "INVESTMENT",
  grossAmount: null,
  withholdingTax: null,
  sourceType: "MANUAL",
  entryKind: "ORIGINAL",
  supersedesId: null,
  actorUserId: userA,
  ...overrides,
});

for (const assetClass of ["IIFL", "PROMOTER"]) {
  test(`${assetClass} distributions persist in the shared ledger and stay tenant isolated`, async () => {
    const assetId = `${TAG}-${assetClass.toLowerCase()}`;
    await withTenantDbContext(userA, tenantA, tx => asManualLedgerRuntime(tx, async () => {
      await tx.insert(manualAssetCashFlows).values(flowValues({
        assetClass, assetId, type: "DISTRIBUTION", amount: "5000.00",
      }));
      const rows = await tx.select().from(manualAssetCashFlows).where(and(
        eq(manualAssetCashFlows.assetClass, assetClass), eq(manualAssetCashFlows.assetId, assetId)));
      assert.equal(rows.length, 1);
      assert.equal(Number(rows[0].amount), 5000);
      assert.equal(rows[0].type, "DISTRIBUTION");
    }));
    await withTenantDbContext(userB, tenantB, async tx => {
      const rows = await asManualLedgerRuntime(tx, () => tx.select().from(manualAssetCashFlows)
        .where(eq(manualAssetCashFlows.assetId, assetId)));
      assert.equal(rows.length, 0);
    });
  });
}

async function asManualLedgerRuntime<T>(tx: any, callback: () => Promise<T>): Promise<T> {
  await tx.execute(sql.raw(`SET LOCAL ROLE ${TEST_ROLE}`));
  return callback();
}

before(async () => {
  // A table owner/superuser can bypass RLS, so the proof must execute as a
  // purpose-made NOBYPASSRLS role. Failure to create it is a test failure,
  // not a skipped assertion: the test database must grant CREATEROLE.
  await db.execute(sql.raw(
    `CREATE ROLE ${TEST_ROLE} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS`,
  ));
  await db.execute(sql.raw(`GRANT ${TEST_ROLE} TO CURRENT_USER`));
  await db.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO ${TEST_ROLE}`));
  await db.execute(sql.raw(`GRANT SELECT, INSERT ON manual_asset_cash_flows TO ${TEST_ROLE}`));
  const rlsState: any = await db.execute(sql`
    SELECT relrowsecurity, relforcerowsecurity
    FROM pg_class WHERE oid = 'manual_asset_cash_flows'::regclass
  `);
  if (!rlsState.rows?.[0]?.relrowsecurity || !rlsState.rows?.[0]?.relforcerowsecurity) {
    throw new Error("manual_asset_cash_flows RLS is not enabled and forced; run db:rls before this test");
  }
  const [a] = await db.insert(users).values({ username: `${TAG}-a`, password: "x" }).returning();
  const [b] = await db.insert(users).values({ username: `${TAG}-b`, password: "x" }).returning();
  userA = a.id; userB = b.id;
  const [ta] = await db.insert(tenants).values({ name: `${TAG}-a`, slug: `${TAG}-a` }).returning();
  const [tb] = await db.insert(tenants).values({ name: `${TAG}-b`, slug: `${TAG}-b` }).returning();
  tenantA = ta.id; tenantB = tb.id;
  await db.insert(tenantMembers).values([
    { tenantId: tenantA, userId: userA, role: "owner", status: "active" },
    { tenantId: tenantB, userId: userB, role: "owner", status: "active" },
  ]);
});

after(async () => {
  // Tenant cascades remove the append-only rows without granting application
  // DELETE access. Fixture names/IDs are unique per parallel test worker.
  try {
    if (tenantA) await db.delete(tenants).where(eq(tenants.id, tenantA));
    if (tenantB) await db.delete(tenants).where(eq(tenants.id, tenantB));
    if (userA) await db.delete(users).where(eq(users.id, userA));
    if (userB) await db.delete(users).where(eq(users.id, userB));
  } finally {
    // No test-owned object is retained even after a failing assertion.
    await db.execute(sql.raw(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${TEST_ROLE}') THEN
          EXECUTE 'DROP OWNED BY ${TEST_ROLE}';
          EXECUTE 'DROP ROLE ${TEST_ROLE}';
        END IF;
      END
      $$
    `));
  }
});

test("forced RLS denies cross-tenant SELECT and INSERT", async () => {
  await withTenantDbContext(userA, tenantA, (tx) =>
    asManualLedgerRuntime(tx, () => tx.insert(manualAssetCashFlows).values(flowValues())));

  await withTenantDbContext(userA, tenantA, async (tx) => {
    await asManualLedgerRuntime(tx, async () => {
      const visible = await tx.select().from(manualAssetCashFlows)
        .where(eq(manualAssetCashFlows.assetId, `${TAG}-asset`));
      assert.equal(visible.length, 1);
      await assert.rejects(
        () => tx.insert(manualAssetCashFlows).values(flowValues({
          tenantId: tenantB,
          assetId: `${TAG}-cross-tenant`,
        })),
        /row-level security policy/i,
      );
    });
  });

  await withTenantDbContext(userB, tenantB, async (tx) => {
    await asManualLedgerRuntime(tx, async () => {
      const invisible = await tx.select().from(manualAssetCashFlows)
        .where(eq(manualAssetCashFlows.assetId, `${TAG}-asset`));
      assert.equal(invisible.length, 0);
    });
  });
});

test("a later database constraint failure rolls back earlier manual ledger rows", async () => {
  const assetId = `${TAG}-atomic`;
  await assert.rejects(() => withTenantDbContext(userA, tenantA, async (tx) => {
    await tx.insert(manualAssetCashFlows).values(flowValues({ assetId, date: "2024-02-01" }));
    // The database (not route validation) rejects this positive-amount violation.
    await tx.insert(manualAssetCashFlows).values(flowValues({ assetId, date: "2024-02-02", amount: "0.00" }));
  }), /manual_asset_flows_amount_check|check constraint/i);

  await withTenantDbContext(userA, tenantA, async (tx) => {
    const rows = await tx.select().from(manualAssetCashFlows)
      .where(and(eq(manualAssetCashFlows.tenantId, tenantA), eq(manualAssetCashFlows.assetId, assetId)));
    assert.equal(rows.length, 0);
  });
});

test("database valuation correction and reversal lineage has no active predecessor", async () => {
  const assetId = `${TAG}-lineage`;
  await withTenantDbContext(userA, tenantA, async (tx) => {
    const common = {
      tenantId: tenantA, entityId: null, assetClass: "PRIVATE_INVESTMENT", assetId,
      assetName: "Lineage fixture", currency: "INR", externalInflows: "0", externalOutflows: "0",
      sourceType: "MANUAL", actorUserId: userA,
    };
    const [original] = await tx.insert(assetValuationObservations).values({
      ...common, valuationDate: "2024-01-01", amount: "100", entryKind: "ORIGINAL", supersedesId: null,
    }).returning();
    const [correction] = await tx.insert(assetValuationObservations).values({
      ...common, valuationDate: "2024-02-01", amount: "120", entryKind: "CORRECTION", supersedesId: original.id,
    }).returning();
    let rows = await tx.select().from(assetValuationObservations).where(eq(assetValuationObservations.assetId, assetId));
    assert.equal(selectLatestActiveManualValuation(rows).latest?.id, correction.id);
    await tx.insert(assetValuationObservations).values({
      ...common, valuationDate: "2024-03-01", amount: "120", entryKind: "REVERSAL", supersedesId: correction.id,
    });
    rows = await tx.select().from(assetValuationObservations).where(eq(assetValuationObservations.assetId, assetId));
    assert.equal(selectLatestActiveManualValuation(rows).latest, null);
  });
});