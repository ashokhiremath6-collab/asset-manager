import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a valid date.");
export const stockMergerInput = z.object({
  requestId: z.string().uuid(),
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
  cashDate: day.nullable(),
  notes: z.string().trim().max(1000),
}).strict().superRefine((v, ctx) => {
  const error = (message: string) => ctx.addIssue({ code: "custom", message });
  if (v.mode === "EXISTING" && !v.sourceHoldingId) error("Select the original holding.");
  if (v.mode === "RECEIVED" && v.sourceHoldingId) error("Received-only entry cannot replace an existing holding.");
  if (!v.newTicker && !v.newIsin) error("Enter the receiving company's ticker or ISIN.");
  if (v.originalPurchaseDate > v.mergerDate || v.mergerDate > v.valuationDate) error("Dates must follow purchase → merger → valuation.");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  if (v.valuationDate > today || (v.cashDate && (v.cashDate < v.mergerDate || v.cashDate > today))) error("Dates cannot be in the future; cash cannot precede the merger.");
  const entitlement = v.oldQuantity * v.ratioNew / v.ratioOld;
  const fractionalQuantity = entitlement - v.receivedQuantity;
  if (!Number.isFinite(entitlement) || fractionalQuantity < -1e-7 || fractionalQuantity >= 1 - 1e-7) error("Received shares must equal the entitlement, less a fractional share only.");
  if (fractionalQuantity > 1e-7 && !(v.fractionalCash > 0 && v.cashDate)) error("Record the actual payment and date for the fractional share. Pending payments cannot be treated as received.");
  if (fractionalQuantity <= 1e-7 && v.fractionalCash > 0) error("Cash is supported only for a fractional-share settlement.");
  if (v.fractionalCash > 0 && !v.cashDate) error("Enter the cash receipt date.");
});
export type StockMergerInput = z.infer<typeof stockMergerInput>;

export function mergerAmounts(v: Pick<StockMergerInput, "oldQuantity" | "ratioNew" | "ratioOld" | "receivedQuantity" | "originalCost">) {
  const entitlement = v.oldQuantity * v.ratioNew / v.ratioOld;
  const carriedCost = v.originalCost * (v.receivedQuantity / entitlement);
  return { entitlement, carriedCost, fractionalCost: v.originalCost - carriedCost, avgCost: carriedCost / v.receivedQuantity };
}