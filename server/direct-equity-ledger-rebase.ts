export type DirectEquityLedgerRow = {
  id: string;
  portfolioId?: string | null;
  portfolioType?: string | null;
  appliedSnapshotId?: string | null;
  appliedHoldingId?: string | null;
  entryMode?: string | null;
  entityId?: string | null;
  name?: string | null;
  ticker?: string | null;
  isin?: string | null;
  action?: string | null;
  quantity?: number | null;
  price?: number | null;
  tradeDate?: string | null;
  createdAt?: Date | string | null;
  reversalOfTransactionId?: string | null;
  correctionOfTransactionId?: string | null;
};

const normalizeIdentityPart = (value?: string | null) =>
  (value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");

export function directEquityLedgerIdentityKey(row: DirectEquityLedgerRow): string {
  const owner = row.entityId || "unassigned";
  if (row.isin) return `${owner}:isin:${normalizeIdentityPart(row.isin)}`;
  if (row.ticker) return `${owner}:ticker:${normalizeIdentityPart(row.ticker)}`;
  return `${owner}:name:${normalizeIdentityPart(row.name)}`;
}

export function isRebasableDirectEquityRow(row: DirectEquityLedgerRow): boolean {
  return row.portfolioType === "DIRECT_EQUITY" && row.entryMode === "APPLIED" &&
    !!row.portfolioId && !!row.appliedSnapshotId;
}

export function compareDirectEquityLedgerRows(
  a: DirectEquityLedgerRow,
  b: DirectEquityLedgerRow,
): number {
  return String(a.tradeDate).localeCompare(String(b.tradeDate)) ||
    new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime() ||
    a.id.localeCompare(b.id);
}

export function activeDirectEquityScopeHeads<T extends DirectEquityLedgerRow>(
  rows: T[],
  target: DirectEquityLedgerRow,
): Array<T & { portfolioId: string; appliedSnapshotId: string }> {
  const superseded = new Set(rows.flatMap((row) => [
    row.reversalOfTransactionId,
    row.correctionOfTransactionId,
  ]).filter((id): id is string => !!id));
  const identity = directEquityLedgerIdentityKey(target);
  return rows.filter((row): row is T & { portfolioId: string; appliedSnapshotId: string } =>
    isRebasableDirectEquityRow(row) &&
    row.portfolioId === target.portfolioId &&
    row.appliedSnapshotId === target.appliedSnapshotId &&
    directEquityLedgerIdentityKey(row) === identity &&
    !row.reversalOfTransactionId &&
    !superseded.has(row.id)
  ).sort(compareDirectEquityLedgerRows);
}

export class DirectEquityReplayOversellError extends Error {}

export function replayDirectEquityBasis(
  baseline: { quantity: number; purchaseValue: number },
  rows: DirectEquityLedgerRow[],
): {
  quantity: number;
  purchaseValue: number;
  avgCost: number | null;
  saleBasisById: Map<string, number | null>;
} {
  let quantity = baseline.quantity;
  let purchaseValue = baseline.purchaseValue;
  const saleBasisById = new Map<string, number | null>();
  for (const row of [...rows].sort(compareDirectEquityLedgerRows)) {
    const units = Number(row.quantity);
    if (!Number.isFinite(units) || units <= 0) throw new Error("Units must be a positive number");
    if (row.action === "BUY" || row.action === "SWITCH_IN") {
      const price = Number(row.price);
      if (!Number.isFinite(price)) throw new Error("Acquisition price is required");
      quantity += units;
      purchaseValue += units * price;
      continue;
    }
    if (row.action !== "SELL" && row.action !== "SWITCH_OUT") continue;
    if (quantity + 1e-9 < units) {
      throw new DirectEquityReplayOversellError(
        `Correction would oversell ${row.name || "the holding"}: ${units} units requested, ${quantity} available`,
      );
    }
    const avgCost = quantity > 0 ? purchaseValue / quantity : null;
    saleBasisById.set(row.id, avgCost);
    const remaining = quantity - units;
    purchaseValue = quantity > 0 ? purchaseValue * remaining / quantity : 0;
    quantity = remaining;
  }
  return {
    quantity,
    purchaseValue,
    avgCost: quantity > 0 ? purchaseValue / quantity : null,
    saleBasisById,
  };
}