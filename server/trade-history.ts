export function historyOnlyCorrectionErrors(input: Record<string, unknown>): Record<string, string> {
  const errors: Record<string, string> = {};
  const immutableFields = [
    "portfolioId",
    "portfolioName",
    "portfolioType",
    "entityId",
    "entityName",
    "name",
    "ticker",
    "isin",
    "exchange",
    "series",
    "currency",
    "amount",
    "switchPairId",
    "unlinkSwitch",
    "appliedSnapshotId",
    "appliedHoldingId",
    "entryMode",
  ];
  for (const field of immutableFields) {
    if (input[field] !== undefined) errors[field] = "This field is locked to the selected stock position";
  }

  if (input.action !== undefined) {
    const action = typeof input.action === "string" ? input.action.trim().toUpperCase() : "";
    if (action !== "BUY" && action !== "SELL") {
      errors.action = "Share history action must be BUY or SELL";
    }
  }
  if (input.quantity !== undefined) {
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.quantity = "Quantity must be a positive number";
    }
  }
  if (input.price !== undefined) {
    const price = Number(input.price);
    if (input.price === null || input.price === "" || !Number.isFinite(price) || price <= 0) {
      errors.price = "Price must be a positive number";
    }
  }
  return errors;
}