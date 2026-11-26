import { activeAifRecords, aifSetupSchema, cents, type AifRecord, type AifDistribution } from "@shared/aif-distributions";
import { snapshotDateToIso } from "@shared/snapshot-date";
import { activeCashFlows, cashFlowScopeIssue, type CashFlowScope, type PmsCashFlowForXirr } from "./pms-cash-flow-xirr";

const calls = new Set(["INVESTMENT", "CONTRIBUTION"]);
const principal = new Set(["PRINCIPAL_REPAYMENT", "CAPITAL_DISTRIBUTION"]);
const receipts = new Set([...principal, "WITHDRAWAL", "DISTRIBUTION", "DIVIDEND", "INTEREST"]);

// Individually approved complete capital ledgers. Never apply by fund name,
// to another owner, or to a newly created replacement portfolio.
export const reviewedAlternativeCapitalScopes = [
  { tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55", entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
    portfolioId: "d3da08b9-80bf-4fdf-92f0-cf9a728f9fb6", baselineDate: "2021-07-14",
    commitment: 20000000, capitalPaid: 20000000, capitalReturned: 20000000 },
  { tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55", entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
    portfolioId: "c0350bbe-7e3e-45c9-8dd7-0bdd656b47a5", baselineDate: "2021-07-07",
    commitment: 20000000, capitalPaid: 20000000, capitalReturned: 6072777 },
  // September statement reconciles six drawdowns and five principal repayments.
  // The setup is the first drawdown, already present in the dated ledger.
  { tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55", entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
    portfolioId: "1797329a-e295-42a7-8e85-89d0afe91d98", baselineDate: "2021-10-01",
    commitment: 30000000, capitalPaid: 9750000, capitalReturned: 0 },
] as const;

/** Report as at the saved valuation, not today's ledger balance. Never substitute
 * holdings cost for calls, cash receipts for realized gain, or held units for allotments. */
export function alternativesFundStatement(input: {
  tenantId?: string;
  scope: CashFlowScope;
  valuationDate: string | null;
  value: number | null;
  purchase: { quantity: number | null; marketPrice: number | null; gainValue: number | null };
  flows: PmsCashFlowForXirr[];
  records: (AifRecord & { cashFlowId: string | null })[];
}) {
  const { scope, purchase } = input;
  const asOf = snapshotDateToIso(input.valuationDate);
  const active = activeCashFlows(input.flows, false);
  const rows = asOf ? active.filter(flow => flow.date <= asOf) : [];
  const validHistory = !!asOf && active.every(flow => {
    const date = snapshotDateToIso(flow.date);
    return date === flow.date && (flow.date > asOf || (
      !cashFlowScopeIssue(flow, scope) && Number.isFinite(flow.amount) && flow.amount > 0
    ));
  });
  const recordedReceipts = validHistory ? rows.filter(flow => receipts.has(flow.type)) : [];
  const records = activeAifRecords(input.records.filter(record =>
    record.entityId === scope.entityId && scope.portfolioIds?.includes(record.portfolioId)));
  const setups = records.filter(record => record.kind === "SETUP");
  const parsed = setups.length === 1 ? aifSetupSchema.safeParse(setups[0].data) : null;
  const setup = parsed?.success && asOf && parsed.data.baselineDate <= asOf ? parsed.data : null;
  const reviewed = !!setup && reviewedAlternativeCapitalScopes.some(review =>
    review.tenantId === input.tenantId && review.entityId === scope.entityId &&
    scope.currency === "INR" && scope.portfolioIds?.length === 1 &&
    scope.portfolioIds[0] === review.portfolioId &&
    setup.baselineDate === review.baselineDate && setup.commitment === review.commitment &&
    setup.capitalPaid === review.capitalPaid && setup.capitalReturned === review.capitalReturned &&
    rows.some(flow => calls.has(flow.type) && flow.date === review.baselineDate) &&
    !rows.some(flow => flow.date < review.baselineDate) &&
    rows.every(flow => flow.tenantId === input.tenantId));
  const later = reviewed ? rows : setup ? rows.filter(flow => flow.date > setup.baselineDate) : [];
  const cashFlowByRecord = new Map(input.records.map(record => [record.id, record.cashFlowId]));
  const linkedReceipts = records.filter(record => record.kind === "DISTRIBUTION").map(record => ({
    id: cashFlowByRecord.get(record.id), data: record.data as AifDistribution,
  }));
  const distributions = new Map(linkedReceipts.filter(row => row.id).map(row => [row.id, row.data]));
  let returned = reviewed ? 0 : setup ? cents(setup.capitalReturned) : null;
  for (const flow of later.filter(flow => receipts.has(flow.type))) {
    if (returned == null) break;
    const aif = flow.id ? distributions.get(flow.id) : null;
    if (principal.has(flow.type)) returned += cents(flow.amount);
    else if (aif?.status === "FINAL") {
      for (const part of aif.components) {
        if (part.kind === "RETURN_OF_CAPITAL") returned += cents(part.amount);
      }
    } else if (reviewed && aif?.status === "PROVISIONAL" && aif.components.length &&
      aif.components.every(part => ["INTEREST", "OTHER_INCOME", "CAPITAL_GAIN", "PREVIOUS_INCOME"].includes(part.kind))) {
      // Complete capital history was approved separately from tax classification.
      // An explicitly income-only provisional receipt is not missing principal.
    } else if (!["DIVIDEND", "INTEREST"].includes(flow.type)) returned = null;
  }
  // A corrected or missing ledger link cannot prove the classification of cash returned.
  if (!validHistory || (setup && linkedReceipts.some(({ id, data: record }) =>
    record.receiptDate > setup.baselineDate && record.receiptDate <= asOf! &&
    (!id || !later.some(flow => flow.id === id && flow.date === record.receiptDate &&
      flow.amount > 0 && cents(flow.amount) === cents(record.netReceipt)))))) returned = null;

  const called = setup && validHistory
    ? (reviewed ? 0 : cents(setup.capitalPaid)) + later.filter(flow => calls.has(flow.type)).reduce((sum, flow) => sum + cents(flow.amount), 0)
    : null;
  const value = asOf && input.value != null && Number.isFinite(input.value) ? input.value : null;
  return {
    asOfDate: asOf,
    capitalBasis: reviewed
      ? "User-confirmed complete dated capital history. Opening capital figures are excluded to avoid double-counting; original records are retained. Provisional income classifications remain provisional."
      : null,
    unavailableReasons: {
      unitsAllotted: "Lifetime units allotted are not recorded. Current or opening units do not establish total allotments.",
      realized: "A complete realized gain/loss breakdown is not recorded. Cash distributions include capital repayments and are not a substitute.",
      totalGain: "Total gain/loss needs a complete realized gain/loss breakdown on the same basis as the unrealized figure.",
      returned: returned == null ? "The opening capital and distribution classifications do not establish reliable returned capital. Open the fund to review the evidence." : null,
      netInvested: called == null || returned == null ? "Net capital invested needs reliable called capital less returned capital." : null,
    },
    commitment: setup?.commitment ?? null,
    called: called == null ? null : called / 100,
    outstanding: setup && called != null && called <= cents(setup.commitment) ? (cents(setup.commitment) - called) / 100 : null,
    returned: returned == null ? null : returned / 100,
    netInvested: called != null && returned != null ? (called - returned) / 100 : null,
    unitsHeld: asOf ? purchase.quantity : null,
    navPerUnit: asOf && purchase.quantity != null && purchase.marketPrice != null && purchase.marketPrice > 0
      ? purchase.marketPrice : null,
    value,
    distributions: recordedReceipts.length ? recordedReceipts.reduce((sum, flow) => sum + cents(flow.amount), 0) / 100 : null,
    unrealized: value != null ? purchase.gainValue : null,
  };
}
