import { importNamesEqual, suggestImportNames } from "./import-name-matching";

export type PeImportFund = {
  fundName: string;
  entityId?: string | null;
  currency?: string | null;
  importAction?: "update" | "create";
  targetFundId?: string | null;
};
export type PeExistingFund = {
  id: string; fundName: string; entityId?: string | null; currency?: string | null;
};
const currency = (value?: string | null) => String(value || "INR").trim().toUpperCase();

/** Name similarity and extracted owner text are not authority to create or
 * reassign an investment. Only an exact identity or a reviewed target is usable.
 */
export function exactPeImportMatches<T extends PeExistingFund>(fund: PeImportFund, existing: T[]): T[] {
  return existing.filter(row => importNamesEqual(row.fundName, fund.fundName)
    && (row.entityId || null) === (fund.entityId || null)
    && currency(row.currency) === currency(fund.currency));
}

/** Ranked suggestions never grant update authority or silently change owners. */
export function suggestedPeImportMatches<T extends PeExistingFund>(fund: PeImportFund, existing: T[]): T[] {
  return suggestImportNames(fund.fundName,
    existing.filter(row => currency(row.currency) === currency(fund.currency)),
    row => row.fundName).map(match => match.record);
}

export function resolvePeImportTarget<T extends PeExistingFund>(fund: PeImportFund, existing: T[]): T | null {
  const reject = (message: string): never => {
    throw Object.assign(new Error(message), { status: 409, code: "PE_IMPORT_REVIEW_REQUIRED" });
  };
  if (!String(fund.fundName || "").trim()) reject("Every imported fund needs a name.");
  if (fund.importAction && !["update", "create"].includes(fund.importAction)) reject("Choose update or create for every imported fund.");
  if (fund.importAction === "update" || fund.targetFundId) {
    if (fund.importAction === "create") reject("A new investment cannot also name an existing update target.");
    const target = existing.find(row => row.id === fund.targetFundId);
    if (!target) return reject("The selected existing investment is not available in this workspace. Review the import again.");
    if (currency(fund.currency) !== currency(target.currency)) reject("The statement currency does not match the selected investment.");
    return target;
  }
  const matches = exactPeImportMatches(fund, existing);
  if (fund.importAction === "create") {
    if (matches.length) reject("This investment already exists for this owner and currency. Choose it as an update instead.");
    return null;
  }
  if (matches.length === 1) return matches[0];
  return reject("Select the existing investment to update, or explicitly choose a new investment. A name or owner mismatch must not create a duplicate automatically.");
}
