/** Only name-based confirmations use this review. Identifier/session-bound
 * importers keep their existing, stronger identity receipts unchanged. */
export function isNameBasedImportConfirmation(path: string): boolean {
  return [
    "/api/snapshots/confirm", "/api/snapshots/confirm-wealth-register",
    "/api/alternatives/confirm-wealth-register", "/api/pms/confirm-wealth-register",
    "/api/mutual-funds/bulk-confirm", "/api/private-investments/bulk-create",
    "/api/private-equity/bulk-create", "/api/debt-funds/import-confirm",
    "/api/fixed-income/import-confirm", "/api/real-estate/import",
  ].includes(path.split("?")[0].replace(/\/+$/, "").toLowerCase());
}

export type ImportOwnerReviewIssue = {
  name: string;
  candidates: Array<{ id: string; name: string }>;
};
