type Row = Record<string, any>;

/** Fill report scope from the tenant-owned parent, never from a guessed asset class. */
export function attachReviewedHistoryPortfolioScope<T extends Row>(
  rows: T[], portfolios: readonly Row[], tenantId: string,
): T[] {
  const parents = new Map(portfolios.filter(parent => parent.tenantId === tenantId)
    .map(parent => [parent.id, parent]));
  return rows.map(row => {
    if (row.tenantId !== tenantId || row.portfolioType || row.contractNoteImportId
      || row.entryMode !== "HISTORY_ONLY" || !row.positionLinkHistorical || row.positionLinkBlocked
      || !["USER_CONFIRMED_HISTORY", "USER_REVIEWED_SCREENSHOT"].includes(row.sourceReference))
      return row;
    const parent = parents.get(row.portfolioId);
    if (!parent) return row;
    return { ...row, portfolioType: parent.type, portfolioName: parent.name };
  });
}
