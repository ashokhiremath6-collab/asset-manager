export type TransactionDisplayGroup = {
  key: string;
  rows: Record<string, any>[];
  summary: Record<string, any>;
};

/** Presentation only. Original ledger rows remain the sole mutation targets. */
export function groupTransactionExecutions(
  rows: Record<string, any>[], currentIds: Set<string>,
): TransactionDisplayGroup[] {
  const groups = new Map<string, Record<string, any>[]>();
  for (const row of rows) {
    const identity = row.isin ? ["isin", row.isin] : row.ticker && row.exchange
      ? ["symbol", row.exchange, row.ticker, row.series || ""]
      : row.appliedHoldingId ? ["holding", row.appliedHoldingId] : null;
    const eligible = row.contractNoteImportId && identity && currentIds.has(row.id)
      && !row.reversalOfTransactionId && ["BUY", "SELL"].includes(row.action);
    const key = eligible ? JSON.stringify([
      row.tenantId || "", row.contractNoteImportId, row.tradeDate, row.entityId || null,
      row.entityId ? null : row.entityName || null, row.portfolioId || null, row.portfolioName || null,
      row.currency || "INR", row.action, row.assetType || null, identity,
      row.accountId || null, row.appliedHoldingId || null, row.exchange || null, row.series || null,
      row.entryMode || null, row.reconciliationStatus || null,
    ]) : `single:${row.id}`;
    const group = groups.get(key);
    if (group) group.push(row); else groups.set(key, [row]);
  }
  return [...groups].map(([key, entries]) => {
    if (entries.length === 1) return { key, rows: entries, summary: entries[0] };
    const complete = (field: string) => entries.every(row => typeof row[field] === "number" && Number.isFinite(row[field]));
    const quantity = complete("quantity") ? entries.reduce((sum, row) => sum + row.quantity, 0) : null;
    const amount = complete("amount") ? entries.reduce((sum, row) => sum + row.amount, 0) : null;
    const price = quantity && quantity > 0 && complete("price")
      ? entries.reduce((sum, row) => sum + row.price * row.quantity, 0) / quantity : null;
    return { key, rows: entries, summary: {
      ...entries[0], id: `group-${entries[0].id}`, quantity, amount, price,
      notes: `${entries.length} trade executions · weighted average price. Expand to inspect or correct individual records.`,
    } };
  });
}