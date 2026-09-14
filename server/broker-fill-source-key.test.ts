import test from "node:test";
import assert from "node:assert/strict";
import { brokerFillSourceKey } from "./broker-fill-source-key";
import { buildDirectEquityCompleteHistory, buildDirectEquitySnapshotQuantityChecks } from "./direct-equity-complete-history";
import { buildHoldingLedgerCashFlows } from "./holding-xirr-cashflows";

const cases = [
  ["Adani Ports", [64, 21, 21, 12], 118],
  ["Bajaj Auto", [8, 2, 4, 1, 1, 1], 17],
  ["Bajaj Finance", [132, 49], 181],
  ["Bajaj Finserv", [62, 2, 36], 100],
  ["Coal India", [1, 255, 1, 17, 20, 197], 491],
  ["Tech Mahindra", [3, 26, 48, 21, 9, 1, 1, 16], 125],
] as const;
const fixture = (name: string, quantities: readonly number[], quantity: number) => {
  const holding = { id: name, companyName: name, entityId: "owner", isin: `SECURITY-${name}`,
    quantity, currentValue: quantity * 110, currency: "INR" };
  const transactions = quantities.map((q, i) => ({
    id: `${name}:${i}`, portfolioId: "book", entityId: "owner", appliedHoldingId: name,
    name, isin: holding.isin, currency: "INR", action: "BUY", tradeDate: "2026-08-17",
    quantity: q, price: 100, amount: q * 100, contractNoteImportId: "note",
    sourceFileHash: "file", brokerTradeId: "repeated-trade", brokerOrderId: `order-${i}`,
  }));
  return { holding, transactions };
};

for (const [name, quantities, quantity] of cases) {
  test(`${name}: both portfolio and position calculations retain every separate order`, () => {
    const { holding, transactions } = fixture(name, quantities, quantity);
    const report = buildDirectEquityCompleteHistory({ ledgerRows: transactions, holdings: [holding], terminalDate: "2026-09-14" });
    const row = report.currencies[0].securities[0];
    assert.equal(row.quantityReconciliation.ledgerQuantity, quantity);
    assert.equal(row.quantityReconciliation.status, "MATCHED");
    assert.equal(row.flows[0].amount, -quantity * 100);
    assert.notEqual(row.xirrPct, null);
    const flows = buildHoldingLedgerCashFlows({ holding, portfolioId: "book", transactions, allowIdentityMatch: true });
    assert.ok(flows);
    assert.equal(flows.reduce((sum, f) => sum + f.amount, 0), -quantity * 100);
  });
}

test("repeated identical source rows deduplicate, but other securities and owners never do", () => {
  const all = cases.map(([name, qs, q]) => fixture(name, qs, q));
  const transactions = all.flatMap(f => f.transactions);
  const report = buildDirectEquityCompleteHistory({
    ledgerRows: [...transactions, { ...transactions[0], id: "duplicate" }],
    holdings: all.map(f => f.holding), terminalDate: "2026-09-14",
  });
  assert.equal(report.currencies[0].securities.length, 6);
  assert.ok(report.currencies[0].securities.every(s => s.quantityReconciliation.status === "MATCHED"));
  const base = transactions[0];
  assert.equal(brokerFillSourceKey(base), brokerFillSourceKey({ ...base }));
  for (const changes of [{ entityId: "other" }, { portfolioId: "other" }, { currency: "USD" },
    { isin: "other" }, { quantity: 12 }, { price: 99 }, { brokerOrderId: "other" }]) {
    assert.notEqual(brokerFillSourceKey(base), brokerFillSourceKey({ ...base, ...changes }));
  }
});

test("historical quantity checkpoints retain distinct orders too", () => {
  const { holding, transactions } = fixture("Example", [64, 21, 21, 12], 118);
  const checks = buildDirectEquitySnapshotQuantityChecks({
    ledgerRows: transactions, snapshots: [
      { id: "opening", portfolioId: "book", asOfDate: "2026-08-16", evidenceKind: "HISTORY_ONLY",
        holdings: [{ ...holding, quantity: 0 }] },
      { id: "closing", portfolioId: "book", asOfDate: "2026-08-18", evidenceKind: "CURRENT", holdings: [holding] },
    ],
  });
  assert.ok(checks.length > 0);
  assert.ok(checks.every(c => c.status === "MATCHED"));
});