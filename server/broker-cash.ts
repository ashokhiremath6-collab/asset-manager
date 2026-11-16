import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { auditLogs, bankCashAccounts, bankCashBalances, brokerCashAccounts, brokerCashTransfers,
  contractNoteImports, entities, tradeTransactions } from "@shared/schema";
import { moneyPaise, paiseMoney, type BrokerAccountView, type BrokerCashView, type BrokerMovement } from "@shared/broker-cash";
import type { TenantDbTx } from "./tenantContext";

type Account = typeof brokerCashAccounts.$inferSelect;
type Trade = Pick<typeof tradeTransactions.$inferSelect, "id" | "entityId" | "name" | "action" | "amount" |
  "tradeDate" | "currency" | "assetType" | "portfolioType" | "entryMode" | "contractNoteImportId" |
  "reversalOfTransactionId" | "correctionOfTransactionId" | "reconciliationStatus" | "reconciliationJson" | "accountId">;
type Note = Pick<typeof contractNoteImports.$inferSelect, "id" | "broker" | "entryMode" | "holdingApplicationStatus" | "sourceMetadata">;
type Transfer = typeof brokerCashTransfers.$inferSelect;

export function brokerToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Read the economic heads, never sum inverse rows whose action AND amount may
 * both be negated. This also makes a later correction visible exactly once. */
export function projectBrokerCash(account: Account, trades: Trade[], notes: Note[], transfers: Transfer[], asOf = brokerToday()) {
  const byNote = new Map(notes.map(note => [note.id, note]));
  const removed = new Set(trades.flatMap(trade =>
    [trade.reversalOfTransactionId, trade.correctionOfTransactionId].filter((id): id is string => !!id)));
  const effective = trades.filter(trade => !removed.has(trade.id) && !trade.reversalOfTransactionId);
  const movements: BrokerMovement[] = [];
  const issues: string[] = [];
  const seen = new Set<string>();
  const addTrade = (trade: Trade, source: string) => {
    if (seen.has(trade.id) || trade.entityId !== account.entityId ||
      trade.tradeDate <= account.openingDate || trade.tradeDate > asOf) return;
    seen.add(trade.id);
    if ((trade.currency || "INR") !== "INR" || !["BUY", "SELL"].includes(trade.action)) return;
    if (trade.amount == null || !Number.isFinite(trade.amount) || trade.amount < 0) {
      issues.push(`${trade.tradeDate} · ${trade.name}: settlement amount is missing; broker balance excludes this trade.`);
      return;
    }
    const amount = BigInt(Math.round(trade.amount * 100)) * (trade.action === "SELL" ? 1n : -1n);
    movements.push({ id: trade.id, date: trade.tradeDate, description: `${trade.action === "SELL" ? "Sale" : "Purchase"} · ${trade.name}`,
      amount: paiseMoney(amount), source });
  };
  for (const trade of effective) {
    if (trade.contractNoteImportId) {
      const note = byNote.get(trade.contractNoteImportId);
      if (!note || !/kotak/i.test(note.broker || "") ||
        !(note.entryMode === "APPLIED" || note.holdingApplicationStatus === "APPLIED")) continue;
      const code = note.sourceMetadata?.tradingCode || note.sourceMetadata?.clientCode;
      if (code && String(code).trim().toUpperCase() !== account.tradingCode) {
        if (trade.entityId === account.entityId && trade.tradeDate > account.openingDate) {
          issues.push(`${trade.tradeDate} · ${trade.name}: trading code differs from this account; confirm the account before including it.`);
        }
        continue;
      }
      if (trade.reconciliationStatus === "MATCHED_EXISTING") {
        // The broker fill is evidence of the existing economic event, not a
        // second cash movement. Include its authoritative manual heads once.
        const ids = trade.reconciliationJson?.matchedTransactionIds || [];
        const matches = effective.filter(row => ids.includes(row.id) && !row.contractNoteImportId);
        if (matches.length) matches.forEach(row => addTrade(row, "RECONCILED_TRADE"));
        else if (trade.entityId === account.entityId && trade.tradeDate > account.openingDate) {
          issues.push(`${trade.tradeDate} · ${trade.name}: linked trade history is unavailable; cash has not been counted twice.`);
        }
      } else if (!["CONFLICT", "UNAVAILABLE"].includes(trade.reconciliationStatus || "")) addTrade(trade, "CONTRACT_NOTE");
      else if (trade.entityId === account.entityId && trade.tradeDate > account.openingDate) {
        issues.push(`${trade.tradeDate} · ${trade.name}: resolve the contract note’s transaction review to include its cash.`);
      }
    } else if (account.includeManualTrades && trade.entryMode === "APPLIED" &&
      trade.assetType === "equity" && trade.portfolioType === "DIRECT_EQUITY" &&
      (!trade.accountId || trade.accountId === account.tradingCode)) addTrade(trade, "MANUAL_TRADE");
  }
  for (const transfer of transfers) {
    if (transfer.accountId !== account.id || transfer.date > asOf) continue;
    movements.push({ id: transfer.id, date: transfer.date, description:
      `${transfer.direction === "TO_BANK" ? "To bank" : "From bank"} · ${transfer.reference}`,
    amount: paiseMoney(moneyPaise(transfer.amount) * (transfer.direction === "TO_BANK" ? -1n : 1n)),
    source: "TRANSFER", actor: transfer.createdBy, reversalOf: transfer.reversalOf });
  }
  movements.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const balance = movements.reduce((value, movement) => value + moneyPaise(movement.amount), moneyPaise(account.openingBalance));
  return { movements, balance: paiseMoney(balance), issues: [...new Set(issues)] };
}

export async function loadBrokerCash(tx: TenantDbTx, tenantId: string, asOf = brokerToday()): Promise<BrokerAccountView[]> {
  const accounts = await tx.select().from(brokerCashAccounts).where(eq(brokerCashAccounts.tenantId, tenantId));
  if (!accounts.length) return [];
  const [trades, notes, transfers, owners] = await Promise.all([
    // Corrections/reversals retain their original trade dates, including any
    // corrected-before-opening rows. Do not truncate the correction graph.
    tx.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId)),
    tx.select({ id: contractNoteImports.id, broker: contractNoteImports.broker, entryMode: contractNoteImports.entryMode,
      holdingApplicationStatus: contractNoteImports.holdingApplicationStatus, sourceMetadata: contractNoteImports.sourceMetadata })
      .from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId)),
    tx.select().from(brokerCashTransfers).where(eq(brokerCashTransfers.tenantId, tenantId)),
    tx.select({ id: entities.id, name: entities.name }).from(entities).where(eq(entities.tenantId, tenantId)),
  ]);
  return accounts.filter(account => account.openingDate <= asOf).map(account => ({
    id: account.id, entityId: account.entityId, entityName: owners.find(owner => owner.id === account.entityId)?.name || "Unknown entity",
    tradingCode: account.tradingCode, openingDate: account.openingDate, openingBalance: account.openingBalance,
    includeManualTrades: account.includeManualTrades, ...projectBrokerCash(account, trades, notes, transfers, asOf),
  }));
}

export async function loadBrokerCashView(tx: TenantDbTx, tenantId: string): Promise<BrokerCashView> {
  const accounts = await loadBrokerCash(tx, tenantId);
  const banks = await tx.select().from(bankCashAccounts).where(and(eq(bankCashAccounts.tenantId, tenantId),
    isNull(bankCashAccounts.reclassifiedAt), eq(bankCashAccounts.currency, "INR")));
  const balances = await tx.select().from(bankCashBalances).where(eq(bankCashBalances.tenantId, tenantId))
    .orderBy(desc(bankCashBalances.balanceDate), desc(bankCashBalances.createdAt));
  return { accounts, banks: banks.flatMap(bank => {
    const balance = balances.find(row => row.accountId === bank.id);
    return balance ? [{ id: bank.id, entityId: bank.entityId, bankName: bank.bankName, accountNumber: bank.accountNumber,
      currency: bank.currency, balance: balance.latestBalance, balanceId: balance.id, balanceDate: balance.balanceDate }] : [];
  }) };
}

export async function brokerAudit(tx: TenantDbTx, tenantId: string, userId: string, id: string, description: string, values: unknown) {
  // The existing Audit Trail displays SERVER_WRITE_RECEIPT events. Save this
  // receipt inside the financial transaction, not in a best-effort callback.
  await tx.insert(auditLogs).values({ tenantId, actorUserId: userId, action: "SERVER_WRITE_RECEIPT",
    entityType: "Kotak Securities", entityId: id, newValues: { description, ...values as object } });
}

export async function lockBrokerAccount(tx: TenantDbTx, tenantId: string, accountId: string) {
  const [account] = await tx.select().from(brokerCashAccounts)
    .where(and(eq(brokerCashAccounts.tenantId, tenantId), eq(brokerCashAccounts.id, accountId))).for("update");
  if (!account) throw new Error("Kotak trading account not found in this workspace.");
  return account;
}

export async function postBrokerBankLeg(tx: TenantDbTx, tenantId: string, bankId: string, entityId: string,
  date: string, delta: bigint, alreadyIncluded: boolean, expectedBalanceId?: string) {
  const [bank] = await tx.select().from(bankCashAccounts).where(and(eq(bankCashAccounts.tenantId, tenantId),
    eq(bankCashAccounts.id, bankId), isNull(bankCashAccounts.reclassifiedAt))).for("update");
  if (!bank || bank.entityId !== entityId || bank.currency !== "INR") {
    throw new Error("Choose an active INR bank account belonging to the same entity.");
  }
  const [latest] = await tx.select().from(bankCashBalances).where(and(eq(bankCashBalances.tenantId, tenantId),
    eq(bankCashBalances.accountId, bankId))).orderBy(desc(bankCashBalances.balanceDate), desc(bankCashBalances.createdAt)).limit(1);
  if (!latest) throw new Error("Record this bank account’s balance before entering a transfer.");
  if (expectedBalanceId && latest.id !== expectedBalanceId) throw new Error("The bank balance changed. Refresh the transfer and check the figures before saving.");
  if (alreadyIncluded) {
    if (date > latest.balanceDate) throw new Error("The bank balance predates this transfer. Update the bank balance or post the bank entry now.");
    return latest.id;
  }
  if (date < latest.balanceDate) throw new Error("A newer bank balance already exists. If it includes this transfer, select ‘Already included in bank balance’.");
  const [balance] = await tx.insert(bankCashBalances).values({ tenantId, accountId: bank.id, balanceDate: date,
    latestBalance: paiseMoney(moneyPaise(latest.latestBalance) + delta), source: "Kotak Securities transfer",
    createdAt: sql`clock_timestamp()` }).returning();
  return balance.id;
}
