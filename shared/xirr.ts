/**
 * XIRR (money-weighted annualized return) via Newton-Raphson with a robust
 * bracketed fallback. Shared between the server report builders and the
 * client, so drill-down aggregates match the server exactly.
 */
export type XirrCashFlow = { date: Date; amount: number; currency?: string };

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
  if (cashFlows.some(cf =>
    !Number.isFinite(cf.amount) ||
    !(cf.date instanceof Date) ||
    !Number.isFinite(cf.date.getTime()))) return null;

  const hasPositive = cashFlows.some(cf => cf.amount > 0);
  const hasNegative = cashFlows.some(cf => cf.amount < 0);
  if (!hasPositive || !hasNegative) return null;

  // A zero opening balance is a reporting boundary, not a cash flow. Using
  // its earlier date as the NPV origin can underflow every real flow to zero
  // at large rates and make the bracket scan accept a spurious root.
  const sorted = cashFlows.filter(cf => cf.amount !== 0)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  if (sorted[0].date.getTime() === sorted[sorted.length - 1].date.getTime()) return null;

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
      if (newRate > -1 && Number.isFinite(newRate)) return newRate;
      break;
    }
    if (!Number.isFinite(newRate)) break;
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

  // Newton-Raphson is fragile for recent holdings: an ordinary short-period
  // loss can annualize very close to -100%, while a gain can exceed 1,000%.
  // Search in log(1 + rate) space so every rate representable by a finite
  // JavaScript number remains reachable, then bisect a sign-changing bracket.
  // For unconventional cash flows, the caller's guess retains its traditional
  // role: Newton attempts it first; the bracket fallback favors the nearest
  // detected root only after those attempts fail.
  const minLogRate = Math.log(Number.EPSILON);
  const maxLogRate = Math.log(Number.MAX_VALUE);
  const scanSteps = 4096;
  const guessLogRate = Math.log1p(Math.max(guess, -0.999999999999));
  const brackets: Array<{ low: number; high: number }> = [];
  let previousLog: number | null = null;
  let previousNpv: number | null = null;

  for (let i = 0; i <= scanSteps; i++) {
    const logRate = minLogRate + ((maxLogRate - minLogRate) * i) / scanSteps;
    const npv = xnpv(Math.expm1(logRate), sorted);
    if (!Number.isFinite(npv)) {
      previousLog = null;
      previousNpv = null;
      continue;
    }
    if (npv === 0) return Math.expm1(logRate);
    if (previousLog != null && previousNpv != null && Math.sign(previousNpv) !== Math.sign(npv)) {
      brackets.push({ low: previousLog, high: logRate });
    }
    previousLog = logRate;
    previousNpv = npv;
  }

  brackets.sort((a, b) =>
    Math.abs((a.low + a.high) / 2 - guessLogRate) -
    Math.abs((b.low + b.high) / 2 - guessLogRate));

  for (const bracket of brackets) {
    let low = bracket.low;
    let high = bracket.high;
    let lowNpv = xnpv(Math.expm1(low), sorted);
    for (let i = 0; i < Math.max(maxIter, 256); i++) {
      const midpoint = (low + high) / 2;
      const midpointNpv = xnpv(Math.expm1(midpoint), sorted);
      if (!Number.isFinite(midpointNpv)) break;
      if (midpointNpv === 0 || high - low < 1e-13) {
        return Math.expm1(midpoint);
      }
      if (Math.sign(lowNpv) === Math.sign(midpointNpv)) {
        low = midpoint;
        lowNpv = midpointNpv;
      } else {
        high = midpoint;
      }
    }
  }

  return null;
}

/**
 * Deterministic fallback for conventional investment cash flows. Unlike the
 * primary solver, this deliberately avoids Date instanceof checks so values
 * crossing a bundled module/runtime boundary remain usable.
 */
export function calculateBracketedXIRR(cashFlows: XirrCashFlow[]): number | null {
  if (cashFlows.length < 2) return null;
  const normalized = cashFlows
    .map((flow) => ({ date: new Date(flow.date), amount: Number(flow.amount) }))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  if (normalized.some((flow) => !Number.isFinite(flow.date.getTime()) || !Number.isFinite(flow.amount))) return null;
  if (!normalized.some((flow) => flow.amount < 0) || !normalized.some((flow) => flow.amount > 0)) return null;
  if (normalized[0].date.getTime() === normalized[normalized.length - 1].date.getTime()) return null;

  let low = -0.999999999;
  let high = 1;
  let lowNpv = xnpv(low, normalized);
  let highNpv = xnpv(high, normalized);
  while (Number.isFinite(highNpv) && Math.sign(lowNpv) === Math.sign(highNpv) && high < 1e9) {
    high = high * 2 + 1;
    highNpv = xnpv(high, normalized);
  }
  if (!Number.isFinite(lowNpv) || !Number.isFinite(highNpv) || Math.sign(lowNpv) === Math.sign(highNpv)) return null;

  for (let i = 0; i < 300; i++) {
    const midpoint = (low + high) / 2;
    const midpointNpv = xnpv(midpoint, normalized);
    if (!Number.isFinite(midpointNpv)) return null;
    if (Math.abs(midpointNpv) < 1e-8 || high - low < 1e-12) return midpoint;
    if (Math.sign(lowNpv) === Math.sign(midpointNpv)) {
      low = midpoint;
      lowNpv = midpointNpv;
    } else {
      high = midpoint;
    }
  }
  return (low + high) / 2;
}
