/** Printed evidence identifies the pair; the reviewer, not the label, owns direction. */
export function dbsExchangePeer(row: any, rows: any[]): any | undefined {
  if (row.legKind !== "SECURITY" || row.settlementStatus !== "NEEDS_ACTION" ||
      !/securities\s+exchange/i.test(row.rawText || "") || !row.reference ||
      row.printedAmount != null || row.nativeDebit != null || row.nativeCredit != null) return;
  const peers = rows.filter(other => other.canonicalRowId !== row.canonicalRowId &&
    other.legKind === "SECURITY" && other.settlementStatus === "NEEDS_ACTION" &&
    /securities\s+exchange/i.test(other.rawText || "") &&
    other.reference === row.reference && other.transactionDate === row.transactionDate &&
    other.valueDate === row.valueDate && other.currency === row.currency &&
    other.securityCode && row.securityCode && other.securityCode !== row.securityCode &&
    other.printedAmount == null && other.nativeDebit == null && other.nativeCredit == null);
  return peers.length === 1 ? peers[0] : undefined;
}

export function dbsExchangeReviewError(rows: any[], clarifications: Record<string, any>): string | null {
  for (const row of rows) {
    const movement = clarifications[row.canonicalRowId]?.movement;
    if (!["EXCHANGE_IN", "EXCHANGE_OUT"].includes(movement)) continue;
    const peer = dbsExchangePeer(row, rows);
    if (!peer || clarifications[peer.canonicalRowId]?.movement !==
        (movement === "EXCHANGE_IN" ? "EXCHANGE_OUT" : "EXCHANGE_IN")) {
      return "Keep both exchange legs selected and confirm one outgoing and one incoming leg.";
    }
    if (!(row.quantity > 0) || !(peer.quantity > 0) ||
        (!row.classification && !peer.classification) ||
        (row.classification && peer.classification && row.classification !== peer.classification)) {
      return "The exchange needs valid units and one consistent statement classification.";
    }
  }
  return null;
}
