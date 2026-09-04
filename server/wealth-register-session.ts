import type { WealthRegisterResult } from "./wealth-register-parser";

export type WealthRegisterParseSession = {
  tenantId: string;
  userId: string;
  expiresAt: number;
  result: WealthRegisterResult;
  fileHash?: string;
  fileName?: string;
  mimeType?: string;
  fileData?: Buffer;
  reconciliationReceipt?: string;
  reconciliationFingerprint?: string;
};

export type WealthRegisterSessionValidation =
  | { ok: true; session: WealthRegisterParseSession; selectedGroupKeys: string[]; selectedTransactionRowIds: string[] }
  | { ok: false; message: string };

export function validateWealthRegisterParseSession(
  session: WealthRegisterParseSession | null | undefined,
  tenantId: string,
  userId: string,
  selectedGroupKeys: unknown,
  now = Date.now(),
  selectedTransactionRowIds?: unknown,
): WealthRegisterSessionValidation {
  if (!session || session.expiresAt <= now) {
    return { ok: false, message: "This Wealth Register preview has expired. Please upload the report again." };
  }
  if (session.tenantId !== tenantId || session.userId !== userId) {
    return { ok: false, message: "This Wealth Register preview does not belong to your active workspace." };
  }
  if (!Array.isArray(selectedGroupKeys) || selectedGroupKeys.length === 0 ||
    selectedGroupKeys.some((key) => typeof key !== "string" || !key)) {
    return { ok: false, message: "Select at least one Wealth Register group." };
  }
  const known = new Set(session.result.groups.map((group) => group.groupKey));
  const selected = Array.from(new Set(selectedGroupKeys));
  if (selected.some((key) => !known.has(key))) {
    return { ok: false, message: "One or more selected Wealth Register groups are not in this preview." };
  }
  const transactionRows = session.result.transactionEvents || [];
  const knownRows = new Set(transactionRows.map(row => row.canonicalRowId));
  const selectedRows = selectedTransactionRowIds === undefined
    ? transactionRows.map(row => row.canonicalRowId)
    : Array.isArray(selectedTransactionRowIds) &&
      selectedTransactionRowIds.every(id => typeof id === "string" && !!id)
      ? Array.from(new Set(selectedTransactionRowIds as string[]))
      : null;
  if (!selectedRows || selectedRows.some(id => !knownRows.has(id))) {
    return { ok: false, message: "One or more selected transaction rows are not in this preview." };
  }
  return { ok: true, session, selectedGroupKeys: selected, selectedTransactionRowIds: selectedRows };
}

/** A receipt authorizes exactly one server-rechecked canonical selection. */
export function storeWealthReconciliationReceipt(
  session: WealthRegisterParseSession,
  fingerprint: string,
  receipt: string,
): void {
  session.reconciliationFingerprint = fingerprint;
  session.reconciliationReceipt = receipt;
}

export function matchesWealthReconciliationReceipt(
  session: WealthRegisterParseSession,
  receipt: unknown,
  fingerprint: string,
): boolean {
  return typeof receipt === "string" &&
    !!session.reconciliationReceipt &&
    receipt === session.reconciliationReceipt &&
    session.reconciliationFingerprint === fingerprint;
}