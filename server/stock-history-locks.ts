import { and, desc, eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { holdingCorrections, equityHoldings, snapshots, portfolios, tradeTransactions } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { isImmaterialUnitDifference, isImmaterialInrDifference } from "@shared/financial-materiality";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { reviewedStockHistoryProtection, reviewedStockProtectionScope } from "./reviewed-stock-history-protection";
import { irbScope, isReviewedIrbPortfolio } from "./reviewed-irb-history";
import { reviewedCholaMutationBlocked } from "./reviewed-closed-chola-history";
import { reviewedSgMutationBlocked, reviewedSgPositionMutationBlocked } from "./reviewed-closed-sg-history";
import { reviewedAstecPromoterMutationBlocked } from "./reviewed-astec-promoter-links";
import { reviewedCholaOwnerMutationBlocked } from "./reviewed-chola-owner-links";
import { reviewedTriveniMutationBlocked } from "./reviewed-triveni-history";
import { reviewedGmrMutationBlocked, reviewedGmrPositionBlocked } from "./reviewed-gmr-history";
import { reviewedAstecIsinMutationBlocked } from "./reviewed-astec-isin-swap";
import { reviewedAstecNiftySaleMutationBlocked } from "./reviewed-astec-nifty-sale";
import { reviewedAstecBhartiMutationBlocked } from "./reviewed-astec-bharti-history";
import { reviewedAstecEnteroMutationBlocked } from "./reviewed-astec-entero-history";
import { reviewedAshokEnteroMutationBlocked } from "./reviewed-ashok-entero-history";
import { reviewedAstecAgarwalMutationBlocked } from "./reviewed-astec-agarwal-history";
import { reviewedAstecGmrMutationBlocked } from "./reviewed-astec-gmr-history";
import { reviewedPatelMutationBlocked } from "./reviewed-patel-history";
import { reviewedJyotiMutationBlocked } from "./reviewed-jyoti-history";
import { reviewedFullHistoryMutationBlocked } from "./reviewed-full-stock-histories";
import { reviewedVarunCostLock } from "./reviewed-varun-purchase-cost";
import { isReviewedDemergerLeg } from "./reviewed-demerger-cost-basis";

// Lock receipts reuse the existing append-only, tenant-isolated correction
// journal. They are metadata, not holdings corrections or financial events.
const FAMILY = "stock_history_lock";
type Row = Record<string, any>;
export type StockHistoryLock = {
  version: number; tenantId: string; portfolioId: string; entityId: string | null;
  currency: string; positionId: string; holdingId: string; throughDate: string;
  confirmedAt: string; baseline: Row; transactions: Row[]; retiredTransactionIds: string[];
  fingerprint: string;
};
export class StockHistoryLockedError extends Error {
  status = 409;
}
const root = (h: Row) => h.positionId || h.id;
const clean = (v: unknown) => String(v || "").trim().toUpperCase();
const sameScope = (a: Row, b: Row) => a.portfolioId === b.portfolioId
  && (a.entityId || null) === (b.entityId || null) && clean(a.currency) === clean(b.currency);
const authorized = new WeakMap<object, Set<string>>();
const authorizedPositions = new WeakMap<object, Set<string>>();
const lockCache = new WeakMap<object, { tenantId: string; locks: StockHistoryLock[] }>();
const heldProtectionLocks = new WeakMap<object, Set<string>>();
const allowedBalanceWrites = new WeakMap<object, Set<string>>();
const canonical = (value: any): any => value instanceof Date ? value.toISOString()
  : Array.isArray(value) ? value.map(canonical)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  : value;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(canonical(value)) ?? "null").digest("hex");
const fields = [
  "id", "tenantId", "portfolioId", "entityId", "currency", "action", "name",
  "quantity", "price", "amount", "grossAmount", "withholdingTax", "tradeDate",
  "valueDate", "isin", "ticker", "accountId", "entryMode", "appliedHoldingId",
  "appliedSnapshotId", "correctionOfTransactionId", "reversalOfTransactionId",
  "linkedEventId", "legKind", "sourceFileHash", "contractNoteImportId", "createdAt",
] as const;
const freezeRow = (row: Row) => Object.fromEntries(fields.map(key => [
  key, row[key] instanceof Date ? row[key].toISOString() : row[key] ?? null,
]));
const units = (r: Row) => ["BUY", "SUBSCRIPTION", "SWITCH_IN", "SPLIT"].includes(r.action)
  ? Number(r.quantity) : ["SELL", "REDEMPTION", "SWITCH_OUT"].includes(r.action) ? -Number(r.quantity) : 0;

export async function loadStockHistoryLocks(tx: any, tenantId: string): Promise<StockHistoryLock[]> {
  const cached = lockCache.get(tx);
  if (cached?.tenantId === tenantId) return cached.locks;
  const receipts = await tx.select().from(holdingCorrections).where(and(
    eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, FAMILY),
  )).orderBy(desc(holdingCorrections.version));
  const latest = new Map<string, StockHistoryLock>();
  for (const receipt of receipts) {
    if (latest.has(receipt.holdingId)) continue;
    const value = (receipt.afterValues as any)?.stockHistoryLock as StockHistoryLock | undefined;
    if (!value || value.tenantId !== tenantId || value.positionId !== receipt.holdingId
      || value.version !== receipt.version || !Array.isArray(value.transactions)) {
      throw new StockHistoryLockedError("A saved history protection receipt is invalid. History was not changed.");
    }
    const { fingerprint, ...payload } = value;
    if (digest(payload) !== fingerprint) throw new StockHistoryLockedError("A saved history protection receipt failed its integrity check.");
    latest.set(receipt.holdingId, value);
  }
  if (tenantId === reviewedStockProtectionScope.tenantId) {
    for (const reviewed of reviewedStockHistoryProtection) {
      if (latest.has(reviewed.positionId)) continue;
      const portfolioId = "portfolioId" in reviewed ? reviewed.portfolioId : reviewedStockProtectionScope.portfolioId;
      const payload = {
        ...reviewedStockProtectionScope, ...reviewed, version: 1, holdingId: reviewed.positionId,
        transactions: reviewed.transactions.map(row => ({
          ...row, tenantId, portfolioId,
          entityId: reviewed.entityId, currency: "INR", appliedHoldingId: reviewed.positionId,
        })),
      };
      latest.set(reviewed.positionId, { ...payload, fingerprint: digest(payload) });
    }
  }
  const locks = [...latest.values()].map(lock => {
    const reviewed = reviewedVarunCostLock(lock);
    if (reviewed === lock) return lock;
    const { fingerprint: _old, ...payload } = reviewed;
    return { ...payload, fingerprint: digest(payload) };
  });
  // Only checked-out transaction objects may be cached, never the shared DB.
  if (heldProtectionLocks.get(tx)?.has(tenantId)) lockCache.set(tx, { tenantId, locks });
  return locks;
}

export function lockForHolding(locks: StockHistoryLock[], holding: Row) {
  return locks.find(lock => lock.positionId === root(holding) && sameScope(lock, holding));
}

export function lockableStockHistory(holding: Row, ledger: Row[]) {
  const current = selectCurrentLedgerVersions(ledger as any[]).filter(row =>
    row.appliedHoldingId === holding.id && sameScope(row, holding)
    && row.reconciliationStatus !== "MATCHED_EXISTING");
  if (!current.length) return { rows: current, canLock: false, reason: "Confirm the saved transaction history before protecting it." };
  if (current.some(r => r.positionLinkBlocked || !assetDateToIso(r.tradeDate)
    || !Number.isFinite(Number(r.quantity)) || !Number.isFinite(Number(r.amount))
    || (!["SPLIT"].includes(r.action) && !(Number(r.amount) > 0))
    || !["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE", "SPLIT"].includes(r.action))) {
    return { rows: current, canLock: false, reason: "The saved history contains unresolved transaction evidence." };
  }
  const balance = current.reduce((total, row) => total + units(row), 0);
  const expected = Number(holding.quantity);
  const unitValue = expected > 0 ? Number(holding.currentValue) / expected : Number(holding.marketPrice);
  const matched = Math.abs(balance - expected) <= Math.max(1e-6, Math.abs(expected) * 1e-5)
    || isImmaterialUnitDifference(balance, expected, unitValue, holding.currency);
  return { rows: current, canLock: matched, reason: matched ? undefined : "The saved history does not reconcile to this position." };
}

export async function acquireStockHistoryLock(tx: any, tenantId: string) {
  // All journal, ledger and import writers share this lock. It is transaction-
  // scoped and also works when the transaction already owns it.
  if (heldProtectionLocks.get(tx)?.has(tenantId)) return;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"stock-history-protection:" + tenantId}))`);
  const tenants = heldProtectionLocks.get(tx) || new Set<string>();
  tenants.add(tenantId); heldProtectionLocks.set(tx, tenants);
  lockCache.delete(tx);
}

export function approveLockedHistoryChange(tx: object, lock: StockHistoryLock, version: unknown, approved: unknown) {
  if (approved !== true || version !== lock.version) {
    throw new StockHistoryLockedError("This history is protected. Explicitly approve changing the locked history and review its latest version.");
  }
  const ids = authorized.get(tx) || new Set<string>();
  for (const row of lock.transactions) ids.add(row.id);
  authorized.set(tx, ids);
  const positions = authorizedPositions.get(tx) || new Set<string>();
  positions.add(lock.positionId);
  authorizedPositions.set(tx, positions);
}

export async function saveStockHistoryLock(tx: any, tenantId: string, actorUserId: string,
  holding: Row, ledger: Row[], previous?: StockHistoryLock, approvedRows?: Row[]) {
  await acquireStockHistoryLock(tx, tenantId);
  const { rows, canLock, reason } = lockableStockHistory(holding, approvedRows || ledger);
  if (!canLock) throw new StockHistoryLockedError(reason!);
  const known = new Set<string>(rows.map(r => r.id));
  // Preserve the full supersession closure, including inverse evidence and
  // predecessors that are no longer returned by the current-position view.
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of ledger) {
      if (row.tenantId !== tenantId || row.portfolioId !== holding.portfolioId
        || (row.entityId || null) !== (holding.entityId || null)) continue;
      if (known.has(row.id) || known.has(row.correctionOfTransactionId) || known.has(row.reversalOfTransactionId)) {
        for (const id of [row.id, row.correctionOfTransactionId, row.reversalOfTransactionId].filter(Boolean)) {
          if (!known.has(id)) { known.add(id); changed = true; }
        }
      }
    }
  }
  const selected = new Set(rows.map(r => r.id));
  const now = new Date();
  const payload = {
    version: (previous?.version || 0) + 1, tenantId, portfolioId: holding.portfolioId,
    entityId: holding.entityId || null, currency: clean(holding.currency), positionId: root(holding),
    holdingId: holding.id, throughDate: now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
    confirmedAt: now.toISOString(),
    baseline: Object.fromEntries(["snapshotId", "quantity", "purchaseValue", "purchaseDate", "isin", "ticker",
      "accountId", "securityId", "companyName"].map(key => [key, holding[key] ?? null])),
    transactions: rows.map(freezeRow),
    retiredTransactionIds: [...new Set([...(previous?.retiredTransactionIds || []), ...known])]
      .filter(id => !selected.has(id)).sort(),
  };
  const lock: StockHistoryLock = { ...payload, fingerprint: digest(payload) };
  await tx.insert(holdingCorrections).values({
    tenantId, holdingFamily: FAMILY, holdingId: lock.positionId, correctionMode: "DIRECT",
    version: lock.version, beforeValues: previous ? { fingerprint: previous.fingerprint } : {},
    afterValues: { stockHistoryLock: lock }, actorUserId,
    reason: previous ? "Explicitly approved replacement of protected stock history" : "Protect confirmed stock history",
  });
  lockCache.delete(tx);
  return lock;
}

/** Apply the receipt AFTER ordinary snapshot linking; audit originals stay stored. */
export function projectLockedStockLedger<T extends Row>(current: Row[], trades: T[], locks: StockHistoryLock[]): T[] {
  let result: Row[] = trades.map(r => ({ ...r }));
  for (const lock of locks) {
    if (!current.some(holding => sameScope(holding, lock))) continue;
    const candidates = current.filter(h => root(h) === lock.positionId && sameScope(h, lock)
      && clean(h.accountId) === clean(lock.baseline.accountId)
      && ["isin", "ticker", "securityId"].every(key => !clean(h[key]) || !clean(lock.baseline[key])
        || clean(h[key]) === clean(lock.baseline[key])));
    const target = candidates.length === 1 ? candidates[0] : null;
    const protectedIds = new Set(lock.transactions.map(r => r.id));
    const retired = new Set(lock.retiredTransactionIds);
    result = result.map(row => {
      if (row.tenantId !== lock.tenantId) return row;
      if (retired.has(row.id) || (!protectedIds.has(row.id)
        && (protectedIds.has(row.correctionOfTransactionId) || protectedIds.has(row.reversalOfTransactionId)))) {
        return { ...row, reconciliationLockExcluded: true,
          positionLinkReason: "Superseded or unapproved replacement of protected history; retained as audit evidence." };
      }
      if (target && !protectedIds.has(row.id) && sameScope(row, lock)
        && (row.appliedHoldingId === target.id
          || (row.contractNoteImportId && lock.baseline.reviewedEvidenceIsin
            && clean(row.isin) === clean(lock.baseline.reviewedEvidenceIsin)))
        && assetDateToIso(row.tradeDate)!
        < lock.throughDate && !retired.has(row.id)
        && !isReviewedDemergerLeg(row, trades, current)) {
        return { ...row, reconciliationLockExcluded: true,
          positionLinkReason: "New evidence predates protected history and requires explicit review." };
      }
      return row;
    });
    for (const saved of lock.transactions) {
      const index = result.findIndex(row => row.id === saved.id && row.tenantId === lock.tenantId);
      const projected = { ...(index >= 0 ? result[index] : {}), ...saved,
        appliedHoldingId: target?.id || saved.appliedHoldingId,
        positionLinkBlocked: !target, positionLinkSourceMissing: false,
        positionLinkSourceVerified: !target,
        reconciliationLockExcluded: false, stockHistoryLockVersion: lock.version,
        positionLinkReason: target ? "Protected, confirmed transaction history."
          : "The protected position is not uniquely present in this view." };
      if (index >= 0) result[index] = projected; else result.push(projected);
    }
  }
  return result as T[];
}

export async function assertStockLedgerMutation(tx: any, data: Row, kind: "create" | "update" | "delete") {
  if (!data.tenantId) return;
  if (reviewedCholaMutationBlocked(data, kind) || reviewedSgMutationBlocked(data, kind)
    || reviewedPatelMutationBlocked(data, kind) || reviewedAstecPromoterMutationBlocked(data, kind) || reviewedCholaOwnerMutationBlocked(data, kind) || reviewedTriveniMutationBlocked(data, kind) || reviewedGmrMutationBlocked(data, kind) || reviewedAstecIsinMutationBlocked(data) || reviewedAstecNiftySaleMutationBlocked(data)
    || reviewedJyotiMutationBlocked(data, kind) || reviewedFullHistoryMutationBlocked(data, kind) || reviewedAstecBhartiMutationBlocked(data, kind) || reviewedAstecEnteroMutationBlocked(data, kind) || reviewedAshokEnteroMutationBlocked(data, kind) || reviewedAstecAgarwalMutationBlocked(data, kind) || reviewedAstecGmrMutationBlocked(data, kind)) {
    throw new StockHistoryLockedError("This accepted closed stock history is protected. Changes require a separately approved audited repair; new trades must be incremental.");
  }
  if (kind === "create" && data.tenantId === irbScope.tenantId
    && data.entityId === irbScope.entityId && data.isin === irbScope.isin
    && data.portfolioId !== irbScope.portfolioId) {
    throw new StockHistoryLockedError("Cabernet IRB belongs to its protected Alternatives holding. Select that existing holding; a second stock position was not created.");
  }
  await acquireStockHistoryLock(tx, data.tenantId);
  const locks = await loadStockHistoryLocks(tx, data.tenantId);
  for (const lock of locks) {
    const protectedIds = new Set(lock.transactions.map(r => r.id));
    const targetId = kind === "create" ? data.correctionOfTransactionId || data.reversalOfTransactionId : data.id;
    if (protectedIds.has(targetId) && !authorized.get(tx)?.has(targetId)) {
      throw new StockHistoryLockedError("This transaction belongs to protected history. Use Review locked history to approve a correction.");
    }
    if (kind === "create" && !targetId && sameScope(data, lock) && assetDateToIso(data.tradeDate)!
      < lock.throughDate) {
      const [source] = data.appliedHoldingId ? await tx.select().from(equityHoldings)
        .where(eq(equityHoldings.id, data.appliedHoldingId)) : [];
      const reviewedBrokerEvidence = data.contractNoteImportId && lock.baseline.reviewedEvidenceIsin
        && clean(data.isin) === clean(lock.baseline.reviewedEvidenceIsin);
      if (((source && root(source) === lock.positionId) || reviewedBrokerEvidence)
        && !authorizedPositions.get(tx)?.has(lock.positionId)) {
        throw new StockHistoryLockedError("This new entry predates protected history. Review locked history before adding a backdated transaction.");
      }
    }
  }
  // Existing receipt guards run first. Only an otherwise-unresolved correction
  // needs a source lookup, including attempts to disguise an old broker fill as
  // a new transaction with a later date or another owner's identity.
  const correctionTarget = kind === "create" && (data.correctionOfTransactionId || data.reversalOfTransactionId);
  if (correctionTarget) {
    const [original] = await tx.select().from(tradeTransactions)
      .where(and(eq(tradeTransactions.id, correctionTarget), eq(tradeTransactions.tenantId, data.tenantId)));
    if (original && (reviewedCholaMutationBlocked(original, "update") || reviewedSgMutationBlocked(original, "update")
      || reviewedPatelMutationBlocked(original, "update") || reviewedAstecPromoterMutationBlocked(original, "update") || reviewedCholaOwnerMutationBlocked(original, "update") || reviewedTriveniMutationBlocked(original, "update") || reviewedGmrMutationBlocked(original, "update") || reviewedAstecIsinMutationBlocked(original) || reviewedAstecNiftySaleMutationBlocked(original)
      || reviewedJyotiMutationBlocked(original, "update") || reviewedFullHistoryMutationBlocked(original, "update") || reviewedAstecBhartiMutationBlocked(original, "update") || reviewedAstecEnteroMutationBlocked(original, "update") || reviewedAshokEnteroMutationBlocked(original, "update") || reviewedAstecAgarwalMutationBlocked(original, "update") || reviewedAstecGmrMutationBlocked(original, "update"))) {
      throw new StockHistoryLockedError("The referenced broker fill belongs to protected closed history. A separately approved audited repair is required.");
    }
  }
}

/** Gate statement/core edits, not live quote changes or audited new trades. */
export async function assertLockedStockPositionChange(tx: any, tenantId: string, holding: Row, changes: Row) {
  if (reviewedSgPositionMutationBlocked(tenantId, holding, changes) || reviewedGmrPositionBlocked(tenantId, holding, changes)) {
    throw new StockHistoryLockedError("This approved opening evidence belongs to protected closed history. A separately approved audited repair is required.");
  }
  await acquireStockHistoryLock(tx, tenantId);
  const lock = lockForHolding(await loadStockHistoryLocks(tx, tenantId), holding);
  if (!lock) return;
  const immutable = ["entityId", "currency", "accountId", "isin", "ticker", "securityId", "positionId",
    "quantity", "purchaseValue", "avgCost", "purchaseDate", "rawRowJson"];
  if (immutable.some(key => key in changes && digest(changes[key]) !== digest(holding[key] ?? null))) {
    throw new StockHistoryLockedError("This position has protected history. Its ownership, identity and saved balance cannot be replaced by a holding correction.");
  }
}

export async function permitLockedStockTrade(tx: any, tenantId: string, holding: Row, tradeDate: string) {
  await acquireStockHistoryLock(tx, tenantId);
  const lock = lockForHolding(await loadStockHistoryLocks(tx, tenantId), holding);
  if (!lock) return false;
  const date = assetDateToIso(tradeDate);
  if (!date || date < lock.throughDate) {
    throw new StockHistoryLockedError("This trade predates protected history. Review locked history before changing its saved balance.");
  }
  const roots = allowedBalanceWrites.get(tx) || new Set<string>();
  roots.add(lock.positionId); allowedBalanceWrites.set(tx, roots);
  return true;
}

export async function assertStoredStockHoldingWrite(tx: any, source: Row, changes?: Row) {
  const [parent] = await tx.select({ portfolio: portfolios }).from(snapshots)
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId)).where(eq(snapshots.id, source.snapshotId));
  if (!parent?.portfolio.tenantId || (parent.portfolio.type !== "DIRECT_EQUITY"
    && !isReviewedIrbPortfolio(parent.portfolio, parent.portfolio.tenantId))) return;
  const tenantId = parent.portfolio.tenantId;
  await acquireStockHistoryLock(tx, tenantId);
  const lock = (await loadStockHistoryLocks(tx, tenantId)).find(l =>
    l.portfolioId === parent.portfolio.id && l.positionId === root(source));
  if (!lock) return;
  if (!changes) throw new StockHistoryLockedError("A protected position cannot be deleted. Record a genuine sale; its history must remain available.");
  const keys = ["entityId", "currency", "accountId", "isin", "ticker", "securityId", "positionId", "purchaseDate", "rawRowJson"];
  const identityChanged = keys.some(key => key in changes && digest(changes[key]) !== digest(source[key] ?? null));
  const balanceChanged = ["quantity", "purchaseValue", "avgCost"].some(key =>
    key in changes && digest(changes[key]) !== digest(source[key] ?? null));
  if (identityChanged || (balanceChanged && !allowedBalanceWrites.get(tx)?.has(lock.positionId))) {
    throw new StockHistoryLockedError("Protected stock identity or balance cannot be overwritten. Use an audited new trade or review locked history.");
  }
}

export async function assertStockContainerRemoval(tx: any, portfolio: Row, snapshotId?: string) {
  if (!portfolio.tenantId || (portfolio.type !== "DIRECT_EQUITY"
    && !isReviewedIrbPortfolio(portfolio, portfolio.tenantId))) return;
  await acquireStockHistoryLock(tx, portfolio.tenantId);
  const locks = (await loadStockHistoryLocks(tx, portfolio.tenantId)).filter(l =>
    l.portfolioId === portfolio.id && (!snapshotId || l.baseline.snapshotId === snapshotId
      || l.transactions.some(row => row.appliedSnapshotId === snapshotId)));
  if (locks.length) throw new StockHistoryLockedError("This portfolio or snapshot contains protected stock history and cannot be deleted.");
}

export async function assertLockedStockImport(tx: any, portfolio: Row, incoming: Row[], previous: Row[]) {
  if (portfolio.tenantId === irbScope.tenantId && portfolio.id !== irbScope.portfolioId
    && incoming.some(h => h.isin === irbScope.isin && (h.entityId || portfolio.entityId) === irbScope.entityId)) {
    throw new StockHistoryLockedError("Cabernet IRB already belongs to its protected Alternatives holding. This import cannot create a duplicate position.");
  }
  if (!portfolio.tenantId || (portfolio.type !== "DIRECT_EQUITY"
    && !isReviewedIrbPortfolio(portfolio, portfolio.tenantId))) return;
  await acquireStockHistoryLock(tx, portfolio.tenantId);
  const locks = (await loadStockHistoryLocks(tx, portfolio.tenantId)).filter(l => l.portfolioId === portfolio.id);
  const owners = new Set(incoming.length ? incoming.map(h => h.entityId || portfolio.entityId || null)
    : portfolio.entityId ? [portfolio.entityId] : locks.map(lock => lock.entityId));
  for (const lock of locks.filter(l => owners.has(l.entityId))) {
    const prior = previous.find(h => root(h) === lock.positionId && sameScope(h, lock));
    if (!prior) throw new StockHistoryLockedError("A protected position's current source is unavailable. The statement was not applied.");
    const next = incoming.filter(h => root(h) === lock.positionId && sameScope(h, lock));
    if (next.length === 0 && Number(prior.quantity) === 0) continue;
    if (next.length !== 1) throw new StockHistoryLockedError("The statement would remove or replace a protected stock position. Review that position before importing.");
    const h = next[0];
    const unitValue = Number(prior.quantity) > 0 ? Number(prior.currentValue) / Number(prior.quantity) : Number(prior.marketPrice);
    if (["isin", "accountId", "securityId", "ticker"].some(k => clean(h[k]) !== clean(prior[k]))
      || (!isImmaterialUnitDifference(Number(h.quantity), Number(prior.quantity), unitValue, lock.currency)
        && Math.abs(Number(h.quantity) - Number(prior.quantity)) > 1e-6)
      || (!isImmaterialInrDifference(Number(h.purchaseValue) - Number(prior.purchaseValue), lock.currency)
        && Number(h.purchaseValue) !== Number(prior.purchaseValue))) {
      throw new StockHistoryLockedError("The statement conflicts with a protected stock identity or balance. Record genuine new trades or explicitly review the history first.");
    }
    // Monetary rounding is accepted without overwriting the approved baseline.
    const incomingUnits = Number(h.quantity);
    const unitMarketValue = Number(h.marketPrice) > 0 ? Number(h.marketPrice)
      : incomingUnits > 0 ? Number(h.currentValue) / incomingUnits : NaN;
    if (Number.isFinite(unitMarketValue) && unitMarketValue >= 0) h.currentValue = Number(prior.quantity) * unitMarketValue;
    for (const key of ["quantity", "purchaseValue", "avgCost", "purchaseDate"]) h[key] = prior[key];
  }
}
