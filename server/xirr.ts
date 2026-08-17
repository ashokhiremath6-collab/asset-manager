type CashFlow = { date: Date; amount: number };

/**
 * Normalize a stored purchase/trade date to ISO. Accepts "YYYY-MM-DD" (kept
 * as-is) and display-format "dd-MMM-yyyy" ("27-Jul-2026"); anything else → null.
 */
export function normalizeDateToIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s);
  if (!m) return null;
  const months: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
  const mm = months[m[2].toLowerCase()];
  return mm ? `${m[3]}-${mm}-${m[1].padStart(2, "0")}` : null;
}

/**
 * Open-position IRR after a manual trade: original basis at its purchase
 * date, the manual trade at its trade date (buy negative / sell positive via
 * the sign of tradeAmount... callers pass buy amounts positive and we negate),
 * and today's value as the terminal inflow. Returns a PERCENT, or null when
 * dates are missing/unparseable or the position is less than a day old —
 * annualizing intraday moves produces meaningless extremes.
 */
export function computeOpenPositionIrr(opts: {
  oldPurchaseValue: number | null;
  purchaseDate: string | null;   // ISO or dd-MMM-yyyy
  tradeAmount: number | null;    // positive = cash out (buy); null = no trade flow
  tradeDateIso: string | null;   // ISO
  newCurrentValue: number | null;
}): number | null {
  const { oldPurchaseValue, purchaseDate, tradeAmount, tradeDateIso, newCurrentValue } = opts;
  if (newCurrentValue == null || newCurrentValue < 0) return null;
  const flows: CashFlow[] = [];
  const isoPurchase = normalizeDateToIso(purchaseDate);
  if (oldPurchaseValue != null && oldPurchaseValue > 0 && isoPurchase) {
    flows.push({ date: new Date(`${isoPurchase}T00:00:00Z`), amount: -oldPurchaseValue });
  }
  if (tradeAmount != null && tradeAmount !== 0 && tradeDateIso) {
    flows.push({ date: new Date(`${tradeDateIso}T00:00:00Z`), amount: -tradeAmount });
  }
  if (flows.length === 0) return null;
  const now = new Date();
  // Guard: a position held under a day has no meaningful annualized return.
  const earliest = Math.min(...flows.map(f => f.date.getTime()));
  if (now.getTime() - earliest < 24 * 3600 * 1000) return null;
  flows.push({ date: now, amount: newCurrentValue });
  const r = calculateXIRR(flows);
  return r == null || !isFinite(r) ? null : r * 100;
}

function daysBetween(d1: Date, d2: Date): number {
  return (d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24);
}

function xnpv(rate: number, cashFlows: CashFlow[]): number {
  const d0 = cashFlows[0].date;
  let npv = 0;
  for (const cf of cashFlows) {
    const years = daysBetween(d0, cf.date) / 365.0;
    npv += cf.amount / Math.pow(1 + rate, years);
  }
  return npv;
}

function xnpvDerivative(rate: number, cashFlows: CashFlow[]): number {
  const d0 = cashFlows[0].date;
  let deriv = 0;
  for (const cf of cashFlows) {
    const years = daysBetween(d0, cf.date) / 365.0;
    if (years === 0) continue;
    deriv -= years * cf.amount / Math.pow(1 + rate, years + 1);
  }
  return deriv;
}

export function calculateXIRR(cashFlows: CashFlow[], guess: number = 0.1, maxIter: number = 200, tol: number = 1e-7): number | null {
  if (cashFlows.length < 2) return null;

  const hasPositive = cashFlows.some(cf => cf.amount > 0);
  const hasNegative = cashFlows.some(cf => cf.amount < 0);
  if (!hasPositive || !hasNegative) return null;

  const sorted = [...cashFlows].sort((a, b) => a.date.getTime() - b.date.getTime());

  let rate = guess;
  for (let i = 0; i < maxIter; i++) {
    const npv = xnpv(rate, sorted);
    const deriv = xnpvDerivative(rate, sorted);

    if (Math.abs(deriv) < 1e-14) {
      rate += 0.01;
      continue;
    }

    const newRate = rate - npv / deriv;
    if (Math.abs(newRate - rate) < tol) {
      if (newRate < -1) return null;
      return newRate;
    }
    rate = newRate;

    if (rate < -0.99) rate = -0.5;
    if (rate > 10) rate = 5;
  }

  for (const g of [-0.5, -0.3, -0.1, 0.0, 0.05, 0.1, 0.2, 0.5, 1.0]) {
    rate = g;
    for (let i = 0; i < maxIter; i++) {
      const npv = xnpv(rate, sorted);
      const deriv = xnpvDerivative(rate, sorted);
      if (Math.abs(deriv) < 1e-14) break;
      const newRate = rate - npv / deriv;
      if (Math.abs(newRate - rate) < tol && newRate > -1) return newRate;
      rate = newRate;
      if (rate < -0.99) break;
      if (rate > 10) break;
    }
  }

  return null;
}
