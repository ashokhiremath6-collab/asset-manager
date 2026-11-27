import { assetDateToIso } from "@shared/asset-date";

type Values = Record<string, any>;
type Request = (path: string, options?: RequestInit) => Promise<any>;
const numericFields = new Set(["vintageYear", "committedCapital", "calledCapital", "distributions", "nav", "irr"]);
function normalized(field: string, value: unknown): unknown {
  if (value == null || value === "") return null;
  if (numericFields.has(field)) return Number(value);
  if (field === "investmentDate" || field === "maturityDate") return assetDateToIso(String(value));
  return typeof value === "string" ? value.trim() || null : value;
}

/** Correct the reviewed delta, never overwrite an imported fund or replay a failed write. */
export async function savePrivateEquityFund(
  request: Request, id: string, proposed: Values, original: Values,
) {
  const changes = Object.fromEntries(Object.entries(proposed).filter(([field, value]) =>
    normalized(field, value) !== normalized(field, original[field])));
  if (!Object.keys(changes).length) return original;
  const path = `/holding-corrections/private_equity/${encodeURIComponent(id)}`;
  const review = await request(path);
  if (review.sourceKind === "TRANSACTION_DERIVED") {
    throw new Error("Correct this fund through its underlying transaction ledger. Your draft has been kept.");
  }
  if (!Number.isInteger(review.version) || !Array.isArray(review.editableFields)) {
    throw new Error("The fund's correction review could not be loaded. Your draft has been kept.");
  }
  for (const field of Object.keys(changes)) {
    if (!review.editableFields.includes(field)) {
      throw new Error(`The fund does not yet support correcting ${field}. Your draft has been kept.`);
    }
    if (normalized(field, review.effectiveValues?.[field]) !== normalized(field, original[field])) {
      throw new Error(`The saved ${field} changed after this form was opened. Review the latest fund before saving; your draft has been kept.`);
    }
  }
  return request(path, {
    method: "POST",
    body: JSON.stringify({
      expectedVersion: review.version,
      reason: "User corrected Private Equity fund details from the edit form",
      changes,
    }),
  });
}
