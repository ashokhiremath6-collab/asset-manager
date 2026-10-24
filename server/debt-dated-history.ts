import { assetDateToIso } from "@shared/asset-date";
import type { MfPortfolioPosition } from "@shared/mf-portfolio-xirr";
import { buildDatedMfHistory } from "./mf-dated-history";
import { selectLatestActiveManualValuation } from "./manual-asset-ledger";
import { priceDebtFundRows } from "./debt-live-valuation";
import type { MfLiveNavOverlay } from "./mfLiveNav";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

type Input = {
  from: string; to: string; today: string; funds: any[]; transactions: any[];
  cashFlows: any[]; valuations: any[]; ownerNames: Map<string, string>;
  corrections?: any[];
  navOverlay?: MfLiveNavOverlay;
  verifiedSchemeCodes?: Map<string, string>;
  assetClass?: "DEBT_FUND" | "SHORT_TERM_FUNDS";
  value?: Parameters<typeof buildDatedMfHistory>[0]["value"];
};

export function retainedOpeningTransaction(fund: any, own: any[], corrections: any[]) {
  if (fund.units !== 0 || fund.currentValue !== 0 || fund.investedAmount !== 0) return null;
  const incoming = own.filter(t => ["BUY", "SUBSCRIPTION", "SWITCH_IN"].includes(t.action));
  const outgoing = own.filter(t => ["SELL", "REDEMPTION", "SWITCH_OUT"].includes(t.action));
  if (incoming.length || !outgoing.length) return null;
  const soldUnits = outgoing.reduce((sum, t) => sum + Number(t.quantity), 0);
  if (!Number.isFinite(soldUnits) || soldUnits <= 0) return null;
  const candidates = corrections
    .filter(c => c.holdingId === fund.id && c.holdingFamily === "debt_fund")
    .sort((a, b) => Number(b.version || 0) - Number(a.version || 0));
  for (const correction of candidates) {
    const before = correction.beforeValues;
    if (!before || typeof before !== "object") continue;
    const units = Number(before.units), amount = Number(before.investedAmount);
    const purchaseDate = assetDateToIso(before.purchaseDate);
    const rawEvidenceDate = before.sourceAsOfDate || before.updatedAt;
    const evidenceDate = /^\d{4}-\d{2}-\d{2}T/.test(String(rawEvidenceDate || ""))
      ? String(rawEvidenceDate).slice(0, 10)
      : assetDateToIso(rawEvidenceDate);
    const firstSale = outgoing.map(t => assetDateToIso(t.tradeDate)).filter(Boolean).sort()[0];
    const tolerance = Math.max(0.02, Math.abs(units) * 1e-7);
    if (!purchaseDate || !firstSale || purchaseDate > firstSale || !evidenceDate || evidenceDate > firstSale ||
      !Number.isFinite(units) || units <= 0 || !Number.isFinite(amount) || amount <= 0 ||
      Math.abs(units - soldUnits) > tolerance ||
      (before.entityId || null) !== (fund.entityId || null)) continue;
    return {
      id: `retained-debt-opening:${fund.id}`, action: "BUY", quantity: units, amount,
      tradeDate: purchaseDate, appliedHoldingId: fund.id, entityId: fund.entityId || null,
      portfolioId: `debt:${fund.id}`, name: fund.fundName, currency: "INR",
    };
  }
  return null;
}

/** Native debt register adapter. Names block unsafe assumptions, but never establish pricing or ledger identity. */
export async function buildDatedDebtHistory(input: Input) {
  const holdings: any[] = [];
  const positions: MfPortfolioPosition[] = [];
  const transactions: any[] = [];
  const claimed = new Set<string>();
  for (const fund of input.funds) {
    const own = input.transactions.filter(t => t.appliedHoldingId === fund.id);
    const retainedOpening = retainedOpeningTransaction(fund, own, input.corrections || []);
    if (retainedOpening) own.push(retainedOpening);
    const relatedIdentity = (t: any) =>
      (fund.sourceIsin && t.isin === fund.sourceIsin) ||
      String(t.name || "").trim().toUpperCase() === String(fund.fundName).trim().toUpperCase();
    const unlinked = input.transactions.filter(t => !t.appliedHoldingId &&
      (t.entityId || null) === (fund.entityId || null) &&
      relatedIdentity(t));
    const flows = input.cashFlows.filter(f => f.assetId === fund.id);
    const valuations = input.valuations.filter(v => v.assetId === fund.id);
    const selected = selectLatestActiveManualValuation(valuations);
    const reasons: string[] = [...(fund.historyBlockers || [])];
    if (flows.length) reasons.push("Recorded debt cash flows lack verified unit movements. Reconcile them before reconstructing dated positions; saved entries have not replaced this history.");
    if (unlinked.length) reasons.push("Related debt transactions have no verified position link. Review their identity and opening units; saved entries have not replaced this history.");
    if (own.some(t => (t.entityId || null) !== (fund.entityId || null)))
      reasons.push("A linked transaction has a different owner.");
    if (selected.malformed) reasons.push("A dated manual valuation is invalid and needs correction.");
    if (selected.latest && (selected.latest.currency !== "INR" ||
      (selected.latest.entityId || null) !== (fund.entityId || null)))
      reasons.push("The manual valuation owner or currency does not match this debt fund.");
    if (selected.latest && Number(selected.latest.amount) !== fund.currentValue)
      reasons.push("The manual valuation differs from the current debt register value. Reconcile them before comparing dated holdings.");
    const priced = input.navOverlay
      ? priceDebtFundRows([{ ...fund,
          valuation: { asOfDate: selected.latest?.valuationDate || fund.sourceAsOfDate },
        }], input.navOverlay)[0]
      : fund;
    const portfolioId = `debt:${fund.id}`;
    const rawCode = String(fund.schemeCode || "").trim();
    const holding = {
      id: fund.id, portfolioId, companyName: fund.fundName,
      entityId: fund.entityId || null, entityName: input.ownerNames.get(fund.entityId) || fund.entityName || "",
      currency: "INR", quantity: fund.units, purchaseValue: fund.investedAmount,
      purchaseDate: fund.purchaseDate, currentValue: priced.currentValue,
      isin: fund.sourceIsin || (/^[A-Z]{2}[A-Z0-9]{10}$/.test(rawCode) ? rawCode : null),
      // A statement ISIN outranks a research code which may identify another
      // plan. If the cached matcher has no hit, let exact-ISIN resolution run.
      schemeCode: input.verifiedSchemeCodes?.get(fund.id) || priced.verifiedSchemeCode
        || (!fund.sourceIsin && /^\d+$/.test(rawCode) ? rawCode : null),
      accountId: fund.sourceFolio || null,
      valuation: { asOfDate: priced.navAsOfDate || selected.latest?.valuationDate ||
        assetDateToIso(fund.sourceAsOfDate || (fund.updatedAt instanceof Date ? fund.updatedAt.toISOString() : fund.updatedAt)) },
      datedHistoryReasons: reasons,
    };
    holdings.push(holding);
    positions.push({ ...holding, valuationDate: holding.valuation.asOfDate,
      ledgerIds: own.map(t => t.id), flows: null, reason: reasons[0] || null,
      closed: fund.units === 0 && fund.currentValue === 0 && fund.investedAmount === 0 });
    for (const t of own) {
      claimed.add(t.id);
      transactions.push({ ...t, portfolioId });
    }
  }
  // A deleted/exited source must remain visible; a sale alone cannot establish its opening units.
  const orphanGroups = new Map<string, any[]>();
  for (const t of selectCurrentLedgerVersions(input.transactions).filter(t => !claimed.has(t.id))) {
    const key = t.appliedHoldingId || `${t.entityId || ""}:${t.isin || t.name || t.id}`;
    orphanGroups.set(key, [...(orphanGroups.get(key) || []), t]);
  }
  for (const [key, trades] of orphanGroups) {
    // Already disclosed against a current ambiguous position; don't duplicate the exclusion.
    if (!trades[0].appliedHoldingId && input.funds.some(f => (f.entityId || null) === (trades[0].entityId || null) &&
      ((f.sourceIsin && f.sourceIsin === trades[0].isin) ||
        String(f.fundName).trim().toUpperCase() === String(trades[0].name || "").trim().toUpperCase()))) continue;
    const t = trades[0], id = `unlinked-debt:${key}`, portfolioId = `debt:${id}`;
    const h = { id, portfolioId, companyName: t.name || "Debt transaction requiring review",
      entityId: t.entityId || null, entityName: input.ownerNames.get(t.entityId) || t.entityName || "",
      currency: t.currency || "INR", quantity: NaN, currentValue: null,
      datedHistoryReasons: ["Debt transaction history has no current position record. Opening and closing holdings need evidence; no zero balance or acquisition has been assumed."] };
    holdings.push(h);
    positions.push({ ...h, ledgerIds: trades.map(t => t.id), valuationDate: null,
      flows: null, reason: h.datedHistoryReasons[0] });
    transactions.push(...trades.map(t => ({ ...t, portfolioId })));
  }
  const knownIds = new Set(input.funds.map(f => f.id));
  for (const flow of input.cashFlows) {
    if (knownIds.has(flow.assetId) || orphanGroups.has(flow.assetId)) continue;
    knownIds.add(flow.assetId);
    const id = `unlinked-debt-flow:${flow.assetId}`;
    const holding = { id, portfolioId: `debt:${id}`, companyName: "Debt cash-flow history requiring review",
      entityId: flow.entityId || null, entityName: input.ownerNames.get(flow.entityId) || "",
      currency: flow.currency || "INR", quantity: NaN, currentValue: null,
      datedHistoryReasons: ["Recorded debt cash flows have no current position record or verified unit history. Historical values have not been guessed."] };
    holdings.push(holding);
    positions.push({ ...holding, valuationDate: null, ledgerIds: [], flows: null, reason: holding.datedHistoryReasons[0] });
  }
  const result = await buildDatedMfHistory({ from: input.from, to: input.to, today: input.today,
    assetClass: input.assetClass || "DEBT_FUND", holdings, positions, transactions, value: input.value });
  for (const row of result.investments) if (row.key.startsWith("unlinked-debt")) {
    row.currentHoldingId = null; row.currentUnits = null; row.currentValue = null;
  }
  if (input.assetClass === "SHORT_TERM_FUNDS") for (const row of result.investments) {
    row.reasons = row.reasons.map(reason => reason.replace(/\bdebt\b/gi, "short-term fund"));
    if (input.funds.some(f => f.id === row.key && f.removedFromCurrentHoldings)) {
      row.currentHoldingId = null; row.currentUnits = null; row.currentValue = null;
    }
  }
  return result;
}