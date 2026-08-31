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
  authorizedBaseline?: {
    date: string;
    carryUnchangedThroughDate: string;
  },
): PeriodInvestmentRow {
  const opening = latestValuationOnOrBefore(rows, asset.assetClass, asset.id, asset.currency, openingDate);
  const closing = latestValuationOnOrBefore(rows, asset.assetClass, asset.id, asset.currency, endDate);
  const hasAuthorizedCurrentValue = authorizedBaseline?.date === openingDate
    && endDate <= authorizedBaseline.carryUnchangedThroughDate
    && asset.currentValue != null
    && Number.isFinite(asset.currentValue);
  // This one-time owner-authorized cutover deliberately takes precedence over
  // older observations: the value currently shown in the register is the
  // deemed 25-Aug opening and unchanged manual closing through 31 Aug.
  const openingAmount = hasAuthorizedCurrentValue
    ? minorToMoneyNumber(moneyToMinor(asset.currentValue!))
    : opening ? minorToMoneyNumber(moneyToMinor(opening.amount)) : null;
  const closingAmount = hasAuthorizedCurrentValue
    ? minorToMoneyNumber(moneyToMinor(asset.currentValue!))
    : closing ? minorToMoneyNumber(moneyToMinor(closing.amount)) : null;
  const reasons: string[] = [];
  if (openingAmount == null) reasons.push(`Add a dated valuation on or before ${openingDate} for the opening boundary.`);
  if (closingAmount == null) reasons.push(`Add a dated valuation on or before ${endDate} for the closing boundary.`);
  const complete = openingAmount != null && closingAmount != null;
  const periodEvidence = complete && !hasAuthorizedCurrentValue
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
      moneyToMinor(closingAmount!)
      - moneyToMinor(openingAmount!)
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
    startValue: openingAmount,
    endValue: closingAmount,
    knownCurrentValue: asset.currentValue,
    startValuationDate: hasAuthorizedCurrentValue ? openingDate : opening?.valuationDate || null,
    endValuationDate: hasAuthorizedCurrentValue ? openingDate : closing?.valuationDate || null,
    invested,
    withdrawn,
    gain,
    irrPct: null,
    flows: [],
  };
}