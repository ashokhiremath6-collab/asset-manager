import { z } from "zod";
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s, "Invalid date");
const money = z.number().finite().nonnegative().max(1e12).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 0.001, "Use at most two decimal places");
export const componentKinds = ["INTEREST", "OTHER_INCOME", "CAPITAL_GAIN", "RETURN_OF_CAPITAL", "PREVIOUS_INCOME", "UNCLEAR"] as const;
export const aifComponentSchema = z.object({
  kind: z.enum(componentKinds), amount: money, character: z.string().max(150).default(""),
  description: z.string().max(500).default(""), allocationId: z.string().optional(),
}).superRefine((c, ctx) => {
  if (["OTHER_INCOME", "CAPITAL_GAIN"].includes(c.kind) && !c.character.trim()) ctx.addIssue({ code: "custom", message: "State the fund's tax character", path: ["character"] });
  if (c.kind === "UNCLEAR" && !c.description.trim()) ctx.addIssue({ code: "custom", message: "Describe the unclear component", path: ["description"] });
  if (c.kind === "PREVIOUS_INCOME" && !c.allocationId) ctx.addIssue({ code: "custom", message: "Select the earlier allocation; do not record new income", path: ["allocationId"] });
});
export const aifDistributionSchema = z.object({
  distributionDate: date, receiptDate: date, reference: z.string().trim().min(1, "Enter the statement or bank transaction reference.").max(150, "Keep the statement reference to 150 characters or fewer."),
  currency: z.string().regex(/^[A-Z]{3}$/), status: z.enum(["FINAL", "PROVISIONAL"]),
  components: z.array(aifComponentSchema).max(30), withholding: money, deductions: money,
  deductionsDescription: z.string().max(500).default(""), netReceipt: money.refine(n => n > 0),
  taxYear: z.string().max(30).default(""), taxReference: z.string().max(150).default(""),
  unresolvedReason: z.string().max(1000).default(""), cancelledUnits: z.number().finite().nonnegative(),
  unitCost: money.nullable().default(null), capitalReviewReason: z.string().max(1000).default(""),
  bankAccountId: z.string().trim().default(""), bankTreatment: z.enum(["NO_BANK_LINK", "NEW_CREDIT", "ALREADY_IN_BALANCE"]).default("NO_BANK_LINK"),
  bankEvidence: z.string().max(500).default(""), existingCashFlowId: z.string().nullable().default(null),
  attachmentId: z.string().nullable().default(null),
}).superRefine((v, ctx) => {
  const rec = reconciliation(v);
  if (v.status === "FINAL" && (rec.difference !== 0 || !v.components.length || v.components.some(c => c.kind === "UNCLEAR"))) ctx.addIssue({ code: "custom", message: "Final entries require a complete, classified and reconciled breakdown" });
  if (v.status === "PROVISIONAL" && !v.unresolvedReason.trim()) ctx.addIssue({ code: "custom", message: "Give a reason for the provisional breakdown", path: ["unresolvedReason"] });
  if (v.deductions > 0 && !v.deductionsDescription.trim()) ctx.addIssue({ code: "custom", message: "Describe documented deductions" });
  if (v.bankTreatment === "NO_BANK_LINK") {
    if (v.bankAccountId || v.bankEvidence.trim()) ctx.addIssue({ code: "custom", message: "Remove the bank details to record this distribution without a bank link.", path: ["bankAccountId"] });
  } else {
    if (!v.bankAccountId) ctx.addIssue({ code: "custom", message: "Select the bank account that received the payment.", path: ["bankAccountId"] });
    if (v.bankTreatment === "ALREADY_IN_BALANCE" && !v.bankEvidence.trim()) ctx.addIssue({ code: "custom", message: "Reference the existing bank credit/balance evidence", path: ["bankEvidence"] });
  }
});
export const aifSetupSchema = z.object({
  baselineDate: date, commitment: money, capitalPaid: money, capitalReturned: money,
  units: z.number().finite().nonnegative(), accountingPolicy: z.enum(["PERSONAL", "TRUST", "COMPANY"]),
  policyNotes: z.string().trim().min(1).max(1000), category: z.enum(["I", "II"]),
}).refine(v => v.capitalReturned <= v.capitalPaid, "Opening returned capital exceeds capital paid");
export const aifTaxSchema = z.object({
  taxYear: z.string().trim().min(1).max(30), date, form: z.string().trim().min(1).max(100),
  reference: z.string().trim().min(1).max(150), character: z.string().trim().min(1).max(150),
  income: money, loss: money, withholding: money, alreadyRecorded: z.boolean(),
  recordedReference: z.string().max(500).default(""), attachmentId: z.string().nullable().default(null),
}).refine(v => !v.alreadyRecorded || !!v.recordedReference.trim(), "Reference the prior income record");
export type AifDistribution = z.infer<typeof aifDistributionSchema>;
export type AifSetup = z.infer<typeof aifSetupSchema>;
export type AifTax = z.infer<typeof aifTaxSchema>;
export const cents = (v: number) => Math.round(v * 100);
export function reconciliation(v: Pick<AifDistribution, "components" | "withholding" | "deductions" | "netReceipt">) {
  const gross = v.components.reduce((n, c) => n + cents(c.amount), 0);
  const expected = gross - cents(v.withholding) - cents(v.deductions);
  return { gross: gross / 100, expectedNet: expected / 100, difference: (expected - cents(v.netReceipt)) / 100 };
}
export type AifRecord = { id: string; kind: "SETUP" | "DISTRIBUTION" | "TAX"; entryKind: string; supersedesId: string | null; data: any; createdAt: any; actorUserId: string; entityId: string; portfolioId: string };
export function activeAifRecords(rows: AifRecord[]) {
  const parents = new Set(rows.map(r => r.supersedesId).filter(Boolean));
  return rows.filter(r => !parents.has(r.id) && r.entryKind !== "REVERSAL");
}
export function aifSummary(rows: AifRecord[], explicitCapitalCalls?: number) {
  const active = activeAifRecords(rows);
  const byId = new Map(rows.map(r => [r.id, r]));
  const root = (id: string): string => {
    const seen = new Set<string>();
    while (byId.get(id)?.supersedesId && !seen.has(id)) { seen.add(id); id = byId.get(id)!.supersedesId!; }
    return id;
  };
  const setup = active.find(r => r.kind === "SETUP")?.data as AifSetup | undefined;
  let returned = setup?.capitalReturned || 0, incomePaid = 0, previouslyAllocatedPaid = 0, withholding = 0, cash = 0, unitsCancelled = 0;
  const cleared: Record<string, number> = {};
  for (const r of active.filter(r => r.kind === "DISTRIBUTION")) {
    const d = r.data as AifDistribution; cash += cents(d.netReceipt); withholding += cents(d.withholding); unitsCancelled += d.cancelledUnits;
    for (const c of d.components) {
      if (c.kind === "RETURN_OF_CAPITAL") returned += c.amount;
      if (["INTEREST", "OTHER_INCOME", "CAPITAL_GAIN"].includes(c.kind)) incomePaid += cents(c.amount);
      if (c.kind === "PREVIOUS_INCOME") { previouslyAllocatedPaid += cents(c.amount); const allocation = root(c.allocationId!); cleared[allocation] = (cleared[allocation] || 0) + cents(c.amount); }
    }
  }
  const taxes = active.filter(r => r.kind === "TAX");
  const incomeAllocated = taxes.reduce((n, r) => n + cents(r.data.income), 0);
  const paidCapital = explicitCapitalCalls ?? setup?.capitalPaid ?? 0;
  return { commitment: setup?.commitment ?? null, capitalPaid: paidCapital, capitalReturned: returned,
    unreturnedCapital: (cents(paidCapital) - cents(returned)) / 100, unitsHeld: setup ? setup.units - unitsCancelled : null,
    incomeAllocated: incomeAllocated / 100, incomePaid: incomePaid / 100, previouslyAllocatedPaid: previouslyAllocatedPaid / 100,
    netCashReceived: cash / 100, withholding: withholding / 100,
    allocationWithholding: taxes.reduce((n, r) => n + cents(r.data.withholding), 0) / 100,
    allocations: taxes.map(r => ({ id: r.id, ...r.data, aliasIds: rows.filter(a => a.kind === "TAX" && root(a.id) === root(r.id)).map(a => a.id), unpaid: (cents(r.data.income) - (cleared[root(r.id)] || 0)) / 100 })),
    unclassified: active.filter(r => r.kind === "DISTRIBUTION" && (r.data.status === "PROVISIONAL" || r.data.components.some((c: any) => c.kind === "UNCLEAR"))),
  };
}
