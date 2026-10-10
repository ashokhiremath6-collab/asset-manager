/** Units are dated transaction evidence; cash amounts and holding balances are independent. */
export function normalizeAlternativeTransactionUnits(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value !== "number" && typeof value !== "string")
    throw new Error("Number of units must be greater than zero, or left blank.");
  const units = Number(typeof value === "string" ? value.replace(/,/g, "").trim() : value);
  if (!Number.isFinite(units) || units <= 0)
    throw new Error("Number of units must be greater than zero, or left blank.");
  return units;
}
