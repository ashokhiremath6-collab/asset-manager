import assert from "node:assert/strict";
import test from "node:test";
import { buildHoldingLedgerCashFlows, projectHoldingLedger, selectCurrentLedgerVersions, selectHoldingLedgerRows } from "./holding-xirr-cashflows";
import { mergeLrsRecordRevisionsIntoLedger } from "./lrs-record-history";

const holding = {
  id: "holding-1", companyName: "Acme Inc", entityId: "owner-1",
  quantity: 3, currency: "USD",
};

test("pending and unpriced DBS entries do not turn a printed amount or unit price into a return", () => {
  const common = { appliedHoldingId: holding.id, portfolioId: "portfolio-1", entityId: holding.entityId,
    currency: "USD", parserVersion: "dbs-lrs-v1", tradeDate: "2026-08-20", sourceFileHash: "source" };
  for (const [status, action, amount] of [
    ["PENDING", "DIVIDEND", 75], ["UNPRICED", "REDEMPTION", null],
  ] as const) {
    let reason: string | null = null;
    const projected = projectHoldingLedger({
      holding, portfolioId: "portfolio-1", allowIdentityMatch: false,
      transactions: [{ ...common, id: status, action, quantity: status === "PENDING" ? 0 : 1,
        price: 75, amount, signedCashAmount: status === "PENDING" ? 75 : null,
        legKind: status === "PENDING" ? "CASH" : "SECURITY", evidenceJson: { settlementStatus: status } }],
    }, diagnostic => { reason = diagnostic.reasonCode; });
    assert.equal(projected, null);
    assert.equal(reason, "settlement_amount_unavailable");
  }
});

test("only an exact later settled cash reference supersedes pending cash in return evidence", () => {
  const common = { appliedHoldingId: holding.id, portfolioId: "portfolio-1", entityId: holding.entityId,
    currency: "USD", action: "DIVIDEND", quantity: 0, sourceReference: "DBS-REF-42",
    accountId: "MCSA A-USD-1", amount: 50, legKind: "CASH" };
  const pending = { ...common, signedCashAmount: null, nativeCredit: 50, id: "pending", tradeDate: "2026-08-20",
    evidenceJson: { settlementStatus: "PENDING" } };
  const settled = { ...common, signedCashAmount: 50, id: "settled", tradeDate: "2026-09-02",
    evidenceJson: { settlementStatus: "SETTLED" } };
  const opts = { holding, portfolioId: "portfolio-1", allowIdentityMatch: false };
  assert.deepEqual(selectHoldingLedgerRows({ ...opts, transactions: [pending, settled] }).rows.map(row => row.id), ["settled"]);
  assert.deepEqual(selectHoldingLedgerRows({ ...opts, transactions: [pending, { ...settled, sourceReference: "OTHER" }] }).rows.map(row => row.id), ["pending", "settled"]);
});

test("knock-in share delivery is not a funded purchase even if a market price is printed", () => {
  let reason: string | null = null;
  const projection = projectHoldingLedger({
    holding, portfolioId: "portfolio-1", allowIdentityMatch: false,
    transactions: [{ id: "delivery", appliedHoldingId: holding.id,
      portfolioId: "portfolio-1", entityId: holding.entityId, action: "DELIVERY_IN",
      tradeDate: "2026-08-20", quantity: 3, price: 75, amount: null,
      currency: "USD", legKind: "SECURITY", evidenceJson: { settlementStatus: "NONCASH" } }],
  }, diagnostic => { reason = diagnostic.reasonCode; });
  assert.equal(projection, null);
  assert.equal(reason, "cashless_delivery_history_required");
});

function reversedSettlementFixture() {
  const common = {
    tenantId: "tenant-1", appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, currency: "USD", sourceFileHash: "statement-1",
  };
  const security = {
    ...common, id: "old-sale", action: "SELL", quantity: 125, price: 310.95,
    amount: 38868.75, tradeDate: "2026-08-25", valueDate: "2026-08-26",
    linkedEventId: "sale-event", legKind: "SECURITY",
  };
  const reversal = {
    ...security, id: "reversal", action: "BUY", amount: -security.amount,
    reversalOfTransactionId: security.id,
  };
  const cash = {
    ...common, id: "settlement", action: "SELL", quantity: 0, price: null,
    amount: 3685363.5, signedCashAmount: 38809.64, tradeDate: "2026-08-26",
    valueDate: "2026-08-26", linkedEventId: "sale-event", legKind: "CASH",
  };
  const buy = {
    ...common, id: "purchase", action: "BUY", quantity: 250, price: 130.445,
    amount: 32611.25, tradeDate: "2021-06-16",
  };
  const sale = {
    ...common, id: "current-sale", action: "SELL", quantity: 125, price: 310.95,
    amount: 38868.75, tradeDate: "2025-08-25",
  };
  return { security, reversal, cash, buy, sale };
}

test("an explicitly reversed security retires only its linked settlement, without changing the recorded sale", () => {
  const { security, reversal, cash, buy, sale } = reversedSettlementFixture();
  const rows = [cash, buy, sale, security, reversal];
  const before = JSON.stringify(rows);
  const current = selectCurrentLedgerVersions(rows);
  assert.deepEqual(current.map(row => row.id), ["purchase", "current-sale"]);
  assert.deepEqual(selectCurrentLedgerVersions(current), current);
  for (const transactions of [rows, current]) {
    const result = projectHoldingLedger({
      holding: { ...holding, quantity: 125 }, portfolioId: "portfolio-1",
      transactions, allowIdentityMatch: false,
    });
    assert.ok(result);
    assert.equal(result.netQuantity, 125);
    assert.deepEqual(result.cashFlows.map(flow => [
      flow.date.toISOString().slice(0, 10), flow.amount,
    ]), [["2021-06-16", -32611.25], ["2025-08-25", 38868.75]]);
  }
  assert.equal(JSON.stringify(rows), before, "source evidence must remain untouched");
});

test("a surviving linked security keeps its settlement evidence after reversal of an older version", () => {
  const { security, reversal, cash, buy } = reversedSettlementFixture();
  const replacement = { ...security, id: "replacement" };
  const current = selectCurrentLedgerVersions([buy, security, reversal, cash, replacement]);
  assert.ok(current.some(row => row.id === cash.id));
  const result = projectHoldingLedger({
    holding: { ...holding, quantity: 125 }, portfolioId: "portfolio-1",
    transactions: current, allowIdentityMatch: false,
  });
  assert.ok(result);
  assert.equal(result.netQuantity, 125);
  assert.equal(result.cashFlows.length, 2);
  assert.equal(result.cashFlows[1].amount, 38809.64);
  assert.equal(result.cashFlows[1].date.toISOString().slice(0, 10), "2026-08-26");
});

test("multi-step corrections without file hashes retain the imported bond settlement", () => {
  const common = {
    tenantId: "tenant-1", appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, currency: "USD", linkedEventId: "sumitomo-event",
    entryMode: "HISTORY_ONLY",
  };
  const original = {
    ...common, id: "original", action: "BUY", quantity: 200_000,
    price: null, amount: 19_633_732, signedCashAmount: -206_757.92,
    sourceFileHash: "statement-1", legKind: "SECURITY",
    tradeDate: "2026-08-06", valueDate: "2026-08-07",
  };
  const cash = {
    ...original, id: "cash", quantity: 0, legKind: "CASH",
    tradeDate: "2026-08-07",
  };
  const reversal = {
    ...original, id: "reversal-original", action: "SELL",
    reversalOfTransactionId: original.id,
  };
  const corrected = {
    ...original, id: "corrected", sourceFileHash: null,
    price: 100.98, amount: 20_196_000, signedCashAmount: null,
    correctionOfTransactionId: original.id,
  };
  const reversalCorrected = {
    ...corrected, id: "reversal-corrected", action: "SELL",
    reversalOfTransactionId: corrected.id,
  };
  const latest = {
    ...corrected, id: "latest", price: 10.337896, amount: 2_067_579.2,
    correctionOfTransactionId: corrected.id,
  };
  const current = selectCurrentLedgerVersions([
    cash, original, reversal, corrected, reversalCorrected, latest,
  ]);
  assert.deepEqual(current.map(row => row.id), ["cash", "latest"]);
  assert.deepEqual(selectCurrentLedgerVersions(current), current);
  const projection = projectHoldingLedger({
    holding: { ...holding, quantity: 200_000 }, portfolioId: "portfolio-1",
    transactions: current, allowIdentityMatch: false, preferLinkedSettlementCash: true,
  });
  assert.equal(projection?.cashFlows[0].amount, -206_757.92);
  assert.equal(projection?.cashFlows[0].date.toISOString().slice(0, 10), "2026-08-07");
});

test("unmatched settlement cash still blocks calculation instead of being silently dropped", () => {
  const { cash, buy, sale } = reversedSettlementFixture();
  let reason: string | null = null;
  const result = projectHoldingLedger({
    holding: { ...holding, quantity: 125 }, portfolioId: "portfolio-1",
    transactions: [buy, sale, cash], allowIdentityMatch: false,
  }, diagnostic => { reason = diagnostic.reasonCode; });
  assert.equal(result, null);
  assert.equal(reason, "invalid_unit_quantity");
});

test("settlement retirement requires the same tenant, portfolio, holding, owner, source, currency and event", () => {
  const { security, reversal, cash } = reversedSettlementFixture();
  for (const change of [
    { tenantId: "tenant-2" }, { portfolioId: "portfolio-2" },
    { appliedHoldingId: "holding-2" }, { entityId: "owner-2" },
    { sourceFileHash: "statement-2" }, { currency: "SGD" },
    { linkedEventId: "different-event" }, { linkedEventId: null },
    { quantity: 1 }, { action: "DIVIDEND" },
  ]) {
    const otherCash = { ...cash, ...change };
    assert.ok(selectCurrentLedgerVersions([security, reversal, otherCash])
      .some(row => row.id === cash.id), JSON.stringify(change));
  }
});

test("canonical projection dedupes linked cash evidence and retains its settlement date", () => {
  const transactions = [{
    id: "subscription-security", appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, name: holding.companyName, action: "SUBSCRIPTION",
    quantity: 2, price: 100, amount: 200, currency: "USD", tradeDate: "2024-01-02",
    valueDate: "2024-01-02", linkedEventId: "event-1", legKind: "SECURITY",
    parserVersion: "dbs-v2", entryMode: "APPLIED",
  }, {
    id: "subscription-cash", appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, name: holding.companyName, action: "SUBSCRIPTION",
    quantity: 0, price: null, amount: 200, signedCashAmount: -200, currency: "USD",
    tradeDate: "2024-01-02", valueDate: "2024-01-05", linkedEventId: "event-1",
    legKind: "CASH", parserVersion: "dbs-v2", entryMode: "APPLIED",
  }, {
    id: "split", appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, name: holding.companyName, action: "SPLIT",
    quantity: 1, price: 0, amount: 0, currency: "USD", tradeDate: "2024-03-01",
    entryMode: "APPLIED",
  }];
  const projection = projectHoldingLedger({
    holding, portfolioId: "portfolio-1", transactions, allowIdentityMatch: false,
  });
  assert.ok(projection);
  assert.equal(projection.netQuantity, 3);
  assert.equal(projection.cashFlows.length, 1);
  assert.equal(projection.cashFlows[0].date.toISOString().slice(0, 10), "2024-01-05");
  assert.equal(projection.cashFlows[0].amount, -200);
  assert.deepEqual(buildHoldingLedgerCashFlows({
    holding, portfolioId: "portfolio-1", transactions, allowIdentityMatch: false,
  }), projection.cashFlows);
});

test("a corrected security row uses its corrected trade date, not stale valueDate", () => {
  const projection = projectHoldingLedger({
    holding: { ...holding, quantity: 1 },
    portfolioId: "portfolio-1",
    allowIdentityMatch: false,
    transactions: [{
      id: "corrected", correctionOfTransactionId: "old", appliedHoldingId: holding.id,
      portfolioId: "portfolio-1", entityId: holding.entityId, name: holding.companyName,
      action: "BUY", quantity: 1, price: 100, amount: 100, currency: "USD",
      tradeDate: "2024-02-10", valueDate: "2024-01-03", entryMode: "APPLIED",
    }],
  });
  assert.ok(projection);
  assert.equal(projection.cashFlows[0].date.toISOString().slice(0, 10), "2024-02-10");
});

test("manual revision overlays one imported record without suppressing other ledger actions", () => {
  const rows = [
    { id: "buy", action: "BUY", tradeDate: "2024-01-02", valueDate: "2024-01-04", quantity: 1, price: 100 },
    { id: "subscription", action: "SUBSCRIPTION", tradeDate: "2024-02-01", quantity: 2, price: 50 },
    { id: "split", action: "SPLIT", tradeDate: "2024-03-01", quantity: 1, price: 0 },
    { id: "interest", action: "INTEREST", tradeDate: "2024-04-01", quantity: 0, amount: 5 },
  ] as any;
  const ledgerRows = rows.map(row => ({
    ...row, appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, name: holding.companyName, currency: "USD",
  }));
  const events = [{
    recordId: "buy", sourceTradeTransactionId: "buy", version: 2, isDeleted: false,
    action: "BUY", tradeDate: "2024-01-10", quantity: 1, price: 90, fees: 1,
    amount: 200, grossAmount: null, currency: "USD",
  }] as any;
  const merged = mergeLrsRecordRevisionsIntoLedger(ledgerRows, events, holding.id, "portfolio-1");
  assert.deepEqual(merged.map(row => row.id), ["buy", "subscription", "split", "interest"]);
  assert.equal(merged[0].tradeDate, "2024-01-10");
  assert.equal(merged[0].valueDate, "2024-01-04");
  assert.equal(merged[0].amount, 200);
  const projection = projectHoldingLedger({
    holding: { ...holding, quantity: 4 }, portfolioId: "portfolio-1",
    transactions: merged, allowIdentityMatch: false,
  });
  assert.ok(projection);
  assert.equal(projection.cashFlows.find(flow => flow.date.toISOString().slice(0, 10) === "2024-01-10")?.amount, -200);
});

test("a revised linked security suppresses its obsolete cash companion", () => {
  const rows = [{
    id: "security", action: "BUY", tradeDate: "2024-01-02", valueDate: "2024-01-04",
    quantity: 1, price: 100, amount: 100, signedCashAmount: null,
    linkedEventId: "linked-1", legKind: "SECURITY", parserVersion: "dbs-v2",
  }, {
    id: "cash", action: "BUY", tradeDate: "2024-01-02", valueDate: "2024-01-05",
    quantity: 0, price: null, amount: 100, signedCashAmount: -100,
    linkedEventId: "linked-1", legKind: "CASH", parserVersion: "dbs-v2",
  }].map(row => ({
    ...row, appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, name: holding.companyName, currency: "USD",
  })) as any;
  const events = [{
    recordId: "security", sourceTradeTransactionId: "security", version: 2, isDeleted: false,
    action: "BUY", tradeDate: "2024-01-10", quantity: 1, price: 200, fees: 0,
    amount: 200, grossAmount: null, currency: "USD", holdingId: holding.id,
  }] as any;
  const merged = mergeLrsRecordRevisionsIntoLedger(rows, events, holding.id, "portfolio-1");
  assert.deepEqual(merged.map(row => row.id), ["security"]);
  const projection = projectHoldingLedger({
    holding: { ...holding, quantity: 1 }, portfolioId: "portfolio-1",
    transactions: merged, allowIdentityMatch: false,
  });
  assert.ok(projection);
  assert.equal(projection.cashFlows[0].amount, -200);
  assert.equal(projection.cashFlows[0].date.toISOString().slice(0, 10), "2024-01-10");
});

test("coupon instruments retain authoritative linked settlement cash after notional price corrections", () => {
  const transactions = [{
    id: "corrected-security", action: "BUY", tradeDate: "2026-08-06", valueDate: "2026-08-07",
    quantity: 200_000, price: 10.337896, amount: 2_067_579.2, signedCashAmount: null,
    linkedEventId: "fixed-income-event", legKind: "SECURITY", parserVersion: null,
  }, {
    id: "statement-cash", action: "BUY", tradeDate: "2026-08-07", valueDate: "2026-08-07",
    quantity: 0, price: null, amount: 19_633_732, signedCashAmount: -206_757.92,
    linkedEventId: "fixed-income-event", legKind: "CASH", parserVersion: "dbs-lrs-v1",
  }].map(row => ({
    ...row, appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, name: "Floating Rate Note", currency: "USD",
  })) as any;

  const equityStyle = projectHoldingLedger({
    holding: { ...holding, quantity: 200_000 }, portfolioId: "portfolio-1",
    transactions, allowIdentityMatch: false,
  });
  assert.equal(equityStyle?.cashFlows[0].amount, -2_067_579.2);

  const couponInstrument = projectHoldingLedger({
    holding: { ...holding, quantity: 200_000 }, portfolioId: "portfolio-1",
    transactions, allowIdentityMatch: false, preferLinkedSettlementCash: true,
  });
  assert.equal(couponInstrument?.cashFlows[0].amount, -206_757.92);
  assert.equal(couponInstrument?.cashFlows[0].date.toISOString().slice(0, 10), "2026-08-07");
});

test("ledger diagnostics preserve exact unit and monetary arithmetic for review", () => {
  let diagnostic: any;
  const transactions = [
    { id: "a", action: "BUY", quantity: 15, price: 2430.399, amount: 36455.984, tradeDate: "2021-06-16" },
    { id: "b", action: "BUY", quantity: 285, price: 2430.399, amount: 692663.7, tradeDate: "2022-07-18" },
    { id: "c", action: "BUY", quantity: 310, price: 161.4, amount: 50034, tradeDate: "2022-07-18" },
  ].map(row => ({
    ...row, appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, name: "Alphabet", currency: "USD", entryMode: "HISTORY_ONLY",
  }));
  const projection = projectHoldingLedger({
    holding: { ...holding, companyName: "Alphabet", quantity: 610 },
    portfolioId: "portfolio-1", transactions, allowIdentityMatch: false,
  }, value => { diagnostic = value; });
  assert.ok(projection);
  assert.equal(projection.purchasedQuantity, 610);
  assert.ok(Math.abs(projection.cashFlows.reduce((sum, row) => sum + row.amount, 0) + 779153.684) < 1e-8);
  assert.deepEqual(diagnostic.selectedRows.map((row: any) => ({
    id: row.id, quantity: row.quantity, price: row.price, amount: row.amount,
    currency: row.currency, tradeDate: row.tradeDate,
  })), [
    { id: "a", quantity: 15, price: 2430.399, amount: 36455.984, currency: "USD", tradeDate: "2021-06-16" },
    { id: "b", quantity: 285, price: 2430.399, amount: 692663.7, currency: "USD", tradeDate: "2022-07-18" },
    { id: "c", quantity: 310, price: 161.4, amount: 50034, currency: "USD", tradeDate: "2022-07-18" },
  ]);
  assert.equal(diagnostic.selectedRows.some((row: any) => row.action === "SPLIT"), false);
});

test("inspectable ledger diagnostics return every selected row without silent truncation", () => {
  let diagnostic: any;
  const transactions = Array.from({ length: 101 }, (_, index) => ({
    id: `buy-${index}`, appliedHoldingId: holding.id, portfolioId: "portfolio-1",
    entityId: holding.entityId, name: holding.companyName, action: "BUY",
    quantity: 1, price: 1, amount: 1, currency: "USD",
    tradeDate: "2024-01-01", entryMode: "HISTORY_ONLY",
  }));
  const projection = projectHoldingLedger({
    holding: { ...holding, quantity: 101 },
    portfolioId: "portfolio-1", transactions, allowIdentityMatch: false,
  }, value => { diagnostic = value; });
  assert.ok(projection);
  assert.equal(diagnostic.selectedRowCount, 101);
  assert.equal(diagnostic.selectedRowTotal, 101);
  assert.equal(diagnostic.selectedRowsTruncated, false);
  assert.equal(diagnostic.selectedRows.length, 101);
  assert.equal(diagnostic.selectedRows.at(-1).id, "buy-100");
});