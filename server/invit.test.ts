import test from "node:test";
import assert from "node:assert/strict";
import { activeInvitRows, calculateInvitLots, componentTotal, invitDistributionSchema,
  invitPayoutMatches, invitTaxRule, type InvitDistribution, type InvitTrade } from "../shared/invit";
import { invitTradeCashFlows } from "./invit-performance";
import { normalizeInvitPolicy } from "../shared/invit-access";

const distribution = (changes: Partial<InvitDistribution> = {}): InvitDistribution => invitDistributionSchema.parse({
  reference: "IndiGrid payout", isin: "INE219X23014", eligibleUnits: 1000,
  recordDate: "2026-07-01", paymentDate: "2026-07-15",
  gross: 4120, tds: null, net: 4120, status: "RECONCILED", bankReference: "Reviewed actual bank credit",
  components: [
    { label: "Interest", category: "INTEREST", amount: 3187.8, taxStatus: "TAXABLE" },
    { label: "Repayment of SPV debt", category: "CAPITAL_REPAYMENT", amount: 932.2 },
  ], ...changes,
});
const purchase: InvitTrade = { id: "purchase", isin: "INE219X23014", action: "BUY", date: "2026-04-01", quantity: 1000, amount: 150000, charges: 0 };
const sale: InvitTrade = { ...purchase, id: "sale", action: "SELL", date: "2026-08-01", amount: 160000 };
const approved = () => distribution({ taxEvidence: {
  method: "CA_APPROVED", caCostReduction: 932.2, evidence: "Synthetic documented CA allocation",
  originalIssuePrice: null, cumulativeQualifyingPerUnit: null, previouslyTaxedPerUnit: null,
} });
test("IndiGrid acceptance: original cost, entitled-lot reduction and subsequent sale gain", () => {
  const d = approved();
  const beforeSale = calculateInvitLots([purchase], [{ id: "payout", data: d }]);
  assert.equal(beforeSale.lots[0].originalCost, 150000);
  assert.equal(beforeSale.lots[0].adjustedTaxCost, 149067.8);
  assert.equal(beforeSale.adjustments[0].costReduction, 932.2);
  const afterSale = calculateInvitLots([purchase, sale], [{ id: "payout", data: d }]);
  assert.equal(afterSale.sales[0].realisedTaxGain, 10932.2);
  assert.equal(afterSale.sales[0].originalCost, 150000);
});
test("unknown TDS remains null; cash reconciles independently from tax history", () => {
  const d = distribution();
  assert.equal(d.tds, null);
  const r = calculateInvitLots([purchase, sale], [{ id: "payout", data: d }]);
  assert.equal(r.lots[0].adjustedTaxCost, null);
  assert.equal(r.sales[0].realisedTaxGain, null);
  assert.match(r.warnings.join(" "), /history/);
  assert.equal(d.status, "RECONCILED");
});
test("actual TDS and net reconcile to one paisa; unknown is never inferred as zero", () => {
  assert.equal(distribution({ tds: 300, net: 3820 }).tds, 300);
  assert.throws(() => distribution({ tds: 300, net: 4120 }), /Gross less TDS/);
  assert.throws(() => distribution({ gross: 4130 }), /Components/);
  assert.equal(distribution({ status: "DRAFT", gross: 4130, net: null }).status, "DRAFT");
  assert.throws(() => distribution({ paymentDate: "2026-02-30" }));
});
test("per-unit figures preserve four-decimal precision until multiplied by units", () => {
  const d = distribution({ components: [
    { label: "Interest", category: "INTEREST", amount: 3.1878, basis: "PER_UNIT", taxStatus: "TAXABLE" },
    { label: "Debt repayment", category: "CAPITAL_REPAYMENT", amount: .9322, basis: "PER_UNIT", taxStatus: "PENDING" },
  ] });
  assert.equal(componentTotal(d), 4120);
  assert.equal(d.components[0].amount, 3.1878);
});
test("issuer cumulative history includes prior holders and earlier-year tax", () => {
  const d = distribution({ taxEvidence: { method: "ISSUER_HISTORY", originalIssuePrice: 100,
    cumulativeQualifyingPerUnit: 100.5, previouslyTaxedPerUnit: .2, caCostReduction: null, evidence: "Verified issuer history including previous holders" } });
  const r = calculateInvitLots([purchase], [{ id: "payout", data: d }]);
  assert.equal(r.adjustments[0].taxableCapital, 300);
  assert.equal(r.adjustments[0].costReduction, 632.2);
  assert.equal(r.lots[0].adjustedTaxCost, 149367.8);
});
test("same-year cumulative specified sums do not tax an earlier payout twice", () => {
  const d = distribution({ taxEvidence: { method: "ISSUER_HISTORY", originalIssuePrice: 100,
    cumulativeQualifyingPerUnit: 100.3, previouslyTaxedPerUnit: 0, caCostReduction: null, evidence: "Verified issuer" } });
  const next = { ...d, reference: "next", recordDate: "2026-08-01", paymentDate: "2026-08-15",
    taxEvidence: { ...d.taxEvidence, cumulativeQualifyingPerUnit: 100.5 } };
  const r = calculateInvitLots([purchase], [{ id: "a", data: d }, { id: "b", data: next }]);
  assert.deepEqual(r.adjustments.map(a => a.taxableCapital), [300, 200]);
});
test("later purchases are not entitled to an earlier record-date reduction", () => {
  const later = { ...purchase, id: "later", date: "2026-07-10" };
  const r = calculateInvitLots([purchase, later], [{ id: "payout", data: approved() }]);
  assert.equal(r.lots[0].adjustedTaxCost, 149067.8);
  assert.equal(r.lots[1].adjustedTaxCost, 150000);
});
test("mismatched entitlement, missing split and missing record date leave tax pending", () => {
  for (const d of [approved(), distribution({ components: [], taxEvidence: approved().taxEvidence }), approved()]) {
    const changed = d.components.length ? { ...d, eligibleUnits: 1200 } : d;
    const r = calculateInvitLots([purchase], [{ id: "payout", data: changed }]);
    assert.equal(r.lots[0].adjustedTaxCost, null);
  }
  assert.equal(calculateInvitLots([purchase], [{ id: "payout", data: { ...approved(), recordDate: null } }]).lots[0].adjustedTaxCost, null);
});
test("correction and reversal replay tax costs exactly once without mutating evidence", () => {
  const original = { id: "original", kind: "DISTRIBUTION", entryKind: "ORIGINAL", supersedesId: null, data: approved() };
  const correction = { ...original, id: "correction", entryKind: "CORRECTION", supersedesId: original.id,
    data: { ...approved(), taxEvidence: { ...approved().taxEvidence, caCostReduction: 500 } } };
  const selected = activeInvitRows([original, correction]);
  assert.equal(calculateInvitLots([purchase], selected).lots[0].adjustedTaxCost, 149500);
  const reversal = { ...correction, id: "reversal", entryKind: "REVERSAL", supersedesId: correction.id };
  assert.equal(calculateInvitLots([purchase], activeInvitRows([original, correction, reversal])).lots[0].adjustedTaxCost, 150000);
  assert.equal(original.data.taxEvidence.caCostReduction, 932.2);
});
test("bank and annual statements suggest one payment despite different references", () => {
  const annual = distribution({ reference: "Form77 line 2" });
  const bank = distribution({ reference: "Bank credit ABC", recordDate: null, gross: null, components: [] });
  assert.equal(invitPayoutMatches(annual, bank), true);
  assert.equal(invitPayoutMatches(annual, { ...bank, isin: "INE000000000" }), false);
});
test("tax law versions are explicit; historical periods are not relabelled", () => {
  assert.match(invitTaxRule("2026-04-01"), /92\(2\)\(k\)/);
  assert.match(invitTaxRule("2025-03-01"), /56\(2\)\(xii\)/);
  assert.match(invitTaxRule("2022-03-01"), /CA review/);
});
test("trade performance projection preserves charges and removes reversed trades", () => {
  const row: any = { id: "trade", assetType: "invit", action: "BUY", tradeDate: "2026-08-01", quantity: 10,
    amount: 1000, charges: 20, entityId: "holder", portfolioId: "portfolio", createdAt: new Date() };
  const p = { id: "portfolio", tenantId: "tenant", entityId: "holder" };
  assert.equal(invitTradeCashFlows(p, [row], [])[0].amount, 1020);
  assert.equal(invitTradeCashFlows(p, [row, { ...row, id: "inverse", reversalOfTransactionId: row.id }], []).length, 0);
  assert.notEqual(normalizeInvitPolicy("tenant_id = current_setting('x')"), normalizeInvitPolicy("tenant_id = current_setting('x') OR true"));
});
