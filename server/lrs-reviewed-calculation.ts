/**
 * Calculation-only approval boundary. These source holding IDs belong to the
 * reviewed exclusions; source records, corrections and balances are immutable.
 * An exact statement successor may inherit approval through its existing lineage.
 */
const approvedHoldingIds = new Set([
  "c60e3906-b6ae-49ed-97e9-f3f7b4002683", "b94dd2d5-9c8f-4216-926b-fcdfee85ae42",
  "6d93156a-4d98-49b4-baf3-2311cfd1e338", "dcbaabbb-33bc-4068-8401-2cbcd4290445",
  "0bb5ce13-6e4d-4481-a84f-a8c380b4e703", "fb83755f-a613-44d9-ba7d-5d5bf71ad9d3",
  "352c9941-1cae-401e-a084-ecda37b6d292", "e83d2a1c-a643-41b2-a93d-63841d9e165f",
  "a460a706-96bd-4c84-9f93-95fe1b477c7c", "6933adfd-ee2f-49b7-a6d7-64d7ad0b9668",
  "42c0e25a-0898-4645-946b-7d14cd2cd5ee", "ab2c4c19-edb5-4463-beb8-f2425ef9f82e",
  "2a7764ef-b580-4ccf-b2e3-fcd0e1e080d9", "e5341b2d-6921-449c-ab65-77f656fa6616",
  "a75c2624-03c4-4096-ac14-61ee5dabc731", "8c8f84b0-9125-4cb6-8a5e-98c21a6cc69f",
  "bde65b8f-6683-4cf4-9f7e-a00cd146d74b", "7a1e220c-a701-4ee2-9774-f9c1918c5505",
  "a4704c32-d0de-4052-a415-8c925977739a", "645dab66-14bb-48d7-b233-3a42719dfa4e",
  "2f4ac2b1-aa60-4f63-b4ae-1430e05eb9fd", "68d119af-2280-4e8e-acde-2345e95cdefd",
  "328b4b75-63c9-4e01-89c8-f59d9bf71b08", "5d0e205c-11e6-4104-8f89-45a9163053a2",
  "cae1e256-f3c1-4ad5-9cd7-14ce2c2eb4ba", "6c5766e9-dea6-4aa4-a7c1-3763fd0dd176",
]);

export const isReviewedLrsPosition = (id: string) => approvedHoldingIds.has(id);

type Row = {
  id?: string; tenantId?: string | null; entityId?: string | null;
  portfolioId?: string | null; appliedHoldingId?: string | null;
  action?: string | null; currency?: string | null; quantity?: number | null;
  price?: number | null; amount?: number | null; signedCashAmount?: number | null;
  nativeCredit?: number | null; tradeDate?: string | null; valueDate?: string | null;
  legKind?: string | null; linkedEventId?: string | null;
  correctionOfTransactionId?: string | null;
  sourceFileHash?: string | null;
  evidenceJson?: { settlementStatus?: string } | null;
};

const unitAction = (action?: string | null) =>
  action === "SUBSCRIPTION" ? "BUY" : action === "REDEMPTION" ? "SELL" : action;
const income = (row: Row) => ["DIVIDEND", "INTEREST", "COUPON", "INCOME"].includes(row.action || "");
const cash = (row: Row) => row.signedCashAmount ?? row.amount;
const days = (a?: string | null, b?: string | null) => {
  if (!a || !b || !/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return Infinity;
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;
};
const samePosition = (a: Row, b: Row) => a.tenantId === b.tenantId && a.entityId === b.entityId
  && a.portfolioId === b.portfolioId && a.appliedHoldingId === b.appliedHoldingId && a.currency === b.currency;
const sameUnits = (a: Row, b: Row) => samePosition(a, b)
  && unitAction(a.action) === unitAction(b.action) && days(a.tradeDate, b.tradeDate) <= 3
  && Number(a.quantity) > 0 && Math.abs(Number(a.quantity) - Number(b.quantity)) < 0.0001
  && (a.action === "SPLIT" || (a.price != null && b.price != null
    && Math.abs(a.price - b.price) <= Math.max(0.01, Math.abs(a.price) * 0.02)));

/**
 * Applied only after exact lineage/owner scoping and correction resolution.
 * Prefer actual statement settlement evidence over a redundant legacy purchase.
 * Never match on amount alone or suppress an explicitly corrected transaction.
 */
export function selectReviewedLrsCalculationRows<T extends Row>(source: T[]): T[] {
  const normalized = source.map(row =>
    income(row) && row.legKind === "CASH" && row.signedCashAmount == null
      && row.nativeCredit != null && Number.isFinite(row.nativeCredit) && row.nativeCredit > 0
      ? { ...row, signedCashAmount: row.nativeCredit } : row);
  const seen = new Set<string>();
  const sourceRows = normalized.filter(row => {
    if (!row.linkedEventId || row.correctionOfTransactionId) return true;
    const key = JSON.stringify([
      row.tenantId, row.entityId, row.portfolioId, row.appliedHoldingId,
      row.linkedEventId, row.legKind, row.action, row.currency,
      row.tradeDate, row.valueDate, row.quantity, row.price, cash(row),
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // The same dated receipt can be repeated in overlapping statements with
  // different generated event IDs. Preserve same-file multiplicity; count the
  // maximum receipt count from one file, not the sum across statement files.
  const receipts = new Map<string, Map<string, T[]>>();
  for (const row of sourceRows) {
    if (!income(row) || row.legKind !== "CASH" || !row.sourceFileHash
      || row.evidenceJson?.settlementStatus === "PENDING"
      || row.evidenceJson?.settlementStatus === "UNPRICED"
      || row.signedCashAmount == null || !Number.isFinite(row.signedCashAmount)
      || row.signedCashAmount <= 0) continue;
    const key = JSON.stringify([row.tenantId, row.entityId, row.portfolioId, row.appliedHoldingId,
      row.action, row.currency, row.valueDate || row.tradeDate, row.signedCashAmount]);
    const files = receipts.get(key) || new Map<string, T[]>();
    const fileRows = files.get(row.sourceFileHash) || [];
    fileRows.push(row);
    files.set(row.sourceFileHash, fileRows);
    receipts.set(key, files);
  }
  const repeated = new Set<T>();
  for (const files of receipts.values()) {
    const groups = [...files.values()].sort((a, b) => b.length - a.length);
    for (const group of groups.slice(1)) for (const row of group) repeated.add(row);
  }
  const rows = sourceRows.filter(row => !repeated.has(row));
  // A confirmed correction takes precedence over the redundant statement
  // version. Keep the correction and retire only the matching read-time pair.
  const redundantEvents = new Set<string>();
  for (const corrected of rows.filter(row => row.correctionOfTransactionId && !row.legKind)) {
    const matches = rows.filter(other => other.legKind === "SECURITY"
      && other.linkedEventId && !other.correctionOfTransactionId && sameUnits(corrected, other));
    if (matches.length === 1) redundantEvents.add(matches[0].linkedEventId!);
  }
  const selected = rows.filter(row => !(row.linkedEventId && redundantEvents.has(row.linkedEventId)
    && !row.correctionOfTransactionId));
  return selected.filter(row => {
    if (row.legKind || row.linkedEventId || row.correctionOfTransactionId) return true;
    const matches = selected.filter(other => other !== row && other.linkedEventId
      && other.tenantId === row.tenantId && other.entityId === row.entityId
      && other.portfolioId === row.portfolioId && other.appliedHoldingId === row.appliedHoldingId
      && other.currency === row.currency && unitAction(other.action) === unitAction(row.action)
      && days(other.tradeDate, row.tradeDate) <= 3
      && (income(row)
        ? other.legKind === "CASH" && cash(row) != null && cash(other) != null
          && Math.abs(Number(cash(row)) - Number(cash(other))) < 0.00001
        : other.legKind === "SECURITY" && ["BUY", "SELL", "SPLIT"].includes(unitAction(row.action) || "")
          && sameUnits(row, other)));
    // Ambiguous same-sized purchases are not permission to discard anything.
    return matches.length !== 1;
  });
}

/** Individual rows stay visible; the combined return counts an exact lineage once. */
export function uniqueReviewedLrsLineages<T extends { holdingId: string }>(
  rows: T[], aliases: Map<string, string>,
): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const key = aliases.get(row.holdingId) || row.holdingId;
    if (!byKey.has(key) || row.holdingId === key) byKey.set(key, row);
  }
  return [...byKey.values()];
}
