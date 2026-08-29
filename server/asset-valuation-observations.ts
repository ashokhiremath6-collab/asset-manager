import type { AssetValuationObservation } from "@shared/schema";
import type { PeriodInvestmentRow } from "@shared/period-report";
import { minorToMoneyNumber, moneyToMinor, sumMoney } from "@shared/fixed-money";

export type ValuationAsset = {
  id: string;
  name: string;
  assetClass: string;
  currency: string;
  entityId: string | null;
  entityName: string | null;
  currentValue: number | null;
};

export function effectiveValuationObservations(rows: AssetValuationObservation[]) {
  const superseded = new Set(rows.map((row) => row.supersedesId).filter((id): id is string => !!id));
  return rows.filter((row) => !superseded.has(row.id) && row.entryKind !== "REVERSAL");
}

export function latestValuationOnOrBefore(
  rows: AssetValuationObservation[],
  assetClass: string,
  assetId: string,
  currency: string,
  boundary: string,
) {
  return effectiveValuationObservations(rows)
    .filter((row) =>
      row.assetClass === assetClass
      && row.assetId === assetId
      && row.currency === currency
      && row.valuationDate <= boundary)
    .sort((a, b) =>
      b.valuationDate.localeCompare(a.valuationDate)
      || b.createdAt.getTime() - a.createdAt.getTime())[0] || null;
}

export function datedValuationRow(
  asset: ValuationAsset,
  rows: AssetValuationObservation[],
  openingDate: string,
  endDate: string,
): PeriodInvestmentRow {
  const opening = latestValuationOnOrBefore(rows, asset.assetClass, asset.id, asset.currency, openingDate);
  const closing = latestValuationOnOrBefore(rows, asset.assetClass, asset.id, asset.currency, endDate);
  const reasons: string[] = [];
  if (!opening) reasons.push(`Add a dated valuation on or before ${openingDate} for the opening boundary.`);
  if (!closing) reasons.push(`Add a dated valuation on or before ${endDate} for the closing boundary.`);
  const complete = !!opening && !!closing;
  const periodEvidence = complete
    ? effectiveValuationObservations(rows).filter((row) =>
      row.assetClass === asset.assetClass
      && row.assetId === asset.id
      && row.currency === asset.currency
      && row.valuationDate > opening!.valuationDate
      && row.valuationDate <= closing!.valuationDate)
    : [];
  const invested = sumMoney(periodEvidence.map((row) => row.externalInflows));
  const withdrawn = sumMoney(periodEvidence.map((row) => row.externalOutflows));
  const gain = complete
    ? minorToMoneyNumber(
      moneyToMinor(closing!.amount)
      - moneyToMinor(opening!.amount)
      - moneyToMinor(invested)
      + moneyToMinor(withdrawn),
    )
    : null;
  return {
    key: `${asset.assetClass.toLowerCase()}:${asset.id}`,
    name: asset.name,
    assetClass: asset.assetClass,
    currency: asset.currency,
    entityId: asset.entityId,
    entityName: asset.entityName,
    accountId: asset.id,
    accountName: asset.name,
    status: complete ? "ok" : "unavailable",
    reasons,
    startValue: opening ? minorToMoneyNumber(moneyToMinor(opening.amount)) : null,
    endValue: closing ? minorToMoneyNumber(moneyToMinor(closing.amount)) : null,
    knownCurrentValue: asset.currentValue,
    startValuationDate: opening?.valuationDate || null,
    endValuationDate: closing?.valuationDate || null,
    invested,
    withdrawn,
    gain,
    irrPct: null,
    flows: [],
  };
}