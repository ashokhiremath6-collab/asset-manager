export type TradeLineageRow = {
  id: string;
  createdAt?: string | Date | null;
  reversalOfTransactionId?: string | null;
  correctionOfTransactionId?: string | null;
  historySuperseded?: boolean;
};

function newest<T extends TradeLineageRow>(rows: T[]): T | null {
  return rows.slice().sort((a, b) =>
    String(b.createdAt || "").localeCompare(String(a.createdAt || "")) ||
    b.id.localeCompare(a.id))[0] || null;
}

export function resolveEditableTrade<T extends TradeLineageRow>(
  clicked: T,
  rows: T[],
): T | null {
  let current: T | undefined = clicked.reversalOfTransactionId
    ? rows.find(row => row.id === clicked.reversalOfTransactionId)
    : clicked;
  const visited = new Set<string>();

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    const replacement = newest(rows.filter(row =>
      !row.reversalOfTransactionId &&
      row.correctionOfTransactionId === current!.id));
    if (replacement) {
      current = replacement;
      continue;
    }
    const reversed = rows.some(row => row.reversalOfTransactionId === current!.id);
    return reversed || current.historySuperseded ? null : current;
  }
  return null;
}

export function activeTradeRows<T extends TradeLineageRow>(rows: T[]): T[] {
  return rows.filter(row =>
    !row.reversalOfTransactionId && !row.historySuperseded &&
    resolveEditableTrade(row, rows)?.id === row.id);
}