import type { InvestorCategory, InvestorPosition } from "./investor-view";

const finite = (value: number | null) =>
  value != null && Number.isFinite(value) ? value : null;
const sumKnown = (values: Array<number | null>) => {
  const known = values.filter((value): value is number => value != null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
};

/** Display adapter only. Input must already be authorised by the server reader. */
export function investorChevronRows(positions: InvestorPosition[]) {
  return positions.map(position => {
    const quantity = finite(position.quantity);
    const purchaseValue = finite(position.purchaseValue);
    const currentValue = finite(position.currentValue);
    const gainValue = currentValue != null && purchaseValue != null ? currentValue - purchaseValue : null;
    const perUnit = (total: number | null) =>
      total != null && quantity != null && quantity > 0 ? total / quantity : null;
    return {
      id: position.id,
      name: position.name,
      groupId: `${position.category}:${position.section}:${position.currency}`,
      groupLabel: position.section,
      currency: position.currency,
      quantity,
      avgCost: perUnit(purchaseValue),
      marketPrice: perUnit(currentValue),
      purchaseValue,
      currentValue,
      gainValue,
      gainPct: gainValue != null && purchaseValue != null && purchaseValue > 0
        ? gainValue / purchaseValue * 100 : null,
      purchaseDate: position.purchaseDate,
      priceDate: position.valuationDate,
      statementDate: position.valuationDate,
      // An imported percentage is not a calculated return.
      irr: null,
      extraFields: {
        "Valuation basis": position.valuationBasis,
        "Valuation date": position.valuationDate || "Not recorded",
        "Statement-reported XIRR": position.reportedXirr == null
          ? "Unavailable" : `${position.reportedXirr.toFixed(2)}% (not independently verified)`,
      },
    };
  });
}

/** Never convert or combine currencies, or infer absent values as zero. */
export function investorSummary(positions: InvestorPosition[]) {
  const currencies = Array.from(new Set(positions.map(position => position.currency))).map(currency => {
    const rows = positions.filter(position => position.currency === currency);
    const valued = rows.filter(row => finite(row.currentValue) != null);
    const costed = rows.filter(row => finite(row.purchaseValue) != null);
    const paired = rows.filter(row => finite(row.currentValue) != null && finite(row.purchaseValue) != null);
    return {
      currency, positions: rows.length,
      currentValue: sumKnown(rows.map(row => finite(row.currentValue))),
      purchaseValue: sumKnown(rows.map(row => finite(row.purchaseValue))),
      gainValue: sumKnown(paired.map(row => row.currentValue! - row.purchaseValue!)),
      valuedCount: valued.length, costedCount: costed.length, pairedCount: paired.length,
      partial: valued.length !== rows.length,
    };
  });
  const categories: Array<{
    category: InvestorCategory; currency: string; count: number; currentValue: number | null; partial: boolean;
  }> = [];
  for (const currency of currencies) {
    for (const category of new Set(positions.filter(row => row.currency === currency.currency).map(row => row.category))) {
      const rows = positions.filter(row => row.currency === currency.currency && row.category === category);
      categories.push({
        category, currency: currency.currency, count: rows.length,
        currentValue: sumKnown(rows.map(row => finite(row.currentValue))),
        partial: rows.some(row => finite(row.currentValue) == null),
      });
    }
  }
  return { currencies, categories };
}
