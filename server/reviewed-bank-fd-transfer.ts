import { and, desc, eq, sql } from "drizzle-orm";
import {
  assetValuationObservations, bankCashAccounts, bankCashBalances, bankCashStatementImports,
  entities, fixedIncomeHoldings,
} from "@shared/schema";
import { validBankDate } from "@shared/bank-statement-history";
import type { TenantDbTx } from "./tenantContext";

export class ReviewedBankFdTransferError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

const normalized = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

async function sourceForReview(tx: TenantDbTx, tenantId: string, id: string, lock = false) {
  const query = tx.select().from(bankCashAccounts).where(and(
    eq(bankCashAccounts.id, id), eq(bankCashAccounts.tenantId, tenantId),
  ));
  const [account] = lock ? await query.for("update") : await query;
  if (!account) throw new ReviewedBankFdTransferError("This bank account is not available in this workspace.", 404);
  if (account.reclassifiedAt || account.reclassifiedToFixedIncomeId) {
    throw new ReviewedBankFdTransferError("This account was already moved to Fixed Income.");
  }
  if (account.currency.toUpperCase() !== "INR") throw new ReviewedBankFdTransferError("Only INR deposits can be moved to Fixed Income.");
  if (!account.accountNumber || account.accountNumber.replace(/[^a-z0-9]/gi, "").length < 4) {
    throw new ReviewedBankFdTransferError("A verified deposit account number is required before moving this account.");
  }
  const [owner] = await tx.select({ id: entities.id, name: entities.name }).from(entities)
    .where(and(eq(entities.id, account.entityId), eq(entities.tenantId, tenantId)));
  if (!owner) throw new ReviewedBankFdTransferError("The recorded entity is no longer available.");
  const statement = await tx.select({ id: bankCashStatementImports.id }).from(bankCashStatementImports)
    .where(and(eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.accountId, id))).limit(1);
  if (statement.length) throw new ReviewedBankFdTransferError(
    "This account has linked statement evidence. Its dated history must be reconciled before moving it; nothing was changed.",
  );
  const balances = await tx.select().from(bankCashBalances).where(and(
    eq(bankCashBalances.tenantId, tenantId), eq(bankCashBalances.accountId, id),
  )).orderBy(desc(bankCashBalances.balanceDate), desc(bankCashBalances.createdAt)).limit(2);
  if (balances.length !== 1) throw new ReviewedBankFdTransferError(
    "This account needs one verified balance and no competing balance history before it can be moved.",
  );
  const balance = balances[0];
  const amount = Number(balance.latestBalance);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  if (!validBankDate(balance.balanceDate) || balance.balanceDate > today ||
    !Number.isFinite(amount) || amount <= 0 || amount.toFixed(2) !== balance.latestBalance) {
    throw new ReviewedBankFdTransferError("The dated bank balance cannot be transferred exactly. Review its source first.");
  }
  return { account, owner, amount, balanceDate: balance.balanceDate };
}

export async function previewReviewedBankFd(tx: TenantDbTx, tenantId: string, id: string) {
  const { account, owner, amount, balanceDate } = await sourceForReview(tx, tenantId, id);
  return { sourceId: id, name: account.bankName, ownerId: owner.id, ownerName: owner.name,
    amount, currency: "INR", sourceDate: balanceDate, accountType: account.accountType };
}

export async function transferReviewedBankFd(tx: TenantDbTx, input: {
  tenantId: string; userId: string; sourceId: string; ownerId: string;
  expectedAmount: number; instrumentName: string; depositSuffix: string; valuationDate: string;
}) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bank-to-fd:${input.tenantId}:${input.sourceId}`}))`);
  const { account, owner, amount, balanceDate } = await sourceForReview(tx, input.tenantId, input.sourceId, true);
  if (owner.id !== input.ownerId || amount !== input.expectedAmount || balanceDate !== input.valuationDate) {
    throw new ReviewedBankFdTransferError("The owner, balance or date changed since review. Refresh and try again.");
  }
  const suffix = account.accountNumber!.replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase();
  if (suffix !== input.depositSuffix.toUpperCase()) {
    throw new ReviewedBankFdTransferError("The deposit reference does not match the account being moved.");
  }
  const existing = await tx.select({ name: fixedIncomeHoldings.instrumentName, notes: fixedIncomeHoldings.notes })
    .from(fixedIncomeHoldings).where(and(
      eq(fixedIncomeHoldings.tenantId, input.tenantId), eq(fixedIncomeHoldings.entityId, owner.id),
    ));
  if (existing.some(row => row.notes?.includes(`Reviewed bank account: ${account.id}.`) ||
      (normalized(row.name) === normalized(input.instrumentName) &&
       row.notes?.includes(`Deposit reference ending ${suffix}.`)))) {
    throw new ReviewedBankFdTransferError("A Fixed Income entry for this deposit already exists for this entity.");
  }
  const [created] = await tx.insert(fixedIncomeHoldings).values({
    tenantId: input.tenantId, userId: input.userId, entityId: owner.id,
    instrumentName: input.instrumentName, instrumentType: "FIXED_DEPOSIT",
    quantity: 1, currentValue: amount,
    notes: `Moved from reviewed Bank & Cash. Reviewed bank account: ${account.id}.\n` +
      `Deposit reference ending ${suffix}.\n` +
      "The bank balance is a dated value, not evidence of original principal, opening date, interest or maturity.",
  }).returning();
  await tx.insert(assetValuationObservations).values({
    tenantId: input.tenantId, entityId: owner.id, assetClass: "FIXED_INCOME",
    assetId: created.id, assetName: input.instrumentName, valuationDate: balanceDate,
    amount: amount.toFixed(2), currency: "INR", sourceType: "MANUAL",
    evidenceReference: `reviewed-bank:${account.id}`,
    evidenceMetadata: { sourceAccountId: account.id, sourceBalanceDate: balanceDate },
    sourceFingerprint: `reviewed-bank-to-fixed-income:${account.id}`, actorUserId: input.userId,
  });
  await tx.update(bankCashAccounts).set({
    reclassifiedToFixedIncomeId: created.id, reclassifiedAt: new Date(), updatedAt: new Date(),
  }).where(and(eq(bankCashAccounts.id, account.id), eq(bankCashAccounts.tenantId, input.tenantId)));
  return { id: created.id, sourceId: account.id, amount };
}