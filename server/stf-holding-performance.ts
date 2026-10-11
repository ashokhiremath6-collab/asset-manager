import { assetDateToIso } from "../shared/asset-date";
import { calculateXIRR } from "../shared/xirr";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { selectLatestActiveManualValuation } from "./manual-asset-ledger";

const normalize = (value: unknown) => String(value || "").trim().toUpperCase();
const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const incoming = new Set(["WITHDRAWAL", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT", "DISTRIBUTION", "INTEREST", "DIVIDEND"]);

/** Current STF values are assumed current today by explicit user approval.
 * Historical marks and transactions remain unchanged; ledger safeguards still apply.
 */
export function attachStfHoldingPerformance(holdings: any[], transactions: any[],
  owners: { id: string; name: string }[], valuations: any[], cashFlows: any[], today: string) {
  return holdings.map(row => {
    if (row.bucket !== "STF") return row;
    const candidates = owners.filter(owner => normalize(owner.name) === normalize(row.entityName));
    const entityId = row.entityId || row.rawRowJson?.entityId || (candidates.length === 1 ? candidates[0].id : null);
    const marks = valuations.filter(mark => mark.assetId === row.id);
    const selected = selectLatestActiveManualValuation(marks);
    const savedDate = assetDateToIso(row.valuation?.asOfDate || row.asOfDate
      || row.rawRowJson?.asOfDate || row.rawRowJson?.statementDate);
    const date = today;
    const portfolioId = `stf:${row.id}`;
    const related = transactions.filter(trade => trade.appliedHoldingId === row.id);
    // Portfolio IDs in legacy STF trades are null. Normalize only the explicitly linked
    // read-time rows, not their source identity or financial records.
    const ledger = related.map(trade => ({ ...trade, portfolioId,
      entityId: trade.entityId || (normalize(trade.entityName) === normalize(row.entityName) ? entityId : null) }));
    const performance = calculateMfHoldingPerformance({
      holding: { ...row, entityId, companyName: row.name, currency: row.currency || "INR", irr: row.irrPct },
      transactions: ledger, portfolioId, allowIdentityMatch: false,
      currentValue: row.currentValue, valuationDate: date, statementDate: savedDate,
      sourceName: row.source || "Short Term Funds register",
    });
    const reasons: string[] = [];
    if ((row.entityName && !entityId) || (entityId && !owners.some(owner => owner.id === entityId)))
      reasons.push("The holding owner has no unique workspace match.");
    if (!savedDate && (selected.malformed || (selected.latest
      && (selected.latest.tenantId !== row.tenantId || (selected.latest.entityId || null) !== (entityId || null)
        || selected.latest.currency !== "INR"
        || Math.fround(Number(selected.latest.amount)) !== Math.fround(Number(row.currentValue))))))
      reasons.push("The dated valuation does not match this holding, owner and displayed value.");
    if (related.some(trade => trade.tenantId !== row.tenantId))
      reasons.push("Linked history belongs to another workspace.");
    if (ledger.some(trade => (trade.entityId || null) !== (entityId || null) || trade.positionLinkBlocked))
      reasons.push("Linked history has a different owner or a blocked position link.");
    if (related.length && !performance.ledgerIds.length)
      reasons.push("Linked trades have no active valid history; the saved purchase summary cannot replace them.");
    if (normalize(row.currency || "INR") !== "INR")
      reasons.push("This INR register contains a different holding currency.");
    if (transactions.some(trade => !trade.appliedHoldingId
      && (trade.entityId || null) === (entityId || null)
      && ((trade.isin && row.isin && trade.isin === row.isin)
        || normalize(trade.name) === normalize(row.name))))
      reasons.push("Related saved trades need an explicit position link before XIRR can be calculated.");
    const manual = cashFlows.filter(flow => flow.assetId === row.id);
    const superseded = new Set(manual.map(flow => flow.supersedesId).filter(Boolean));
    const active = manual.filter(flow => flow.entryKind !== "REVERSAL" && !superseded.has(flow.id));
    if (active.some(flow => flow.tenantId !== row.tenantId || (flow.entityId || null) !== (entityId || null)
      || flow.currency !== "INR" || assetDateToIso(flow.date) !== flow.date || flow.date > today
      || !Number.isFinite(Number(flow.amount)) || Number(flow.amount) < 0
      || (!outgoing.has(flow.type) && !incoming.has(flow.type))
      || ((flow.grossAmount != null || flow.withholdingTax != null)
        && (!incoming.has(flow.type) || flow.grossAmount == null || flow.withholdingTax == null
          || !Number.isFinite(Number(flow.grossAmount)) || !Number.isFinite(Number(flow.withholdingTax))
          || Number(flow.withholdingTax) < 0 || Number(flow.grossAmount) < Number(flow.withholdingTax)
          || Math.abs(Number(flow.grossAmount) - Number(flow.withholdingTax) - Number(flow.amount)) > 0.01))))
      reasons.push("Saved cash-flow ownership, dates, currency or net receipts require review.");
    if (manual.length) {
      const eligible = active.filter(flow => date && flow.date <= date);
      const flows = eligible.map(flow => ({ date: flow.date,
        amount: Number(flow.amount) * (outgoing.has(flow.type) ? -1 : 1) }));
      if (!related.length) {
        if (!eligible.some(flow => ["INVESTMENT", "CONTRIBUTION"].includes(flow.type)))
          reasons.push("No dated investment payment is recorded.");
        performance.aggregateFlows = [...flows, ...(date ? [{ date, amount: row.currentValue }] : [])];
      } else if (performance.calculationStatus === "ok" && performance.aggregateFlows) {
        if (flows.some(flow => performance.aggregateFlows!.slice(0, -1)
          .some(trade => trade.date === flow.date && Math.abs(trade.amount - flow.amount) < 0.01)))
          reasons.push("Overlapping trade and cash-flow evidence requires a reviewed link; it is not counted twice.");
        performance.aggregateFlows = [...performance.aggregateFlows, ...flows];
      }
      if (performance.aggregateFlows && !reasons.length) {
        performance.includedFlowCount = performance.aggregateFlows.length;
        performance.afterValuationFlowCount = (performance.afterValuationFlowCount || 0)
          + active.length - eligible.length;
        const rate = calculateXIRR(performance.aggregateFlows.map(flow => ({
          date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount,
        })));
        performance.calculatedXirr = rate == null ? null : rate * 100;
        performance.calculationStatus = rate == null ? "incomplete" : "ok";
        performance.unavailableReason = rate == null ? "Saved cash flows do not produce a solvable XIRR." : null;
        performance.calculationBasis = "Saved dated STF transactions and net cash flows plus the matching dated ending value.";
      }
    }
    if (reasons.length) {
      performance.calculatedXirr = null;
      performance.aggregateFlows = null;
      performance.calculationStatus = "incomplete";
      performance.unavailableReason = reasons.join(" ");
    }
    performance.calculationBasis += ` User-approved current-value assumption: the displayed value is treated as current as of ${today}; saved source valuation dates are unchanged.`;
    return { ...row, irrPct: performance.calculatedXirr, performance };
  });
}
