type Request = (method: string, url: string, data?: unknown) => Promise<{ json(): Promise<any> }>;

/** Inline date edits use the same versioned audit boundary as full holding edits. */
export async function saveHoldingDate(
  request: Request,
  options: {
    id: string;
    purchaseDate: string | null;
    correctionFamily?: string;
    endpoint: string;
    method: string;
  },
) {
  const { id, purchaseDate, correctionFamily, endpoint, method } = options;
  if (!correctionFamily) {
    await request(method, endpoint, { purchaseDate });
    return;
  }
  const url = `/api/holding-corrections/${correctionFamily}/${encodeURIComponent(id)}`;
  const state = await (await request("GET", url)).json();
  if (state.sourceKind === "TRANSACTION_DERIVED") {
    throw new Error("Correct the date in the underlying transaction ledger for this holding.");
  }
  const field = correctionFamily === "private_equity" || correctionFamily === "private_investment"
    ? "investmentDate" : "purchaseDate";
  if (!Number.isInteger(state.version) || !state.editableFields?.includes(field)) {
    throw new Error("This holding does not support an audited purchase-date change.");
  }
  await request("POST", url, {
    expectedVersion: state.version,
    reason: purchaseDate ? "Purchase date corrected from holdings table" : "Purchase date cleared from holdings table",
    changes: { [field]: purchaseDate },
  });
}