import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a valid date.");
export const stockMergerInput = z.object({
  requestId: z.string().uuid(),
  actionType: z.enum(["MERGER", "DEMERGER"]).default("MERGER"),
  costAllocationPercent: z.number().finite().min(0).max(100).nullable().default(null),
  originalMarketPrice: z.number().finite().nonnegative().nullable().default(null),
  eligibilityDate: day.nullable().default(null),
  eligibilityVersion: z.string().nullable().default(null),
  targetEligibilityVersion: z.string().nullable().default(null),
  mode: z.enum(["EXISTING", "RECEIVED"]),
  sourceHoldingId: z.string().nullable(),
  expectedVersion: z.number().int().nonnegative(),
  entityId: z.string().nullable(),
  oldName: z.string().trim().min(1).max(200),
  oldQuantity: z.number().finite().positive(),
  originalCost: z.number().finite().nonnegative(),
  originalPurchaseDate: day,
  newName: z.string().trim().min(1).max(200),
  newTicker: z.string().trim().max(30),
  newIsin: z.string().trim().max(12).refine(v => !v || /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(v), "Enter a valid 12-character ISIN."),
  exchange: z.enum(["NSE", "BSE"]),
  ratioOld: z.number().int().positive(),
  ratioNew: z.number().int().positive(),
  receivedQuantity: z.number().finite().positive(),
  mergerDate: day,
  valuationDate: day,
  marketPrice: z.number().finite().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  fractionalCash: z.number().finite().nonnegative(),
  fractionalSettlement: z.enum(["PENDING", "RECEIVED"]).optional(),
  cashDate: day.nullable(),
  notes: z.string().trim().max(1000),
}).strict().superRefine((v, ctx) => {
  const error = (message: string) => ctx.addIssue({ code: "custom", message });
  if (v.mode === "EXISTING" && !v.sourceHoldingId) error("Select the original holding.");
  if (v.mode === "RECEIVED" && v.sourceHoldingId) error("Received-only entry cannot replace an existing holding.");
  if (v.actionType === "DEMERGER") {
    if (v.eligibilityDate && (v.eligibilityDate < v.originalPurchaseDate || v.eligibilityDate > v.mergerDate))
      error("Record date must follow the original purchase and cannot follow allotment.");
    if (v.mode !== "EXISTING") error("A demerger requires the original holding so its shares and remaining cost can be retained.");
    if (v.costAllocationPercent == null) error("Enter the company's published acquisition-cost percentage allocated to the new company.");
    if (v.originalMarketPrice == null) error("Enter the original company's share price at the valuation date.");
    if (!v.notes) error("Enter the company allocation notice or broker reference; do not guess the cost split.");
  } else if (v.costAllocationPercent != null || v.originalMarketPrice != null) {
    error("Cost splitting and retained-company valuation apply only to a demerger.");
  }
  if (!v.newTicker && !v.newIsin) error("Enter the receiving company's ticker or ISIN.");
  if (v.originalPurchaseDate > v.mergerDate || v.mergerDate > v.valuationDate) error("Dates must follow purchase → merger → valuation.");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  if (v.valuationDate > today || (v.cashDate && (v.cashDate < v.mergerDate || v.cashDate > today))) error("Dates cannot be in the future; cash cannot precede the merger.");
  const entitlement = v.oldQuantity * v.ratioNew / v.ratioOld;
  const fractionalQuantity = entitlement - v.receivedQuantity;
  if (!Number.isFinite(entitlement) || fractionalQuantity < -1e-7 || fractionalQuantity >= 1 - 1e-7) error("Received shares must equal the entitlement, less a fractional share only.");
  if (v.fractionalSettlement === "PENDING" && (fractionalQuantity <= 1e-7 || v.fractionalCash !== 0 || v.cashDate))
    error("A pending fractional entitlement requires a fractional share, zero received cash and no receipt date.");
  if (fractionalQuantity > 1e-7 && v.fractionalSettlement !== "PENDING" && !(v.fractionalCash > 0 && v.cashDate))
    error("Record the actual fractional payment and date, or explicitly mark it pending.");
  if (fractionalQuantity <= 1e-7 && v.fractionalCash > 0) error("Cash is supported only for a fractional-share settlement.");
  if (v.fractionalCash > 0 && !v.cashDate) error("Enter the cash receipt date.");
});
export type StockMergerInput = z.infer<typeof stockMergerInput>;

export const stockMergerSettlementInput = z.object({
  requestId: z.string().uuid(),
  amount: z.number().finite().positive(),
  date: day,
  notes: z.string().trim().min(1).max(1000),
}).strict();

export function mergerAmounts(v: Pick<StockMergerInput, "oldQuantity" | "ratioNew" | "ratioOld" | "receivedQuantity" | "originalCost">
  & Partial<Pick<StockMergerInput, "actionType" | "costAllocationPercent">>) {
  const entitlement = v.oldQuantity * v.ratioNew / v.ratioOld;
  const allocatedCost = v.actionType === "DEMERGER"
    ? v.originalCost * Number(v.costAllocationPercent) / 100 : v.originalCost;
  const carriedCost = allocatedCost * (v.receivedQuantity / entitlement);
  return { entitlement, carriedCost, fractionalCost: allocatedCost - carriedCost, avgCost: carriedCost / v.receivedQuantity };
}