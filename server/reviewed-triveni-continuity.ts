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
const quantities = [20100, 8300, 7533];
const ISIN = "INE2WKE01011";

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
  return [...rows, ...restored];
}
