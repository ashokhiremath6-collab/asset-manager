/**
 * Read-only review model for proposed duplicate direct-equity contract-note
 * reconciliation. Similarity is never treated as proof: an exact quantity and
 * security identity only produces a candidate for a human to inspect.
 */
import { snapshotDateToIso } from "@shared/snapshot-date";

export type ReconciliationReviewNote = {
  id: string;
  noteNumber: string;
  tradeDate: string;
  entryMode: string;
  holdingApplicationStatus?: string | null;
  holdingsAppliedAt?: Date | string | null;
  portfolioId: string | null;
  entityId?: string | null;
  entityName?: string | null;
  currency?: string | null;
  holdingApplicationJson?: Record<string, any> | null;
};

export type ReconciliationReviewFill = {
  id: string;
  contractNoteImportId: string;
  action: string;
  name?: string | null;
  isin?: string | null;
  ticker?: string | null;
  exchange?: string | null;
  series?: string | null;
  quantity: number;
  amount: number;
  tradeDate: string;
  portfolioId?: string | null;
  entityId?: string | null;
  currency?: string | null;
};

export type ReconciliationReviewManualRow = {
  id: string;
  action: string;
  name?: string | null;
  isin?: string | null;
  ticker?: string | null;
  exchange?: string | null;
  series?: string | null;
  quantity: number;
  amount: number;
  tradeDate: string;
  portfolioId?: string | null;
  entityId?: string | null;
  currency?: string | null;
  contractNoteImportId?: string | null;
  reversalOfTransactionId?: string | null;
  entryMode?: string | null;
  price?: number | null;
  notes?: string | null;
  assetType?: string | null;
};

const normalized = (value: unknown) => String(value || "").trim().toUpperCase();
const canonicalDate = (value: unknown) => snapshotDateToIso(typeof value === "string" ? value : null);
const quantityMatches = (left: number, right: number) =>
  Number.isFinite(left) && Number.isFinite(right) &&
  Math.abs(left - right) <= Math.max(1e-6, Math.max(Math.abs(left), Math.abs(right)) * 1e-5);

/** A stale contract note must not be applied over a newer statement snapshot.
 * Incremental snapshots created by applying another contract note are not
 * full broker statements and must not block applying an earlier note. */
export function findNewerAuthoritativeStatement<T extends {
  id: string;
  asOfDate: string;
  evidenceKind?: string | null;
  sourceName?: string | null;
}>(tradeDate: string, snapshots: T[]): T | null {
  const tradeDateIso = canonicalDate(tradeDate);
  if (!tradeDateIso) return null;
  return snapshots
    .map((snapshot) => ({ snapshot, date: canonicalDate(snapshot.asOfDate) }))
    .filter(({ snapshot, date }) =>
      snapshot.evidenceKind !== "HISTORY_ONLY" &&
      !/^Reviewed contract note application\b/i.test(String(snapshot.sourceName || "").trim()) &&
      !!date && date > tradeDateIso,
    )
    .sort((a, b) => b.date!.localeCompare(a.date!) || b.snapshot.id.localeCompare(a.snapshot.id))[0]?.snapshot || null;
}

export type DuplicateTradeReview = {
  isin: string;
  name: string;
  action: "BUY";
  fillIds: string[];
  noteQuantity: number;
  noteAmount: number;
  noteDate: string;
  manualCandidates: Array<{
    id: string;
    name: string;
    identityVerified: boolean;
    quantity: number;
    amount: number;
    date: string;
    amountDifference: number;
    dateDifferenceDays: number | null;
  }>;
  status: "ONE_EXACT_QUANTITY_CANDIDATE" | "IDENTITY_UNVERIFIED_CANDIDATE" |
    "NO_CANDIDATE" | "AMBIGUOUS" | "SCOPE_MISMATCH";
};

function dateDifferenceDays(left: string, right: string): number | null {
  const leftIso = canonicalDate(left), rightIso = canonicalDate(right);
  if (!leftIso || !rightIso) return null;
  const delta = Date.parse(`${leftIso}T00:00:00Z`) - Date.parse(`${rightIso}T00:00:00Z`);
  return Number.isFinite(delta) ? Math.round(delta / 86_400_000) : null;
}

export function buildDuplicateTradeReview(input: {
  note: ReconciliationReviewNote;
  fills: ReconciliationReviewFill[];
  manualRows: ReconciliationReviewManualRow[];
  snapshots: Array<{
    id: string;
    asOfDate: string;
    sourceName?: string | null;
    evidenceKind?: string | null;
    holdings?: Array<{ id: string; isin?: string | null; quantity: number; entityId?: string | null }>;
  }>;
}) {
  const { note } = input;
  const sourceSnapshots = Array.isArray(note.holdingApplicationJson?.sourceSnapshots)
    ? note.holdingApplicationJson!.sourceSnapshots
    : [];
  const groups = new Map<string, ReconciliationReviewFill[]>();

  for (const fill of input.fills) {
    if (fill.contractNoteImportId !== note.id || fill.action !== "BUY" || !normalized(fill.isin)) continue;
    const key = `${normalized(fill.isin)}|${normalized(fill.currency || "INR")}|${fill.entityId || ""}|${fill.tradeDate}`;
    groups.set(key, [...(groups.get(key) || []), fill]);
  }

  const trades: DuplicateTradeReview[] = Array.from(groups.values()).map((fills) => {
    const first = fills[0];
    const isin = normalized(first.isin);
    const exactScope = fills.every((fill) =>
      fill.portfolioId === note.portfolioId &&
      (fill.entityId || null) === (note.entityId || null) &&
      normalized(fill.currency || "INR") === normalized(note.currency || "INR") &&
      fill.tradeDate === note.tradeDate,
    );
    const noteQuantity = fills.reduce((sum, fill) => sum + Number(fill.quantity), 0);
    const noteAmount = fills.reduce((sum, fill) => sum + Number(fill.amount), 0);
    const manualCandidates = exactScope ? input.manualRows.flatMap((row) => {
      const manualIsin = normalized(row.isin);
      const manualTicker = normalized(row.ticker), manualExchange = normalized(row.exchange), manualSeries = normalized(row.series);
      const fillTicker = normalized(first.ticker), fillExchange = normalized(first.exchange), fillSeries = normalized(first.series);
      const identityVerified = manualIsin
        ? manualIsin === isin
        : !!(manualTicker && manualExchange && manualSeries && manualTicker === fillTicker &&
          manualExchange === fillExchange && manualSeries === fillSeries);
      const hasNoStrongIdentity = !manualIsin && !manualTicker && !manualExchange && !manualSeries;
      const matches = !row.contractNoteImportId && !row.reversalOfTransactionId &&
        row.entryMode === "HISTORY_ONLY" && row.action === "BUY" &&
        (identityVerified || hasNoStrongIdentity) &&
        row.portfolioId === note.portfolioId &&
        (row.entityId || null) === (note.entityId || null) &&
        normalized(row.currency || "INR") === normalized(note.currency || "INR") &&
        quantityMatches(Number(row.quantity), noteQuantity);
      if (!matches) return [];
      return [{
      id: row.id,
      name: row.name || first.name || "Unnamed security",
      identityVerified,
      quantity: Number(row.quantity),
      amount: Number(row.amount),
      date: row.tradeDate,
      transaction: {
        id: row.id, name: row.name, action: row.action, tradeDate: row.tradeDate,
        quantity: Number(row.quantity), price: row.price, amount: Number(row.amount),
        notes: row.notes, entityId: row.entityId, entryMode: row.entryMode,
        assetType: row.assetType,
      },
      amountDifference: Number((Number(row.amount) - noteAmount).toFixed(2)),
      dateDifferenceDays: dateDifferenceDays(row.tradeDate, note.tradeDate),
      }];
    }) : [];
    return {
      isin,
      name: first.name || isin,
      action: "BUY" as const,
      fillIds: fills.map((fill) => fill.id).sort(),
      noteQuantity,
      noteAmount,
      noteDate: note.tradeDate,
      manualCandidates,
      status: !exactScope ? "SCOPE_MISMATCH" as const
        : manualCandidates.length === 1
          ? manualCandidates[0].identityVerified ? "ONE_EXACT_QUANTITY_CANDIDATE" as const : "IDENTITY_UNVERIFIED_CANDIDATE" as const
        : manualCandidates.length === 0 ? "NO_CANDIDATE" as const : "AMBIGUOUS" as const,
    };
  });

  const referencedSnapshotIds = new Set(sourceSnapshots
    .filter((source: any) => source?.portfolioId === note.portfolioId && typeof source.snapshotId === "string")
    .map((source: any) => source.snapshotId));
  const applicationSnapshots = input.snapshots.filter((snapshot) => referencedSnapshotIds.has(snapshot.id));
  const noteDateIso = canonicalDate(note.tradeDate);
  const laterStatements = input.snapshots
    .map((snapshot) => ({ snapshot, date: canonicalDate(snapshot.asOfDate) }))
    .filter(({ snapshot, date }) =>
      snapshot.evidenceKind !== "HISTORY_ONLY" && !!noteDateIso && !!date && date > noteDateIso &&
      (snapshot.holdings || []).some((holding) => (holding.entityId || null) === (note.entityId || null)),
    )
    .sort((a, b) => b.date!.localeCompare(a.date!) || b.snapshot.id.localeCompare(a.snapshot.id))
    .map(({ snapshot }) => snapshot);

  return {
    readOnly: true as const,
    applyAvailable: false as const,
    note: {
      id: note.id,
      number: note.noteNumber,
      tradeDate: note.tradeDate,
      entryMode: note.entryMode,
      holdingApplicationStatus: note.holdingApplicationStatus || "NOT_APPLIED",
      portfolioId: note.portfolioId,
      entityId: note.entityId || null,
      entityName: note.entityName || null,
      currency: note.currency || "INR",
    },
    trades,
    applicationSnapshots: applicationSnapshots.map((snapshot) => ({
      id: snapshot.id,
      date: canonicalDate(snapshot.asOfDate) || snapshot.asOfDate,
      sourceName: snapshot.sourceName || null,
      securities: (snapshot.holdings || []).filter((holding) =>
        normalized(holding.entityId) === normalized(note.entityId) &&
        trades.some((trade) => trade.isin === normalized(holding.isin)),
      ).map((holding) => ({
        id: holding.id,
        isin: normalized(holding.isin),
        quantity: Number(holding.quantity),
      })),
    })),
    laterAuthoritativeStatement: laterStatements[0] ? {
      id: laterStatements[0].id,
      date: canonicalDate(laterStatements[0].asOfDate) || laterStatements[0].asOfDate,
      sourceName: laterStatements[0].sourceName || null,
      securities: (laterStatements[0].holdings || []).filter((holding) =>
        normalized(holding.entityId) === normalized(note.entityId) &&
        trades.some((trade) => trade.isin === normalized(holding.isin)),
      ).map((holding) => ({
        id: holding.id,
        isin: normalized(holding.isin),
        quantity: Number(holding.quantity),
      })),
    } : null,
    warnings: [
      "This is a read-only review. Similar quantity is a candidate, not automatic proof that two records are the same purchase.",
      "Preparing this comparison does not change transactions, holdings, snapshots, or XIRR inputs.",
    ],
  };
}
