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
  entityId: string;
  bankName: string;
  accountType?: string | null;
  accountNumber?: string | null;
  crn?: string | null;
  currency: string;
  balanceDate: string;
  latestBalance: string;
};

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
  if (already) return { accountId: already.accountId, duplicate: true };

  let account: typeof bankCashAccounts.$inferSelect;
  if (data.accountId) {
    const [existing] = await tx.select().from(bankCashAccounts).where(and(
      eq(bankCashAccounts.id, data.accountId),
      eq(bankCashAccounts.tenantId, data.tenantId),
    ));
    if (!existing) throw new Error("Account not found");
    [account] = await tx.update(bankCashAccounts).set({
      entityId: data.entityId,
      bankName: data.bankName,
      accountType: data.accountType || existing.accountType,
      accountNumber: data.accountNumber ?? null,
      crn: data.crn ?? null,
      currency: data.currency.toUpperCase(),
      source: "statement_import",
      updatedAt: new Date(),
    }).where(and(
      eq(bankCashAccounts.id, existing.id),
      eq(bankCashAccounts.tenantId, data.tenantId),
    )).returning();
  } else {
    [account] = await tx.insert(bankCashAccounts).values({
      tenantId: data.tenantId,
      entityId: data.entityId,
      bankName: data.bankName,
      accountType: data.accountType || "SAVINGS",
      accountNumber: data.accountNumber ?? null,
      crn: data.crn ?? null,
      currency: data.currency.toUpperCase(),
      source: "statement_import",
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