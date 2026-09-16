import { calculateXIRR } from "@shared/xirr";

type Event = { action: string; quantity?: number | null; tradeDate?: string | null };
type Flow = { date: string; amount: number; sourceTransactionIds: string[] };

/** Date-only ledgers cannot prove the order of a same-day exit and re-entry. */
export function stockCurrentCycle(events: Event[], flows: Flow[], currentQuantity: number, blocked: boolean) {
  const unavailable = (reason: string) => ({
    currentHoldingsXirrPct: null as number | null, currentCycleStartDate: null as string | null,
    currentCycleFlows: [] as Flow[], currentHoldingsXirrReason: reason as string | null,
  });
  if (!(currentQuantity > 0)) return unavailable("Fully exited position — no current investment cycle.");
  if (blocked) return unavailable("The saved history and dated valuation must reconcile before calculating the current investment cycle.");
  const days = new Map<string, { buys: number; sells: number }>();
  for (const event of events) {
    if (!event.tradeDate || !["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION"].includes(event.action)) continue;
    const day = days.get(event.tradeDate) || { buys: 0, sells: 0 };
    if (["BUY", "SUBSCRIPTION"].includes(event.action)) day.buys += Number(event.quantity);
    else day.sells += Number(event.quantity);
    days.set(event.tradeDate, day);
  }
  let quantity = 0;
  let start: string | null = null;
  for (const [date, day] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    const tolerance = Math.max(1e-6, Math.abs(quantity) * 1e-5);
    if (quantity > tolerance && day.buys > 0 && day.sells >= quantity - tolerance) {
      return unavailable("A same-day sale and purchase may cross a full exit. Their execution order is required to identify the current cycle.");
    }
    if (Math.abs(quantity) <= tolerance && day.buys > 0) start = date;
    quantity += day.buys - day.sells;
    if (Math.abs(quantity) <= tolerance) { quantity = 0; start = null; }
  }
  if (!start || Math.abs(quantity - currentQuantity) > Math.max(1e-6, currentQuantity * 1e-5)) {
    return unavailable("The current cycle cannot be established from the reconciled share history.");
  }
  const currentCycleFlows = flows.filter(flow => flow.date >= start!);
  const rate = calculateXIRR(currentCycleFlows.map(flow => ({ date: new Date(`${flow.date}T00:00:00Z`), amount: flow.amount })));
  return {
    currentHoldingsXirrPct: rate == null ? null : rate * 100,
    currentCycleStartDate: start, currentCycleFlows,
    currentHoldingsXirrReason: rate == null ? "The current cycle's dated cash flows do not yield a valid XIRR." : null,
  };
}