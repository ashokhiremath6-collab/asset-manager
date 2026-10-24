import { buildDatedDebtHistory } from "./debt-dated-history";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { verifiedStfSchemeIdentity } from "./stf-scheme-identity";

type Input = Omit<Parameters<typeof buildDatedDebtHistory>[0], "funds" | "ownerNames"> & {
  holdings: any[]; owners: { id: string; name: string }[]; removed?: any[];
};

/** An audited restoration replaces a removed source; it does not prove a sale. */
export function reviewedStfReplacementSources(input: Input): Set<string> {
  const retired = new Set<string>();
  const trades = new Map(input.transactions.map(row => [row.id, row]));
  for (const holding of input.holdings) {
    const saved = holding.rawRowJson?.approvedOvernightRepair;
    if (!saved?.originalHoldingId || !saved.sourceHistoryHash || !saved.workbookHash) continue;
    const audit = input.corrections?.find(c => c.holdingId === holding.id
      && c.holdingFamily === "equity_line" && c.correctionMode === "DIRECT"
      && c.beforeValues?.originalHoldingId === saved.originalHoldingId
      && c.afterValues?.approvedOvernightRepair?.sourceHistoryHash === saved.sourceHistoryHash
      && c.afterValues?.approvedOvernightRepair?.workbookHash === saved.workbookHash);
    const receipt = audit?.afterValues?.approvedOvernightRepair;
    const owner = holding.entityId || holding.rawRowJson?.entityId;
    const folio = holding.accountId || holding.rawRowJson?.accountId;
    if (!receipt || receipt.entityId !== owner || receipt.folio !== folio
      || !input.owners.some(o => o.id === owner)
      || (holding.tenantId && audit.tenantId !== holding.tenantId)) continue;
    const ids: string[] = receipt.replacementIds || [];
    const reversals: string[] = receipt.reversalIds || [];
    if (!ids.length || ids.length !== new Set(ids).size || reversals.length !== ids.length
      || new Set(reversals).size !== reversals.length) continue;
    if (!ids.every(id => {
      const row = trades.get(id);
      return row && row.appliedHoldingId === holding.id && row.entityId === owner
        && row.isin === holding.isin && row.currency === "INR"
        && row.correctionOfTransactionId && !row.reversalOfTransactionId
        && (!holding.tenantId || row.tenantId === holding.tenantId);
    }) || !reversals.every(id => {
      const row = trades.get(id);
      return row && row.entityId === owner && row.reversalOfTransactionId
        && (!holding.tenantId || row.tenantId === holding.tenantId);
    })) continue;
    const originalIds = new Set(ids.map(id => trades.get(id)!.correctionOfTransactionId));
    const reversedIds = new Set(reversals.map(id => trades.get(id)!.reversalOfTransactionId));
    if (originalIds.size !== ids.length || reversedIds.size !== ids.length
      || [...originalIds].some(id => !reversedIds.has(id))) continue;
    retired.add(saved.originalHoldingId);
  }
  return retired;
}

/** Exact owner identity and explicit position links only; display names never price a scheme. */
export async function buildDatedStfHistory(input: Input) {
  const ownerNames = new Map(input.owners.map(o => [o.id, o.name]));
  const normalize = (name: unknown) => String(name || "").trim().toUpperCase();
  // Owner-name resolution does not link a transaction to a position.
  const transactions = input.transactions.map(t => {
    const candidates = t.entityName ? input.owners.filter(o => normalize(o.name) === normalize(t.entityName)) : [];
    return { ...t, entityId: t.entityId || (candidates.length === 1 ? candidates[0].id : null) };
  });
  const replaced = reviewedStfReplacementSources(input);
  const verifiedSchemeCodes = new Map<string, string>();
  const mapped = [...input.holdings, ...(input.removed || [])
    .filter(r => !replaced.has(r.id) && !input.holdings.some(h => h.id === r.id))].map(row => {
    const raw = row.rawRowJson || {};
    const identity = verifiedStfSchemeIdentity({ ...row, schemeCode: row.schemeCode || raw.schemeCode });
    if (identity) verifiedSchemeCodes.set(row.id, identity.code);
    const explicitId = row.entityId || raw.entityId;
    const candidates = input.owners.filter(o => normalize(o.name) === normalize(row.entityName));
    const entityId = explicitId && ownerNames.has(explicitId) ? explicitId : candidates.length === 1 ? candidates[0].id : null;
    const historyBlockers: string[] = [];
    if (explicitId && !ownerNames.has(explicitId)) historyBlockers.push("The recorded owner identity is not in this workspace.");
    if (candidates.length > 1 && !explicitId) historyBlockers.push("The owner name is ambiguous; review the entity identity.");
    if (row.entityName && !entityId) historyBlockers.push("The recorded owner name has no unique workspace entity match.");
    if (row.removedFromCurrentHoldings) historyBlockers.push("This entry was removed, not sold. Historical positions require review; no exit or proceeds have been assumed.");
    if (transactions.some(t => t.appliedHoldingId === row.id && t.isin && row.isin && t.isin !== row.isin))
      historyBlockers.push("A linked transaction identifies a different scheme. Review the position link before pricing history.");
    if (transactions.some(t => !t.appliedHoldingId && !t.entityId &&
      (!t.entityName || normalize(t.entityName) === normalize(row.entityName)) &&
      ((t.isin && t.isin === row.isin) || normalize(t.name) === normalize(row.name))))
      historyBlockers.push("Related transaction history has no verified owner or position link. Saved entries cannot replace it.");
    // updatedAt is not a statement/price date for this register.
    const date = row.asOfDate || raw.asOfDate || raw.statementDate || row.valuation?.asOfDate;
    return {
      id: row.id, fundName: row.name, entityId, entityName: row.entityName, units: row.quantity,
      investedAmount: row.purchaseValue, currentValue: row.currentValue, purchaseDate: row.purchaseDate,
      sourceIsin: row.isin || identity?.isin, schemeCode: row.schemeCode || raw.schemeCode,
      sourceFolio: row.accountId || raw.accountId || raw.folioNo,
      sourceAsOfDate: date || null, updatedAt: null, historyBlockers,
      removedFromCurrentHoldings: !!row.removedFromCurrentHoldings,
    };
  });
  const known = new Set(mapped.map(f => f.id));
  const active = selectCurrentLedgerVersions(transactions);
  // Newer STF transactions retain the position ID even when a complete sale removes the row.
  // Only a complete, balanced unit ledger proves zero terminal units.
  for (const id of new Set(active.map(t => t.appliedHoldingId).filter(Boolean))) {
    if (known.has(id)) continue;
    const rows = active.filter(t => t.appliedHoldingId === id);
    const incoming = rows.filter(t => ["BUY", "SUBSCRIPTION", "SWITCH_IN"].includes(t.action));
    const outgoing = rows.filter(t => ["SELL", "REDEMPTION", "SWITCH_OUT"].includes(t.action));
    const units = (trades: any[]) => trades.reduce((sum, t) => sum + Number(t.quantity), 0);
    if (!incoming.length || !outgoing.length || Math.abs(units(incoming) - units(outgoing)) > 0.000001) continue;
    const first = rows[0];
    if (rows.some(t => t.entityId !== first.entityId || t.currency !== "INR")) continue;
    if (first.entityId && !ownerNames.has(first.entityId)) continue;
    const isins = [...new Set(rows.map(t => t.isin).filter(Boolean))];
    if (isins.length > 1) continue;
    mapped.push({ id, fundName: first.name || "Exited short-term fund", entityId: first.entityId || null,
      entityName: ownerNames.get(first.entityId) || first.entityName || "", units: 0, investedAmount: 0, currentValue: 0,
      purchaseDate: null, sourceIsin: isins[0] || null, schemeCode: null, sourceFolio: null,
      sourceAsOfDate: null, updatedAt: null, historyBlockers: [], removedFromCurrentHoldings: false });
  }
  return buildDatedDebtHistory({ ...input, transactions, funds: mapped, ownerNames,
    verifiedSchemeCodes, assetClass: "SHORT_TERM_FUNDS" });
}