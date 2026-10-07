import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, tenants, entities, equityLineHoldings, holdingCorrections, assetValuationObservations, manualAssetCashFlows } from "@shared/schema";
import { storage } from "./storage";
import { overlayHoldingRows } from "./holding-corrections";
import { updateIiflStatementValues } from "./iifl-statement-update";
import { iiflStatementReviewKey, IIFL_BROKER_CASH_TARGET, IIFL_NEW_CASH_REVIEW_KEY } from "@shared/iifl-statement-update";

after(async () => { await pool.end(); });

test("signed broker cash is atomic, owner-scoped, not a contribution, and updated rather than duplicated", async () => {
  const tenantId = randomUUID(), actor = randomUUID();
  const rollback = "ROLLBACK_IIFL_CASH_FIXTURE";
  await assert.rejects(db.transaction(async tx => {
    await tx.insert(users).values({ id: actor, username: `cash-test-${actor}`, password: "disabled-test-account" });
    await tx.insert(tenants).values({ id: tenantId, name: "Synthetic cash tests", slug: `cash-${tenantId}` });
    await tx.insert(entities).values([
      { tenantId, userId: actor, name: "Synthetic owner" },
      { tenantId, userId: actor, name: "Second synthetic owner" },
    ]);
    const cashInput = { targetHoldingId: IIFL_BROKER_CASH_TARGET, reviewKey: IIFL_NEW_CASH_REVIEW_KEY,
      entityName: "Synthetic owner", name: "Broker cash", currentValue: -6195, asOfDate: "2026-09-30" };
    await assert.rejects(tx.transaction(async inner => {
      await updateIiflStatementValues(inner, tenantId, actor, [cashInput]);
      throw new Error("interrupted cash save");
    }), /interrupted cash save/);
    assert.equal((await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx)).length, 0);
    assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId))).length, 0);
    const result = await updateIiflStatementValues(tx, tenantId, actor, [cashInput]);
    assert.deepEqual(result, { updated: 1, archived: 0, imported: 0, cashBalancesRecorded: 1 });
    let rows = await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx);
    const cash = rows[0];
    assert.equal(cash.currentValue, -6195);
    assert.equal(cash.purchaseValue, null);
    assert.equal(cash.quantity, null);
    assert.equal(cash.irrPct, null);
    assert.equal((cash.rawRowJson as any).asOfDate, "2026-09-30");
    // A second browser using the old "new cash" review cannot duplicate or overwrite it.
    await assert.rejects(updateIiflStatementValues(tx, tenantId, actor, [cashInput]), /latest broker cash/);
    const [effective] = await overlayHoldingRows(tx, tenantId, "equity_line", rows);
    const repeated = await updateIiflStatementValues(tx, tenantId, actor, [{
      ...cashInput, targetHoldingId: cash.id, reviewKey: iiflStatementReviewKey(effective),
    }]);
    assert.deepEqual(repeated, { updated: 0, archived: 0, imported: 0 });
    await updateIiflStatementValues(tx, tenantId, actor, [{ ...cashInput, entityName: "Second synthetic owner", currentValue: 0 }]);
    rows = await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx);
    assert.equal(rows.length, 2);
    assert.equal(rows.reduce((sum, row) => sum + (row.currentValue ?? 0), 0), -6195);
    assert.equal((await tx.select().from(manualAssetCashFlows).where(eq(manualAssetCashFlows.tenantId, tenantId))).length, 0);
    assert.equal((await tx.select().from(assetValuationObservations).where(eq(assetValuationObservations.tenantId, tenantId))).length, 0);
    await assert.rejects(updateIiflStatementValues(tx, tenantId, actor, [{
      ...cashInput, entityName: "Unknown owner",
    }]), /workspace/);
    await assert.rejects(updateIiflStatementValues(tx, tenantId, actor, [{
      ...cashInput, entityName: "Second synthetic owner", name: "New investment",
    }]), /Cash cannot create an investment/);
    throw new Error(rollback);
  }), new RegExp(rollback));
});

test("real transaction updates the original, archives only the reviewed copy, retains history and is idempotent", async () => {
  const tenantId = randomUUID(), actor = randomUUID(), entityId = randomUUID();
  const originalId = randomUUID(), duplicateId = randomUUID(), promoterId = randomUUID();
  const rollback = "ROLLBACK_IIFL_VALUE_UPDATE_FIXTURE";
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.current_user_id', ${actor}, true)`);
    await tx.insert(users).values({ id: actor, username: `iifl-value-test-${actor}`, password: "disabled-test-account" });
    await tx.insert(tenants).values({ id: tenantId, name: "Synthetic IIFL tests", slug: `iifl-test-${tenantId}` });
    await tx.insert(entities).values({ id: entityId, tenantId, userId: actor, name: "Synthetic owner" });
    await tx.insert(equityLineHoldings).values([
      { id: originalId, tenantId, userId: actor, bucket: "IIFL", name: "Synthetic fund Series 8 Class A2 (AIF CATEGORY II)-07-JUN-2027",
        entityName: "Synthetic owner", source: "Wealth Register Report", quantity: 1, purchaseValue: 100,
        currentValue: 150, marketPrice: 150, purchaseDate: "2020-01-01", irrPct: 12 },
      { id: duplicateId, tenantId, userId: actor, bucket: "IIFL", name: "Synthetic fund - Series 8 - Class A2",
        entityName: "Synthetic owner", source: "IIFL Statement", quantity: 10, purchaseValue: 100, currentValue: 145 },
      { id: promoterId, tenantId, userId: actor, bucket: "PROMOTER", name: "Synthetic fund - Series 8 - Class A2",
        entityName: "Synthetic owner", source: "Wealth Register Report", quantity: 1, purchaseValue: 100, currentValue: 250 },
    ]);
    const rows = await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx);
    const original = rows.find(row => row.id === originalId)!;
    const duplicate = rows.find(row => row.id === duplicateId)!;
    const input = [{
      targetHoldingId: originalId, reviewKey: iiflStatementReviewKey(original), entityName: "Synthetic owner",
      name: duplicate.name, currentValue: 145, asOfDate: "2026-09-30",
      duplicates: [{ holdingId: duplicateId, reviewKey: iiflStatementReviewKey(duplicate) }],
    }];

    // A failure after persistence still rolls back every mutation and audit.
    await assert.rejects(tx.transaction(async inner => {
      await updateIiflStatementValues(inner, tenantId, actor, input);
      throw new Error("simulate interrupted save");
    }), /simulate interrupted save/);
    assert.equal((await storage.getEquityLineHolding(originalId, tx))!.currentValue, 150);
    assert.equal((await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx)).length, 2);
    assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId))).length, 0);

    const result = await updateIiflStatementValues(tx, tenantId, actor, input);
    assert.deepEqual(result, { updated: 1, archived: 1, imported: 0 });
    const current = await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx);
    assert.equal(current.length, 1);
    assert.equal(current[0].id, originalId);
    assert.equal(current[0].currentValue, 145);
    assert.equal(current[0].marketPrice, 145);
    assert.equal(current[0].purchaseValue, 100);
    assert.equal(current[0].quantity, 1);
    assert.equal(current[0].purchaseDate, "2020-01-01");
    assert.equal(current[0].irrPct, 12);
    const retained = await storage.getEquityLineHolding(duplicateId, tx);
    assert.equal(retained!.currentValue, 145);
    assert.equal((retained!.rawRowJson as any).iiflStatementSupersededBy, originalId);
    assert.equal((await storage.getEquityLineHoldings("PROMOTER", undefined, tenantId, tx))[0].currentValue, 250);
    const audits = await tx.select().from(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId));
    assert.equal(audits.length, 2);
    assert.equal((await tx.select().from(manualAssetCashFlows).where(eq(manualAssetCashFlows.tenantId, tenantId))).length, 0);
    assert.equal((await tx.select().from(assetValuationObservations).where(eq(assetValuationObservations.tenantId, tenantId))).length, 1);

    const [effective] = await overlayHoldingRows(tx, tenantId, "equity_line", current);
    const repeated = await updateIiflStatementValues(tx, tenantId, actor, [{
      ...input[0], reviewKey: iiflStatementReviewKey(effective), duplicates: [],
    }]);
    assert.deepEqual(repeated, { updated: 0, archived: 0, imported: 0 });
    assert.equal((await tx.select().from(holdingCorrections).where(eq(holdingCorrections.tenantId, tenantId))).length, 2);

    // New history on a proposed duplicate blocks archival, before any writes.
    await tx.update(equityLineHoldings).set({ rawRowJson: null }).where(eq(equityLineHoldings.id, duplicateId));
    await tx.insert(assetValuationObservations).values({
      tenantId, entityId, assetClass: "IIFL", assetId: duplicateId, assetName: duplicate.name,
      valuationDate: "2026-09-30", amount: "145.00", currency: "INR", sourceType: "STATEMENT", actorUserId: actor,
    });
    const withHistory = await overlayHoldingRows(tx, tenantId, "equity_line",
      await storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx));
    // The prior archival correction still hides this row in effective history;
    // removing its source marker alone must not permit it to be reused.
    const duplicateEffective = withHistory.find(row => row.id === duplicateId)!;
    await assert.rejects(updateIiflStatementValues(tx, tenantId, actor, [{
      ...input[0], reviewKey: iiflStatementReviewKey(effective),
      duplicates: [{ holdingId: duplicateId, reviewKey: iiflStatementReviewKey(duplicateEffective) }],
    }]), /workspace's IIFL book|financial history/);
    assert.equal((await tx.select().from(holdingCorrections).where(and(
      eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingId, originalId),
    ))).length, 1);
    throw new Error(rollback);
  }), new RegExp(rollback));
});
