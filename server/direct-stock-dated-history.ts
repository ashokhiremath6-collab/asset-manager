import type { CompleteHistorySecurity } from "./direct-equity-complete-history";
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import type { HistoricalHoldingValue } from "./historical-gains-valuation";
import { isValidIso } from "./gains-statement";
import { datedStockPerformance } from "./direct-stock-dated-performance";

export type DatedStockRow = PeriodInvestmentRow & {
  periodStartDate?: string;
  periodReturnGroupId?: string;
  periodReturnGroupSide?: "SOURCE" | "RECEIVING";
  performance: ReturnType<typeof datedStockPerformance>;
  currentHoldingId: string | null;
  historyEvidenceNote?: string;
  displayHolding?: {
    id: string; companyName: string; entityId: string | null; entityName: string | null;
    sector: string | null; isin: string | null; ticker: string | null;
    portfolioId: string | null; portfolioName: string | null; accountId: string | null; purchaseDate: string | null;
  };
  openingQuantity: number | null; closingQuantity: number | null;
  purchases: number; sales: number; income: number; fees: number;
  marketMovement: number | null; netWorthMovement: number | null;
  quantityStatus: "verified" | "unavailable";
  valuationNotes?: string[];
  events: NonNullable<CompleteHistorySecurity["workingHistory"]>["events"];
};
const units = (e: { action: string; quantity: number }) =>
  ["BUY", "SUBSCRIPTION", "MERGER_IN"].includes(e.action) ? e.quantity :
    ["SELL", "REDEMPTION", "MERGER_OUT"].includes(e.action) ? -e.quantity :
      e.action === "SPLIT" ? e.quantity : 0;
const tolerance = (q: number) => Math.max(1e-6, Math.abs(q) * 1e-5);

/**
 * End-of-day trade-date positions. Both boundaries are actual requested dates;
 * movements are (from, to]. Only the explicitly approved Triveni Power
 * current-price assumption may use a later observation, with disclosure.
 * Anchor effective current shares and reverse subsequent immutable ledger
 * movements. Missing inception purchases do not invalidate a later position.
 */
export async function buildDatedStockHistory(input: {
  from: string; to: string; today: string; securities: CompleteHistorySecurity[];
  value: (security: CompleteHistorySecurity, quantity: number, date: string) => Promise<HistoricalHoldingValue | null>;
}) {
  const investments: DatedStockRow[] = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(6, input.securities.length) }, async () => {
    while (cursor < input.securities.length) {
      const security = input.securities[cursor++];
      const history = security.workingHistory;
      const demerger = history?.demerger;
      const pair = demerger ? input.securities.filter(other =>
        other.workingHistory?.demerger?.eventId === demerger.eventId &&
        other.entityId === security.entityId && other.currency === security.currency &&
        other.workingHistory?.portfolioId === history?.portfolioId) : [];
      const verifiedPair = pair.length === 2 &&
        new Set(pair.map(other => other.workingHistory!.demerger!.side)).size === 2;
      const crossingDemerger = verifiedPair && !!demerger &&
        input.from < demerger.actionDate && input.to >= demerger.actionDate;
      // Saved aggregate purchase summaries are not actual dated share movements.
      const events = (history?.events || []).filter(e =>
        e.date <= input.today && !e.id.startsWith("saved-purchase:"));
      const reasons = [...(history?.issues || [])];
      let anchor = history?.currentPositionQuantity;
      let periodStartDate = input.from;
      const reviewedOpeningDate = security.openingPositionEvidence?.purchaseDate ||
        security.openingPositionEvidence?.asOfDate;
      // A reviewed full exit does not need an invented inception purchase.
      // When its first statement is later than the requested opening, use that
      // actual date for a disclosed shorter period, not a fabricated balance.
      if (anchor == null && input.from < input.to && reviewedOpeningDate &&
        isValidIso(reviewedOpeningDate) && reviewedOpeningDate > input.from && reviewedOpeningDate < input.to &&
        security.quantityReconciliation.status === "MATCHED" &&
        security.quantityReconciliation.currentQuantity === 0 &&
        security.quantityReconciliation.ledgerQuantity === 0 &&
        events.some(e => ["SELL", "REDEMPTION"].includes(e.action)) &&
        !events.some(e => e.date < reviewedOpeningDate)) periodStartDate = reviewedOpeningDate;
      // Compatibility for explicitly constructed working histories. Production
      // always supplies the current-holding anchor, including an explicit null.
      if (anchor === undefined && history && security.quantityReconciliation.currentQuantity > 0) {
        anchor = security.quantityReconciliation.currentQuantity;
      }
      // The exact reviewed opening and its reconciled ledger prove an exit.
      // A missing purchase date is not needed to reconstruct later positions.
      if (anchor == null && security.openingPositionEvidence &&
        !!(security.openingPositionEvidence.purchaseDate || security.openingPositionEvidence.asOfDate) &&
        (security.openingPositionEvidence.purchaseDate || security.openingPositionEvidence.asOfDate)! <= periodStartDate &&
        security.quantityReconciliation.status === "MATCHED" &&
        security.quantityReconciliation.currentQuantity === 0 &&
        security.quantityReconciliation.ledgerQuantity === 0 &&
        events.some(e => ["SELL", "REDEMPTION"].includes(e.action))) anchor = 0;
      const hasCurrentAnchor = anchor != null && Number.isFinite(anchor) && anchor >= 0;
      const quantityActions = new Set(["BUY", "SUBSCRIPTION", "SELL", "REDEMPTION", "MERGER_IN", "MERGER_OUT", "SPLIT"]);
      const laterQuantityEvents = events.filter(e =>
        e.date > input.from && e.date <= input.today && quantityActions.has(e.action));
      // A ledger-only security belongs to this dated universe only when there
      // is a subsequent share movement to reverse, or a blocked history issue
      // that must remain visible. Older trades alone do not establish a
      // current position or a zero balance.
      if (!hasCurrentAnchor && laterQuantityEvents.length === 0 && !(history?.issues.length)) continue;
      if (anchor == null && history && events.length &&
        security.quantityReconciliation.status === "MATCHED" &&
        security.quantityReconciliation.currentQuantity === 0 &&
        security.quantityReconciliation.ledgerQuantity === 0) {
        // No current holding is NOT a zero balance. Only a complete, valid
        // acquisition/exit ledger can independently establish the zero anchor.
        const fullDays = new Map<string, number>();
        let fullBalance = 0, validExit = true;
        for (const e of events) {
          if (!Number.isFinite(e.quantity) || !Number.isFinite(e.amount)) validExit = false;
          if (["BUY", "SUBSCRIPTION", "SELL", "REDEMPTION", "MERGER_IN", "MERGER_OUT"].includes(e.action) && e.quantity <= 0) validExit = false;
          fullDays.set(e.date, (fullDays.get(e.date) || 0) + units(e));
        }
        for (const [, delta] of [...fullDays].sort(([a], [b]) => a.localeCompare(b))) {
          fullBalance += delta;
          if (fullBalance < -tolerance(fullBalance)) validExit = false;
        }
        if (validExit && Math.abs(fullBalance) <= tolerance(fullBalance) &&
          events.some(e => ["BUY", "SUBSCRIPTION", "MERGER_IN"].includes(e.action) && e.quantity > 0)) anchor = 0;
      }
      if (!history || anchor == null || !Number.isFinite(anchor) || anchor < 0) {
        reasons.push("An effective current share position or independently verified full exit is unavailable.");
      }
      const laterEvents = events.filter(e => e.date > periodStartDate);
      // Reverse daily closes, not individual fills with unknown same-day order.
      // Only movements after the earliest requested close affect reconstruction.
      const byDate = new Map<string, number>();
      for (const event of laterEvents) {
        if (!Number.isFinite(event.quantity) || !Number.isFinite(event.amount)) reasons.push("Invalid recorded transaction quantity or amount.");
        if (["BUY", "SUBSCRIPTION", "SELL", "REDEMPTION", "MERGER_IN", "MERGER_OUT"].includes(event.action) && event.quantity <= 0) {
          reasons.push("Invalid recorded share movement.");
        }
        byDate.set(event.date, (byDate.get(event.date) || 0) + units(event));
      }
      let balance = anchor ?? NaN;
      for (const [, delta] of [...byDate].sort(([a], [b]) => b.localeCompare(a))) {
        balance -= delta;
        if (balance < -tolerance(balance)) reasons.push("Reversing later transactions produces negative shares; check the current position or missing interval transactions.");
      }
      const quantityValid = reasons.length === 0;
      const at = (date: string) => anchor! - events.filter(e => e.date > date).reduce((q, e) => q + units(e), 0);
      const openingQuantity = quantityValid ? Math.max(0, at(periodStartDate)) : null;
      const closingQuantity = quantityValid ? Math.max(0, at(input.to)) : null;
      if (input.securities.some(other => other !== security && other.entityId === security.entityId &&
        other.securityKey === security.securityKey && other.workingHistory?.portfolioId === history?.portfolioId &&
        other.currency !== security.currency)) {
        reasons.push("The same recorded position has cash flows in another currency; dated currency normalization is required before measuring its return.");
      }
      const period = events.filter(e => e.date > periodStartDate && e.date <= input.to);
      const sum = (actions: string[]) => period.filter(e => actions.includes(e.action)).reduce((n, e) => n + e.amount, 0);
      const purchases = sum(["BUY", "SUBSCRIPTION"]), sales = sum(["SELL", "REDEMPTION"]);
      const income = sum(["DIVIDEND", "INTEREST", ...(verifiedPair ? ["MERGER_CASH"] : [])]), fees = sum(["FEE"]);
      // Provider close series can be split-adjusted. Do not multiply historical
      // pre-action units by an adjusted price and call that an actual valuation.
      const corporateActionGap = laterEvents.some(e => e.action === "SPLIT" ||
        (e.action.startsWith("MERGER_") && !verifiedPair));
      if (corporateActionGap) reasons.push("Corporate-action quantities are recorded; dated valuation requires verified unadjusted prices and transfer treatment.");
      const valuationNotes: string[] = [];
      async function boundary(quantity: number | null, date: string) {
        // Verified demerger lineage permits a post-action close for lifetime
        // attribution; it does not prove a pre-action price or period transfer.
        if (quantity === null || (corporateActionGap &&
          (!history?.demerger || date < history.demerger.actionDate))) return null;
        if (quantity === 0) return { marketValue: 0, priceDate: date };
        try {
          const v = await input.value(security, quantity, date);
          if (!v || !Number.isFinite(v.marketValue) || v.marketValue <= 0 || !isValidIso(v.priceDate) ||
            v.priceDate > input.today || (v.priceDate > date && v.source !== "approved_current_stock_estimate")) return null;
          if (v.source === "approved_current_stock_estimate") valuationNotes.push(
            `User-approved Triveni Power estimate for ${date}: current price observed on ${v.priceDate} applied to the shares held at the selected date. This is not a historical market quote.`);
          if (v.source === "saved_stock_statement") valuationNotes.push(
            `Saved statement valuation dated ${v.priceDate} carried forward to ${date}; no public historical price was available.`);
          if (events.some(e => (e.action === "SPLIT" || e.action.startsWith("MERGER_")) &&
            e.date > v.priceDate && e.date <= date)) {
            reasons.push("The available historical price predates a recorded corporate action; its price/share basis is not verified.");
            return null;
          }
          return v;
        } catch { return null; }
      }
      const start = await boundary(openingQuantity, periodStartDate);
      const end = input.from === input.to ? start : await boundary(closingQuantity, input.to);
      if (quantityValid && !start && !corporateActionGap) reasons.push(`No usable price could be retrieved on or before ${input.from}, including the extended history lookup.`);
      if (quantityValid && !end && !corporateActionGap) reasons.push(`No usable price could be retrieved on or before ${input.to}, including the extended history lookup.`);
      const valuationEstimated = valuationNotes.length > 0 || periodStartDate !== input.from || !!((start && Date.parse(periodStartDate) - Date.parse(start.priceDate) > 7 * 86400000) ||
        (end && Date.parse(input.to) - Date.parse(end.priceDate) > 7 * 86400000));
      const invested = purchases + fees, withdrawn = sales + income;
      const status = reasons.length ? "unavailable" as const : "ok" as const;
      const flows = period.filter(e => ["BUY", "SUBSCRIPTION", "SELL", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE",
        ...(verifiedPair ? ["MERGER_CASH"] : [])].includes(e.action))
        .map(e => ({ date: e.date, amount: e.amount * (["BUY", "SUBSCRIPTION", "FEE"].includes(e.action) ? -1 : 1) }));
      const gain = status === "ok" ? end!.marketValue - start!.marketValue - invested + withdrawn : null;
      const xirr = status === "ok" && input.from !== input.to ? calculateXIRR([
        { date: new Date(`${periodStartDate}T00:00:00Z`), amount: -start!.marketValue },
        ...flows.map(f => ({ ...f, date: new Date(`${f.date}T00:00:00Z`) })),
        { date: new Date(`${input.to}T00:00:00Z`), amount: end!.marketValue },
      ]) : null;
      const performance = datedStockPerformance({
        demerger: history?.demerger,
        events, to: input.to, quantity: closingQuantity, value: end?.marketValue ?? null,
        priceDate: end?.priceDate ?? null,
        issues: [...(history?.issues || []), ...(history?.performanceIssues || []),
          ...(history?.performanceEvidenceIssues || []).filter(i => !i.date || i.date <= input.to).map(i => i.reason),
          ...reasons.filter(r => /another currency/.test(r))],
      });
      investments.push({
        ...(security.historyEvidenceNote ? { historyEvidenceNote: security.historyEvidenceNote } : {}),
        ...(security.historyEstimated ? { historyEstimated: true } : {}),
        performance,
        currentHoldingId: security.securityKey.startsWith("holding:") ? security.securityKey.slice(8) : null,
        key: `${security.entityId || "unassigned"}|${security.currency}|${security.securityKey}`,
        name: security.name, assetClass: "DIRECT_EQUITY", currency: security.currency,
        entityId: security.entityId, entityName: security.entityName,
        accountId: history?.portfolioId || null, accountName: null, status, reasons: [...new Set(reasons)], valuationEstimated,
        openingQuantity, closingQuantity, quantityStatus: quantityValid ? "verified" : "unavailable",
        valuationNotes,
        startValue: start?.marketValue ?? null, endValue: end?.marketValue ?? null,
        startValuationDate: start?.priceDate ?? null, endValuationDate: end?.priceDate ?? null,
        invested, withdrawn, purchases, sales, income, fees, gain,
        irrPct: crossingDemerger || xirr == null ? null : xirr * 100, flows,
        periodStartDate,
        ...(periodStartDate !== input.from ? {
          historyEvidenceNote: `Estimated selected-period coverage: the earliest approved opening position is ${periodStartDate}, after the requested ${input.from}. This position's XIRR starts on ${periodStartDate}; no earlier shares or purchase cash flow are assumed.`,
        } : {}),
        ...(crossingDemerger ? {
          periodReturnGroupId: `${security.entityId}|${security.currency}|${history!.portfolioId}|${demerger!.eventId}`,
          periodReturnGroupSide: demerger!.side,
          historyEvidenceNote: "Period XIRR across this approved demerger is calculated for both companies together. Individual company returns require a separately supported transfer valuation; no cash purchase is invented.",
        } : {}),
        marketMovement: status === "ok" ? end!.marketValue - start!.marketValue - purchases + sales : null,
        netWorthMovement: status === "ok" ? end!.marketValue - start!.marketValue : null,
        events: period,
      });
    }
  }));
  investments.sort((a, b) => (a.entityName || "").localeCompare(b.entityName || "") || a.name.localeCompare(b.name));
  const totals = [...new Set(investments.map(r => r.currency))].map(currency => {
    const rows = investments.filter(r => r.currency === currency);
    const total = aggregatePeriodRows(rows, "DIRECT_EQUITY", currency, input.from, input.to);
    if (rows.some(r => r.periodStartDate && r.periodStartDate !== input.from)) {
      const cashFlows = rows.filter(r => r.status === "ok").flatMap(r => [
        { date: r.periodStartDate || input.from, amount: -r.startValue! }, ...r.flows,
        { date: input.to, amount: r.endValue! },
      ]);
      const rate = calculateXIRR(cashFlows.map(f => ({
        date: new Date(`${f.date}T00:00:00Z`), amount: f.amount,
      })));
      total.irrPct = rate == null ? null : rate * 100;
      total.statementWindowEstimated = true;
    }
    return total;
  });
  return { from: input.from, to: input.to, dateBasis: "end-of-day-trade-date" as const,
    quantityBasis: "current-position-backtrack" as const, investments, totals,
    complete: investments.length > 0 && investments.every(r => r.status === "ok"),
    warnings: [
      ...(investments.some(r => r.historyEstimated) ? ["Some closed stock history uses user-approved assumed purchase dates and estimated costs. Gains and returns involving that history are estimates, not verified returns; complete dividend/fee coverage is unavailable."] : []),
      ...(investments.some(r => r.valuationEstimated) ? ["Some stock valuations use saved statement marks, earlier available closes or the user-approved Triveni Power current-price assumption. These valuations, movements and returns are estimates; actual price dates and assumptions are shown for each position."] : []),
      "The latest available closing price on or before each selected date is used automatically; earlier saved statement marks are used when public prices are unavailable. Triveni Power alone may use the user-approved current-price estimate, with its actual price date disclosed.",
      "Shares are reconstructed from effective current positions by reversing recorded share movements after each selected day's close. Missing inception purchases are not required; unrecorded interval transactions can affect the reconstructed positions.",
      "Coverage is for retained recorded positions and transactions. Older unrecorded exits cannot be inferred.",
      "Purchases and sales are transfers between investments and cash, not automatically net-worth gains. No bank entries are created.",
      "Market / other movement is the valuation residual; separately recorded income and fees are disclosed rather than hidden in it."],
  };
}