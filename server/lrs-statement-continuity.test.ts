import assert from "node:assert/strict";
import test from "node:test";
import { buildLrsStatementContinuity } from "./lrs-statement-continuity";
import { toLrsDisplayInvestmentType } from "@shared/lrs-entry";
import { calculateLrsAggregateXirr } from "./lrs-aggregate-xirr";
import { loadEffectiveLrsLedgerCashFlows, loadEffectiveLrsCurrentHolding, loadEffectiveLrsRecordHistory, projectLrsPositionTrades, type LrsHistoryReadSnapshot } from "./lrs-record-history";

function row(id: string, date: string, overrides: any = {}) {
  return {
    holding: { id, snapshotId: id, entityId: "owner", accountId: "account",
      currency: "INR", rawRowJson: { investmentCurrency: "USD", securityCode: "ASML UW" }, ...overrides },
    portfolio: { entityId: "owner" }, snapshotAsOfDate: date,
    metadata: null as any,
  };
}
test("new statement IDs recover exact prior history and category without mutations", () => {
  const older = row("old", "30-06-2026");
  older.metadata = { investmentType: "PARTICIPATION CERTIFICATE", advisorId: "advisor" };
  const current = row("new", "2026-09-30");
  const rows = [older, current];
  const before = JSON.stringify(rows);
  const lookup = buildLrsStatementContinuity(rows);
  assert.deepEqual(new Set(lookup.get("new")!.ids), new Set(["old", "new"]));
  assert.equal(lookup.get("old")!.head.holding.id, "new");
  assert.equal(lookup.get("new")!.metadata!.investmentType, "PARTICIPATION CERTIFICATE");
  assert.equal(JSON.stringify(rows), before);
});
test("different owners, accounts, currencies and manual or deleted entries never merge", () => {
  const base = row("base", "2026-09-30");
  const others = [
    row("owner", "2026-06-30", { entityId: "other" }),
    row("account", "2026-06-30", { accountId: "other" }),
    row("currency", "2026-06-30", { rawRowJson: { investmentCurrency: "EUR", securityCode: "ASML UW" } }),
    { ...row("manual", "2026-06-30"), metadata: { isManualEntry: true } },
    { ...row("deleted", "2026-06-30"), metadata: { deletedAt: new Date() } },
  ];
  assert.deepEqual(buildLrsStatementContinuity([base, ...others]).get("base")!.ids, ["base"]);
});
test("ambiguous same-snapshot positions are not automatically linked", () => {
  const rows = [row("a", "2026-09-30", { snapshotId: "same" }), row("b", "2026-09-30", { snapshotId: "same" })];
  assert.equal(buildLrsStatementContinuity(rows).size, 0);
});
test("statement names identify ELNs, participation certificates, bonds and bank cash", () => {
  assert.equal(toLrsDisplayInvestmentType(null, "Equity Linked Note (Other), Issuer: DBS"), "ELN");
  assert.equal(toLrsDisplayInvestmentType(null, "Participation Certificate, Issuer: ASML"), "PARTICIPATION CERTIFICATE");
  assert.equal(toLrsDisplayInvestmentType(null, "Floating Rate Note, Issuer: Sumitomo"), "BONDS & DEBENTURES");
  assert.equal(toLrsDisplayInvestmentType(null, "account-USD-1/USD/MCSA USD"), "BANK CASH");
});

test("read-time continuity reuses the old trade once with the latest terminal holding", async () => {
  const old = row("old", "2024-12-31", { quantity: 1 });
  const current = row("new", "2025-12-31", { quantity: 1, currentValue: 110, currency: "USD",
    rawRowJson: { investmentCurrency: "USD", securityCode: "ASML UW" } });
  const rows: any[] = [old, current].map(r => ({ ...r, portfolio: { id: "portfolio", entityId: "owner", currency: "USD" } }));
  const snapshot: LrsHistoryReadSnapshot = {
    tenantId: "tenant", rows, events: [],
    correctedHoldings: new Map(rows.map(r => [r.holding.id, r.holding])),
    trades: [{ id: "buy", tenantId: "tenant", appliedHoldingId: "old", entityId: "owner",
      portfolioId: "portfolio", action: "BUY", quantity: 1, price: 100, amount: 100,
      currency: "USD", tradeDate: "2024-01-01" }] as any,
  };
  const tx: any = new Proxy({}, { get() { throw new Error("Unexpected database write/read"); } });
  const terminal = await loadEffectiveLrsCurrentHolding(tx, "tenant", "old", snapshot);
  assert.equal(terminal?.holdingId, "new");
  const ledger = await loadEffectiveLrsLedgerCashFlows(tx, "tenant", "new", undefined, undefined, { snapshot, nativeOnly: true });
  assert.equal(ledger?.cashFlows.length, 1);
  assert.equal(ledger?.projectedQuantity, 1);
  assert.equal(snapshot.trades[0].appliedHoldingId, "old");
});

test("combined XIRR excludes ELNs, cash and flagged missing history without averaging rates", async () => {
  const base: any = {
    holdingId: "good", name: "Good stock", investmentType: "ORDINARY SHARES", isActive: true,
    transactions: [], terminal: { quantity: 1, currentValue: 120, currency: "USD", valuationDate: "2025-01-01" },
    ledgerCashFlows: [{ date: "2024-01-01", amount: -100, currency: "USD" }],
    ledgerProjectedQuantity: 1, ledgerPurchasedQuantity: 1, ledgerSoldQuantity: 0,
  };
  const result = await calculateLrsAggregateXirr([
    base,
    { ...base, holdingId: "eln", investmentType: "ELN", coverageError: "ELN history unavailable" },
    { ...base, holdingId: "cash", investmentType: "BANK CASH" },
    { ...base, holdingId: "missing", name: "Missing history", coverageError: "No saved purchase" },
  ], async () => ({ status: "available", rateToInr: 1, source: "fixture" } as any), { excludeUnavailable: true });
  assert.equal(result.status, "calculated");
  assert.ok(Math.abs(result.value! - 20) < 0.1);
  assert.equal(result.includedLineageCount, 1);
  assert.equal(result.excludedElnLineageCount, 1);
  assert.match(result.reason!, /Missing history/);
});
test("explicit statement links retain confirmed manual history and select one terminal position", async () => {
  const first = { ...row("manual", "2025-01-31", { quantity: 1, currency: "USD" }),
    metadata: { isManualEntry: true, investmentType: "ORDINARY SHARES", advisorId: "adviser",
      valuationDate: "2025-01-31" } };
  const next = row("next", "2025-02-28", { quantity: 1, currentValue: 120, currency: "USD",
    rawRowJson: { investmentCurrency: "USD", securityCode: "ASML UW", supersedesHoldingId: "manual" } });
  const last = row("last", "2025-03-31", { quantity: 1, currentValue: 130, currency: "USD",
    rawRowJson: { investmentCurrency: "USD", securityCode: "ASML UW", supersedesHoldingId: "next" } });
  const rows: any[] = [first, next, last].map(value => ({ ...value,
    portfolio: { id: "portfolio", entityId: "owner", currency: "USD" } }));
  const lookup = buildLrsStatementContinuity(rows);
  assert.deepEqual(new Set(lookup.get("manual")!.ids), new Set(["manual", "next", "last"]));
  assert.equal(lookup.get("next")!.head.holding.id, "last");
  const snapshot: LrsHistoryReadSnapshot = { tenantId: "tenant", rows, events: [],
    correctedHoldings: new Map(rows.map(value => [value.holding.id, value.holding])),
    trades: [{ id: "buy", tenantId: "tenant", appliedHoldingId: "manual", entityId: "owner",
      portfolioId: "portfolio", action: "BUY", quantity: 1, price: 100, amount: 100,
      currency: "USD", tradeDate: "2025-01-01" }] as any };
  const before = JSON.stringify(snapshot);
  const tx: any = new Proxy({}, { get() { throw new Error("Unexpected database operation"); } });
  for (const id of ["manual", "next", "last"]) {
    const terminal = await loadEffectiveLrsCurrentHolding(tx, "tenant", id, snapshot);
    const ledger = await loadEffectiveLrsLedgerCashFlows(tx, "tenant", id, undefined, undefined,
      { snapshot, nativeOnly: true });
    assert.equal(terminal?.holdingId, "last");
    assert.equal(terminal?.currentValue, 130);
    assert.equal(terminal?.advisorId, "adviser");
    assert.equal(terminal?.valuationDate, "2025-03-31");
    assert.equal(ledger?.cashFlows.length, 1);
    assert.equal(ledger?.projectedQuantity, 1);
  }
  assert.equal(JSON.stringify(snapshot), before);
});
test("explicit cross-owner links, branching chains and cycles are unavailable rather than merged", () => {
  const first = row("first", "2025-01-31");
  const linked = (id: string, predecessor: string, patch: any = {}) => row(id, "2025-02-28", {
    rawRowJson: { investmentCurrency: "USD", securityCode: "ASML UW", supersedesHoldingId: predecessor }, ...patch });
  assert.ok(buildLrsStatementContinuity([first, linked("other", "first", { entityId: "other-owner" })])
    .invalidIds.has("other"));
  const branch = buildLrsStatementContinuity([first, linked("a", "first"), linked("b", "first")]);
  assert.ok(branch.invalidIds.has("first"));
  assert.equal(branch.has("a"), false);
  const cycle = buildLrsStatementContinuity([linked("a", "b"), linked("b", "a")]);
  assert.ok(cycle.invalidIds.has("a"));
});
test("adding a persisted connection keeps older exact-account statement evidence in the same calculation", () => {
  const legacy = row("legacy", "2024-12-31");
  const prior = row("prior", "2025-06-30");
  const current = row("current", "2025-09-30", {
    rawRowJson: { investmentCurrency: "USD", securityCode: "ASML UW", supersedesHoldingId: "prior" } });
  const lookup = buildLrsStatementContinuity([current, prior, legacy]);
  assert.deepEqual(new Set(lookup.get("current")!.ids), new Set(["legacy", "prior", "current"]));
  assert.equal(lookup.get("legacy")!.head.holding.id, "current");
});

test("all older observations retain history regardless of database row order", async () => {
  const earliest = row("earliest", "2025-04-30");
  const historyHolder = row("august", "2026-08-31");
  const prior = row("september", "2026-09-30");
  const current = row("october", "2026-10-31", { quantity: 60, currentValue: 120,
    currency: "USD", rawRowJson: { investmentCurrency: "USD", securityCode: "ASML UW",
      supersedesHoldingId: "september" } });
  for (const ordered of [
    [earliest, historyHolder, prior, current],
    [historyHolder, current, earliest, prior],
    [current, prior, historyHolder, earliest],
  ]) {
    const rows: any[] = ordered.map(value => ({ ...value,
      portfolio: { id: "portfolio", entityId: "owner", currency: "USD" } }));
    const snapshot: LrsHistoryReadSnapshot = { tenantId: "tenant", rows, events: [],
      correctedHoldings: new Map(rows.map(value => [value.holding.id, value.holding])),
      trades: [{ id: "buy", tenantId: "tenant", appliedHoldingId: "august", entityId: "owner",
        portfolioId: "portfolio", action: "BUY", quantity: 60, price: 1, amount: 60,
        currency: "USD", tradeDate: "2024-09-25" }] as any };
    const before = JSON.stringify(snapshot);
    const tx: any = new Proxy({}, { get() { throw new Error("Unexpected database operation"); } });
    const lookup = buildLrsStatementContinuity(rows);
    assert.deepEqual(new Set(lookup.get("october")!.ids),
      new Set(["earliest", "august", "september", "october"]));
    const history = await loadEffectiveLrsRecordHistory(tx, "tenant", "october", snapshot);
    const displayed = projectLrsPositionTrades(history!, snapshot.trades,
      { holdingId: "october", portfolioId: "portfolio", entityId: "owner" });
    assert.equal(displayed.filter(row => row.isCurrentVersion).length, 1);
    assert.equal(displayed[0].tradeDate, "2024-09-25");
    const ledger = await loadEffectiveLrsLedgerCashFlows(tx, "tenant", "october",
      undefined, undefined, { snapshot, nativeOnly: true });
    assert.equal(ledger?.cashFlows.length, 1);
    assert.equal(ledger?.projectedQuantity, 60);
    assert.equal(JSON.stringify(snapshot), before);
  }
});
