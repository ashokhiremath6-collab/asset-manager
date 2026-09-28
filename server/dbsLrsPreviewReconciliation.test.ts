import test from "node:test";
import assert from "node:assert/strict";
import { reconcileDbsPreviewGroup, scopeDbsEntityEvidence } from "./dbs-lrs-preview-reconciliation";

const group: any = {
  groupKey: "equity::Equity", classification: "Equity", section: "Equity",
  holdings: [{ companyName: "Example", accountId: "ACC-1", currency: "USD", quantity: 130000, securityCode: "SEC-1", currentValue: 120 }],
};
const row = (action: "BUY" | "SELL", quantity: number): any => ({
  canonicalRowId: `${action}-${quantity}`, reference: "r", transactionDate: "2025-08-01", valueDate: null,
  action, securityCode: "SEC-1", securityName: "Example", quantity, price: 10, currency: "USD",
  signedCashAmount: 0, nativeDebit: null, nativeCredit: null, cashAccount: "ACC-1", rowOrdinal: 1,
  legKind: "SECURITY", tableSource: "Equity", classification: "Equity", linkedEventId: "event", confidence: 1, warnings: [], rawText: null,
});
const scoped = (entityId: string, snapshots: any[], holdings: any[]) => scopeDbsEntityEvidence({
  entityId,
  portfolios: [{ id: "one", entityId: "entity-1" }, { id: "two", entityId: "entity-2" }],
  snapshots,
  holdings,
});

test("reconciles 200000 opening plus 130000 buy minus 200000 sell to 130000 closing", () => {
  const snapshots = [{ id: "prior", portfolioId: "one", asOfDate: "2026-07-31", sourceName: "DBS Investment Statement:prior" }];
  const holdings = [{ snapshotId: "prior", accountId: "ACC-1", companyName: "Example", quantity: 200000, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } }];
  const result = reconcileDbsPreviewGroup({
    group, reportDate: "2026-08-31", transactions: [row("BUY", 130000), row("SELL", 200000)],
    evidence: scoped("entity-1", snapshots, holdings),
  });
  assert.equal(result.status, "RECONCILED");
});

test("entity-scoped evidence excludes another entity with matching account, classification, and security", () => {
  const snapshots = [
    { id: "own-old", portfolioId: "one", asOfDate: "2026-06-30", sourceName: "DBS Investment Statement:old" },
    { id: "other-new", portfolioId: "two", asOfDate: "2026-07-31", sourceName: "DBS Investment Statement:other" },
  ];
  const holdings = [
    { snapshotId: "own-old", accountId: "ACC-1", companyName: "Example", quantity: 0, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } },
    { snapshotId: "other-new", accountId: "ACC-1", companyName: "Example", quantity: 200000, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } },
  ];
  const result = reconcileDbsPreviewGroup({
    group: { ...group, holdings: [{ ...group.holdings[0], quantity: 0 }] }, reportDate: "2026-08-31", transactions: [],
    evidence: scoped("entity-1", snapshots, holdings),
  });
  assert.equal(result.priorSnapshotId, "own-old");
  assert.equal(result.status, "RECONCILED");
});

test("mismatch diagnostics retain the full quantity equation", () => {
  const result = reconcileDbsPreviewGroup({
    group, reportDate: "2026-08-31", transactions: [],
    evidence: scoped("entity-1", [{ id: "prior", portfolioId: "one", asOfDate: "2026-07-31", sourceName: "DBS Investment Statement:prior" }],
      [{ snapshotId: "prior", accountId: "ACC-1", companyName: "Example", quantity: 200000, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } }]),
  });
  assert.match(result.exceptions[0], /sec1: opening 200000, selected movement 0, closing 130000, difference 70000/);
});

test("DBS split and ticker change reconcile through the same printed ISIN", () => {
  const result = reconcileDbsPreviewGroup({
    group: { ...group, holdings: [
      { ...group.holdings[0], quantity: 300, securityCode: "GOOGL UW", isin: "US02079K3059" },
      { ...group.holdings[0], quantity: 60, securityCode: "META UW", isin: "US30303M1027" },
    ] },
    reportDate: "2022-07-31",
    transactions: [{ ...row("BUY", 285), action: "SPLIT", securityCode: "GOOGL UW", signedCashAmount: 0 }],
    evidence: scoped("entity-1",
      [{ id: "prior", portfolioId: "one", asOfDate: "2022-04-30", sourceName: "DBS Investment Statement:prior" }],
      [
        { snapshotId: "prior", accountId: "ACC-1", companyName: "Alphabet", quantity: 15, rawRowJson: { statementClassification: "Equity", securityCode: "GOOGL UW", isin: "US02079K3059" } },
        { snapshotId: "prior", accountId: "ACC-1", companyName: "Meta", quantity: 60, rawRowJson: { statementClassification: "Equity", securityCode: "FB UW", ISIN: "US30303M1027" } },
      ]),
  });
  assert.equal(result.status, "RECONCILED");
  assert.equal(result.holdings.instruments.length, 2);
});

test("a renamed ticker without an ISIN or a missing split remains blocked", () => {
  const result = reconcileDbsPreviewGroup({
    group: { ...group, holdings: [{ ...group.holdings[0], quantity: 300, securityCode: "GOOGL UW", isin: "US02079K3059" }] },
    reportDate: "2022-07-31",
    transactions: [],
    evidence: scoped("entity-1",
      [{ id: "prior", portfolioId: "one", asOfDate: "2022-04-30", sourceName: "DBS Investment Statement:prior" }],
      [{ snapshotId: "prior", accountId: "ACC-1", companyName: "Alphabet", quantity: 15, rawRowJson: { statementClassification: "Equity", securityCode: "GOOGL UW", isin: "US02079K3059" } }]),
  });
  assert.equal(result.status, "MISMATCH");
  assert.match(result.exceptions[0], /difference -285/);
  assert.match(result.exceptions.at(-1)!, /2022-04-30.*date order/);
});

test("explicit April 2025 opening retains but does not reconcile a distant predecessor", () => {
  const old = { id: "old", portfolioId: "one", asOfDate: "2022-04-30", sourceName: "DBS Investment Statement:old" };
  const opening = { snapshotId: "old", accountId: "ACC-1", companyName: "Example", quantity: 20,
    rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } };
  const evidence = scoped("entity-1", [old], [opening]);
  const ordinary = reconcileDbsPreviewGroup({ group, reportDate: "2025-04-30", transactions: [], evidence });
  assert.equal(ordinary.status, "UNAVAILABLE");
  assert.equal(ordinary.priorSnapshotId, null);
  const baseline = reconcileDbsPreviewGroup({
    group, reportDate: "2025-04-30", transactions: [], evidence, startApril2025History: true,
  });
  assert.equal(baseline.status, "RECONCILED");
  assert.equal(baseline.requiresAcknowledgment, false);
  assert.equal(baseline.priorSnapshotId, null);
  assert.match(baseline.exceptions[0], /Older DBS evidence remains saved/);
  assert.throws(() => reconcileDbsPreviewGroup({
    group, reportDate: "2025-05-31", transactions: [], evidence, startApril2025History: true,
  }), /only for the April 2025/);
  const noApril = reconcileDbsPreviewGroup({
    group, reportDate: "2025-05-31", transactions: [], evidence,
  });
  assert.equal(noApril.status, "UNAVAILABLE");
  assert.equal(noApril.priorSnapshotId, null);
  assert.match(noApril.exceptions[0], /Older statements are retained but excluded/);
  const following = reconcileDbsPreviewGroup({
    group: { ...group, holdings: [{ ...group.holdings[0], quantity: 140000 }] },
    reportDate: "2025-05-31", transactions: [],
    evidence: scoped("entity-1",
      [...evidence.snapshots, { id: "april", portfolioId: "one", asOfDate: "2025-04-30", sourceName: "DBS Investment Statement:april" }],
      [...evidence.holdings, { ...opening, snapshotId: "april", quantity: 130000 }]),
  });
  assert.equal(following.priorSnapshotId, "april");
  assert.equal(following.status, "MISMATCH");
});
