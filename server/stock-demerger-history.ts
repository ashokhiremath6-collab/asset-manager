import { calculateXIRR } from "@shared/xirr";
import { stockCurrentCycle } from "./stock-current-cycle";
import { isImmaterialInrDifference } from "@shared/financial-materiality";
import type { DirectEquityLedgerRow, CompleteHistorySecurity, CompleteHistoryFlow } from "./direct-equity-complete-history";
import { reviewedDemergerCostBasis, type DemergerCostBasis } from "./reviewed-demerger-cost-basis";

type Lot = { id: string; date: string; quantity: number; cost: number };
export type DemergerReturnEvidence = {
  side: "SOURCE" | "RECEIVING"; eventId: string; actionDate: string; eligibilityDate: string;
  allocationPercent: number; receivedQuantity: number; carriedCost: number;
  fractionalCash: number; fractionalCost: number; cashDate: string | null;
  sourceRows: DirectEquityLedgerRow[]; receivingRows: DirectEquityLedgerRow[];
  costBasis?: DemergerCostBasis;
};
const movements = ["BUY", "SUBSCRIPTION", "SELL", "REDEMPTION"];
export const closeStockNumber = (a: number, b: number) =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 2e-7);
const cash = (r: DirectEquityLedgerRow) => Math.abs(Number(r.signedCashAmount ?? r.amount));
const reject = (reason: string): never => { throw new Error(reason); };

/** Average cost remains the default; reviewed FIFO uses surviving dated lots. */
export function replayDemergerHistory(rows: DirectEquityLedgerRow[], date: string,
  allocationPercent = 0, receipt?: { date: string; quantity: number; cost: number },
  costBasis: DemergerCostBasis = "AVERAGE") {
  const ordered = rows.filter(r => !r.reversalOfTransactionId && (!r.positionLinkBlocked || r.positionLinkHistorical) &&
    r.reconciliationStatus !== "MATCHED_EXISTING").sort((a, b) =>
    String(a.tradeDate).localeCompare(String(b.tradeDate)) || a.id.localeCompare(b.id));
  if (ordered.some(r => r.positionLinkSourceMissing || r.reconciliationLockExcluded))
    reject("Unresolved history association prevents a verified demerger.");
  if (ordered.some(r => ["SPLIT", "MERGER_IN", "MERGER_OUT"].includes(r.action)))
    reject("Earlier corporate actions require complete predecessor reconciliation before another demerger.");
  const lots: Lot[] = [];
  let realized = 0;
  const total = () => ({ quantity: lots.reduce((n, l) => n + l.quantity, 0), cost: lots.reduce((n, l) => n + l.cost, 0) });
  let eligible: ReturnType<typeof total> | null = null, allocatedLots: Lot[] = [];
  const apply = () => {
    eligible = total();
    allocatedLots = lots.map(l => ({ ...l, cost: l.cost * allocationPercent / 100 }));
    lots.forEach(l => { l.cost *= 1 - allocationPercent / 100; });
  };
  // Date-only records cannot establish buy/sell execution order on one day.
  const days = new Map<string, Set<string>>();
  for (const r of ordered.filter(r => movements.includes(r.action))) {
    const key = r.tradeDate || "";
    const sides = days.get(key) || new Set<string>();
    sides.add(["BUY", "SUBSCRIPTION"].includes(r.action) ? "BUY" : "SELL"); days.set(key, sides);
  }
  if ([...days.values()].some(s => s.size > 1))
    reject("Same-day purchases and sales need verified execution order before reconstructing acquisition cost.");
  if (costBasis === "FIFO") {
    const purchasePrices = new Map<string, number>();
    for (const row of ordered.filter(r => ["BUY", "SUBSCRIPTION"].includes(r.action))) {
      const price = cash(row) / Number(row.quantity);
      const previous = purchasePrices.get(row.tradeDate!);
      if (previous != null && Math.abs(previous - price) > 1e-8)
        reject("Same-day purchase lots need verified execution order for FIFO cost.");
      purchasePrices.set(row.tradeDate!, price);
      if (receipt && row.tradeDate === receipt.date &&
        Math.abs(price - receipt.cost / receipt.quantity) > 1e-8)
        reject("Same-day allotment and purchase lots need verified execution order for FIFO cost.");
    }
  }
  const receiptRow: DirectEquityLedgerRow | null = receipt ? {
    id: "demerger-receipt", action: "DEMERGER_RECEIPT", tradeDate: receipt.date,
    quantity: receipt.quantity, amount: receipt.cost,
  } : null;
  const sequence = [...ordered, ...(receiptRow ? [receiptRow] : [])].sort((a, b) =>
    String(a.tradeDate).localeCompare(String(b.tradeDate)) ||
    (a.action === "DEMERGER_RECEIPT" ? -1 : b.action === "DEMERGER_RECEIPT" ? 1 : a.id.localeCompare(b.id)));
  for (const r of sequence) {
    if (!r.tradeDate || !/^\d{4}-\d{2}-\d{2}$/.test(r.tradeDate)) reject("Missing transaction date prevents reconstruction.");
    if (!eligible && r.tradeDate! > date) apply();
    if (r.action === "DEMERGER_RECEIPT") {
      lots.push({ id: r.id, date: r.tradeDate!, quantity: Number(r.quantity), cost: Number(r.amount) }); continue;
    }
    if (!movements.includes(r.action)) {
      if (!["DIVIDEND", "INTEREST", "FEE", "MERGER_CASH"].includes(r.action))
        reject("Unsupported transaction prevents a verified demerger.");
      if (!Number.isFinite(cash(r)) || cash(r) <= 0) reject("Missing actual cash amount prevents verified performance.");
      continue;
    }
    const q = Number(r.quantity), amount = cash(r);
    if (!(q > 0) || !(amount > 0) || !Number.isFinite(q + amount))
      reject("Missing transaction quantity or actual settlement prevents reconstruction.");
    if (["BUY", "SUBSCRIPTION"].includes(r.action)) lots.push({ id: r.id, date: r.tradeDate!, quantity: q, cost: amount });
    else {
      const before = total();
      if (q > before.quantity + 1e-6 || before.quantity <= 0) reject("Sales exceed evidenced purchases; complete acquisition history is required.");
      if (costBasis === "FIFO") {
        let remaining = q, basis = 0;
        for (const lot of lots) {
          if (remaining <= 0 || lot.quantity <= 0) continue;
          const used = Math.min(remaining, lot.quantity);
          const soldCost = lot.cost * used / lot.quantity;
          basis += soldCost; remaining -= used;
          lot.quantity -= used; lot.cost -= soldCost;
        }
        if (remaining > 1e-6) reject("FIFO sales exceed evidenced purchase lots.");
        realized += amount - basis;
      } else {
        const fraction = Math.min(1, q / before.quantity);
        realized += amount - before.cost * fraction;
        lots.forEach(l => { l.quantity *= 1 - fraction; l.cost *= 1 - fraction; });
      }
    }
  }
  if (!eligible) apply();
  return { eligible: eligible!, current: total(), allocatedLots,
    purchaseDate: allocatedLots.filter(l => l.quantity > 1e-6).map(l => l.date).sort()[0] || null,
    realized, latestTradeDate: ordered.map(r => r.tradeDate!).sort().at(-1) || date };
}

/** Dated lifetime attribution after allotment; pre-action period bridges stay conservative. */
export function datedDemergerProjection(e: DemergerReturnEvidence, to: string) {
  if (to < e.actionDate) reject("Demerger return attribution is unavailable before the allotment date.");
  const sourceRows = e.sourceRows.filter(r => r.tradeDate! <= to);
  const receivingRows = e.receivingRows.filter(r => r.tradeDate! <= to);
  const original = replayDemergerHistory(sourceRows, e.eligibilityDate, e.allocationPercent, undefined, e.costBasis);
  const child = replayDemergerHistory(receivingRows, e.actionDate, 0,
    { date: e.actionDate, quantity: e.receivedQuantity, cost: e.carriedCost }, e.costBasis);
  const ownRows = e.side === "SOURCE" ? sourceRows : receivingRows;
  const flows: CompleteHistoryFlow[] = ownRows.map(r => ({
    date: r.tradeDate!, amount: cash(r) * (["BUY", "SUBSCRIPTION", "FEE"].includes(r.action) ? -1 : 1),
    sourceTransactionIds: [r.id],
  }));
  for (const lot of original.allocatedLots.filter(l => l.cost > 0)) {
    flows.push({ date: lot.date, amount: lot.cost * (e.side === "SOURCE" ? 1 : -1),
      sourceTransactionIds: [`attributed:${e.eventId}:${lot.id}`] });
  }
  const fractional = e.side === "RECEIVING" && e.fractionalCash > 0 && e.cashDate && e.cashDate <= to;
  if (fractional) flows.push({ date: e.cashDate!, amount: e.fractionalCash, sourceTransactionIds: [`fractional:${e.eventId}`] });
  const replay = e.side === "SOURCE" ? original : child;
  return { ...replay.current, realized: replay.realized + (fractional ? e.fractionalCash - e.fractionalCost : 0),
    income: ownRows.filter(r => ["DIVIDEND", "INTEREST"].includes(r.action)).reduce((n, r) => n + cash(r), 0),
    fees: ownRows.filter(r => r.action === "FEE").reduce((n, r) => n + cash(r), 0),
    flows, ownRows, cycleEvents: e.side === "SOURCE" ? ownRows : [...ownRows,
      { action: "BUY", quantity: e.receivedQuantity, tradeDate: e.actionDate }],
    purchaseDate: [...ownRows.filter(r => ["BUY", "SUBSCRIPTION"].includes(r.action)).map(r => r.tradeDate!),
      ...(e.side === "RECEIVING" ? original.allocatedLots.filter(l => l.quantity > 0).map(l => l.date) : [])].sort()[0] || null };
}

/** Pure return projection: no new purchase transactions or persisted return values. */
export function attributeDemergerReturns(securities: CompleteHistorySecurity[], rows: DirectEquityLedgerRow[]) {
  const groups = new Map<string, DirectEquityLedgerRow[]>();
  for (const r of rows) if (r.linkedEventId && r.evidenceJson?.merger?.actionType === "DEMERGER") {
    groups.set(r.linkedEventId, [...(groups.get(r.linkedEventId) || []), r]);
  }
  const participation = new Map<string, number>();
  for (const legs of groups.values()) for (const id of new Set(legs.map(l => l.appliedHoldingId).filter(Boolean))) {
    participation.set(id!, (participation.get(id!) || 0) + 1);
  }
  for (const [eventId, legs] of groups) {
    const out = legs.find(l => l.action === "MERGER_OUT");
    const retained = legs.find(l => l.action === "MERGER_IN" && l.evidenceJson?.demergerLeg === "RETAINED");
    const received = legs.find(l => l.action === "MERGER_IN" && l !== retained);
    if (!out || !retained || !received || out.appliedHoldingId === received.appliedHoldingId) continue;
    const input = out.evidenceJson.merger;
    const find = (id?: string | null) => securities.filter(s => s.entityId === (out.entityId || null) &&
      s.currency === (out.currency || "INR") && s.corporateActionHoldingIds?.includes(id || ""));
    const origins = find(out.appliedHoldingId), destinations = find(received.appliedHoldingId);
    if (origins.length !== 1 || destinations.length !== 1) continue;
    const source = origins[0], target = destinations[0];
    const costMatches = (actual: number, recorded: number) => closeStockNumber(actual, recorded) ||
      isImmaterialInrDifference(actual - recorded, out.currency || "INR");
    try {
      if (participation.get(out.appliedHoldingId!) !== 1 || participation.get(received.appliedHoldingId!) !== 1)
        reject("Multiple corporate actions require a verified complete lineage.");
      if (legs.some(l => l.entityId !== out.entityId || l.portfolioId !== out.portfolioId || l.currency !== out.currency ||
        JSON.stringify(l.evidenceJson.merger) !== JSON.stringify(input)))
        reject("Corporate-action owner, book, currency or allocation evidence conflicts.");
      const cashLegs = legs.filter(l => l.action === "MERGER_CASH");
      const pendingReceipt = input.fractionalSettlement === "PENDING" && cashLegs.length === 1
        ? cashLegs[0].evidenceJson?.fractionalSettlementReceipt : null;
      if (input.fractionalSettlement === "PENDING" && cashLegs.length &&
        (!pendingReceipt || cashLegs[0].evidenceJson?.fractionalSettlement !== "RECEIVED" ||
          !pendingReceipt.requestId || !pendingReceipt.notes || pendingReceipt.date < input.mergerDate ||
          pendingReceipt.date !== cashLegs[0].tradeDate || !(pendingReceipt.amount > 0) ||
          !closeStockNumber(pendingReceipt.amount, cash(cashLegs[0]))))
        reject("Pending fractional entitlement has no verified actual settlement receipt.");
      const fractionalCash = pendingReceipt ? pendingReceipt.amount : input.fractionalCash;
      const cashDate = pendingReceipt ? pendingReceipt.date : input.cashDate;
      if (legs.length !== 3 + (fractionalCash > 0 ? 1 : 0) ||
        cashLegs.length !== (fractionalCash > 0 ? 1 : 0) ||
        cashLegs.some(l => l.appliedHoldingId !== received.appliedHoldingId || l.tradeDate !== cashDate ||
          !closeStockNumber(cash(l), fractionalCash)))
        reject("Actual fractional-share cash evidence is missing or conflicts with the reviewed action.");
      if ([source, target].some(s => s.quantityReconciliation.currentQuantity > 0 && s.positionCost == null))
        reject("A current acquisition-cost checkpoint is missing.");
      if (legs.filter(l => l.action === "MERGER_OUT").length !== 1 ||
        legs.filter(l => l.action === "MERGER_IN").length !== 2 ||
        !closeStockNumber(Number(out.quantity), input.oldQuantity) ||
        !closeStockNumber(Number(retained.quantity), input.oldQuantity) ||
        !closeStockNumber(Number(received.quantity), input.receivedQuantity) ||
        out.tradeDate !== (input.eligibilityDate || input.mergerDate) || retained.tradeDate !== out.tradeDate ||
        received.tradeDate !== input.mergerDate || legs.some(l => l.action !== "MERGER_CASH" && Number(l.amount) !== 0))
        reject("Corporate-action legs do not reconcile to the reviewed allotment.");
      for (const s of [source, target]) {
        if (s.quantityReconciliation.status !== "MATCHED" || s.reconciliation.status === "DISCREPANCY" ||
          s.reconciliation.warnings.some(w => !w.startsWith("Merger shares are a non-cash transfer.")) ||
          !s.flows.some(f => f.amount < 0) && s === source)
          reject("Position, valuation or predecessor cash-flow coverage is incomplete.");
      }
      const ids = (s: CompleteHistorySecurity) => new Set(s.flows.flatMap(f => f.sourceTransactionIds));
      const sourceIds = ids(source), targetIds = ids(target);
      const select = (security: CompleteHistorySecurity, flowIds: Set<string>) => rows.filter(r => r.linkedEventId !== eventId &&
        (!r.appliedHoldingId || security.corporateActionHoldingIds?.includes(r.appliedHoldingId)) &&
        r.entityId === out.entityId && r.portfolioId === out.portfolioId &&
        (r.currency || "INR") === out.currency && flowIds.has(r.id));
      const originRows = select(source, sourceIds), targetRows = select(target, targetIds);
      if (originRows.some(r => r.id.startsWith("saved-purchase:") || r.evidenceJson?.kind?.includes("ESTIMATED")))
        reject("Estimated purchase history cannot establish verified allocation-attributed XIRR.");
      const costBasis = reviewedDemergerCostBasis(out, received);
      const replay = replayDemergerHistory(originRows, input.eligibilityDate || input.mergerDate,
        input.costAllocationPercent, undefined, costBasis);
      if (!closeStockNumber(replay.eligible.quantity, input.oldQuantity))
        reject("Acquisition history does not reconcile to the reviewed eligible position.");
      const childReplay = replayDemergerHistory(targetRows, input.eligibilityDate || input.mergerDate, 0,
        { date: input.mergerDate, quantity: input.receivedQuantity, cost: Number(received.evidenceJson.carriedCost) },
        costBasis);
      if (!closeStockNumber(replay.current.quantity, source.quantityReconciliation.currentQuantity) ||
        !closeStockNumber(childReplay.current.quantity, target.quantityReconciliation.currentQuantity))
        reject("Later trades do not reconcile to the current holdings.");
      // Internal cost allocation is not an external payment. With both sides'
      // units, actual payments and dated marks verified, portfolio XIRR uses
      // those real flows even if individual attribution still needs cost review.
      source.demergerPortfolioFlowsVerified = target.demergerPortfolioFlowsVerified = true;
      if (!costMatches(replay.eligible.cost, input.originalCost))
        reject("Acquisition history does not reconcile to the reviewed eligible position.");
      const allocation = replay.allocatedLots.filter(l => l.cost > 0);
      const allocatedCost = input.originalCost * input.costAllocationPercent / 100;
      if (!closeStockNumber(Number(received.evidenceJson.carriedCost) + Number(out.evidenceJson.fractionalCost), allocatedCost) ||
        !closeStockNumber(Number(retained.evidenceJson.carriedCost), input.originalCost - allocatedCost))
        reject("The original and receiving cost allocations do not conserve acquisition cost.");
      if ((source.positionCost != null && !costMatches(replay.current.cost, source.positionCost)) ||
        (target.positionCost != null && !costMatches(childReplay.current.cost, target.positionCost)))
        reject("Current acquisition basis does not reconcile to allocated and replayed history.");
      const flowMap = (flows: CompleteHistoryFlow[]) => new Map(flows.map(f => [f.date, { ...f, sourceTransactionIds: [...f.sourceTransactionIds] }]));
      const originFlows = flowMap(source.flows), childFlows = flowMap(target.flows);
      for (const lot of allocation) {
        const original = originFlows.get(lot.date);
        if (!original || !sourceIds.has(lot.id)) reject("Original dated payment evidence is unavailable.");
        original!.amount += lot.cost;
        const child = childFlows.get(lot.date) || { date: lot.date, amount: 0, sourceTransactionIds: [] };
        child.amount -= lot.cost; child.sourceTransactionIds.push(`attributed:${eventId}:${lot.id}`);
        childFlows.set(lot.date, child);
      }
      for (const [s, mapped, realized] of [[source, originFlows, replay.realized], [target, childFlows, childReplay.realized]] as const) {
        s.demergerFlowsVerified = true;
        if (s.workingHistory) {
          const minimal = (rs: DirectEquityLedgerRow[]) => rs.map(r => ({
            id: r.id, action: r.action, quantity: r.quantity, amount: r.signedCashAmount ?? r.amount, tradeDate: r.tradeDate,
          }));
          s.workingHistory.demerger = { side: s === source ? "SOURCE" : "RECEIVING", eventId,
            costBasis,
            actionDate: input.mergerDate, eligibilityDate: input.eligibilityDate || input.mergerDate,
            allocationPercent: input.costAllocationPercent, receivedQuantity: input.receivedQuantity,
            carriedCost: Number(received.evidenceJson.carriedCost), fractionalCash,
            fractionalCost: Number(out.evidenceJson.fractionalCost), cashDate,
            sourceRows: minimal(originRows), receivingRows: minimal(targetRows) };
        }
        s.flows = [...mapped.values()].sort((a, b) => a.date.localeCompare(b.date)); s.flowCount = s.flows.length;
        const rate = calculateXIRR(s.flows.map(f => ({ date: new Date(`${f.date}T00:00:00Z`), amount: f.amount })));
        s.xirrPct = rate == null ? null : rate * 100;
        s.realizedGain = realized + (s === target ? legs.filter(l => l.action === "MERGER_CASH")
          .reduce((n, l) => n + cash(l) - Number(l.evidenceJson.fractionalCost), 0) : 0);
        s.unrealizedGain = s.terminalValue - (s === source ? replay.current.cost : childReplay.current.cost);
        s.historyEvidenceNote = "Allocation-attributed XIRR: remaining dated acquisition payments are split using the company's published cost allocation. Earlier receipts stay with the original company. Combined XIRR uses actual cash flows without double-counting.";
        s.reconciliation.warnings = s.reconciliation.warnings.filter(w => !w.startsWith("Merger shares are a non-cash transfer."));
        const cycleEvents = s === source ? originRows : [...targetRows,
          { action: "BUY", quantity: input.receivedQuantity, tradeDate: input.mergerDate }];
        const cycle = stockCurrentCycle(cycleEvents, s.flows, s.quantityReconciliation.currentQuantity, false);
        if (s === target && cycle.currentCycleStartDate && cycle.currentCycleStartDate <= input.mergerDate) {
          cycle.currentCycleFlows = s.flows.filter(f => f.date >= cycle.currentCycleStartDate! ||
            f.sourceTransactionIds.some(id => id.startsWith(`attributed:${eventId}:`)));
          const rate = calculateXIRR(cycle.currentCycleFlows.map(f => ({ date: new Date(`${f.date}T00:00:00Z`), amount: f.amount })));
          cycle.currentHoldingsXirrPct = rate == null ? null : rate * 100;
          cycle.currentHoldingsXirrReason = rate == null ? "The attributed current-cycle cash flows do not yield a valid XIRR." : null;
        }
        Object.assign(s, cycle);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Demerger lineage is incomplete.";
      for (const s of [source, target]) s.reconciliation.warnings.push(`Demerger XIRR unavailable: ${reason}`);
    }
  }
}
