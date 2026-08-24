/**
 * XIRR (money-weighted annualized return) via Newton-Raphson with guess
 * fallbacks. Shared between the server report builders and the client, so
 * drill-down aggregates recomputed in the browser match the server exactly.
 */
export type XirrCashFlow = { date: Date; amount: number };

function daysBetween(d1: Date, d2: Date): number {
  return (d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24);
}

function xnpv(rate: number, cashFlows: XirrCashFlow[]): number {
  const d0 = cashFlows[0].date;
  let npv = 0;
  for (const cf of cashFlows) {
    const years = daysBetween(d0, cf.date) / 365.0;
    npv += cf.amount / Math.pow(1 + rate, years);
  }
  return npv;
}

function xnpvDerivative(rate: number, cashFlows: XirrCashFlow[]): number {
  const d0 = cashFlows[0].date;
  let deriv = 0;
  for (const cf of cashFlows) {
    const years = daysBetween(d0, cf.date) / 365.0;
    if (years === 0) continue;
    deriv -= years * cf.amount / Math.pow(1 + rate, years + 1);
  }
  return deriv;
}

export function calculateXIRR(cashFlows: XirrCashFlow[], guess: number = 0.1, maxIter: number = 200, tol: number = 1e-7): number | null {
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
