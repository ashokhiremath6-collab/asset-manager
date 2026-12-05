import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { withBankCashTenantDbContext, withTenantDbContext } from "./tenantContext";
import { persistBankStatementConfirmation, recordedBankStatementBalance } from "./bank-cash-store";
import {
  bankCashAccounts,
  bankCashBalances,
  bankCashStatementImports,
  entities,
  equityLineHoldings,
  tenantMembers,
  tenants,
  users,
} from "@shared/schema";

const tag = `bank-cash-store-${Date.now()}`;
let userId = "";
let tenantId = "";
let entityId = "";
let accountId = "";
let otherUserId = "";
let otherTenantId = "";
let otherEntityId = "";
let otherAccountId = "";

before(async () => {
  const [user] = await db.insert(users).values({ username: `${tag}-user`, password: "x" }).returning();
  userId = user.id;
  const [tenant] = await db.insert(tenants).values({ name: tag, slug: tag }).returning();
  tenantId = tenant.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  await withTenantDbContext(userId, tenantId, async (tx) => {
    const [entity] = await tx.insert(entities).values({ name: `${tag}-entity`, userId, tenantId }).returning();
    entityId = entity.id;
  });
  await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
    const [account] = await tx.insert(bankCashAccounts).values({
      tenantId,
      entityId,
      bankName: "Test Bank",
      accountType: "SAVINGS",
      accountNumber: "100200300",
      crn: "CRN-TEST",
      currency: "INR",
      source: "manual",
      createdBy: userId,
    }).returning();
    accountId = account.id;
  });

  const [otherUser] = await db.insert(users).values({ username: `${tag}-other-user`, password: "x" }).returning();
  otherUserId = otherUser.id;
  const [otherTenant] = await db.insert(tenants).values({ name: `${tag}-other`, slug: `${tag}-other` }).returning();
  otherTenantId = otherTenant.id;
  await db.insert(tenantMembers).values({ tenantId: otherTenantId, userId: otherUserId, role: "owner", status: "active" });
  await withTenantDbContext(otherUserId, otherTenantId, async (tx) => {
    const [entity] = await tx.insert(entities).values({ name: `${tag}-other-entity`, userId: otherUserId, tenantId: otherTenantId }).returning();
    otherEntityId = entity.id;
  });
  await withBankCashTenantDbContext(otherUserId, otherTenantId, async (tx) => {
    const [account] = await tx.insert(bankCashAccounts).values({
      tenantId: otherTenantId,
      entityId: otherEntityId,
      bankName: "Other Bank",
      accountType: "SAVINGS",
      accountNumber: "999888777",
      currency: "INR",
      source: "manual",
      createdBy: otherUserId,
    }).returning();
    otherAccountId = account.id;
  });
});

after(async () => {
  for (const [cleanupUserId, cleanupTenantId] of [[userId, tenantId], [otherUserId, otherTenantId]]) {
    if (!cleanupTenantId || !cleanupUserId) continue;
    await withBankCashTenantDbContext(cleanupUserId, cleanupTenantId, async (tx) => {
      await tx.delete(bankCashStatementImports).where(eq(bankCashStatementImports.tenantId, cleanupTenantId));
      await tx.delete(bankCashBalances).where(eq(bankCashBalances.tenantId, cleanupTenantId));
      await tx.delete(bankCashAccounts).where(eq(bankCashAccounts.tenantId, cleanupTenantId));
    });
    await db.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, cleanupTenantId));
    await db.delete(entities).where(eq(entities.tenantId, cleanupTenantId));
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, cleanupTenantId));
    await db.delete(tenants).where(eq(tenants.id, cleanupTenantId));
    await db.delete(users).where(eq(users.id, cleanupUserId));
  }
});

test("manual balances append without overwriting exact decimal history", async () => {
  const rows = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
    await tx.insert(bankCashBalances).values([
      { tenantId, accountId, balanceDate: "2026-07-31", latestBalance: "1234567.89", source: "manual_opening" },
      { tenantId, accountId, balanceDate: "2026-08-20", latestBalance: "1234568.01", source: "manual_update" },
    ]);
    return tx.select().from(bankCashBalances).where(and(
      eq(bankCashBalances.tenantId, tenantId),
      eq(bankCashBalances.accountId, accountId),
    ));
  });
  assert.deepEqual(rows.map(row => row.latestBalance).sort(), ["1234567.89", "1234568.01"]);
});

test("statement imports cannot move existing account history to another owner, bank, number or currency", async () => {
  const input = {
    tenantId, userId, accountId, entityId, statementHash: `${tag}-identity-guard`,
    bankName: "Test Bank", accountNumber: "100200300", currency: "INR",
    balanceDate: "2026-08-21", latestBalance: "24680.13",
  };
  for (const conflict of [
    { entityId: otherEntityId }, { bankName: "Other Bank" },
    { accountNumber: "DIFFERENT" }, { currency: "USD" },
  ]) {
    await assert.rejects(
      withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, { ...input, ...conflict })),
      /does not match the selected account/,
    );
  }
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    const [unchanged] = await tx.select().from(bankCashAccounts).where(eq(bankCashAccounts.id, accountId));
    assert.equal(unchanged.entityId, entityId);
    assert.equal(unchanged.currency, "INR");
    assert.equal(unchanged.bankName, "Test Bank");
    const imports = await tx.select().from(bankCashStatementImports).where(eq(bankCashStatementImports.statementHash, input.statementHash));
    assert.equal(imports.length, 0);
  });
});

test("an already imported statement cannot be confirmed against a different reviewed target", async () => {
  const input = {
    tenantId, userId, accountId, entityId, statementHash: `${tag}-duplicate-identity-guard`,
    bankName: "Test Bank", accountNumber: "100200300", currency: "INR",
    balanceDate: "2026-08-21", latestBalance: "24680.13",
  };
  await withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, input));
  await assert.rejects(
    withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, { ...input, accountId: otherAccountId })),
    /already linked to a different account/,
  );
  await assert.rejects(
    withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, { ...input, accountId: undefined, currency: "USD" })),
    /does not match the selected account/,
  );
  const duplicate = await withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, input));
  assert.equal(duplicate.duplicate, true);
});

test("verified scanned statement review persists the closing balance using the existing account identity", async () => {
  const input = {
    tenantId, userId, accountId, entityId, statementHash: `${tag}-scanned-statement`,
    bankName: "Test Bank", accountNumber: "100200300", currency: "INR",
    balanceDate: "2026-10-31", latestBalance: "254001.89",
  };
  // Reproduce the old request: the OCR label and masked number were passed
  // through even after choosing the saved account.
  await assert.rejects(
    withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, {
      ...input, bankName: "Short bank label", accountNumber: "XXXX0300",
    })),
    /does not match the selected account/,
  );
  const result = await withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, input));
  assert.deepEqual(result, { accountId, duplicate: false });
  const [saved] = await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashBalances).where(and(eq(bankCashBalances.accountId, accountId),
      eq(bankCashBalances.statementHash, input.statementHash))));
  assert.equal(saved.latestBalance, input.latestBalance);
  assert.equal(saved.balanceDate, input.balanceDate);
});

test("restricted runtime role hides another tenant's account without relying on a route predicate", async () => {
  const rows = await withBankCashTenantDbContext(otherUserId, otherTenantId, (tx) =>
    tx.select({ id: bankCashAccounts.id }).from(bankCashAccounts)
      .where(eq(bankCashAccounts.id, accountId)));
  assert.equal(rows.length, 0);
});

test("concurrent confirmation is idempotent for one tenant and statement hash", async () => {
  const input = {
    tenantId,
    userId,
    statementHash: `${tag}-statement`,
    accountId,
    entityId,
    bankName: "Test Bank",
    accountType: "SAVINGS",
    accountNumber: "100200300",
    crn: "CRN-TEST",
    currency: "INR",
    balanceDate: "2026-08-21",
    latestBalance: "24680.13",
  };
  const results = await Promise.all([
    withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, input)),
    withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, input)),
  ]);
  assert.deepEqual(results.map(result => result.duplicate).sort(), [false, true]);

  const persisted = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
    const imports = await tx.select().from(bankCashStatementImports).where(and(
      eq(bankCashStatementImports.tenantId, tenantId),
      eq(bankCashStatementImports.statementHash, input.statementHash),
    ));
    const balances = await tx.select().from(bankCashBalances).where(and(
      eq(bankCashBalances.tenantId, tenantId),
      eq(bankCashBalances.statementHash, input.statementHash),
    ));
    return { imports, balances };
  });
  assert.equal(persisted.imports.length, 1);
  assert.equal(persisted.balances.length, 1);
  assert.equal(persisted.balances[0].latestBalance, "24680.13");
});

test("a reviewed later closing balance appends once and preserves the original import and provenance", async () => {
  const input = { tenantId, userId, statementHash: `${tag}-review-correction`, accountId,
    entityId, bankName: "Test Bank", currency: "INR", accountNumber: "100200300",
    balanceDate: "2026-05-12", latestBalance: "900000.00" };
  await withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, input));
  const original = await withBankCashTenantDbContext(userId, tenantId,
    tx => recordedBankStatementBalance(tx, tenantId, input.statementHash));
  assert.ok(original);
  const corrected = { ...input, balanceDate: "2026-12-01", latestBalance: "210000.25" };
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId,
    tx => persistBankStatementConfirmation(tx, corrected)), /explicitly review/);
  const correctionReview = { balanceId: original.id, balanceDate: original.balanceDate, latestBalance: original.latestBalance };
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId,
    tx => persistBankStatementConfirmation(tx, { ...corrected,
      correctionReview: { ...correctionReview, latestBalance: "1.00" } })), /explicitly review/);
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId,
    tx => persistBankStatementConfirmation(tx, { ...corrected, balanceDate: "2026-05-11", correctionReview })), /later closing date/);
  const results = await Promise.all([1, 2].map(() => withBankCashTenantDbContext(userId, tenantId,
    tx => persistBankStatementConfirmation(tx, { ...corrected, correctionReview }))));
  assert.deepEqual(results.map(r => r.duplicate).sort(), [false, true]);
  const state = await withBankCashTenantDbContext(userId, tenantId, async tx => ({
    original: (await tx.select().from(bankCashBalances).where(eq(bankCashBalances.id, original.id)))[0],
    latest: await recordedBankStatementBalance(tx, tenantId, input.statementHash),
    imports: await tx.select().from(bankCashStatementImports).where(and(
      eq(bankCashStatementImports.tenantId, tenantId),
      eq(bankCashStatementImports.statementHash, input.statementHash))),
  }));
  assert.equal(state.original.latestBalance, input.latestBalance);
  assert.equal(state.original.balanceDate, input.balanceDate);
  assert.equal(state.imports.length, 1);
  assert.equal(state.imports[0].balanceId, original.id);
  assert.equal(state.latest?.latestBalance, corrected.latestBalance);
  assert.equal(state.latest?.balanceDate, corrected.balanceDate);
  const provenance = JSON.parse(state.latest!.source);
  assert.equal(provenance.actorUserId, userId);
  assert.equal(provenance.previousBalanceId, original.id);
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId,
    tx => persistBankStatementConfirmation(tx, { ...corrected,
      latestBalance: "220000.25", balanceDate: "2026-12-02", correctionReview })), /explicitly review/);
  assert.equal(await withBankCashTenantDbContext(otherUserId, otherTenantId,
    tx => recordedBankStatementBalance(tx, otherTenantId, input.statementHash)), null);
});

test("foreign-tenant account IDs are rejected without writing a balance", async () => {
  const hash = `${tag}-foreign`;
  await assert.rejects(
    withBankCashTenantDbContext(userId, tenantId, tx => persistBankStatementConfirmation(tx, {
      tenantId,
      userId,
      statementHash: hash,
      accountId: otherAccountId,
      entityId,
      bankName: "Other Bank",
      currency: "INR",
      balanceDate: "2026-08-22",
      latestBalance: "100.00",
    })),
    /Account not found/,
  );
  const rows = await withBankCashTenantDbContext(userId, tenantId, tx => tx.select().from(bankCashBalances).where(and(
    eq(bankCashBalances.tenantId, tenantId),
    eq(bankCashBalances.statementHash, hash),
  )));
  assert.equal(rows.length, 0);
});

test("bank account inserts reject a forged tenant or absent transaction context", async () => {
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.insert(bankCashAccounts).values({
      tenantId: otherTenantId, entityId: otherEntityId, bankName: "Forbidden",
      createdBy: userId, accountNumber: "forged-tenant",
    })), /row-level security/);
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId, async tx => {
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', '', true)`);
    await tx.insert(bankCashAccounts).values({
      tenantId, entityId, bankName: "Forbidden without context",
      createdBy: userId, accountNumber: "missing-context",
    });
  }), /row-level security/);
});

test("a legacy CASH row can be converted only once", async () => {
  const [legacy] = await db.insert(equityLineHoldings).values({
    tenantId,
    userId,
    bucket: "CASH",
    name: "Legacy Bank",
    entityName: `${tag}-entity`,
    currentValue: 500,
    source: "legacy",
  }).returning();
  await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
    await tx.insert(bankCashAccounts).values({
      tenantId,
      entityId,
      bankName: "Legacy Bank",
      accountType: "SAVINGS",
      currency: "INR",
      source: "legacy_conversion",
      legacyHoldingId: legacy.id,
      createdBy: userId,
    });
  });
  await assert.rejects(
    withBankCashTenantDbContext(userId, tenantId, async (tx) => {
      await tx.insert(bankCashAccounts).values({
        tenantId,
        entityId,
        bankName: "Legacy Bank Duplicate",
        accountType: "SAVINGS",
        currency: "INR",
        source: "legacy_conversion",
        legacyHoldingId: legacy.id,
        createdBy: userId,
      });
    }),
  );
});