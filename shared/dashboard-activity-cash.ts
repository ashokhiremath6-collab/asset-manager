/** Read-only cash presentation, not a change to any investment/bank ledger. */
export function dashboardActivityCash(row: {
  action: string; amount?: number | null; charges?: number | null;
  signedCash?: number | null; reversalOfTransactionId?: string | null;
}): number | null {
  const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  let forward: number;
  if (finite(row.signedCash)) forward = row.signedCash;
  else {
    if (!finite(row.amount) || row.amount < 0) return null;
    if (row.charges != null && (!finite(row.charges) || row.charges < 0)) return null;
    const charges = row.charges ?? 0;
    const receipts = ["SELL", "SWITCH_OUT", "DIVIDEND", "INTEREST", "REDEMPTION"];
    const payments = ["BUY", "SWITCH_IN", "SUBSCRIPTION", "FEE"];
    if (receipts.includes(row.action)) forward = row.amount - charges;
    else if (payments.includes(row.action)) forward = -(row.amount + charges);
    else return null;
  }
  return row.reversalOfTransactionId ? -forward : forward;
}
