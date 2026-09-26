export type MfHistoryUnitRow = { action: string; quantity: number | null };

/** PostgreSQL real columns can lose fractional units at large balances. */
export function mfStoredUnitRoundingTolerance(units: number) {
  const magnitude = Math.max(1, Math.abs(units));
  return 2 ** (Math.floor(Math.log2(magnitude)) - 22);
}

/** A name suggests a review decision; it never proves identity or auto-links. */
export function mfHistoryNeedsDecision(row: { name: string; linked: boolean }, holdingName: string) {
  const normalize = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  return !row.linked && !!normalize(holdingName) && normalize(row.name) === normalize(holdingName);
}

/** Same closing-unit tolerance used by the holding XIRR ledger projection. */
export function checkMfHistoryUnits(rows: MfHistoryUnitRow[], closingUnits: number) {
  const netUnits = rows.reduce((sum, row) =>
    sum + (row.action === "BUY" ? Number(row.quantity) : row.action === "SELL" ? -Number(row.quantity) : 0), 0);
  const tolerance = Math.max(1e-6, Math.abs(closingUnits) * 1e-5);
  const hasPurchase = rows.some(row => row.action === "BUY" && Number(row.quantity) > 0);
  const message = !hasPurchase
    ? "No purchase is included in the selected history. Choose Keep for the existing purchase entry before confirming; do not enter it again."
    : !Number.isFinite(netUnits) || !Number.isFinite(closingUnits) || Math.abs(netUnits - closingUnits) > tolerance
      ? "The selected purchases minus redemptions do not match the statement units. Review the unlinked entries and choose Keep for every valid transaction belonging to this fund."
      : null;
  return { netUnits, message, complete: message === null };
}