import assert from "node:assert/strict";
import test from "node:test";
import { alternativesFundStatement } from "./alternatives-fund-statement";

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
