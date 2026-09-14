import assert from "node:assert/strict";
import test from "node:test";
import { dedupeCurrentPortfolioEntries } from "./current-value-aggregation";
import { stockHoldingValuation } from "./stock-holding-performance";
import {
  buildDirectEquityCompleteHistory,
  buildDirectEquitySnapshotQuantityChecks,
  classifyDirectEquityImportRows,
  selectEffectiveDirectEquityLedgerRows,
} from "./direct-equity-complete-history";

const row = (id: string, action: string, date: string, quantity: number, amount: number, extra = {}) => ({ id, action, tradeDate: date, quantity, amount, entityId: "e1", isin: "INE000A", ...extra });
const report = (ledgerRows: any[], holdings: any[] = [], snapshotQuantityChecks?: any[]) =>
  buildDirectEquityCompleteHistory({
    ledgerRows,
    holdings,
    entityNames: { e1: "Ada", e2: "Ben" },
    terminalDate: "2024-12-31",
    snapshotQuantityChecks,
  });
const one = (r: ReturnType<typeof report>) => r.currencies[0].securities[0];

test("portfolio terminal cash flow uses the position's quoted value and observation date", () => {
  const holding = { id: "h", entityId: "e1", isin: "INE000A", quantity: 10, currentValue: null };
  const valuation = stockHoldingValuation({
    holding, snapshotDate: "2024-08-20", currency: "INR",
    quote: { price: 120, currency: "INR", observedAt: "2024-09-11T10:00:00Z" } as any,
  });
  const result = one(report([row("buy", "BUY", "2024-07-27", 10, 1000)], [
    { ...holding, currentValue: valuation.value, terminalDate: valuation.date },
  ]));
  assert.equal(result.terminalValue, 1200);
  assert.equal(result.flows.at(-1)?.date, "2024-09-11");
  assert.notEqual(result.xirrPct, null);
});

test("a purchase after the quote reconciles units but flags the actual date problem", () => {
  const result = one(report([row("buy", "BUY", "2024-09-14", 10, 1000)], [
    { id: "h", entityId: "e1", isin: "INE000A", quantity: 10, currentValue: 1200, terminalDate: "2024-09-07" },
  ]));
  assert.equal(result.quantityReconciliation.status, "MATCHED");
  assert.equal(result.xirrPct, null);
  assert.ok(result.reconciliation.warnings.some(w => w.includes("after the dated ending valuation")));
});

test("an earlier oversell does not inflate the net ledger quantity after a later purchase", () => {
  const result = one(report([
    row("buy1", "BUY", "2023-07-04", 5200, 52000),
    row("buy2", "BUY", "2023-08-02", 18477, 184770),
    row("sale1", "SELL", "2024-01-31", 10000, 110000),
    row("sale2", "SELL", "2024-02-06", 10000, 110000),
    row("sale3", "SELL", "2024-03-14", 4800, 52800),
    row("buy3", "BUY", "2024-08-03", 18300, 183000),
  ], [{ id: "h", entityId: "e1", isin: "INE000A", quantity: 17177, currentValue: 200000 }]));
  assert.equal(result.quantityReconciliation.ledgerQuantity, 17177);
  assert.equal(result.quantityReconciliation.status, "MATCHED");
  assert.equal(result.xirrPct, null);
  assert.ok(result.reconciliation.warnings.some(w => w.includes("exceeds acquired")));
});

test("an undated quote never produces an apparently valid portfolio XIRR", () => {
  const result = one(report([row("buy", "BUY", "2024-07-27", 10, 1000)], [
    { id: "h", entityId: "e1", isin: "INE000A", quantity: 10, currentValue: 1200, terminalDate: null },
  ]));
  assert.equal(result.xirrPct, null);
  assert.equal(result.flows.length, 1);
});

test("current-book selection does not label a reconciled holding's old import as missing history", () => {
  const owner = "e1";
  const current = { id: "current-holding", entityId: owner, companyName: "Example Glass", quantity: 54813, currentValue: 14113251 };
  const entries = [
    { portfolio: { id: "old-book", type: "DIRECT_EQUITY", name: "Direct Equity", entityId: null },
      latest: { asOfDate: "08-Mar-2026" }, holdings: [{ ...current, id: "old-holding" }] },
    { portfolio: { id: "current-book", type: "DIRECT_EQUITY", name: "Direct Equity", entityId: null },
      latest: { asOfDate: "2026-08-20" }, holdings: [current] },
  ];
  const selected = dedupeCurrentPortfolioEntries(entries);
  assert.equal(selected.length, 1);
  const ledgerRows = [
    row("b1", "BUY", "2024-07-31", 20948, 7893415.88),
    row("b2", "BUY", "2024-08-21", 23000, 9899890),
    row("b3", "BUY", "2024-08-23", 18200, 7852754),
    row("s1", "SELL", "2026-09-04", 7335, 3083780.7),
  ].map(r => ({ ...r, isin: null, appliedHoldingId: current.id, entryMode: "HISTORY_ONLY", portfolioId: "current-book" }));
  const result = buildDirectEquityCompleteHistory({
    ledgerRows, holdings: selected.flatMap(e => e.holdings), terminalDate: "2026-09-14",
  }).currencies[0];
  assert.equal(result.securities.length, 1);
  assert.equal(result.securities[0].quantityReconciliation.status, "MATCHED");
  assert.equal(result.securities[0].quantityReconciliation.ledgerQuantity, 54813);
  assert.notEqual(result.consolidated.xirrPct, null);
  assert.equal(entries[0].holdings[0].id, "old-holding", "historical evidence remains untouched");
});

test("current-book selection preserves separately owned portfolios and unrelated custodians", () => {
  const entries = [
    { portfolio: { id: "a", name: "Direct Equity", type: "DIRECT_EQUITY", entityId: "e1" }, latest: { asOfDate: "2026-08-20" } },
    { portfolio: { id: "b", name: "Direct Equity", type: "DIRECT_EQUITY", entityId: "e2" }, latest: { asOfDate: "2026-08-20" } },
    { portfolio: { id: "c", name: "Other Custodian", type: "DIRECT_EQUITY", entityId: "e1" }, latest: { asOfDate: "2026-08-20" } },
  ];
  assert.equal(dedupeCurrentPortfolioEntries(entries).length, 3);
});

test("unclassified same-day manual/import rows remain additive", () => {
  const s = one(report(
    [row("m", "BUY", "2024-01-01", 10, 1000), row("c", "BUY", "2024-01-01", 10, 1000, { contractNoteImportId: "n" })],
    [{ id: "h", entityId: "e1", isin: "INE000A", quantity: 20, currentValue: 2200 }],
  ));
  assert.equal(s.flows[0].amount, -2000); assert.equal(s.reconciliation.status, "MATCHED"); assert.equal(s.reconciliation.matchedContractRows, 0);
});
test("persisted conflict fails closed without inventing overlap from dates", () => {
  const s = one(report([row("m", "BUY", "2024-01-01", 10, 1000), row("c", "BUY", "2024-01-01", 11, 1100, { contractNoteImportId: "n", reconciliationStatus: "CONFLICT" })]));
  assert.equal(s.flows[0].amount, -1000); assert.equal(s.reconciliation.status, "DISCREPANCY"); assert.ok(s.reconciliation.warnings.length);
});
test("legitimate same-day manual trades aggregate only after overlap reconciliation", () => {
  const s = one(report([row("m1", "BUY", "2024-01-01", 1, 100), row("m2", "BUY", "2024-01-01", 2, 200)]));
  assert.equal(s.flows.length, 1); assert.equal(s.flows[0].amount, -300);
  assert.deepEqual(s.flows[0].sourceTransactionIds, ["m1", "m2"]);
});
test("fully exited imported stock remains with zero terminal value", () => {
  const s = one(report([row("b", "BUY", "2024-01-01", 10, 1000, { contractNoteImportId: "n" }), row("s", "SELL", "2024-06-01", 10, 1200, { contractNoteImportId: "n" })]));
  assert.equal(s.terminalValue, 0); assert.equal(s.realizedGain, 200); assert.equal(s.flowCount, 2);
});
test("open holding appends current value exactly once, never purchaseValue", () => {
  const s = one(report([row("b", "BUY", "2024-01-01", 10, 1000)], [{ id: "h", entityId: "e1", isin: "INE000A", quantity: 10, currentValue: 1300 }]));
  assert.equal(s.terminalValue, 1300); assert.equal(s.flows.filter(f => f.amount === 1300).length, 1); assert.equal(s.unrealizedGain, 300);
});
test("reversals and corrected originals are excluded", () => {
  const s = one(report([row("old", "BUY", "2024-01-01", 10, 1000), row("new", "BUY", "2024-01-02", 10, 1200, { correctionOfTransactionId: "old" }), row("reversed", "BUY", "2024-01-03", 1, 10), row("undo", "SELL", "2024-01-04", 1, 10, { reversalOfTransactionId: "reversed" })]));
  assert.equal(s.flows.length, 1); assert.equal(s.flows[0].amount, -1200);
});
test("an imported name alone cannot join explicitly linked manual history", () => {
  const r = report([row("m", "BUY", "2024-01-01", 1, 100, { isin: null, name: "Same", appliedHoldingId: "h1" }), row("c", "BUY", "2024-01-01", 1, 100, { isin: null, name: "Same", contractNoteImportId: "n", entityId: "e2" })], [{ id: "h1", entityId: "e1", name: "Same", quantity: 1, currentValue: 100 }]);
  assert.equal(r.currencies[0].securities.length, 1); assert.equal(one(r).reconciliation.contractRows, 0);
});
test("identical securities in different entities remain isolated", () => {
  const r = report([
    row("a", "BUY", "2024-01-01", 1, 100),
    row("b", "BUY", "2024-01-01", 1, 200, { entityId: "e2" }),
  ]);
  assert.equal(r.currencies[0].securities.length, 2);
  assert.deepEqual(r.currencies[0].entities.map(e => e.entityName).sort(), ["Ada", "Ben"]);
});
test("import classifier returns matched, conflict, new, and unavailable statuses", () => {
  const existing = [
    row("m", "BUY", "2024-01-01", 10, 1000, { entryMode: "HISTORY_ONLY", portfolioId: "p" }),
    row("old", "BUY", "2024-01-02", 1, 10, { entryMode: "HISTORY_ONLY", portfolioId: "p" }),
    row("replacement", "BUY", "2024-01-03", 1, 20, { entryMode: "HISTORY_ONLY", portfolioId: "p", correctionOfTransactionId: "old" }),
  ];
  const classified = classifyDirectEquityImportRows({ existingLedgerRows: existing, incomingRows: [
    { rowId: "match", action: "BUY", tradeDate: "2024-01-01", quantity: 10, netAmount: 1003, entityId: "e1", portfolioId: "p", isin: "INE000A" },
    { rowId: "conflict", action: "BUY", tradeDate: "2024-01-03", quantity: 2, netAmount: 40, entityId: "e1", portfolioId: "p", isin: "INE000A" },
    { rowId: "new", action: "SELL", tradeDate: "2024-01-01", quantity: 1, netAmount: 100, entityId: "e1", portfolioId: "p", isin: "INE000A" },
    { rowId: "unknown", action: "BUY", tradeDate: "2024-01-01", quantity: 1, netAmount: 1, entityId: "e1", portfolioId: "p", name: "Name only" },
  ] });
  assert.equal(classified.match.status, "MATCHED_EXISTING"); assert.deepEqual(classified.match.matchedTransactionIds, ["m"]);
  assert.equal(classified.conflict.status, "CONFLICT"); assert.equal(classified.new.status, "RECORDED_NEW");
  assert.equal(classified.unknown.status, "UNAVAILABLE");
});
test("import reconciliation never matches economics across currencies", () => {
  const classified = classifyDirectEquityImportRows({
    existingLedgerRows: [
      row("inr", "BUY", "2024-01-01", 1, 100, {
        entryMode: "HISTORY_ONLY", portfolioId: "p", currency: "INR",
      }),
    ],
    incomingRows: [{
      rowId: "usd", action: "BUY", tradeDate: "2024-01-01", quantity: 1, netAmount: 100,
      currency: "USD", entityId: "e1", portfolioId: "p", isin: "INE000A",
    }],
  });
  assert.equal(classified.usd.status, "RECORDED_NEW");
});
test("ISIN ledger attaches to a listing-only holding without overriding a conflicting ISIN", () => {
  const attached = one(report([row("buy", "BUY", "2024-01-01", 1, 100, { exchange: "NSE", ticker: "ABC", series: "EQ" })],
    [{ id: "h", entityId: "e1", exchange: "NSE", ticker: "ABC", series: "EQ", quantity: 1, currentValue: 125 }]));
  assert.equal(attached.terminalValue, 125);
  const conflicting = report([row("buy", "BUY", "2024-01-01", 1, 100, { exchange: "NSE", ticker: "ABC", series: "EQ" })],
    [{ id: "h", entityId: "e1", isin: "INEOTHER", exchange: "NSE", ticker: "ABC", series: "EQ", quantity: 1, currentValue: 125 }]);
  assert.equal(conflicting.currencies[0].securities.find(s => s.securityKey === "isin:INE000A")?.terminalValue, 0);
});
test("consolidated arithmetic is scoped per currency", () => {
  const r = report([row("a", "BUY", "2024-01-01", 1, 100), row("b", "BUY", "2024-01-02", 1, 200, { isin: "INE000B" })], [{ id: "a", entityId: "e1", isin: "INE000A", quantity: 1, currentValue: 110 }, { id: "b", entityId: "e1", isin: "INE000B", quantity: 1, currentValue: 220 }]);
  assert.equal(r.currencies[0].consolidated.terminalValue, 330); assert.equal(r.currencies[0].consolidated.unrealizedGain, 30);
});
test("multiple current holdings for one security produce one summed terminal flow", () => {
  const s = one(report([row("b", "BUY", "2024-01-01", 3, 300)], [
    { id: "h1", entityId: "e1", isin: "INE000A", quantity: 1, currentValue: 120 },
    { id: "h2", entityId: "e1", isin: "INE000A", quantity: 2, currentValue: 240 },
  ]));
  assert.equal(s.terminalValue, 360); assert.equal(s.flows.filter(f => f.amount === 360).length, 1);
  assert.equal(s.quantityReconciliation.status, "MATCHED");
});
test("manual/import dedupe is destination-book scoped before security aggregation", () => {
  const s = one(report([
    row("m", "BUY", "2024-01-01", 1, 100, { portfolioId: "one" }),
    row("c1", "BUY", "2024-01-01", 1, 100, { portfolioId: "one", contractNoteImportId: "n1", reconciliationStatus: "MATCHED_EXISTING" }),
    row("c2", "BUY", "2024-01-01", 1, 100, { portfolioId: "two", contractNoteImportId: "n2", reconciliationStatus: "RECORDED_NEW" }),
  ]));
  assert.equal(s.flows[0].amount, -200);
});
test("quantity reconciliation reports mismatch and fully exited match", () => {
  const mismatch = one(report([row("b", "BUY", "2024-01-01", 2, 200)], [{ id: "h", entityId: "e1", isin: "INE000A", quantity: 1, currentValue: 100 }]));
  assert.equal(mismatch.quantityReconciliation.status, "MISMATCH");
  assert.equal(mismatch.realizedGain, null);
  assert.equal(mismatch.unrealizedGain, null);
  const exited = one(report([row("b", "BUY", "2024-01-01", 1, 100), row("s", "SELL", "2024-02-01", 1, 110)]));
  assert.equal(exited.quantityReconciliation.status, "MATCHED");
});
test("an incomplete historical checkpoint bridge suppresses otherwise plausible performance", () => {
  const s = one(report(
    [row("b", "BUY", "2024-01-01", 1, 100), row("s", "SELL", "2024-02-01", 1, 120)],
    [],
    [{
      portfolioId: "p", entityId: "e1", entityName: "Ada", securityKey: "isin:INE000A",
      name: "Example", fromDate: "2023-12-31", toDate: "2024-12-31",
      openingQuantity: 0, buyQuantity: 0, sellQuantity: 0,
      expectedClosingQuantity: 0, actualClosingQuantity: 1, difference: 1,
      status: "MISMATCH", transactionIds: [],
    }],
  ));
  assert.equal(s.quantityReconciliation.status, "MATCHED");
  assert.equal(s.realizedGain, null);
  assert.equal(s.unrealizedGain, null);
  assert.equal(s.xirrPct, null);
  assert.match(s.reconciliation.warnings.join(" "), /Statement quantity bridge/);
});
test("persisted matched/conflict import rows are evidence-only", () => {
  const s = one(report([
    row("evidence", "BUY", "2024-01-01", 1, 100, { contractNoteImportId: "n", reconciliationStatus: "MATCHED_EXISTING" }),
    row("conflict", "BUY", "2024-01-02", 1, 100, { contractNoteImportId: "n", reconciliationStatus: "CONFLICT" }),
    row("new", "BUY", "2024-01-03", 1, 100, { contractNoteImportId: "n", reconciliationStatus: "RECORDED_NEW" }),
  ]));
  assert.equal(s.flows.length, 1); assert.equal(s.flows[0].amount, -100);
});
test("listing alias canonicalization prevents duplicate terminal security buckets", () => {
  const r = report([row("b", "BUY", "2024-01-01", 2, 200, { exchange: "NSE", ticker: "ABC", series: "EQ" })], [
    { id: "a", entityId: "e1", exchange: "NSE", ticker: "ABC", series: "EQ", quantity: 1, currentValue: 110 },
    { id: "b", entityId: "e1", isin: "INE000A", exchange: "NSE", ticker: "ABC", series: "EQ", quantity: 1, currentValue: 120 },
  ]);
  assert.equal(r.currencies[0].securities.length, 1); assert.equal(one(r).terminalValue, 230);
});
test("persisted statuses affect counts and split/oversell/mismatch make XIRR unavailable", () => {
  const persisted = one(report([
    row("matched", "BUY", "2024-01-01", 1, 100, { contractNoteImportId: "n", reconciliationStatus: "MATCHED_EXISTING" }),
    row("conflict", "BUY", "2024-01-02", 1, 100, { contractNoteImportId: "n", reconciliationStatus: "CONFLICT" }),
  ]));
  assert.equal(persisted.reconciliation.matchedContractRows, 1); assert.equal(persisted.reconciliation.status, "DISCREPANCY");
  const split = one(report([row("b", "BUY", "2024-01-01", 1, 100), row("split", "SPLIT", "2024-02-01", 1, 1)], [{ id: "h", entityId: "e1", isin: "INE000A", quantity: 1, currentValue: 100 }]));
  assert.equal(split.quantityReconciliation.status, "UNAVAILABLE"); assert.equal(split.xirrPct, null);
  const oversell = one(report([row("s", "SELL", "2024-01-01", 1, 100)]));
  assert.equal(oversell.realizedGain, null); assert.equal(oversell.xirrPct, null);
  const mismatch = one(report([row("b", "BUY", "2024-01-01", 2, 200)], [{ id: "h", entityId: "e1", isin: "INE000A", quantity: 1, currentValue: 100 }]));
  assert.equal(mismatch.xirrPct, null);
});
test("authoritative holding purchaseValue controls unrealized gain", () => {
  const s = one(report([row("b", "BUY", "2024-01-01", 1, 100)], [{ id: "h", entityId: "e1", isin: "INE000A", quantity: 1, currentValue: 130, purchaseValue: 120 }]));
  assert.equal(s.unrealizedGain, 10);
});
test("year-end checkpoints reconcile trades once and isolate entity/portfolio", () => {
  const snapshots = [
    { id: "a", portfolioId: "p", asOfDate: "2023-12-31", evidenceKind: "COMPLETE", holdings: [{ id: "h1", entityId: "e1", isin: "INE000A", quantity: 10 }] },
    { id: "b", portfolioId: "p", asOfDate: "2024-12-31", evidenceKind: "COMPLETE", holdings: [{ id: "h2", entityId: "e1", isin: "INE000A", quantity: 12 }] },
    { id: "other", portfolioId: "other", asOfDate: "2023-12-31", evidenceKind: "COMPLETE", holdings: [{ id: "x", entityId: "e2", isin: "INE000A", quantity: 99 }] },
  ];
  const checks = buildDirectEquitySnapshotQuantityChecks({ snapshots, entityNames: { e1: "Ada" }, ledgerRows: [
    row("m", "BUY", "2024-02-01", 2, 200, { entryMode: "HISTORY_ONLY", portfolioId: "p" }),
    row("i", "BUY", "2024-02-01", 2, 200, { contractNoteImportId: "n", portfolioId: "p", reconciliationStatus: "MATCHED_EXISTING" }),
    row("wrong-book", "BUY", "2024-02-01", 50, 1, { portfolioId: "other", entityId: "e1" }),
  ] });
  assert.equal(checks.length, 1); assert.equal(checks[0].status, "MATCHED"); assert.deepEqual(checks[0].transactionIds, ["m"]);
});

test("snapshot quantity checks add unclassified manual and imported fills on the same day", () => {
  const checks = buildDirectEquitySnapshotQuantityChecks({
    snapshots: [
      { id: "opening", portfolioId: "p", asOfDate: "2023-12-31", evidenceKind: "COMPLETE", holdings: [{ id: "o", entityId: "e1", isin: "INE000A", quantity: 0 }] },
      { id: "closing", portfolioId: "p", asOfDate: "2024-12-31", evidenceKind: "COMPLETE", holdings: [{ id: "c", entityId: "e1", isin: "INE000A", quantity: 15 }] },
    ],
    ledgerRows: [
      row("manual", "BUY", "2024-01-01", 10, 1000, { portfolioId: "p" }),
      row("imported", "BUY", "2024-01-01", 5, 500, { portfolioId: "p", contractNoteImportId: "n" }),
    ],
  });
  assert.equal(checks.length, 1);
  assert.equal(checks[0].buys, 15);
  assert.equal(checks[0].status, "MATCHED");
});

test("latest contract-note parse version replaces older rows for the same tenant destination note and date", () => {
  const rows = [
    row("manual", "BUY", "2024-01-01", 1, 100),
    row("old-a", "BUY", "2024-01-01", 2, 200, { contractNoteImportId: "old" }),
    row("latest-a", "BUY", "2024-01-01", 3, 300, { contractNoteImportId: "latest" }),
    row("other-destination", "BUY", "2024-01-01", 4, 400, { contractNoteImportId: "other" }),
    row("unknown-import", "BUY", "2024-01-01", 5, 500, { contractNoteImportId: "missing" }),
  ];
  const effective = selectEffectiveDirectEquityLedgerRows({
    ledgerRows: rows,
    contractNoteImports: [
      { id: "old", tenantId: "t1", destinationKey: "d1", noteNumber: "N1", tradeDate: "2024-01-01", createdAt: "2024-01-02T00:00:00Z" },
      { id: "latest", tenantId: "t1", destinationKey: "d1", noteNumber: "N1", tradeDate: "2024-01-01", createdAt: "2024-01-03T00:00:00Z" },
      { id: "other", tenantId: "t1", destinationKey: "d2", noteNumber: "N1", tradeDate: "2024-01-01", createdAt: "2024-01-04T00:00:00Z" },
    ],
  });
  assert.deepEqual(effective.map((item) => item.id), ["manual", "latest-a", "other-destination", "unknown-import"]);
});

test("contract-note versions never supersede across tenants and preserve reversal imports", () => {
  const effective = selectEffectiveDirectEquityLedgerRows({
    ledgerRows: [
      row("tenant-one", "BUY", "2024-01-01", 1, 100, { contractNoteImportId: "t1" }),
      row("tenant-two", "BUY", "2024-01-01", 1, 100, { contractNoteImportId: "t2" }),
      row("reversal", "SELL", "2024-01-02", 1, 100, { contractNoteImportId: "undo" }),
    ],
    contractNoteImports: [
      { id: "t1", tenantId: "t1", destinationKey: "d", noteNumber: "N", tradeDate: "2024-01-01", createdAt: "2024-01-01T00:00:00Z" },
      { id: "t2", tenantId: "t2", destinationKey: "d", noteNumber: "N", tradeDate: "2024-01-01", createdAt: "2024-01-02T00:00:00Z" },
      { id: "undo", tenantId: "t1", destinationKey: "d", noteNumber: "N", tradeDate: "2024-01-01", reversalOfImportId: "t1", createdAt: "2024-01-03T00:00:00Z" },
    ],
  });
  assert.deepEqual(effective.map((item) => item.id), ["tenant-one", "tenant-two", "reversal"]);
});
test("year-end checkpoints expose missing trades and unsupported identities", () => {
  const base = [
    { id: "a", portfolioId: "p", asOfDate: "2023-12-31", evidenceKind: "COMPLETE", holdings: [{ id: "h1", entityId: "e1", isin: "INE000A", quantity: 1 }, { id: "weak1", entityId: "e1", name: "Weak", quantity: 1 }] },
    { id: "b", portfolioId: "p", asOfDate: "2024-12-31", evidenceKind: "COMPLETE", holdings: [{ id: "h2", entityId: "e1", isin: "INE000A", quantity: 2 }, { id: "weak2", entityId: "e1", name: "Weak", quantity: 1 }] },
  ];
  const checks = buildDirectEquitySnapshotQuantityChecks({ snapshots: base, ledgerRows: [] });
  assert.equal(checks.find(c => c.securityKey === "isin:INE000A")?.status, "MISMATCH");
  assert.equal(checks.find(c => c.securityKey.startsWith("unavailable:"))?.status, "UNAVAILABLE");
});
test("historical-only portfolios cannot imply a zero current balance", () => {
  const ledgerRows = [
    row("buy", "BUY", "2024-02-01", 1, 100, { portfolioId: "p" }),
    row("sell", "SELL", "2024-03-01", 1, 120, { portfolioId: "p" }),
  ];
  const checks = buildDirectEquitySnapshotQuantityChecks({
    snapshots: [{
      id: "historical",
      portfolioId: "p",
      asOfDate: "2023-12-31",
      evidenceKind: "HISTORY_ONLY",
      holdings: [{ id: "h", entityId: "e1", isin: "INE000A", quantity: 1 }],
    }],
    ledgerRows,
    requireAuthoritativeCurrentForPortfolioIds: ["p"],
    terminalDate: "2024-12-31",
  });
  const currentGap = checks.find((check) => check.toSnapshotId === "current-unavailable:p");
  assert.equal(currentGap?.status, "UNAVAILABLE");
  assert.equal(currentGap?.actualClosingQuantity, null);
  const security = one(report(ledgerRows, [], checks));
  assert.equal(security.quantityReconciliation.status, "MATCHED");
  assert.equal(security.realizedGain, null);
  assert.equal(security.unrealizedGain, null);
  assert.equal(security.xirrPct, null);
});