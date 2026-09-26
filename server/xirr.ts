import { calculateXIRR, type XirrCashFlow } from "@shared/xirr";

export { calculateXIRR };

type CashFlow = XirrCashFlow;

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
  if (r == null || !Number.isFinite(r)) return null;
  const percentage = r * 100;
  // This is a supplemental estimate stored in a PostgreSQL real column.
  // A short holding period can produce a finite but unrepresentable XIRR;
  // do not let that estimate roll back otherwise valid transaction entries.
  const stored = Math.fround(percentage);
  return Number.isFinite(percentage) && Number.isFinite(stored)
    && (stored !== 0 || percentage === 0) ? percentage : null;
}
