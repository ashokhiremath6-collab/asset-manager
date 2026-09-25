import { and, eq, sql } from "drizzle-orm";
import {
  bankCashAccounts,
  bankCashBalances,
  bankCashStatementImports,
} from "@shared/schema";
import type { TenantDbTx } from "./tenantContext";

export type BankStatementConfirmation = {
  tenantId: string;
  userId: string;
  statementHash: string;
  accountId?: string;
  legacyHoldingId?: string;
  entityId: string;
  bankName: string;
  accountType?: string | null;
  accountNumber?: string | null;
  crn?: string | null;
  currency: string;
  balanceDate: string;
  latestBalance: string;
};

function assertStatementAccountIdentity(
  account: typeof bankCashAccounts.$inferSelect, data: BankStatementConfirmation,
) {
  const normalize = (value?: string | null) => (value || "").replace(/[\s-]+/g, "").toUpperCase();
  if (account.entityId !== data.entityId || normalize(account.currency) !== normalize(data.currency)
    || (account.accountNumber && data.accountNumber && normalize(account.accountNumber) !== normalize(data.accountNumber))
    || normalize(account.bankName) !== normalize(data.bankName)) {
    throw Object.assign(new Error("This statement does not match the selected account's owner, bank, currency or account number. Select the correct account; saved balances have not been changed."), { status: 409 });
  }
}

/**
 * Persists one reviewed statement atomically. The advisory lock makes two
 * concurrent confirmations of the same tenant/hash converge on one import.
 */
export async function persistBankStatementConfirmation(
  tx: TenantDbTx,
  data: BankStatementConfirmation,
): Promise<{ accountId: string; duplicate: boolean }> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bank-statement:${data.tenantId}:${data.statementHash}`}))`);

  const [already] = await tx.select().from(bankCashStatementImports).where(and(
    eq(bankCashStatementImports.tenantId, data.tenantId),
    eq(bankCashStatementImports.statementHash, data.statementHash),
  ));
  if (already) {
    if (data.accountId && already.accountId !== data.accountId) {
      throw Object.assign(new Error("This statement is already linked to a different account."), { status: 409 });
    }
    const [existing] = await tx.select().from(bankCashAccounts).where(and(
      eq(bankCashAccounts.tenantId, data.tenantId), eq(bankCashAccounts.id, already.accountId),
    )).for("update");
    if (!existing) throw new Error("The original statement account could not be found.");
    if (existing.reclassifiedAt) throw new Error("This account has been moved to Fixed Income and cannot accept bank statements.");
    assertStatementAccountIdentity(existing, data);
    if (data.legacyHoldingId) {
      if (existing.legacyHoldingId && existing.legacyHoldingId !== data.legacyHoldingId) {
        throw Object.assign(new Error("This statement account is already linked to another legacy row."), { status: 409 });
      }
      await tx.update(bankCashAccounts).set({
        legacyHoldingId: data.legacyHoldingId,
        updatedAt: new Date(),
      }).where(and(eq(bankCashAccounts.id, existing.id), eq(bankCashAccounts.tenantId, data.tenantId)));
    }
    return { accountId: already.accountId, duplicate: true };
  }

  let account: typeof bankCashAccounts.$inferSelect;
  if (data.accountId) {
    const [existing] = await tx.select().from(bankCashAccounts).where(and(
      eq(bankCashAccounts.id, data.accountId),
      eq(bankCashAccounts.tenantId, data.tenantId),
    )).for("update");
    if (!existing) throw new Error("Account not found");
    if (existing.reclassifiedAt) throw new Error("This account has been moved to Fixed Income and cannot accept bank statements.");
    assertStatementAccountIdentity(existing, data);
    [account] = await tx.update(bankCashAccounts).set({
      entityId: data.entityId,
      bankName: data.bankName,
      accountType: data.accountType || existing.accountType,
      accountNumber: data.accountNumber || existing.accountNumber,
      crn: data.crn || existing.crn,
      currency: data.currency.toUpperCase(),
      source: "statement_import",
      ...(data.legacyHoldingId ? { legacyHoldingId: data.legacyHoldingId } : {}),
      updatedAt: new Date(),
    }).where(and(
      eq(bankCashAccounts.id, existing.id),
      eq(bankCashAccounts.tenantId, data.tenantId),
    )).returning();
  } else {
    if (data.accountNumber) {
      const retired = await tx.select({ accountNumber: bankCashAccounts.accountNumber })
        .from(bankCashAccounts).where(and(
          eq(bankCashAccounts.tenantId, data.tenantId),
          sql`${bankCashAccounts.reclassifiedAt} IS NOT NULL`,
        ));
      if (retired.some(row =>
        row.accountNumber?.replace(/[\s-]/g, "") === data.accountNumber?.replace(/[\s-]/g, ""))) {
        throw new Error("This account was moved to Fixed Income. Reconcile its deposit history before importing another bank statement.");
      }
    }
    [account] = await tx.insert(bankCashAccounts).values({
      tenantId: data.tenantId,
      entityId: data.entityId,
      bankName: data.bankName,
      accountType: data.accountType || "SAVINGS",
      accountNumber: data.accountNumber ?? null,
      crn: data.crn ?? null,
      currency: data.currency.toUpperCase(),
      source: "statement_import",
      legacyHoldingId: data.legacyHoldingId ?? null,
      createdBy: data.userId,
    }).returning();
  }

  const [balance] = await tx.insert(bankCashBalances).values({
    tenantId: data.tenantId,
    accountId: account.id,
    balanceDate: data.balanceDate,
    latestBalance: data.latestBalance,
    source: "statement_import",
    statementHash: data.statementHash,
  }).returning();

  await tx.insert(bankCashStatementImports).values({
    tenantId: data.tenantId,
    statementHash: data.statementHash,
    accountId: account.id,
    balanceId: balance.id,
  });
  return { accountId: account.id, duplicate: false };
}