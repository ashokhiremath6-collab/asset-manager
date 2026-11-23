import { activeAifRecords, aifSetupSchema, cents, type AifRecord, type AifDistribution } from "@shared/aif-distributions";
import { snapshotDateToIso } from "@shared/snapshot-date";
import { activeCashFlows, cashFlowScopeIssue, type CashFlowScope, type PmsCashFlowForXirr } from "./pms-cash-flow-xirr";

const calls = new Set(["INVESTMENT", "CONTRIBUTION"]);
const principal = new Set(["PRINCIPAL_REPAYMENT", "CAPITAL_DISTRIBUTION"]);
const receipts = new Set([...principal, "WITHDRAWAL", "DISTRIBUTION", "DIVIDEND", "INTEREST"]);

/** Report as at the saved valuation, not today's ledger balance. Never substitute
 * holdings cost for calls, cash receipts for realized gain, or held units for allotments. */
export function alternativesFundStatement(input: {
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
  const later = setup ? rows.filter(flow => flow.date > setup.baselineDate) : [];
  const cashFlowByRecord = new Map(input.records.map(record => [record.id, record.cashFlowId]));
  const linkedReceipts = records.filter(record => record.kind === "DISTRIBUTION").map(record => ({
    id: cashFlowByRecord.get(record.id), data: record.data as AifDistribution,
  }));
  const distributions = new Map(linkedReceipts.filter(row => row.id).map(row => [row.id, row.data]));
  let returned = setup ? cents(setup.capitalReturned) : null;
  for (const flow of later.filter(flow => receipts.has(flow.type))) {
    if (returned == null) break;
    const aif = flow.id ? distributions.get(flow.id) : null;
    if (principal.has(flow.type)) returned += cents(flow.amount);
    else if (aif?.status === "FINAL") {
      for (const part of aif.components) {
        if (part.kind === "RETURN_OF_CAPITAL") returned += cents(part.amount);
      }
    } else if (!["DIVIDEND", "INTEREST"].includes(flow.type)) returned = null;
  }
  // A corrected or missing ledger link cannot prove the classification of cash returned.
  if (!validHistory || (setup && linkedReceipts.some(({ id, data: record }) =>
    record.receiptDate > setup.baselineDate && record.receiptDate <= asOf! &&
    (!id || !later.some(flow => flow.id === id && flow.date === record.receiptDate &&
      flow.amount > 0 && cents(flow.amount) === cents(record.netReceipt)))))) returned = null;

  const called = setup && validHistory
    ? cents(setup.capitalPaid) + later.filter(flow => calls.has(flow.type)).reduce((sum, flow) => sum + cents(flow.amount), 0)
    : null;
  const value = asOf && input.value != null && Number.isFinite(input.value) ? input.value : null;
  return {
    asOfDate: asOf,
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
