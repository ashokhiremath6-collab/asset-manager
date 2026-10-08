import { calculateXIRR } from "@shared/xirr";
import { isImmaterialUnitDifference } from "@shared/financial-materiality";
import { isLrsIncomeAction } from "@shared/lrs-record-history";
import { LRS_RECORDED_RETURN_COVERAGE, type LrsCouponFlowCoverage } from "@shared/lrs-coupon-coverage";
import type { EffectiveLrsRecordHistoryTransaction } from "./lrs-record-history";

export type LrsXirrResult = {
  status: "calculated" | "unavailable";
  value: number | null;
  reason: string | null;
  valuationDate: string | null;
  currency: string;
  includedFlowCount: number;
  afterValuationFlowCount: number;
  coverageExplanation: string;
  couponFlows: LrsCouponFlowCoverage[];
  couponPayments: Array<{ date: string; netAmount: number | null; afterValuation: boolean }>;
};

const validDate = (value: string | null | undefined): Date | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
};

const finiteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

// Match the database's consistency tolerance, including historical REAL values
// promoted to double precision. Their original float32 rounding is irreversible;
// near-full withholding must scale against gross/tax, not only the small net.
const moneyEqual = (net: number, gross: number, tax: number): boolean =>
  Math.abs(net - (gross - tax)) <= 1e-6 * Math.max(1, Math.abs(gross), Math.abs(tax), Math.abs(net));

// Existing holding quantities are PostgreSQL REAL/float32 while new history
// quantities are doubles. Reconciliation therefore needs float32-scale,
// relative tolerance rather than a fixed decimal epsilon.
const unitTolerance = (left: number, right: number): number =>
  2e-6 * Math.max(1, Math.abs(left), Math.abs(right));
const unitsEqual = (left: number, right: number): boolean =>
  Math.abs(left - right) <= unitTolerance(left, right);

/**
 * Converts the canonical, already-overlayed LRS register into XIRR cash flows.
 * This deliberately does not fall back to a holding's purchase value: the
 * register must establish inception and reconcile its units to the terminal
 * holding before it is performance evidence.
 */
export function calculateLrsHistoryXirr(input: {
  transactions: EffectiveLrsRecordHistoryTransaction[];
  terminal: {
    quantity: number | null;
    currentValue: number | null;
    valuationDate: string | null;
    currency: string | null;
  };
}): LrsXirrResult {
  const currency = String(input.terminal.currency || "").trim().toUpperCase();
  const terminalDate = validDate(input.terminal.valuationDate);
  const couponFlows: LrsCouponFlowCoverage[] = input.transactions
    .filter(row => row.action === "INTEREST")
    .map(row => ({
      id: row.id, date: row.tradeDate, currency: row.currency,
      gross: row.grossAmount ?? null, withheld: row.taxWithheld ?? null, net: row.netAmount ?? null,
      treatment: terminalDate && validDate(row.tradeDate) && row.tradeDate > input.terminal.valuationDate!
        ? "after-valuation" : "unavailable",
    }));
  const couponPayments = couponFlows.map(row => ({
    date: row.date, netAmount: finiteNumber(row.net) ? row.net : null,
    afterValuation: row.treatment === "after-valuation",
  }));
  const coverage = { coverageExplanation: LRS_RECORDED_RETURN_COVERAGE, couponFlows, couponPayments };
  const unavailable = (
    reason: string, includedFlowCount = 0, afterValuationFlowCount = 0,
  ): LrsXirrResult => ({
    ...coverage,
    status: "unavailable", value: null, reason,
    valuationDate: terminalDate ? input.terminal.valuationDate : null,
    currency, includedFlowCount, afterValuationFlowCount,
  });
  if (!currency) return unavailable("The current LRS holding has no native currency.");
  if (!terminalDate) return unavailable("The current LRS holding lacks a valid dated terminal valuation.");
  if (!finiteNumber(input.terminal.currentValue) || input.terminal.currentValue < 0) {
    return unavailable("The current LRS holding has no valid terminal value.");
  }
  const terminalValue = input.terminal.currentValue;
  if (!finiteNumber(input.terminal.quantity) || input.terminal.quantity < 0) {
    return unavailable("The current LRS holding has no valid current quantity for history reconciliation.");
  }
  const terminalQuantity = input.terminal.quantity;

  const flows: Array<{ date: Date; amount: number }> = [];
  let reconciledQuantity = 0;
  let buyCount = 0;
  let afterValuationFlowCount = 0;
  const unitsByDate = new Map<string, { buys: number; sells: number }>();
  for (const transaction of input.transactions) {
    const date = validDate(transaction.tradeDate);
    if (!date) return unavailable("A history transaction has an invalid trade date.");
    if (String(transaction.currency || "").trim().toUpperCase() !== currency) {
      return unavailable("History contains a transaction in a different currency from the current LRS holding.");
    }
    if (date > terminalDate) {
      afterValuationFlowCount++;
      continue;
    }
    let amount: number;
    if (isLrsIncomeAction(transaction.action)) {
      if (transaction.source === "imported" && !transaction.isRecordHistoryRevision
          && transaction.grossAmount == null && transaction.taxWithheld == null
          && finiteNumber(transaction.netAmount) && transaction.netAmount >= 0
          && finiteNumber(transaction.amount) && transaction.amount === transaction.netAmount) {
        // Imported settlement establishes net cash, not an invented tax split.
        amount = transaction.netAmount;
      } else {
        if (!finiteNumber(transaction.grossAmount) ||
          !finiteNumber(transaction.taxWithheld) ||
          !finiteNumber(transaction.netAmount)) {
          return unavailable("An income history transaction has invalid gross, tax, or net amounts.");
        }
        const gross = transaction.grossAmount;
        const tax = transaction.taxWithheld;
        const net = transaction.netAmount;
        if (gross <= 0 || tax < 0 || tax > gross || net < 0 || !moneyEqual(net, gross, tax)) {
          return unavailable("An income history transaction has invalid gross, tax, or net amounts.");
        }
        amount = net; // Income is received after withholding; never use gross for investor XIRR.
      }
    } else if (transaction.action === "SPLIT") {
      if (!finiteNumber(transaction.quantity) || transaction.quantity === 0) {
        return unavailable("A split history transaction has an invalid signed unit adjustment.");
      }
      reconciledQuantity += transaction.quantity;
      const day = unitsByDate.get(transaction.tradeDate) ?? { buys: 0, sells: 0 };
      if (transaction.quantity > 0) day.buys += transaction.quantity;
      else day.sells += -transaction.quantity;
      unitsByDate.set(transaction.tradeDate, day);
      // A split is quantity-only evidence and intentionally contributes no
      // XIRR cash flow or cost.
      continue;
    } else {
      if (!finiteNumber(transaction.quantity) ||
          !finiteNumber(transaction.price) ||
          !finiteNumber(transaction.fees)) {
        return unavailable("A purchase or sale history transaction has invalid quantity, price, or fees.");
      }
      const quantity = transaction.quantity;
      const price = transaction.price;
      const fees = transaction.fees;
      if (quantity <= 0 || price < 0 || fees < 0) {
        return unavailable("A purchase or sale history transaction has invalid quantity, price, or fees.");
      }
      const gross = quantity * price;
      amount = transaction.action === "BUY" ? -(gross + fees) : gross - fees;
      if (!Number.isFinite(amount) || (transaction.action === "SELL" && amount < 0)) {
        return unavailable("A purchase or sale history transaction has an invalid cash amount.");
      }
      reconciledQuantity += transaction.action === "BUY" ? quantity : -quantity;
      const day = unitsByDate.get(transaction.tradeDate) ?? { buys: 0, sells: 0 };
      if (transaction.action === "BUY") {
        buyCount++;
        day.buys += quantity;
      } else {
        day.sells += quantity;
      }
      unitsByDate.set(transaction.tradeDate, day);
    }
    flows.push({ date, amount });
  }
  if (buyCount === 0) return unavailable("Complete dated buy history is required; dividend-only or sale-only history cannot establish investment start.");
  let runningUnits = 0;
  for (const tradeDate of Array.from(unitsByDate.keys()).sort()) {
    const day = unitsByDate.get(tradeDate)!;
    // Trades have date (not timestamp) precision. Permit same-day purchases
    // to fund same-day sales regardless of record id/order, then fail closed.
    const available = runningUnits + day.buys;
    if (day.sells - available > unitTolerance(day.sells, available)) {
      return unavailable("A sale precedes sufficient recorded purchases, so complete chronological buy history is required.");
    }
    runningUnits = available - day.sells;
    if (Math.abs(runningUnits) <= unitTolerance(runningUnits, 0)) runningUnits = 0;
  }
  const immaterialUnits = (units: number) => isImmaterialUnitDifference(units, terminalQuantity,
    terminalQuantity > 0 ? terminalValue / terminalQuantity : null, currency);
  if ((!unitsEqual(reconciledQuantity, terminalQuantity) && !immaterialUnits(reconciledQuantity)) ||
      (!unitsEqual(runningUnits, terminalQuantity) && !immaterialUnits(runningUnits))) {
    return unavailable("History quantities do not reconcile to the current LRS holding, so complete buy/sell coverage is required.");
  }
  flows.push({ date: terminalDate, amount: terminalValue });
  const hasInvestment = flows.some((flow) => flow.amount < 0);
  const hasReturn = flows.some((flow) => flow.amount > 0);
  const rate = hasInvestment && hasReturn ? calculateXIRR(flows) : null;
  if (rate == null || !Number.isFinite(rate)) {
    return {
      ...coverage,
      status: "unavailable", value: null,
      reason: "The complete history and terminal valuation do not produce a calculable XIRR.",
      valuationDate: input.terminal.valuationDate, currency,
      includedFlowCount: flows.length, afterValuationFlowCount,
    };
  }
  return {
    ...coverage,
    couponFlows: couponFlows.map(row => ({ ...row, treatment: row.treatment === "after-valuation" ? "after-valuation" : "included" })),
    status: "calculated", value: rate * 100, reason: null,
    valuationDate: input.terminal.valuationDate, currency,
    includedFlowCount: flows.length, afterValuationFlowCount,
  };
}