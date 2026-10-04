import { calculateXIRR } from "@shared/xirr";
import { stockCurrentCycle } from "./stock-current-cycle";
import type { CompleteHistorySecurity } from "./direct-equity-complete-history";

type Event = NonNullable<CompleteHistorySecurity["workingHistory"]>["events"][number];
const buys = ["BUY", "SUBSCRIPTION"];
const sells = ["SELL", "REDEMPTION"];
const cashActions = [...buys, ...sells, "DIVIDEND", "INTEREST", "FEE"];
const tolerance = (q: number) => Math.max(1e-6, Math.abs(q) * 1e-5);

/** Replay effective actual transactions, never the saved aggregate purchase fallback. */
export function datedStockPerformance(input: {
  events: Event[]; to: string; quantity: number | null; value: number | null;
  priceDate: string | null; issues: string[];
}) {
  const events = input.events.filter(e => e.date <= input.to).sort((a, b) => a.date.localeCompare(b.date));
  const reasons = [...input.issues];
  let quantity = 0, cost = 0, realized = 0, income = 0, fees = 0;
  let ambiguousCost = false;
  const days = new Map<string, Event[]>();
  for (const event of events) {
    const day = days.get(event.date) || [];
    day.push(event); days.set(event.date, day);
  }
  for (const day of days.values()) {
    if (day.some(e => buys.includes(e.action)) && day.some(e => sells.includes(e.action))) ambiguousCost = true;
    // Day-only evidence cannot establish intraday cost basis. Daily balances
    // can still establish quantity and lifetime cash flows.
    const acquired = day.filter(e => buys.includes(e.action)).reduce((n, e) => n + e.quantity, 0);
    const sold = day.filter(e => sells.includes(e.action)).reduce((n, e) => n + e.quantity, 0);
    if (sold > quantity + acquired + tolerance(quantity)) reasons.push("A dated sale exceeds the acquired shares; inception history is incomplete.");
    for (const e of day) {
      if (!Number.isFinite(e.amount) || e.amount < 0 || !Number.isFinite(e.quantity) ||
        ((buys.includes(e.action) || sells.includes(e.action)) && (e.quantity <= 0 || e.amount <= 0))) {
        reasons.push("Invalid dated transaction quantity or cash amount.");
      }
      if (e.action === "SPLIT" || e.action.startsWith("MERGER_")) {
        reasons.push("Corporate-action cost and predecessor cash-flow continuity are not verified.");
      }
      if (!cashActions.includes(e.action) && e.action !== "SPLIT" && !e.action.startsWith("MERGER_")) {
        reasons.push("Unsupported dated transaction action.");
      }
      if (buys.includes(e.action)) { quantity += e.quantity; cost += e.amount; }
      if (sells.includes(e.action)) {
        const basis = quantity > 0 ? cost * Math.min(e.quantity, quantity) / quantity : 0;
        realized += e.amount - basis; cost -= basis; quantity -= e.quantity;
      }
      if (["DIVIDEND", "INTEREST"].includes(e.action)) income += e.amount;
      if (e.action === "FEE") fees += e.amount;
    }
  }
  if (input.quantity == null || Math.abs(quantity - input.quantity) > tolerance(quantity)) {
    reasons.push("Actual dated acquisitions and sales do not reconcile to the selected-date shares; missing inception purchases cannot be replaced by a saved cost summary.");
  }
  const baseReasons = [...new Set(reasons)];
  const costReasons = [...baseReasons, ...(ambiguousCost
    ? ["Same-day purchases and sales lack the execution order required for remaining-share cost basis."] : [])];
  const costVerified = costReasons.length === 0;
  const unrealized = costVerified && input.value != null ? input.value - cost : null;
  const returnReasons = [...baseReasons];
  if (input.value == null || !input.priceDate) returnReasons.push("A dated ending market value is unavailable.");
  if (input.priceDate && events.some(e => cashActions.includes(e.action) && e.date > input.priceDate!)) {
    returnReasons.push("Recorded cash flows follow the available price date; a later ending valuation is required for XIRR.");
  }
  const flows = events.filter(e => cashActions.includes(e.action)).map(e => ({
    date: e.date, amount: e.amount * (buys.includes(e.action) || e.action === "FEE" ? -1 : 1),
    sourceTransactionIds: [e.id],
  }));
  if (input.value != null && input.priceDate && input.quantity != null && input.quantity > 0) {
    flows.push({ date: input.priceDate, amount: input.value, sourceTransactionIds: ["dated-terminal"] });
  }
  const rate = returnReasons.length ? null : calculateXIRR(flows.map(f => ({
    date: new Date(`${f.date}T00:00:00Z`), amount: f.amount,
  })));
  if (rate == null && !returnReasons.length) returnReasons.push("The dated cash flows do not yield a valid Overall XIRR.");
  const cycle = stockCurrentCycle(events.map(e => ({ ...e, tradeDate: e.date })), flows,
    input.quantity ?? 0, baseReasons.length > 0 || input.value == null || !input.priceDate ||
      events.some(e => cashActions.includes(e.action) && e.date > (input.priceDate || "")));
  return {
    purchaseValue: costVerified ? cost : null,
    avgCost: costVerified && input.quantity != null && input.quantity > 0 ? cost / input.quantity : null,
    realizedGain: costVerified ? realized : null,
    unrealizedGain: unrealized,
    gainPct: unrealized != null && cost > 0 ? unrealized / cost * 100 : null,
    totalGain: unrealized != null ? realized + unrealized + income - fees : null,
    income, fees,
    purchaseDate: events.find(e => buys.includes(e.action))?.date ?? null,
    xirrPct: rate == null ? null : rate * 100,
    ...cycle,
    costReasons,
    returnReasons: [...new Set(returnReasons)],
    // Only verified flows may be combined into an owner/group return.
    xirrFlows: returnReasons.length ? null : flows,
  };
}