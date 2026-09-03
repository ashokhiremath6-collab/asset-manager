export type StockHistoryQuantityRow = {
  action: "BUY" | "SELL" | "DIVIDEND";
  quantity: number | string;
};

export function reconcileStockHistory(
  rows: StockHistoryQuantityRow[],
  currentQuantity: number,
) {
  const netQuantity = rows.reduce((sum, row) => {
    const quantity = Number(row.quantity);
    if (!Number.isFinite(quantity)) return sum;
    if (row.action === "DIVIDEND") return sum;
    return sum + (row.action === "BUY" ? quantity : -quantity);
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