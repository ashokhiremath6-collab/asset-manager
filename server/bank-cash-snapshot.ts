import { and, eq, isNull } from "drizzle-orm";
import { bankCashAccounts, bankCashStatementImports } from "@shared/schema";
import { bankBalanceAsOf, buildBankRunningStatement, totalBankCashReports } from "@shared/bank-running-statement";
import { compareBankHistory, validBankDate } from "@shared/bank-statement-history";
import type { TenantDbTx } from "./tenantContext";

/** Bank-only historical snapshot/bridge. Never reads holdings or reprices other assets. */
export async function bankCashSnapshot(tx: TenantDbTx, tenantId: string, dates: { asOf?: string; from?: string; to?: string }) {
  for (const date of Object.values(dates)) if (date && !validBankDate(date)) throw new Error("Choose valid bank cash dates.");
  const accounts = await tx.select({ id: bankCashAccounts.id, entityId: bankCashAccounts.entityId,
    bankName: bankCashAccounts.bankName, currency: bankCashAccounts.currency }).from(bankCashAccounts)
    .where(and(eq(bankCashAccounts.tenantId, tenantId), isNull(bankCashAccounts.reclassifiedAt)));
  const sources = await tx.select({ id: bankCashStatementImports.id, accountId: bankCashStatementImports.accountId,
    history: bankCashStatementImports.history }).from(bankCashStatementImports)
    .where(eq(bankCashStatementImports.tenantId, tenantId));
  const histories = sources.flatMap(s => s.history && s.history.completeThrough >= s.history.startDate ? [s.history] : []);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const to = dates.to || histories.map(h => h.completeThrough).sort().at(-1) || today;
  const from = dates.from || histories.map(h => h.startDate).sort()[0] || to;
  const asOf = dates.asOf || to;
  if (from > to) throw new Error("Choose bank bridge dates in chronological order.");
  const rows = accounts.map(account => {
    const accountSources = sources.filter(s => s.accountId === account.id);
    const asOfBalance = bankBalanceAsOf(accountSources, asOf);
    const openingBalance = bankBalanceAsOf(accountSources, from);
    const closingBalance = bankBalanceAsOf(accountSources, to);
    try {
      const running = buildBankRunningStatement(accountSources);
      const history = compareBankHistory(accountSources.flatMap(s => s.history ? [s.history] : []), from, to);
      // Keep the bridge's endpoints tied to the same dated account balances
      // exposed by the running statement. The history comparator still
      // requires uninterrupted coverage and reconciled flows between them.
      const bridge = history.available && openingBalance.available && closingBalance.available
        ? { ...history, opening: openingBalance.balance, closing: closingBalance.balance }
        : history;
      return { accountId: account.id, entityId: account.entityId, name: account.bankName, currency: account.currency,
        asOf: asOfBalance, openingBalance, closingBalance, bridge,
        coverage: running.coverage, gaps: running.gaps, completeThrough: running.completeThrough,
        transactionCount: running.transactions.length, sourceCount: running.sourceCount };
    } catch (error) {
      return { accountId: account.id, entityId: account.entityId, name: account.bankName, currency: account.currency,
        asOf: asOfBalance, openingBalance, closingBalance,
        bridge: { available: false as const, reason: error instanceof Error ? error.message : "Bank history unavailable." },
        coverage: [], gaps: [], completeThrough: null, transactionCount: 0, sourceCount: accountSources.length };
    }
  });
  return { scope: "canonical bank accounts only", from, to, asOf, accounts: rows, totals: totalBankCashReports(rows) };
}