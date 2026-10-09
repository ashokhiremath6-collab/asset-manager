import { and, eq } from "drizzle-orm";
import { lrsRecordHistoryEvents, tradeTransactions } from "@shared/schema";
import { normalizeDbsAccountId, normalizeDbsSecurityCode } from "./dbs-statement-identifiers";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { mergeLrsRecordRevisionsIntoLedger } from "./lrs-record-history";
import { normalizeDateToIso } from "./xirr";
import { overlayHoldingRows } from "./holding-corrections";

type Context = { tenantId: string; entityId: string; accountId: string; securityCode?: string | null };
type Row = { action: string; legKind?: string | null; currency?: string | null; quantity?: number | null;
  price?: number | null; signedCashAmount?: number | null; nativeDebit?: number | null; nativeCredit?: number | null;
  tradeDate?: string | null; transactionDate?: string | null; valueDate?: string | null;
  sourceReference?: string | null; reference?: string | null; sourceFileHash?: string | null;
  evidenceJson?: any; settlementStatus?: string | null };
const number = (value: number | null | undefined) => value == null ? null : Math.fround(value);
const action = (value: string) => value === "SUBSCRIPTION" ? "BUY" : value === "REDEMPTION" ? "SELL" : value;
function fingerprint(row: Row, context: Context, manual = false) {
  const account = normalizeDbsAccountId(context.accountId);
  const security = normalizeDbsSecurityCode(context.securityCode);
  const date = normalizeDateToIso(row.transactionDate || row.tradeDate);
  const status = row.settlementStatus || row.evidenceJson?.settlementStatus;
  if (!account || !date || !row.currency || status === "PENDING" || status === "UNPRICED") return null;
  const kind = row.legKind || (["DIVIDEND", "INTEREST", "COUPON"].includes(row.action) ? "CASH" : "SECURITY");
  if (kind === "SECURITY" && !security) return null;
  const cash = row.signedCashAmount ?? (row.nativeCredit != null || row.nativeDebit != null
    ? (row.nativeCredit || 0) - (row.nativeDebit || 0) : null);
  return JSON.stringify([context.tenantId, context.entityId, account, security, row.currency,
    action(row.action), kind, date, manual ? null : normalizeDateToIso(row.valueDate),
    number(row.quantity || 0), number(row.price), number(cash),
    manual ? null : (row.reference || row.sourceReference || "").trim()]);
}

/** Consume matching occurrences; equal fills within one statement remain separate. */
export function createLrsDuplicateFilter(existing: Array<{ row: Row; context: Context; manual?: boolean }>) {
  const files = new Map<string, Map<string, number>>();
  for (const item of existing) {
    const key = fingerprint(item.row, item.context, item.manual);
    if (!key) continue;
    const tagged = `${item.manual ? "manual" : "import"}:${key}`;
    const counts = files.get(tagged) || new Map<string, number>();
    const file = item.row.sourceFileHash || "manual";
    counts.set(file, (counts.get(file) || 0) + 1);
    files.set(tagged, counts);
  }
  const available = new Map([...files].map(([key, counts]) => [key, Math.max(...counts.values())]));
  return (row: Row, context: Context) => {
    for (const manual of [false, true]) {
      const key = fingerprint(row, context, manual);
      const tagged = `${manual ? "manual" : "import"}:${key}`;
      const count = key ? available.get(tagged) || 0 : 0;
      if (count) { available.set(tagged, count - 1); return true; }
    }
    return false;
  };
}

export async function loadLrsDuplicateFilter(tx: Parameters<typeof overlayHoldingRows>[0],
  tenantId: string, holdings: any[]) {
  const trades: Array<typeof tradeTransactions.$inferSelect> = await tx.select().from(tradeTransactions)
    .where(and(eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.assetType, "foreign_stock")));
  const events: Array<typeof lrsRecordHistoryEvents.$inferSelect> = await tx.select().from(lrsRecordHistoryEvents)
    .where(eq(lrsRecordHistoryEvents.tenantId, tenantId));
  const entries: Array<{ row: Row; context: Context; manual?: boolean }> = [];
  for (const parent of holdings) {
    const own = trades.filter(row => row.appliedHoldingId === parent.holding.id);
    const ids = new Set(own.map(row => row.id));
    const revisions = events.filter(event => event.holdingId === parent.holding.id || ids.has(event.sourceTradeTransactionId || ""));
    const current = selectCurrentLedgerVersions(mergeLrsRecordRevisionsIntoLedger(own, revisions,
      parent.holding.id, parent.portfolio.id));
    for (const row of current) entries.push({ row, manual: !row.sourceFileHash,
      context: { tenantId, entityId: row.entityId || parent.holding.entityId || parent.portfolio.entityId,
        accountId: parent.holding.accountId, securityCode: parent.holding.rawRowJson?.securityCode || row.ticker } });
  }
  // Cash-only rows may have no holding; exact account/reference identity still applies.
  for (const row of selectCurrentLedgerVersions(trades.filter(row => !row.appliedHoldingId))) {
    if (row.entityId && row.accountId) entries.push({ row,
      context: { tenantId, entityId: row.entityId, accountId: row.accountId, securityCode: row.ticker } });
  }
  return createLrsDuplicateFilter(entries);
}
