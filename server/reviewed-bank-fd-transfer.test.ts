import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import {
  assetValuationObservations, bankCashAccounts, bankCashBalances, bankCashStatementImports,
  entities, fixedIncomeHoldings, tenantMembers, tenants, users,
} from "@shared/schema";
import { db } from "./db";
import { withBankCashTenantDbContext, withTenantDbContext } from "./tenantContext";
import { bankCashSnapshot } from "./bank-cash-snapshot";
import {
  previewReviewedBankFd, ReviewedBankFdTransferError, transferReviewedBankFd,
} from "./reviewed-bank-fd-transfer";

const tag = `reviewed-bank-fd-${Date.now()}`;
let userId = "", tenantId = "", ownerId = "", accountId = "", otherId = "";
before(async () => {
  const [user] = await db.insert(users).values({ username: tag, password: "test" }).returning();
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  userId = user.id; tenantId = tenant.id;
  await db.insert(tenantMembers).values({ userId, tenantId, role: "owner", status: "active" });
  await withTenantDbContext(userId, tenantId, async tx => {
    const [owner] = await tx.insert(entities).values({ tenantId, userId, name: "Deposit Owner" }).returning();
    ownerId = owner.id;
  });
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    const [account, other] = await tx.insert(bankCashAccounts).values([
      { tenantId, entityId: ownerId, bankName: "ICICI Bank Ltd-FD-Savings",
        accountType: "SAVINGS", accountNumber: "401025105", createdBy: userId },
      { tenantId, entityId: ownerId, bankName: "Other Bank",
        accountType: "SAVINGS", accountNumber: "999998888", createdBy: userId },
    ]).returning();
    accountId = account.id; otherId = other.id;
    await tx.insert(bankCashBalances).values([
      { tenantId, accountId, balanceDate: "2016-03-31", latestBalance: "736240.00", source: "manual" },
      { tenantId, accountId: otherId, balanceDate: "2026-08-28", latestBalance: "100.00", source: "manual" },
    ]);
  });
});

after(async () => {
  if (!tenantId) return;
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    await tx.delete(bankCashStatementImports).where(eq(bankCashStatementImports.tenantId, tenantId));
    await tx.delete(bankCashBalances).where(eq(bankCashBalances.tenantId, tenantId));
    await tx.delete(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenantId));
  });
  await withTenantDbContext(userId, tenantId, async tx => {
    await tx.delete(assetValuationObservations).where(eq(assetValuationObservations.tenantId, tenantId));
    await tx.delete(fixedIncomeHoldings).where(eq(fixedIncomeHoldings.tenantId, tenantId));
    await tx.delete(entities).where(eq(entities.tenantId, tenantId));
  });
  await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
  await db.delete(users).where(eq(users.id, userId));
});

const input = () => ({
  tenantId, userId, sourceId: accountId, ownerId, expectedAmount: 736240,
  instrumentName: "ICICI fixed deposit", depositSuffix: "5105", valuationDate: "2016-03-31",
});

test("reviewed account transfer preserves exact balance and archives bank totals atomically", async () => {
  await withTenantDbContext(userId, tenantId, async tx => {
    const preview = await previewReviewedBankFd(tx, tenantId, accountId);
    assert.equal(preview.amount, 736240);
    assert.equal(preview.sourceDate, "2016-03-31");
    await assert.rejects(transferReviewedBankFd(tx, { ...input(), depositSuffix: "9999" }),
      (error: any) => error instanceof ReviewedBankFdTransferError && /reference/.test(error.message));
    await assert.rejects(transferReviewedBankFd(tx, { ...input(), expectedAmount: 736241 }),
      (error: any) => error instanceof ReviewedBankFdTransferError && /changed since review/.test(error.message));
    const result = await transferReviewedBankFd(tx, input());
    const [source] = await tx.select().from(bankCashAccounts)
      .where(and(eq(bankCashAccounts.id, accountId), eq(bankCashAccounts.tenantId, tenantId)));
    const [destination] = await tx.select().from(fixedIncomeHoldings).where(eq(fixedIncomeHoldings.id, result.id));
    const [mark] = await tx.select().from(assetValuationObservations)
      .where(and(eq(assetValuationObservations.assetId, result.id), eq(assetValuationObservations.tenantId, tenantId)));
    assert.equal(source.reclassifiedToFixedIncomeId, result.id);
    assert.ok(source.reclassifiedAt);
    assert.equal(destination.entityId, ownerId);
    assert.equal(destination.instrumentType, "FIXED_DEPOSIT");
    assert.equal(destination.currentValue, 736240);
    assert.equal(destination.purchaseDate, null);
    assert.equal(mark.valuationDate, "2016-03-31");
    assert.equal(mark.amount, "736240.00");
    const snapshot = await bankCashSnapshot(tx, tenantId, { asOf: "2026-08-28" });
    assert.deepEqual(snapshot.accounts.map(a => a.accountId), [otherId]);
    await assert.rejects(previewReviewedBankFd(tx, tenantId, accountId),
      (error: any) => error instanceof ReviewedBankFdTransferError && /already moved/.test(error.message));
  });
});

test("statement evidence and multiple bank balances cannot be silently discarded", async () => {
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    const [balance] = await tx.select({ id: bankCashBalances.id }).from(bankCashBalances)
      .where(and(eq(bankCashBalances.tenantId, tenantId), eq(bankCashBalances.accountId, otherId)));
    await tx.insert(bankCashStatementImports).values({
      tenantId, accountId: otherId, balanceId: balance.id,
      statementHash: `bank-fd-test-${otherId}`,
    });
  });
  await withTenantDbContext(userId, tenantId, async tx => {
    await assert.rejects(previewReviewedBankFd(tx, tenantId, otherId),
      (error: any) => error instanceof ReviewedBankFdTransferError && /statement evidence/.test(error.message));
  });
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    await tx.delete(bankCashStatementImports).where(and(
      eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.accountId, otherId)));
    await tx.insert(bankCashBalances).values({
      tenantId, accountId: otherId, balanceDate: "2026-09-01", latestBalance: "110.00", source: "manual",
    });
  });
  await withTenantDbContext(userId, tenantId, async tx => {
    await assert.rejects(previewReviewedBankFd(tx, tenantId, otherId),
      (error: any) => error instanceof ReviewedBankFdTransferError && /competing balance history/.test(error.message));
  });
});