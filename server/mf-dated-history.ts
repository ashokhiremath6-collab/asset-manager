import { assetDateToIso } from "@shared/asset-date";
import { isEquityEtfHolding } from "@shared/equity-etf";
import type { MfPortfolioPosition } from "@shared/mf-portfolio-xirr";
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import { selectCurrentLedgerVersions, selectHoldingLedgerRows } from "./holding-xirr-cashflows";
import { historicalHoldingValue, RetryableMfNavError, type HistoricalHoldingValue } from "./historical-gains-valuation";
import { holdingCashFlowIdentityKey, tradeCashFlowIdentityKey } from "./holding-xirr-cashflows";
import { approvedFundUnitDifferenceAllowance } from "./approved-fund-restoration";
import { balancedRepair } from "./approved-balanced-advantage-repair";
import { isReviewedHdfcSwitchPair } from "./approved-hdfc-switch-links";

type Trade = Parameters<typeof selectCurrentLedgerVersions>[0][number] & {
  action?: string | null; tradeDate?: string | null; valueDate?: string | null;
  amount?: number | null; signedCashAmount?: number | null; price?: number | null;
  positionLinkBlocked?: boolean; positionLinkHistorical?: boolean;
  switchPairId?: string | null; switchLinkState?: string | null;
  name?: string | null; isin?: string | null; ticker?: string | null;
};
export type DatedMfRow = PeriodInvestmentRow & {
  currentHoldingId: string | null; folio: string | null;
  openingUnits: number | null; closingUnits: number | null;
  currentUnits: number | null; currentValue: number | null; currentDate: string | null;
  purchases: number; redemptions: number; switchIn: number; switchOut: number;
  distributions: number; fees: number; marketMovement: number | null;
  historyBasis: "ledger" | "saved_entries";
  basisNote: string | null;
  purchaseDate: string | null;
  purchaseValue: number | null;
  avgCost: number | null;
  gainValue: number | null;
  gainPct: number | null;
  costBasisNote: string | null;
  retryable?: boolean;
};

/** Read-only projection. Saved-entry assumptions are explicit and never persisted as trades. */
export async function buildDatedMfHistory(input: {
  from: string; to: string; today: string;
  holdings: any[]; positions: MfPortfolioPosition[]; transactions: Trade[];
  assetClass?: "MUTUAL_FUND" | "EQUITY_ETF" | "DEBT_FUND" | "SHORT_TERM_FUNDS";
  value?: (holding: any, units: number, date: string) => Promise<HistoricalHoldingValue | null>;
}) {
  const active = selectCurrentLedgerVersions(input.transactions);
  const assetClass = input.assetClass || "MUTUAL_FUND";
  const positions = input.positions.filter(p => assetClass === "DEBT_FUND" || assetClass === "SHORT_TERM_FUNDS" ||
    isEquityEtfHolding(p) === (assetClass === "EQUITY_ETF"));
  const claims = new Map<string, number>();
  for (const p of positions) for (const id of new Set(p.ledgerIds)) claims.set(id, (claims.get(id) || 0) + 1);
  const current = new Map(input.holdings.map(h => [h.id, h]));
  const investments: DatedMfRow[] = [];
  const price = input.value || ((h, units, date) => historicalHoldingValue(
    { id: h.portfolioId, name: "Mutual fund", type: "MUTUAL_FUND" }, { ...h, quantity: units }, date,
    { reportRetryableMfErrors: true }));
  // Historical NAV requests are bounded as a report, not multiplied by the number of folios.
  const deadline = Date.now() + 25_000;
  const values = new Map<string, Promise<HistoricalHoldingValue | null>>();
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, positions.length) }, async () => {
    while (cursor < positions.length) {
      const p = positions[cursor++];
      const h = current.get(p.id) || { ...p, quantity: 0 };
      const ids = new Set(p.ledgerIds);
      const owned = active.filter(t => t.id && ids.has(t.id));
      // A saved purchase can stand in for history only when there is no related
      // ledger evidence, including removed/reversed history or rejected links.
      // Never use this convention to paper over a partial or conflicting ledger.
      const identity = holdingCashFlowIdentityKey(h);
      const relatedHistory = input.transactions.some(t =>
        (t.id && ids.has(t.id)) || t.appliedHoldingId === p.id ||
        (t.portfolioId === p.portfolioId && (t.entityId || null) === (p.entityId || null) &&
          (tradeCashFlowIdentityKey(t) === identity ||
            (!!t.name && t.name.trim().toUpperCase() === String(p.companyName || "").trim().toUpperCase()))));
      const purchaseDate = assetDateToIso(h.purchaseDate);
       const savedEntries = !h.datedHistoryReasons?.length && !p.closed && !owned.length && !relatedHistory &&
        !!purchaseDate && purchaseDate <= input.today &&
        typeof h.purchaseValue === "number" && Number.isFinite(h.purchaseValue) && h.purchaseValue > 0 &&
        typeof h.quantity === "number" && Number.isFinite(h.quantity) && h.quantity > 0;
      const retainedSavedOpening = owned.some(t => String(t.id || "").startsWith("retained-debt-opening:"));
      const approvedUnitDifference = approvedFundUnitDifferenceAllowance(h, input.transactions);
      const sourceBasisNote = savedEntries
        ? "Based on current entries: treats the saved current units as acquired on the saved purchase date for the saved purchase value, with no intervening unit movements. This is an assumption, not a verified transaction ledger."
        : retainedSavedOpening
          ? "Based on the retained pre-redemption debt register: restores the saved purchase date, units and purchase value preserved in the correction audit history, then applies the linked redemption."
        : null;
      const basisNote = [sourceBasisNote, approvedUnitDifference != null
        ? "The user-approved 0.971-unit terminal difference is non-blocking for this Digital India position only. The saved 40,400-unit holding and all recorded transactions remain unchanged; historical units follow the recorded history."
        : null].filter(Boolean).join(" ") || null;
       const reasons: string[] = [...(h.datedHistoryReasons || [])];
      if (!owned.length && !savedEntries) reasons.push(relatedHistory
        ? "Existing transaction history needs a valid position link or review; saved entries have not replaced it."
        : "A valid saved purchase date, purchase value and current units, or dated transaction history, are required.");
      if (owned.some(t => t.id && (claims.get(t.id) || 0) > 1))
        reasons.push("The same transaction is claimed by multiple folios; its position link needs review.");
      if (owned.some(t => t.positionLinkBlocked && !t.positionLinkHistorical))
        reasons.push("A transaction has an unresolved position link.");
      if (owned.some(t => t.currency !== p.currency))
        reasons.push("Transactions and the position use different currencies; dated currency normalization is required.");
      const switchReasons: string[] = [];
      for (const t of owned.filter(t => t.action === "SWITCH_IN" || t.action === "SWITCH_OUT")) {
        const pair = t.switchPairId ? active.filter(other => other.switchPairId === t.switchPairId) : [];
        if (isReviewedHdfcSwitchPair(pair)) continue;
        if (t.switchLinkState !== "LINKED" || pair.length !== 2 ||
          !pair.some(other => other.action === "SWITCH_IN") || !pair.some(other => other.action === "SWITCH_OUT") ||
          pair.some(other => other.entityId !== t.entityId || other.currency !== t.currency || other.tradeDate !== t.tradeDate) ||
          !pair.every(other => other.amount != null && Number.isFinite(other.amount) && other.amount > 0) ||
          Math.abs(Number(pair[0]?.amount) - Number(pair[1]?.amount)) > 0.01)
          switchReasons.push("A switch is missing its matching, value-conserving leg. Review the linked switch before measuring movement.");
      }
      const supported = ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SWITCH_IN", "SWITCH_OUT", "DIVIDEND", "INTEREST", "FEE"];
      if (owned.some(t => !supported.includes(t.action || "")))
        reasons.push("A corporate action or unsupported event requires verified unit and NAV treatment.");
      if (owned.some(t => t.legKind === "CASH")) reasons.push("Separate settlement legs require reconciliation before this dated fund report.");
      const normalized = owned.map(t => ({ ...t, appliedHoldingId: p.id,
        action: t.action === "SWITCH_IN" ? "BUY" : t.action === "SWITCH_OUT" ? "SELL" : t.action }));
      const selected = selectHoldingLedgerRows({ holding: { ...h, id: p.id, currency: p.currency },
        portfolioId: p.portfolioId, transactions: normalized, allowIdentityMatch: false }).rows;
      const byId = new Map(owned.map(t => [t.id, t]));
      const events = selected.map(t => {
        const original = byId.get(t.id)!;
        const action = original.action || "";
        const date = assetDateToIso(t.tradeDate);
        const units = Number(t.quantity);
        const amount = t.signedCashAmount != null ? Math.abs(t.signedCashAmount)
          : t.amount != null ? Math.abs(t.amount) : units * Number(t.price);
        return { action, date, units, amount, currency: t.currency };
      });
      if (savedEntries) events.push({ action: "BUY", date: purchaseDate!, units: h.quantity,
        amount: h.purchaseValue, currency: p.currency });
      if (events.some(e => !e.date || e.date > input.today || !Number.isFinite(e.units) || e.units < 0 ||
        !Number.isFinite(e.amount) || e.amount <= 0 || e.currency !== p.currency))
        reasons.push("A recorded transaction has an invalid date, units, amount or currency.");
      if (events.some(e => ["DIVIDEND", "INTEREST", "FEE"].includes(e.action) && e.units !== 0))
        reasons.push("Income or fee entries carry units. Reinvestments need separately recorded distribution and purchase legs.");
      const incoming = ["BUY", "SUBSCRIPTION", "SWITCH_IN"];
      const outgoing = ["SELL", "REDEMPTION", "SWITCH_OUT"];
      const delta = (e: typeof events[number]) => incoming.includes(e.action) ? e.units : outgoing.includes(e.action) ? -e.units : 0;
      const normalTolerance = Math.max(0.000001, Math.abs(Number(h.quantity)) * 0.00001);
      const daily = new Map<string, number>();
      for (const e of events) if (e.date) daily.set(e.date, (daily.get(e.date) || 0) + delta(e));
      let balance = 0;
      for (const [date, units] of [...daily].sort(([a], [b]) => a.localeCompare(b))) {
        balance += units;
        const terminalRoundoffTolerance = h.roundoff?.terminalDate === date ? 0.1 : normalTolerance;
        if (balance < -terminalRoundoffTolerance) reasons.push("Redemptions exceed acquired units; opening evidence is missing.");
      }
      const terminalUnitsTolerance = h.roundoff ? 0.1 : Math.max(normalTolerance, approvedUnitDifference ?? 0);
      if (!Number.isFinite(Number(h.quantity)) || Math.abs(balance - Number(h.quantity)) > terminalUnitsTolerance)
        reasons.push("Recorded unit movements do not reconcile to the current position.");
      const at = (date: string) => {
        const units = events.filter(e => e.date && e.date <= date).reduce((n, e) => n + delta(e), 0);
        return h.roundoff && date >= h.roundoff.terminalDate && Math.abs(units) <= 0.1
          ? 0 : Math.max(0, units);
      };
      const valid = reasons.length === 0;
      const openingUnits = valid ? at(input.from) : null, closingUnits = valid ? at(input.to) : null;
      const acquisitions = events.filter(e => e.date && e.date <= input.to && incoming.includes(e.action));
      // Dates are retained source metadata, not proof that a partial ledger is complete.
      const sourcePurchaseDate = purchaseDate && purchaseDate <= input.to ? purchaseDate : null;
      const datedPurchaseDate = acquisitions.length
        ? acquisitions.map(e => e.date!).sort()[0] : sourcePurchaseDate;
      let purchaseValue: number | null = null;
      let costBasisNote: string | null = null;
      if (valid && closingUnits != null) {
        const disposals = events.filter(e => e.date && e.date <= input.to && outgoing.includes(e.action));
        if (closingUnits === 0) purchaseValue = 0;
        else if (!disposals.length) purchaseValue = acquisitions.reduce((total, e) => total + e.amount, 0);
        else {
          // A single acquisition (or identical unit costs) establishes remaining
          // cost without inventing a FIFO/average-cost policy for mixed lots.
          const unitCosts = acquisitions.filter(e => e.units > 0).map(e => e.amount / e.units);
          if (unitCosts.length && unitCosts.every(cost => Math.abs(cost - unitCosts[0]) < 1e-8))
            purchaseValue = closingUnits * unitCosts[0];
          else costBasisNote = "Historical remaining cost is unavailable: redemptions span different purchase costs and no reviewed lot-cost allocation is saved.";
        }
      } else costBasisNote = "Historical cost is unavailable until the dated unit history is reconciled; today's saved cost has not been substituted.";
       // This audited repair restored a retained original cost, not an inferred
       // FIFO/average allocation. It supports dates after all reviewed movements
       // only while the restored position and cost remain unchanged.
       if (valid && closingUnits != null &&
           h.id === balancedRepair.holdingId && h.portfolioId === balancedRepair.portfolioId &&
           h.entityId === balancedRepair.entityId &&
           h.rawRowJson?.approvedBalancedAdvantageRepair?.repairId === balancedRepair.id &&
           Math.abs(Number(h.quantity) - balancedRepair.quantity) < 0.02 &&
           Math.abs(Number(h.purchaseValue) - balancedRepair.purchaseValue) < 0.01 &&
           Math.abs(closingUnits - balancedRepair.quantity) < 0.02 &&
           events.every(e => e.date && e.date <= input.to)) {
         purchaseValue = balancedRepair.purchaseValue;
         costBasisNote = "Remaining cost is the original saved purchase basis restored by the approved full-history repair. All recorded movements precede the selected date; no lot allocation has been inferred.";
       }
       const avgCost = purchaseValue != null && closingUnits != null && closingUnits > 0
        ? purchaseValue / closingUnits : null;
      const retryDates = new Set<string>();
      async function boundary(units: number | null, date: string) {
        if (units == null) return null;
        if (units === 0) return { marketValue: 0, priceDate: date };
        if (date === input.today && !p.closed) {
          const date = h.valuation?.asOfDate || h.performance?.valuation?.asOfDate || p.valuationDate;
          return typeof h.currentValue === "number" && Number.isFinite(h.currentValue) && h.currentValue > 0 &&
            date && assetDateToIso(date) === date && date <= input.today
            ? { marketValue: h.currentValue, priceDate: date } : null;
        }
        const key = JSON.stringify([h.isin || h.id, h.schemeCode || null, p.currency, date]);
        if (!values.has(key)) {
          values.set(key, (async () => {
            const remaining = deadline - Date.now();
            if (remaining <= 0) throw new RetryableMfNavError();
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
              return await Promise.race([price(h, 1, date),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new RetryableMfNavError()), remaining); })]);
            } finally { if (timer) clearTimeout(timer); }
          })());
        }
        let v: HistoricalHoldingValue | null | undefined;
        try {
          v = await values.get(key);
        } catch {
          retryDates.add(date);
          return null;
        }
        return v && v.priceDate <= date && assetDateToIso(v.priceDate) &&
          Date.parse(date) - Date.parse(v.priceDate) <= 7 * 86400000 && Number.isFinite(v.marketValue) && v.marketValue > 0
          ? { marketValue: v.marketValue * units, priceDate: v.priceDate } : null;
      }
      const start = await boundary(openingUnits, input.from);
      const end = input.from === input.to ? start : await boundary(closingUnits, input.to);
      for (const date of new Set([...(valid && !start ? [input.from] : []), ...(valid && !end ? [input.to] : [])])) {
        reasons.push(retryDates.has(date)
          ? `NAV lookup for ${date} temporarily failed or exceeded the report time limit. Retry pending NAV lookups; this is not a confirmed historical pricing gap.`
          : `Verified NAV unavailable on or within seven days before ${date}.`);
      }
      const period = events.filter(e => e.date && e.date > input.from && e.date <= input.to);
      const sum = (actions: string[]) => period.filter(e => actions.includes(e.action)).reduce((n, e) => n + e.amount, 0);
      const purchases = sum(["BUY", "SUBSCRIPTION"]), redemptions = sum(["SELL", "REDEMPTION"]);
      const switchIn = sum(["SWITCH_IN"]), switchOut = sum(["SWITCH_OUT"]);
      const distributions = sum(["DIVIDEND", "INTEREST"]), fees = sum(["FEE"]);
      const invested = purchases + switchIn + fees, withdrawn = redemptions + switchOut + distributions;
       // Missing counter-fund links block performance, not otherwise reconciled
       // destination units, supported cost or an independently verified NAV.
       reasons.push(...switchReasons);
       const status = reasons.length ? "unavailable" as const : "ok" as const;
      const flows = period.map(e => ({ date: e.date!, amount: e.amount * (incoming.includes(e.action) || e.action === "FEE" ? -1 : 1) }));
      const gain = status === "ok" ? end!.marketValue - start!.marketValue - invested + withdrawn : null;
      const rate = status === "ok" && input.from !== input.to ? calculateXIRR([
        { date: new Date(input.from), amount: -start!.marketValue },
        ...flows.map(f => ({ ...f, date: new Date(f.date) })),
        { date: new Date(input.to), amount: end!.marketValue },
      ]) : null;
      const gainValue = purchaseValue != null && end ? end.marketValue - purchaseValue : null;
      const gainPct = gainValue != null && purchaseValue != null && purchaseValue > 0
        ? gainValue / purchaseValue * 100 : null;
      investments.push({ key: p.id, retryable: retryDates.size > 0, currentHoldingId: p.closed ? null : p.id, name: p.companyName,
        assetClass, currency: p.currency, entityId: p.entityId || null, entityName: p.entityName,
        accountId: p.portfolioId, accountName: null, folio: h.accountId || null, status, reasons: [...new Set(reasons)],
        openingUnits, closingUnits, currentUnits: p.closed ? 0 : h.quantity ?? null,
        currentValue: p.closed ? 0 : h.currentValue ?? null, currentDate: p.valuationDate,
        startValue: start?.marketValue ?? null, endValue: end?.marketValue ?? null,
        // Performance-only gaps (e.g. a missing switch counter-leg) do not
        // invalidate independently reconciled quantities and dated NAV marks.
        boundaryValuesIndependent: valid && !!start && !!end,
        startValueIndependent: valid && !!start,
        endValueIndependent: valid && !!end,
        startValuationDate: start?.priceDate ?? null, endValuationDate: end?.priceDate ?? null,
        purchases, redemptions, switchIn, switchOut, distributions, fees, invested, withdrawn, gain,
        historyBasis: savedEntries || retainedSavedOpening ? "saved_entries" : "ledger", basisNote,
        purchaseDate: datedPurchaseDate, purchaseValue, avgCost, gainValue, gainPct, costBasisNote,
        marketMovement: status === "ok" ? end!.marketValue - start!.marketValue - purchases - switchIn + redemptions + switchOut : null,
        irrPct: rate == null ? null : rate * 100, flows });
    }
  }));
  investments.sort((a, b) => (a.entityName || "").localeCompare(b.entityName || "") || a.name.localeCompare(b.name));
  return { from: input.from, to: input.to, investments,
    totals: [...new Set(investments.map(r => r.currency))].map(c => aggregatePeriodRows(investments.filter(r => r.currency === c), assetClass, c, input.from, input.to)) };
}