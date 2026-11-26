import assert from "node:assert/strict";
import test from "node:test";
import { alternativesFundStatement, reviewedAlternativeCapitalScopes } from "./alternatives-fund-statement";

type Input = Parameters<typeof alternativesFundStatement>[0];
type RecordRow = Input["records"][number];
const base: Input = {
  valuationDate: "31-Oct-2026",
  scope: { entityId: "owner", currency: "INR", portfolioIds: ["fund", "reimport"] },
  value: 1020,
  purchase: { quantity: 10, marketPrice: 102, gainValue: 20 },
  flows: [],
  records: [],
};
const record = (partial: Partial<RecordRow>): RecordRow => ({
  id: "setup", kind: "SETUP", entryKind: "ORIGINAL", supersedesId: null,
  portfolioId: "fund", entityId: "owner", cashFlowId: null, actorUserId: "actor", createdAt: "2026-10-01",
  data: {
    baselineDate: "2026-09-30", commitment: 2000, capitalPaid: 800, capitalReturned: 100,
    units: 9, accountingPolicy: "PERSONAL", category: "II", policyNotes: "Reviewed opening statement",
  },
  ...partial,
});
const flow = (partial: Partial<Input["flows"][number]>): Input["flows"][number] => ({
  id: "call", type: "INVESTMENT", date: "2026-10-01", amount: 250,
  portfolioId: "reimport", entityId: "owner", currency: "INR", ...partial,
});

test("uses the saved valuation and does not infer fund capital or receipts from purchase cost", () => {
  const row = alternativesFundStatement(base);
  assert.equal(row.asOfDate, "2026-10-31");
  assert.equal(row.value, 1020);
  assert.equal(row.unitsHeld, 10);
  assert.equal(row.navPerUnit, 102);
  assert.equal(row.unrealized, 20);
  assert.equal(row.commitment, null);
  assert.equal(row.called, null);
  assert.equal(row.distributions, null);
  assert.equal(alternativesFundStatement({ ...base, valuationDate: null }).value, null);
  assert.equal(alternativesFundStatement({ ...base, value: 0 }).value, 0);
});

test("uses a reviewed baseline and only effective movements through the valuation date", () => {
  const row = alternativesFundStatement({
    ...base,
    records: [
      record({}),
      record({ id: "notice", kind: "DISTRIBUTION", cashFlowId: "receipt", data: {
        status: "FINAL", receiptDate: "2026-10-15", netReceipt: 135,
        components: [{ kind: "RETURN_OF_CAPITAL", amount: 90 }, { kind: "CAPITAL_GAIN", amount: 60 }],
      } }),
      record({ id: "unrelated", entityId: "other-owner" }),
    ],
    flows: [
      flow({ id: "baseline", date: "2026-09-30", amount: 800 }),
      flow({}),
      flow({ id: "corrected", entryKind: "CORRECTION", supersedesId: "call", amount: 200 }),
      flow({ id: "later", date: "2026-11-01", amount: 50 }),
      flow({ id: "receipt", date: "2026-10-15", type: "DISTRIBUTION", amount: 135, grossAmount: 150 }),
      flow({ id: "paid-back", type: "PRINCIPAL_REPAYMENT", amount: 10 }),
      flow({ id: "voided", type: "PRINCIPAL_REPAYMENT", amount: 20 }),
      flow({ id: "reversed", type: "PRINCIPAL_REPAYMENT", amount: 20, entryKind: "REVERSAL", supersedesId: "voided" }),
    ],
  });
  assert.equal(row.commitment, 2000);
  assert.equal(row.called, 1000);
  assert.equal(row.outstanding, 1000);
  assert.equal(row.returned, 200);
  assert.equal(row.netInvested, 800);
  assert.equal(row.distributions, 145);
  assert.equal(row.unitsHeld, 10); // Not the opening unit count.
});

test("shows cash receipts separately from unresolved principal or inconsistent capital evidence", () => {
  const input = { ...base, records: [record({})], flows: [flow({ type: "DISTRIBUTION" })] };
  const row = alternativesFundStatement(input);
  assert.equal(row.distributions, 250);
  assert.equal(row.returned, null);
  assert.equal(row.netInvested, null);
  const conflict = alternativesFundStatement({ ...input, flows: [flow({ type: "DISTRIBUTION", currency: "USD" })] });
  assert.equal(conflict.distributions, null);
  assert.equal(conflict.called, null);
  const unlinked = alternativesFundStatement({
    ...input,
    flows: [],
    records: [...input.records, record({ id: "notice", kind: "DISTRIBUTION", data: {
      status: "FINAL", receiptDate: "2026-10-05", netReceipt: 20, components: [],
    } })],
  });
  assert.equal(unlinked.returned, null);
});

function reviewedInput(index: 0 | 1): Input {
  const approved = reviewedAlternativeCapitalScopes[index];
  const amounts = index === 0
    ? [4000000, 3000000, 5000000, 3000000, 2600000, 2400000]
    : [4000000, 4000000, 2000000, 3000000, 1000000, 3000000, 3000000];
  const principalAmounts = index === 0
    ? [2003461.15, 1945985.97, 971088.33, 1507420.52, 966629.40, 619575.53, 1264618.17, 1498748.46, 1229779.95, 1420680.53, 800250.48]
    : [10196, 59221, 3627410, 20266, 248431, 84634, 100040, 280997, 298184, 308094, 388484, 646820];
  const scoped = (partial: Partial<Input["flows"][number]>) => flow({
    tenantId: approved.tenantId, entityId: approved.entityId, portfolioId: approved.portfolioId, ...partial,
  });
  const setup = record({ entityId: approved.entityId, portfolioId: approved.portfolioId, data: {
    baselineDate: approved.baselineDate, commitment: 20000000, capitalPaid: 20000000,
    capitalReturned: approved.capitalReturned, units: 200000,
    category: "II", accountingPolicy: "PERSONAL", policyNotes: "Original retained opening evidence",
  } });
  return {
    ...base, tenantId: approved.tenantId, valuationDate: "2026-09-30",
    scope: { entityId: approved.entityId, portfolioIds: [approved.portfolioId], currency: "INR" },
    records: [setup, record({ id: "income-notice", kind: "DISTRIBUTION",
      portfolioId: approved.portfolioId, entityId: approved.entityId, cashFlowId: "income",
      data: { status: "PROVISIONAL", receiptDate: "2026-07-07", netReceipt: 90,
        components: [{ kind: "INTEREST", amount: 100 }] } })],
    flows: [
      ...amounts.map((amount, i) => scoped({ id: `call-${i}`, amount,
        date: i === 0 ? approved.baselineDate : `202${i < 4 ? 2 : 3}-07-07` })),
      ...principalAmounts.map((amount, i) => scoped({ id: `principal-${i}`, type: "PRINCIPAL_REPAYMENT", amount, date: "2026-07-07" })),
      scoped({ id: "income", type: "DISTRIBUTION", date: "2026-07-07", amount: 90 }),
      scoped({ id: "old-error", type: "INVESTMENT", date: "2026-10-07", amount: 558498.79 }),
      scoped({ id: "correction", type: "PRINCIPAL_REPAYMENT", date: "2026-10-07",
        amount: 558498.79, entryKind: "CORRECTION", supersedesId: "old-error" }),
    ],
  };
}

test("approved Alteria and Kotak histories exclude overlapping opening balances, preserve sources and respect statement cutoff", () => {
  for (const index of [0, 1] as const) {
    const input = reviewedInput(index);
    const original = structuredClone(input);
    const result = alternativesFundStatement(input);
    assert.equal(result.called, 20000000);
    assert.equal(result.commitment, 20000000);
    assert.equal(result.outstanding, 0);
    assert.equal(result.returned, index === 0 ? 14228238.49 : 6072777);
    assert.equal(result.netInvested, index === 0 ? 5771761.51 : 13927223);
    assert.match(result.capitalBasis!, /User-confirmed/);
    assert.deepEqual(input, original);
  }
  const later = alternativesFundStatement({ ...reviewedInput(0), valuationDate: "2026-10-31" });
  assert.equal(later.called, 20000000); // Superseded incorrect investment never returns.
  assert.equal(later.returned, 14786737.28);
});

test("review approval never spreads to other tenants, owners, currencies, portfolios or changed openings", () => {
  const input = reviewedInput(0);
  for (const changed of [
    { ...input, tenantId: "other" },
    { ...input, scope: { ...input.scope, entityId: "other" } },
    { ...input, scope: { ...input.scope, currency: "USD" } },
    { ...input, scope: { ...input.scope, portfolioIds: ["replacement"] } },
    { ...input, scope: { ...input.scope, portfolioIds: [...input.scope.portfolioIds!, "extra"] } },
    { ...input, records: [{ ...input.records[0], data: { ...input.records[0].data, capitalPaid: 4000000 } }, input.records[1]] },
  ]) assert.equal(alternativesFundStatement(changed).capitalBasis, null);
  const conflict = { ...input, flows: input.flows.map((row, i) => i === 0 ? { ...row, currency: "USD" } : row) };
  assert.equal(alternativesFundStatement(conflict).called, null);
});

test("approval does not invent principal classifications or silently accept broken receipt links", () => {
  const input = reviewedInput(0);
  for (const records of [
    [input.records[0], { ...input.records[1], cashFlowId: null }],
    [input.records[0], { ...input.records[1], data: { ...input.records[1].data, components: [{ kind: "UNCLEAR", amount: 100 }] } }],
  ]) {
    const result = alternativesFundStatement({ ...input, records });
    assert.equal(result.called, 20000000);
    assert.equal(result.returned, null);
    assert.equal(result.netInvested, null);
    assert.equal(result.unitsHeld, 10);
  }
});

test("Emerging India matches the September statement without counting setup or superseded receipts twice", () => {
  const approved = reviewedAlternativeCapitalScopes[2];
  const scoped = (partial: Partial<Input["flows"][number]>) => flow({
    tenantId: approved.tenantId, entityId: approved.entityId, portfolioId: approved.portfolioId, ...partial,
  });
  const input: Input = {
    ...base, tenantId: approved.tenantId, valuationDate: "2026-09-30",
    scope: { entityId: approved.entityId, portfolioIds: [approved.portfolioId], currency: "INR" },
    records: [record({
      portfolioId: approved.portfolioId, entityId: approved.entityId,
      data: { baselineDate: approved.baselineDate, commitment: approved.commitment,
        capitalPaid: approved.capitalPaid, capitalReturned: 0, units: 97.5,
        category: "I", accountingPolicy: "PERSONAL", policyNotes: "First drawdown" },
    }), record({
      id: "income", kind: "DISTRIBUTION", portfolioId: approved.portfolioId,
      entityId: approved.entityId, cashFlowId: "income",
      data: { status: "PROVISIONAL", receiptDate: "2022-01-13", netReceipt: 183562.77,
        components: [{ kind: "INTEREST", amount: 213153.47 }] },
    }), record({
      id: "old-notice", kind: "DISTRIBUTION", portfolioId: approved.portfolioId,
      entityId: approved.entityId, cashFlowId: "old-receipt",
      data: { status: "FINAL", receiptDate: "2026-07-07", netReceipt: 1007708,
        components: [{ kind: "RETURN_OF_CAPITAL", amount: 757575.75 }] },
    }), record({
      id: "new-notice", kind: "DISTRIBUTION", entryKind: "CORRECTION", supersedesId: "old-notice",
      portfolioId: approved.portfolioId, entityId: approved.entityId, cashFlowId: "new-receipt",
      data: { status: "FINAL", receiptDate: "2026-07-27", netReceipt: 250132.25,
        components: [{ kind: "INTEREST", amount: 267281 }] },
    })],
    flows: [
      ...[
        ["2021-10-01", 9750000], ["2021-10-26", 6810000], ["2021-11-25", 6825000],
        ["2022-03-22", 2565000], ["2023-09-12", 1050000], ["2024-06-18", 3000000],
      ].map(([date, amount], i) => scoped({ id: `call-${i}`, date: String(date), amount: Number(amount) })),
      ...[
        ["2025-02-06", 6060607], ["2025-05-09", 1515151.52], ["2025-10-31", 878788],
        ["2026-01-22", 5303030], ["2026-07-24", 757575.75],
      ].map(([date, amount], i) => scoped({ id: `principal-${i}`, type: "PRINCIPAL_REPAYMENT",
        date: String(date), amount: Number(amount) })),
      scoped({ id: "income", type: "DISTRIBUTION", date: "2022-01-13", amount: 183562.77 }),
      scoped({ id: "old-receipt", type: "DISTRIBUTION", date: "2026-07-07", amount: 1007708 }),
      scoped({ id: "new-receipt", type: "DISTRIBUTION", date: "2026-07-27", amount: 250132.25,
        entryKind: "CORRECTION", supersedesId: "old-receipt" }),
      scoped({ id: "future", type: "PRINCIPAL_REPAYMENT", date: "2026-10-01", amount: 100 }),
    ],
  };
  const original = structuredClone(input);
  const result = alternativesFundStatement(input);
  assert.equal(result.called, 30000000);
  assert.equal(result.returned, 14515152.27);
  assert.equal(result.netInvested, 15484847.73);
  assert.equal(result.outstanding, 0);
  assert.match(result.capitalBasis!, /User-confirmed/);
  assert.deepEqual(input, original);
  assert.equal(alternativesFundStatement({ ...input, tenantId: "another-tenant" }).capitalBasis, null);
  assert.equal(alternativesFundStatement({
    ...input, scope: { ...input.scope, entityId: "another-owner" },
  }).capitalBasis, null);
  assert.equal(alternativesFundStatement({
    ...input, records: [{ ...input.records[0], data: { ...input.records[0].data, capitalPaid: 1 } }, ...input.records.slice(1)],
  }).capitalBasis, null);
  assert.equal(alternativesFundStatement({
    ...input, flows: input.flows.map(f => f.id === "income" ? { ...f, amount: 1 } : f),
  }).netInvested, null);
});
