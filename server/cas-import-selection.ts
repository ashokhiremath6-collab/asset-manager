import type { CasParseResult } from "./cas-parser";

export class CasImportSelectionError extends Error {}

/**
 * The browser may choose a subset, but it cannot supply financial figures or
 * identifiers. Return the exact server-parsed rows for all subsequent writes.
 */
function selectedSourceRows<T extends object>(
  selected: unknown, source: T[], label: string, mutualFund = false,
): T[] {
  if (selected == null) return [];
  if (!Array.isArray(selected)) throw new CasImportSelectionError(`Invalid ${label} selection. Review the statement again.`);
  const fingerprint = (row: unknown) => {
    if (!row || typeof row !== "object" || Array.isArray(row))
      throw new CasImportSelectionError(`Invalid ${label} selection. Review the statement again.`);
    // The preview travels through JSON; omit optional undefined properties in
    // the server cache exactly as the browser's JSON payload does.
    const values = JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
    if (mutualFund) values.isDebtFund = values.isDebtFund === true;
    return JSON.stringify(Object.keys(values).sort().map(key => [key, values[key]]));
  };
  const available = new Map<string, T[]>();
  for (const row of source) {
    const key = fingerprint(row);
    available.set(key, [...(available.get(key) || []), row]);
  }
  return selected.map(row => {
    const key = fingerprint(row);
    const match = available.get(key)?.shift();
    if (!match) throw new CasImportSelectionError(
      `${label} selection differs from the parsed statement. Upload and review the original again.`);
    return match;
  });
}

export function selectCasImportRows(
  result: CasParseResult, selectedMutualFunds: unknown, selectedFixedIncome: unknown, selectedInsurance: unknown,
) {
  return {
    mutualFunds: selectedSourceRows(selectedMutualFunds, result.mutualFunds.folios, "Mutual fund", true),
    fixedIncome: selectedSourceRows(selectedFixedIncome, result.fixedIncomeHoldings, "Fixed income"),
    insurance: selectedSourceRows(selectedInsurance, result.insurancePolicies, "Insurance"),
  };
}