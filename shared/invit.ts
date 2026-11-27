import { z } from "zod";

export const invitCategories = ["INTEREST", "TAXABLE_DIVIDEND", "EXEMPT_DIVIDEND", "CAPITAL_REPAYMENT", "TAXABLE_CAPITAL", "OTHER"] as const;
export const invitDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, "Enter a valid date");
const money = z.number().finite().nonnegative().max(1e12);
const units = z.number().finite().positive().max(1e12);
export const invitComponentSchema = z.object({
  label: z.string().trim().min(1).max(300),
  category: z.enum(invitCategories),
  amount: money,
  basis: z.enum(["TOTAL", "PER_UNIT"]).default("TOTAL"),
  taxStatus: z.enum(["TAXABLE", "EXEMPT", "PENDING"]).default("PENDING"),
});
export const invitDistributionSchema = z.object({
  reference: z.string().trim().min(1).max(200),
  isin: z.string().trim().toUpperCase().regex(/^IN[A-Z0-9]{10}$/, "Enter the InvIT ISIN"),
  eligibleUnits: units.nullable(),
  recordDate: invitDate.nullable(),
  paymentDate: invitDate.nullable(),
  gross: money.nullable(),
  tds: money.nullable(),
  net: money.nullable(),
  status: z.enum(["DRAFT", "RECONCILED"]).default("DRAFT"),
  components: z.array(invitComponentSchema).max(100),
  // Unknown is not zero. These are issuer-verified, cumulative PER-UNIT figures.
  taxEvidence: z.object({
    method: z.enum(["PENDING", "ISSUER_HISTORY", "CA_APPROVED"]).default("PENDING"),
    originalIssuePrice: money.nullable().default(null),
    cumulativeQualifyingPerUnit: money.nullable().default(null),
    previouslyTaxedPerUnit: money.nullable().default(null),
    caCostReduction: money.nullable().default(null),
    evidence: z.string().trim().max(4000).default(""),
  }).default({ method: "PENDING" }),
  bankReference: z.string().trim().max(300).default(""),
  reviewNotes: z.string().trim().max(4000).default(""),
}).superRefine((d, ctx) => {
  const problem = (message: string) => ctx.addIssue({ code: "custom", message });
  if (d.components.some(c => c.basis === "PER_UNIT") && d.eligibleUnits == null) problem("Per-unit figures require eligible units");
  if (d.gross != null && d.tds != null && d.tds > d.gross) problem("TDS cannot exceed gross");
  if (d.status === "RECONCILED") {
    if (!d.paymentDate || d.net == null || !d.bankReference) problem("Confirm the payment date, actual net receipt and bank evidence/reference to reconcile cash");
    if (d.gross != null && d.tds != null && d.net != null && Math.abs(roundMoney(d.gross - d.tds) - d.net) > 0.010001) problem("Gross less TDS must equal net (₹0.01 rounding tolerance)");
    if (d.gross != null && d.components.length && Math.abs(componentTotal(d) - d.gross) > 0.010001) problem("Components must add up to gross (₹0.01 tolerance); save a draft to review the split");
  }
  if (d.taxEvidence.method !== "PENDING" && !d.taxEvidence.evidence) problem("Retain the issuer evidence or documented CA approval for this tax allocation");
});
export type InvitDistribution = z.infer<typeof invitDistributionSchema>;
export type InvitComponent = z.infer<typeof invitComponentSchema>;
export const roundMoney = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const componentAmount = (c: InvitComponent, quantity: number | null) => roundMoney(c.amount * (c.basis === "PER_UNIT" ? quantity ?? 0 : 1));
export const componentTotal = (d: Pick<InvitDistribution, "components" | "eligibleUnits">) =>
  roundMoney(d.components.reduce((n, c) => n + componentAmount(c, d.eligibleUnits), 0));
export function invitFinancialYear(date: string) {
  const y = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);
  return `${y}-${String(y + 1).slice(2)}`;
}
export function invitTaxRule(date: string) {
  return date >= "2026-04-01" ? "2025 Act: 92(2)(k), 72(4)" :
    date >= "2023-04-01" ? "1961 Act: 56(2)(xii), 48" : "Historical period: CA review required";
}
export type InvitAuditRow = {
  id: string; kind: string; entryKind: string; supersedesId: string | null;
  data: Record<string, any>; createdAt?: unknown;
};
/** Select terminal records, never sum an original and its corrected replacement. */
export function activeInvitRows<T extends InvitAuditRow>(rows: T[]): T[] {
  const replaced = new Set(rows.map(r => r.supersedesId).filter(Boolean));
  return rows.filter(r => !replaced.has(r.id) && r.entryKind !== "REVERSAL");
}
export type InvitTrade = {
  id: string; date: string; action: "BUY" | "SELL"; quantity: number;
  amount: number; charges: number; isin: string;
};
export type InvitLot = {
  id: string; date: string; units: number; originalUnits: number;
  originalCost: number; remainingOriginalCost: number; knownAdjustedCost: number;
  adjustedTaxCost: number | null; pending: boolean;
};
export type InvitTaxAdjustment = {
  distributionId: string; lotId: string; units: number; costReduction: number | null;
  taxableCapital: number | null; rule: string; reason: string | null;
};
export type InvitSale = {
  id: string; date: string; quantity: number; netProceeds: number;
  originalCost: number; adjustedTaxCost: number | null; realisedTaxGain: number | null;
};

/** FIFO tax projection over original trade evidence and active distributions.
 * This does NOT overwrite acquisition costs, market values, statutory book
 * values or saved accounting gains. Replaying corrections is idempotent.
 */
export function calculateInvitLots(trades: InvitTrade[], distributions: Array<{ id: string; data: InvitDistribution }>) {
  const lots: InvitLot[] = [], sales: InvitSale[] = [], adjustments: InvitTaxAdjustment[] = [];
  const warnings: string[] = [];
  const events = [
    ...trades.map(t => ({ date: t.date, priority: t.action === "BUY" ? 0 : 1, trade: t, distribution: null as null | typeof distributions[number] })),
    ...distributions.filter(d => (d.data.recordDate || d.data.paymentDate) && d.data.status === "RECONCILED")
      .map(d => ({ date: (d.data.recordDate || d.data.paymentDate)!, priority: 2, trade: null as InvitTrade | null, distribution: d })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.priority - b.priority ||
    String(a.trade?.id || a.distribution?.id).localeCompare(String(b.trade?.id || b.distribution?.id)));
  let missingHistory = false;
  const taxedInYear = new Map<string, number>();
  for (const event of events) {
    const t = event.trade;
    if (t?.action === "BUY") {
      const cost = roundMoney(t.amount + t.charges);
      lots.push({ id: t.id, date: t.date, units: t.quantity, originalUnits: t.quantity,
        originalCost: cost, remainingOriginalCost: cost, knownAdjustedCost: cost,
        adjustedTaxCost: missingHistory ? null : cost, pending: missingHistory });
    } else if (t) {
      let left = t.quantity, originalCost = 0, adjustedCost = 0;
      let pending: boolean = missingHistory;
      for (const lot of lots) {
        if (left <= 1e-8) break;
        if (lot.units <= 0) continue;
        const qty = Math.min(left, lot.units), fraction = qty / lot.units;
        const orig = roundMoney(lot.remainingOriginalCost * fraction);
        const adj = roundMoney(lot.knownAdjustedCost * fraction);
        originalCost += orig; adjustedCost += adj; pending ||= lot.pending;
        lot.remainingOriginalCost = roundMoney(lot.remainingOriginalCost - orig);
        lot.knownAdjustedCost = roundMoney(lot.knownAdjustedCost - adj);
        lot.units -= qty; left -= qty;
        lot.adjustedTaxCost = lot.pending ? null : lot.knownAdjustedCost;
      }
      if (left > 1e-8) {
        missingHistory = pending = true;
        warnings.push(`Sale ${t.id}: purchase evidence is short by ${left} units; tax gain is pending.`);
      }
      const proceeds = roundMoney(t.amount - t.charges);
      sales.push({ id: t.id, date: t.date, quantity: t.quantity, netProceeds: proceeds,
        originalCost: roundMoney(originalCost), adjustedTaxCost: pending ? null : roundMoney(adjustedCost),
        realisedTaxGain: pending ? null : roundMoney(proceeds - adjustedCost) });
    } else if (event.distribution) {
      const { id, data: d } = event.distribution;
      const entitled = lots.filter(l => l.units > 1e-8);
      const qty = entitled.reduce((n, l) => n + l.units, 0);
      const capital = roundMoney(d.components.filter(c => c.category === "CAPITAL_REPAYMENT").reduce((n, c) => n + componentAmount(c, d.eligibleUnits), 0));
      const incompleteSplit = !d.components.length || d.gross == null || Math.abs(componentTotal(d) - d.gross) > 0.010001;
      if (incompleteSplit) {
        for (const lot of entitled) { lot.pending = true; lot.adjustedTaxCost = null; }
        warnings.push(`${d.reference}: component split is incomplete; cash is reconciled, but lot tax cost remains pending.`);
        continue;
      }
      if (!capital) continue;
      let reason: string | null = null, reduction: number | null = null, taxable: number | null = null;
      const year = invitFinancialYear(d.paymentDate || event.date), e = d.taxEvidence;
      if (!d.recordDate || missingHistory || !d.eligibleUnits || Math.abs(qty - d.eligibleUnits) > 1e-6) reason = "Record-date holdings do not reconcile to eligible units; confirm entitled lots.";
      else if (e.method === "CA_APPROVED" && e.caCostReduction != null && e.caCostReduction <= capital && e.evidence) {
        reduction = e.caCostReduction; taxable = roundMoney(capital - reduction);
        taxedInYear.set(year, (taxedInYear.get(year) || 0) + taxable / d.eligibleUnits);
      } else if (e.method === "ISSUER_HISTORY" && e.originalIssuePrice != null &&
        e.cumulativeQualifyingPerUnit != null && e.previouslyTaxedPerUnit != null && e.evidence &&
        (d.paymentDate || event.date) >= "2023-04-01") {
        const perUnit = Math.max(0, e.cumulativeQualifyingPerUnit - e.originalIssuePrice - e.previouslyTaxedPerUnit);
        const incremental = Math.max(0, perUnit - (taxedInYear.get(year) || 0));
        taxable = roundMoney(incremental * d.eligibleUnits);
        if (taxable > capital + 0.01) { taxable = null; reason = "Cumulative taxable amount exceeds this payout; reconcile the year's earlier distributions."; }
        else { reduction = roundMoney(capital - taxable); taxedInYear.set(year, perUnit); }
      } else reason = "Original issue price/cumulative issuer history or documented CA allocation is missing; cash can remain reconciled.";
      if (reduction != null && entitled.some(l => reduction! * l.units / qty > l.knownAdjustedCost + 0.01)) {
        reason = "Capital reduction exceeds a purchase lot's remaining tax cost; CA review required.";
        reduction = taxable = null;
      }
      let assigned = 0, assignedTax = 0;
      entitled.forEach((lot, index) => {
        const last = index === entitled.length - 1;
        const costReduction = reduction == null ? null : last ? roundMoney(reduction - assigned) : roundMoney(reduction * lot.units / qty);
        const taxableCapital = taxable == null ? null : last ? roundMoney(taxable - assignedTax) : roundMoney(taxable * lot.units / qty);
        assigned += costReduction || 0; assignedTax += taxableCapital || 0;
        if (costReduction == null) lot.pending = true;
        else lot.knownAdjustedCost = roundMoney(lot.knownAdjustedCost - costReduction);
        lot.adjustedTaxCost = lot.pending ? null : lot.knownAdjustedCost;
        adjustments.push({ distributionId: id, lotId: lot.id, units: lot.units,
          costReduction, taxableCapital, rule: invitTaxRule(d.paymentDate || event.date), reason });
      });
      if (reason) warnings.push(`${d.reference}: ${reason}`);
    }
  }
  return { lots, sales, adjustments, warnings };
}

export function invitPayoutMatches(a: InvitDistribution, b: InvitDistribution) {
  if (a.isin !== b.isin) return false;
  if (a.reference && b.reference && a.reference.toUpperCase() === b.reference.toUpperCase()) return true;
  if (a.recordDate && b.recordDate && a.recordDate === b.recordDate) return true;
  return !!a.paymentDate && a.paymentDate === b.paymentDate &&
    ((a.net != null && b.net != null && Math.abs(a.net - b.net) <= 0.01) ||
     (a.gross != null && b.gross != null && Math.abs(a.gross - b.gross) <= 0.01));
}
