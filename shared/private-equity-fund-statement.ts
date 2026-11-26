import { assetDateToIso } from "./asset-date";

/** Display projection only: cumulative fund metrics cannot reconstruct a ledger. */
export interface PrivateEquityStatementFund {
  id: string;
  fundName: string;
  strategy?: string | null;
  currency?: string | null;
  investmentDate?: string | null;
  maturityDate?: string | null;
  lastStatementDate?: string | null;
  committedCapital?: number | string | null;
  calledCapital?: number | string | null;
  nav?: number | string | null;
  distributions?: number | string | null;
}

export const privateEquityStatementBasis =
  "Amounts are the saved fund-register figures, not a reconstructed dated statement. " +
  "The latest statement date is a reference and does not establish the date of every register balance. " +
  "Outstanding commitment is committed less called capital where both are recorded. " +
  "Cumulative distributions may include income and returned capital; they are not automatically capital returned or realized gains. " +
  "Where a reviewed opening and classified transactions exist, capital columns use that evidence through the separately displayed capital date. " +
  "Units, gains and calculated XIRR remain unavailable without supporting evidence. " +
  "Reported fund XIRR is shown separately on the fund page. A dash means unavailable, not zero.";

function amount(value: number | string | null | undefined): number | null {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function privateEquityStatementRow(fund: PrivateEquityStatementFund, entityName?: string | null) {
  const commitment = amount(fund.committedCapital);
  const called = amount(fund.calledCapital);
  return {
    id: fund.id,
    name: fund.fundName,
    entityName: entityName || null,
    category: fund.strategy || null,
    currency: (fund.currency || "INR").trim().toUpperCase(),
    purchaseDate: assetDateToIso(fund.investmentDate),
    maturityDate: assetDateToIso(fund.maturityDate),
    // A fund-reported percentage is not an independently calculated XIRR.
    irr: null,
    statement: {
      asOfDate: assetDateToIso(fund.lastStatementDate),
      commitment,
      called,
      outstanding: commitment != null && called != null && commitment >= called ? commitment - called : null,
      returned: null,
      netInvested: null,
      unitsHeld: null,
      navPerUnit: null,
      value: amount(fund.nav),
      distributions: amount(fund.distributions),
      unrealized: null,
    },
  };
}
