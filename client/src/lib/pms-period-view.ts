import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";

export function selectPmsPeriodRows(
  rows: PeriodInvestmentRow[],
  entityName: string,
  search: string,
) {
  const needle = search.trim().toLowerCase();
  return rows.filter(row => row.assetClass === "PMS" &&
    (entityName === "all" || row.entityName === entityName) &&
    (!needle || `${row.name} ${row.entityName || ""}`.toLowerCase().includes(needle)));
}

export function summarizePmsPeriodRows(rows: PeriodInvestmentRow[], openingDate: string, endDate: string) {
  return [...new Set(rows.map(row => row.currency))].map(currency => {
    const total = aggregatePeriodRows(rows.filter(row => row.currency === currency),
      "PMS", currency, openingDate, endDate);
    return { ...total, irrPct: total.complete ? total.irrPct : null };
  });
}
