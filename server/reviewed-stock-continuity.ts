import { createHash } from "node:crypto";
import { isRemovedStockHolding } from "@shared/removed-stock-holding";
import type { InvestmentPosition, LinkedTrade } from "./investment-position-links";

type Row = LinkedTrade & Record<string, any>;
export type StockContinuityReview = {
  tenantId: string; portfolioId: string; entityId: string; currency: string;
  sourceId: string; targetRoot: string; sourceFingerprint: string; ledgerFingerprint: string;
  evidence: Array<{ noteId: string; manualId: string; isin: string; fingerprint: string }>;
  closedTarget?: boolean;
};

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const values = (row: Record<string, any>, keys: string[]) => keys.map(key => row[key] ?? null);
export function stockSourceFingerprint(row: InvestmentPosition) {
  return digest(values(row, ["id", "positionId", "portfolioId", "entityId", "currency",
    "accountId", "securityId", "isin", "ticker", "quantity", "purchaseValue", "purchaseDate"]));
}
export function stockLedgerFingerprint(rows: Row[]) {
  return digest([...rows].sort((a, b) => a.id.localeCompare(b.id)).map(row => values(row, [
    "id", "tenantId", "portfolioId", "entityId", "currency", "appliedHoldingId", "appliedSnapshotId",
    "action", "entryMode", "tradeDate", "quantity", "amount", "price", "isin", "ticker",
    "contractNoteImportId", "correctionOfTransactionId", "reversalOfTransactionId",
    "rowFingerprint", "brokerTradeId", "brokerOrderId",
  ])));
}

// Explicit continuity and overlapping-evidence review approved 2026-10-05.
// Fingerprints bind the approval to unchanged evidence, not company names.
export const approvedStockContinuity: StockContinuityReview[] = [
  {
    tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
    portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
    entityId: "385d6231-c13c-476c-85b1-5e5035137e62", currency: "INR",
    sourceId: "a3c5ab8a-3d43-4700-856b-18b56dadce1c",
    targetRoot: "f53862fb-d3cd-495d-8dfd-80f3e519581e",
    sourceFingerprint: "393be8a9e5cb73658b5c0e99539900e344578cd9b378fc068ac1c1a8b7e799f1",
    ledgerFingerprint: "ae6fd855ed4ddb36767f790be27265b883b409cb997c89c4c93cc37268ccb2c0",
    evidence: [{
      noteId: "cfa726c3-7c38-463a-94ae-a78e433a21b1",
      manualId: "67755c68-ce6d-49de-8276-0d4720671c99",
      isin: "INE213C01025",
      fingerprint: "b150a9bc014420f3bd833a1efd6023bdc8b452394836e104871a4792b8803dcf",
    }],
  },
  {
    tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
    portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
    entityId: "385d6231-c13c-476c-85b1-5e5035137e62", currency: "INR",
    sourceId: "f9bb9a70-7026-4a61-bd29-0b755d32ba7b",
    targetRoot: "2dfa25e9-a90f-477e-8f7b-416908f8a74a",
    sourceFingerprint: "2904dfa26cacd7959972d58665bca2f4a4c0a2cd3157c42bc2951399b3e98764",
    ledgerFingerprint: "56b15428a652d88345392d2a6cfe8999a2435f0d5fcb6e63811c3561163e7b5d",
    evidence: [{
      noteId: "4e943adf-eaa3-4a23-8832-5e07523ac710",
      manualId: "6fa2dd6c-5d67-4315-bc19-a37120e9d0a3",
      isin: "INE666Q01016",
      fingerprint: "cf27214153a35b79f8386f9394a8418fd7d8d0f72b9771d712eff6b20b8b5b31",
    }],
  },
  {
    tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
    portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
    entityId: "a69d4f6d-3478-46af-8eee-2305f007e618", currency: "INR",
    closedTarget: true,
    sourceId: "dcf7578e-064a-44de-ba64-f92fe60cd165",
    targetRoot: "0b8c71b5-5c4d-4d22-8560-dba35a985387",
    sourceFingerprint: "7700560fd5424bda47dc969dc83e4a60143a17b4bda1a52d79782b087975544e",
    ledgerFingerprint: "38477a40b8e36c7ea362bc69ddd4c1e9bebf3c3df4900a611f410ff875459bf7",
    evidence: [{
      noteId: "2d9bc53a-1e9d-42a1-9d94-87535f297001",
      manualId: "4c2dff9b-bd27-404e-a6a2-c3828a10f2e5",
      isin: "INE149A01033",
      fingerprint: "f3c8835c045b682fa413cd042ff4ab4b8dc85e9e649bf2b06ecff1d318cca840",
    }],
  },
];

/** Read-only; neither source holdings nor original transaction records are changed. */
export function projectReviewedStockContinuity<T extends LinkedTrade>(
  current: InvestmentPosition[], sources: InvestmentPosition[], trades: T[],
  reviews: StockContinuityReview[] = approvedStockContinuity,
): { sources: InvestmentPosition[]; trades: T[] } {
  let projectedSources = sources;
  let projectedTrades = trades;
  for (const review of reviews) {
    const scoped = (row: InvestmentPosition | Row) => row.portfolioId === review.portfolioId
      && row.entityId === review.entityId && row.currency === review.currency;
    const source = sources.find(row => row.id === review.sourceId);
    const ledger = (trades as Row[]).filter(row => row.appliedHoldingId === review.sourceId);
    const targets = current.filter(row => scoped(row)
      && (row.positionId || row.id) === review.targetRoot
      && (review.closedTarget || !isRemovedStockHolding(row)));
    if (!source || !scoped(source) || isRemovedStockHolding(source) || targets.length !== 1
      || targets[0].accountId !== source.accountId
      || (source.isin && targets[0].isin && source.isin !== targets[0].isin)
      || ledger.some(row => row.tenantId !== review.tenantId || !scoped(row))
      || !ledger.length || stockSourceFingerprint(source) !== review.sourceFingerprint
      || stockLedgerFingerprint(ledger) !== review.ledgerFingerprint) continue;

    if (isRemovedStockHolding(targets[0])) {
      // An approved old cycle may use its reviewed broker evidence, but it
      // never acquires a link to a removed marker or a replacement holding.
      const days = new Map<string, number>();
      for (const row of ledger) {
        const delta = row.action === "BUY" ? row.quantity : row.action === "SELL" ? -row.quantity : 0;
        days.set(row.tradeDate || "", (days.get(row.tradeDate || "") || 0) + delta);
      }
      let balance = 0, valid = ledger.some(row => row.action === "BUY");
      for (const [, delta] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
        balance += delta;
        if (!Number.isFinite(balance) || balance < -1e-6) valid = false;
      }
      if (!valid || Math.abs(balance) > 1e-6) continue;
    } else {
      projectedSources = projectedSources.map(row => row.id === source.id
        ? { ...row, positionId: review.targetRoot } : row);
    }
    for (const evidence of review.evidence) {
      const fills = (trades as Row[]).filter(row => row.contractNoteImportId === evidence.noteId
        && row.isin === evidence.isin);
      const manual = ledger.find(row => row.id === evidence.manualId && !row.contractNoteImportId);
      if (!manual || !fills.length || stockLedgerFingerprint(fills) !== evidence.fingerprint
        || fills.some(row => row.tenantId !== review.tenantId || !scoped(row)
          || row.action !== manual.action || row.tradeDate !== manual.tradeDate
          || row.reversalOfTransactionId || row.correctionOfTransactionId
          || row.reconciliationStatus === "CONFLICT" || row.reconciliationStatus === "UNAVAILABLE"
          || (row.reconciliationStatus === "MATCHED_EXISTING"
            && JSON.stringify(row.reconciliationJson?.matchedTransactionIds) !== JSON.stringify([manual.id]))
          || (source.isin && row.isin && source.isin !== row.isin))
        || Math.abs(fills.reduce((sum, row) => sum + row.quantity, 0) - manual.quantity) > 1e-6) continue;
      const ids = new Set(fills.map(row => row.id));
      projectedTrades = projectedTrades.map(row => ids.has((row as Row).id) ? {
        ...row, reconciliationStatus: "MATCHED_EXISTING",
        reconciliationJson: { matchedTransactionIds: [manual.id],
          reason: "Reviewed overlapping broker evidence; the unchanged manual cash flow is counted once." },
      } : row);
    }
  }
  return { sources: projectedSources, trades: projectedTrades };
}
