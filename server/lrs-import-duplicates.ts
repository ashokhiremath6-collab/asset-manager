import { and, eq } from "drizzle-orm";
import { lrsRecordHistoryEvents, tradeTransactions } from "@shared/schema";
import { normalizeDbsAccountId, normalizeDbsSecurityCode } from "./dbs-statement-identifiers";
import { normalizeDateToIso } from "./xirr";
import { overlayHoldingRows } from "./holding-corrections";

type Context = { tenantId: string; entityId: string; accountId: string; securityCode?: string | null };
type Row = { action: string; legKind?: string | null; currency?: string | null; quantity?: number | null;
  price?: number | null; signedCashAmount?: number | null; nativeDebit?: number | null; nativeCredit?: number | null;
  tradeDate?: string | null; transactionDate?: string | null; valueDate?: string | null;
  sourceReference?: string | null; reference?: string | null; sourceFileHash?: string | null;
  evidenceJson?: any; settlementStatus?: string | null; linkedEventId?: string | null };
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
function referenceKey(row: Row, context: Context) {
  if (!(row.reference || row.sourceReference)) return null;
  return fingerprint({ ...row, quantity: 0, price: null, signedCashAmount: 0,
    nativeCredit: null, nativeDebit: null, valueDate: null }, context);
}
export class LrsImportDuplicateConflict extends Error {}

/** Consume matching occurrences; equal fills within one statement remain separate. */
export function createLrsDuplicateFilter(existing: Array<{ row: Row; context: Context; manual?: boolean }>) {
  const files = new Map<string, Map<string, number>>();
  const references = new Map<string, Set<string>>();
  for (const item of existing) {
    const key = fingerprint(item.row, item.context, item.manual);
    if (!key) continue;
    const tagged = `${item.manual ? "manual" : "import"}:${key}`;
    const counts = files.get(tagged) || new Map<string, number>();
    const file = item.row.sourceFileHash || "manual";
    counts.set(file, (counts.get(file) || 0) + 1);
    files.set(tagged, counts);
    const reference = !item.manual && referenceKey(item.row, item.context);
    if (reference) {
      const observations = references.get(reference) || new Set<string>();
      observations.add(key);
      references.set(reference, observations);
    }
  }
  const available = new Map([...files].map(([key, counts]) => [key, Math.max(...counts.values())]));
  const match = (row: Row, context: Context): "manual" | "import" | null => {
    for (const manual of [false, true]) {
      const key = fingerprint(row, context, manual);
      const tagged = `${manual ? "manual" : "import"}:${key}`;
      const count = key ? available.get(tagged) || 0 : 0;
      if (count) { available.set(tagged, count - 1); return manual ? "manual" : "import"; }
    }
    const reference = referenceKey(row, context);
    if (reference && references.has(reference) &&
      !references.get(reference)!.has(fingerprint(row, context)!)) {
      throw new LrsImportDuplicateConflict(`LRS reference ${row.reference || row.sourceReference} has different recorded financial details. No confirmed history was changed.`);
    }
    return null;
  };
  return Object.assign((row: Row, context: Context) => match(row, context) !== null, { match });
}

/** Decide all legs together, before any transaction is inserted. */
export function planLrsImportTransactions<T extends Row>(rows: T[],
  contextFor: (row: T) => Context, filter: ReturnType<typeof createLrsDuplicateFilter>) {
  const groups = new Map<string, T[]>();
  for (const [index, row] of rows.entries()) {
    const key = row.linkedEventId || row.reference || `single:${index}`;
    const group = groups.get(key) || [];
    group.push(row); groups.set(key, group);
  }
  const keep = new Set<T>();
  for (const group of groups.values()) {
    const securities = group.filter(row => row.legKind === "SECURITY");
    const cash = group.filter(row => row.legKind === "CASH");
    const results = group.map(row => {
      // An explicitly paired cash row supplies comparison evidence only.
      const paired = securities.length === 1 && cash.length === 1 && row === securities[0] &&
        row.currency === cash[0].currency && action(row.action) === action(cash[0].action)
        && (row.signedCashAmount == null || row.signedCashAmount === 0);
      return filter.match(paired ? { ...row, signedCashAmount: cash[0].signedCashAmount } : row, contextFor(row));
    });
    if (securities.length === 1 && cash.length === 1) {
      const securityIndex = group.indexOf(securities[0]);
      const cashIndex = group.indexOf(cash[0]);
      if (results[securityIndex] === "manual" && !results[cashIndex] &&
        securities[0].currency === cash[0].currency &&
        action(securities[0].action) === action(cash[0].action) &&
        (securities[0].signedCashAmount == null || securities[0].signedCashAmount === 0 ||
          number(securities[0].signedCashAmount) === number(cash[0].signedCashAmount))) {
        results[cashIndex] = "manual";
      }
    }
    if (results.some(Boolean) && results.some(result => !result))
      throw new LrsImportDuplicateConflict(`LRS event ${group[0].reference || group[0].sourceReference || group[0].linkedEventId || "without reference"} only partly matches recorded history. Its share and cash legs were not applied.`);
    if (!results.some(Boolean)) group.forEach(row => keep.add(row));
  }
  return { rows: rows.filter(row => keep.has(row)), duplicateCount: rows.length - keep.size };
}

export async function loadLrsDuplicateFilter(tx: Parameters<typeof overlayHoldingRows>[0],
  tenantId: string, holdings: any[]) {
  const trades: Array<typeof tradeTransactions.$inferSelect> = await tx.select().from(tradeTransactions)
    .where(and(eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.assetType, "foreign_stock")));
  const events: Array<typeof lrsRecordHistoryEvents.$inferSelect> = await tx.select().from(lrsRecordHistoryEvents)
    .where(eq(lrsRecordHistoryEvents.tenantId, tenantId));
  const entries: Array<{ row: Row; context: Context; manual?: boolean }> = [];
  const byHolding = new Map(holdings.map(parent => [parent.holding.id, parent]));
  // Original imported rows are receipts, even after a correction or deletion.
  // A later observation must never revive their superseded financial effects.
  for (const row of trades.filter(row => row.sourceFileHash && !row.reversalOfTransactionId)) {
    const paired = trades.filter(candidate => candidate.sourceFileHash === row.sourceFileHash &&
      candidate.portfolioId === row.portfolioId && candidate.entityId === row.entityId &&
      !!row.linkedEventId && candidate.linkedEventId === row.linkedEventId &&
      candidate.legKind === "SECURITY" && !!candidate.appliedHoldingId);
    const ids = new Set(paired.map(candidate => candidate.appliedHoldingId));
    const parent = byHolding.get(row.appliedHoldingId || (ids.size === 1 ? paired[0].appliedHoldingId : null));
    const context = { tenantId, entityId: row.entityId || parent?.holding.entityId || parent?.portfolio.entityId,
      accountId: parent?.holding.accountId || row.accountId || "",
      securityCode: parent?.holding.rawRowJson?.securityCode || row.ticker };
    if (context.entityId) entries.push({ row, context });
    // Match the same printed security/cash pairing regardless of page order.
    const cash = trades.filter(candidate => candidate.sourceFileHash === row.sourceFileHash &&
      candidate.portfolioId === row.portfolioId && candidate.entityId === row.entityId &&
      !!row.linkedEventId && candidate.linkedEventId === row.linkedEventId &&
      candidate.legKind === "CASH" && candidate.currency === row.currency &&
      action(candidate.action) === action(row.action));
    if (row.legKind === "SECURITY" && (row.signedCashAmount == null || row.signedCashAmount === 0) &&
      paired.length === 1 && cash.length === 1 && context.entityId)
      entries.push({ row: { ...row, signedCashAmount: cash[0].signedCashAmount }, context });
  }
  const latest = new Map<string, typeof lrsRecordHistoryEvents.$inferSelect>();
  for (const event of events) if (!latest.has(event.recordId) || latest.get(event.recordId)!.version < event.version)
    latest.set(event.recordId, event);
  for (const event of latest.values()) {
    if (event.isDeleted || event.source !== "manual" || event.sourceTradeTransactionId) continue;
    const parent = byHolding.get(event.holdingId);
    if (!parent) continue;
    const negative = ["BUY", "FEE"].includes(event.action);
    entries.push({ manual: true, row: { ...event,
      signedCashAmount: negative ? -Math.abs(event.amount) : Math.abs(event.amount) },
      context: { tenantId, entityId: parent.holding.entityId || parent.portfolio.entityId,
        accountId: parent.holding.accountId, securityCode: parent.holding.rawRowJson?.securityCode || parent.holding.isin } });
  }
  return createLrsDuplicateFilter(entries);
}
