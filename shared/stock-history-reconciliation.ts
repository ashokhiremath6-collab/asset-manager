export type StockHistoryQuantityRow = {
  action: "BUY" | "SELL" | "SUBSCRIPTION" | "REDEMPTION" | "DIVIDEND" | "INTEREST" | "FEE" | "CASH_TRANSFER_IN" | "CASH_TRANSFER_OUT" | "FX_IN" | "FX_OUT" | "SPLIT";
  quantity: number | string;
};

export function isEditableStockHistoryRow(row: {
  action?: string | null;
  legKind?: string | null;
}): boolean {
  const action = row.action || "";
  if (!["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE", "SPLIT"].includes(action)) {
    return false;
  }
  if (row.legKind === "CASH" || row.legKind === "FX") {
    return ["DIVIDEND", "INTEREST", "FEE"].includes(action);
  }
  return true;
}

export function reconcileStockHistory(
  rows: StockHistoryQuantityRow[],
  currentQuantity: number,
) {
  const netQuantity = rows.reduce((sum, row) => {
    const quantity = Number(row.quantity);
    if (!Number.isFinite(quantity)) return sum;
    if (!["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SPLIT"].includes(row.action)) return sum;
    return sum + (row.action === "BUY" || row.action === "SUBSCRIPTION" || row.action === "SPLIT" ? quantity : -quantity);
  }, 0);
  const difference = netQuantity - currentQuantity;
  const tolerance = Math.max(1e-6, Math.abs(currentQuantity) * 1e-5);
  return {
    netQuantity,
    difference,
    tolerance,
    reconciled: Math.abs(difference) <= tolerance,
  };
}

export function sameStockHistoryVersion(expectedIds: string[], actualIds: string[]) {
  const expected = Array.from(new Set(expectedIds)).sort();
  const actual = Array.from(new Set(actualIds)).sort();
  return expected.length === actual.length && expected.every((id, index) => id === actual[index]);
}