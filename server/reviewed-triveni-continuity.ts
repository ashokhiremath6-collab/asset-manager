/**
 * User-approved recovery of non-cash allotments omitted when an older book was
 * copied by the October contract-note application. Originals remain immutable.
 * Scope to the exact broken snapshot: later statements/exits are never revived.
 */
export const TRIVENI_CONTINUITY_SNAPSHOT = "51a091db-7664-4437-9e5d-cdc2c11a0576";
export const TRIVENI_ALLOTMENT_IDS = [
  "d4266bed-cc7d-45c1-9cee-951dcc1891a9",
  "ffc12711-43ce-430a-8c64-cb83511d014c",
  "ccfa2203-d976-4960-a80c-e831672cc9d7",
];
export const TRIVENI_RETAINED_IDS = [
  "990df36b-d2bc-4477-9d7f-e4a32829d344",
  "fb7d8f2e-eaa2-4cbb-b2b5-d21c74c813f5",
  "6523a6a8-c346-4722-a68c-00429ff9abe4",
];
const retainedCopies = [
  "296d7d5d-fae3-4989-a3e3-dfb994dc6ece",
  "5cd7a040-3b25-421a-ab69-08484a37da42",
  "24fa5a26-b2df-4faa-adc1-65595ad00c0e",
];
const quantities = [20100, 8300, 7533];
const ISIN = "INE2WKE01011";

/** Shared by the stock and aggregate bulk readers; evidence stays in one book. */
export function restoreReviewedTriveniSnapshotEntries<
  T extends Parameters<typeof restoreReviewedTriveniAllotments>[0][number],
  S extends { id: string; totalValue: number | null },
>(entries: Array<{ latest: S; holdings: T[] }>): Array<{ latest: S; holdings: T[] }> {
  const evidence = entries.flatMap(entry => entry.holdings);
  return entries.map(entry => ({
    ...entry,
    latest: reviewedTriveniSnapshot(entry.latest),
    holdings: restoreReviewedTriveniAllotments(entry.holdings, evidence),
  }));
}

export function reviewedTriveniSnapshot<T extends { id: string; totalValue: number | null }>(row: T): T {
  // Add the actual saved values of the three restored rows, not a balancing
  // plug. Guard the original total so a subsequently repaired total isn't added twice.
  if (row.id !== TRIVENI_CONTINUITY_SNAPSHOT ||
    Math.abs(Number(row.totalValue) - 927203052.45696) > 0.001) return row;
  return { ...row, totalValue: Number(row.totalValue) + 13060980 + 5393340 + 4894943.4 };
}

export function restoreReviewedTriveniAllotments<T extends {
  id: string; snapshotId: string; positionId?: string | null;
  isin?: string | null; quantity?: number | null; rawRowJson?: any;
  entityId?: string | null; currency?: string | null;
  purchaseValue?: number | null; avgCost?: number | null;
}>(rows: T[], evidence: T[]): T[] {
  // This exact new purchase is additional to, not a replacement for, allotments.
  if (!rows.some(row => row.id === "d71247ce-6a53-4a38-b51a-f318b3ef1a16" &&
    row.snapshotId === TRIVENI_CONTINUITY_SNAPSHOT && row.isin === ISIN &&
    Number(row.quantity) === 11000)) return rows;
  const present = new Set(rows.flatMap(row => [row.id, row.positionId].filter(Boolean)));
  const restored = evidence.filter(row => {
    const index = TRIVENI_ALLOTMENT_IDS.indexOf(row.id);
    return index >= 0 && !present.has(row.id) && row.isin === ISIN &&
      Number(row.quantity) === quantities[index] && !!row.rawRowJson?.mergerEventId;
  }).map(row => ({
    ...row, positionId: row.positionId || row.id,
    snapshotId: TRIVENI_CONTINUITY_SNAPSHOT,
    rawRowJson: { ...row.rawRowJson,
      continuitySourceSnapshotId: row.snapshotId,
      continuityReason: "User-approved restoration of omitted demerger allotment; separate from new purchase",
    },
  }));
  // The same copy also predates the retained company's approved cost split.
  // Restoring only the received shares double-counts their carried cost.
  // Reuse the exact saved retained rows, never recalculate allocation ratios or
  // infer a link from a company name. Subsequent correction overlays still win.
  const retained = rows.map(row => {
    const index = retainedCopies.indexOf(row.id);
    if (index < 0 || row.snapshotId !== TRIVENI_CONTINUITY_SNAPSHOT) return row;
    const source = evidence.find(original => original.id === TRIVENI_RETAINED_IDS[index]
      && original.entityId === row.entityId && !!row.entityId
      && (original.currency || "INR") === (row.currency || "INR")
      && (original.isin || null) === (row.isin || null)
      && (!row.isin || row.isin === "INE256C01024")
      && original.quantity === row.quantity
      && !!original.rawRowJson?.mergerEventId
      && Number.isFinite(original.purchaseValue) && Number(original.purchaseValue) >= 0);
    if (!source) return row;
    return {
      ...row, purchaseValue: source.purchaseValue, avgCost: source.avgCost,
      rawRowJson: {
        ...row.rawRowJson,
        mergerEventId: source.rawRowJson.mergerEventId,
        mergerValuationDate: source.rawRowJson.mergerValuationDate,
        continuitySourceHoldingId: source.id,
        continuitySourceSnapshotId: source.snapshotId,
        continuityReason: "Saved post-demerger retained cost; received shares carry the separately allocated cost",
      },
    };
  });
  return [...retained, ...restored];
}
