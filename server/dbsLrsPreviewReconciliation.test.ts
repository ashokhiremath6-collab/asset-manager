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

const reclassificationFixture = () => {
  const snapshots = ["Equity", "Mutual Fund", "Alternatives Fund"].map((name, i) => ({
    id: `aug-${i}`, portfolioId: "one", asOfDate: "2026-08-31", sourceName: "DBS Investment Statement:same-document",
  }));
  const holdings = [50, 10, 4].map((quantity, i) => ({
    snapshotId: `aug-${i}`, accountId: "ACC-1", companyName: `Prior name ${i}`, quantity,
    rawRowJson: { statementClassification: ["Equity", "Mutual Fund", "Alternatives Fund"][i],
      securityCode: `CODE-${i}`, ISIN: `US000000000${i}` },
  }));
  const equity: any = { ...group, holdings: holdings.slice(0, 2).map((h, i) => ({
    companyName: `Renamed investment ${i}`, accountId: "ACC-1", securityCode: `CODE-${i}`,
    isin: `US000000000${i}`, quantity: h.quantity,
  })) };
  const alternatives: any = { groupKey: "alternatives::Alternatives", classification: "Alternatives",
    holdings: [{ companyName: "Renamed alternative", accountId: "ACC-1",
      securityCode: "CODE-2", isin: "US0000000002", quantity: 4 }] };
  return { snapshots, holdings, equity, alternatives };
};

test("new layout follows same-document fund opening units into Equity and renamed Alternatives", () => {
  const f = reclassificationFixture();
  const evidence = scoped("entity-1", f.snapshots, f.holdings);
  for (const current of [f.equity, f.alternatives]) {
    const result = reconcileDbsPreviewGroup({ group: current, currentGroups: [f.equity, f.alternatives],
      reportDate: "2026-09-30", transactions: [], evidence });
    assert.equal(result.status, "RECONCILED");
    assert.deepEqual(result.holdings.instruments.map((r: any) => r.opening),
      current === f.equity ? [50, 10] : [4]);
  }
  // A section still containing other funds must not manufacture a redemption
  // for the unchanged holding now shown in the selected Equity section.
  const mutual: any = { groupKey: "fund::Mutual Fund", classification: "Mutual Fund", holdings: [] };
  assert.equal(reconcileDbsPreviewGroup({ group: { ...mutual, holdings: [
    { accountId: "ACC-1", companyName: "New fund", securityCode: "NEW", quantity: 3 },
  ] }, currentGroups: [f.equity, mutual, f.alternatives], reportDate: "2026-09-30",
    transactions: [{ ...row("BUY", 3), securityCode: "NEW" }], evidence }).status, "RECONCILED");
});

test("reclassified opening still needs exact dated movement evidence for changed quantities", () => {
  const f = reclassificationFixture();
  f.equity.holdings[1].quantity = 12;
  const run = (transactions: any[]) => reconcileDbsPreviewGroup({
    group: f.equity, reportDate: "2026-09-30", transactions,
    evidence: scoped("entity-1", f.snapshots, f.holdings),
  });
  assert.equal(run([]).status, "MISMATCH");
  assert.equal(run([{ ...row("BUY", 2), securityCode: "CODE-1" }]).status, "RECONCILED");
});

test("reclassification cannot borrow another account, owner, document or conflicting ISIN", () => {
  for (const change of ["account", "owner", "document", "isin"]) {
    const f = reclassificationFixture();
    if (change === "account") f.holdings[1].accountId = "OTHER";
    if (change === "owner") f.snapshots[1].portfolioId = "two";
    if (change === "document") f.snapshots[1].sourceName = "DBS Investment Statement:other-document";
    if (change === "isin") f.holdings[1].rawRowJson.ISIN = "US9999999999";
    assert.equal(reconcileDbsPreviewGroup({ group: f.equity, reportDate: "2026-09-30", transactions: [],
      evidence: scoped("entity-1", f.snapshots, f.holdings) }).status, "MISMATCH", change);
  }
});

test("duplicate predecessor identities or selected destinations never clear a reclassification", () => {
  for (const duplicate of ["opening", "destination"]) {
    const f = reclassificationFixture();
    if (duplicate === "opening") f.holdings.push({ ...f.holdings[1] });
    const currentGroups = [f.equity, f.alternatives];
    if (duplicate === "destination") f.alternatives.holdings.push({ ...f.equity.holdings[1] });
    const result = reconcileDbsPreviewGroup({ group: f.equity, currentGroups,
      reportDate: "2026-09-30", transactions: [], evidence: scoped("entity-1", f.snapshots, f.holdings) });
    assert.equal(result.status, "MISMATCH");
    assert.match(result.exceptions.join(" "), /multiple matching/);
  }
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

test("a fund that DBS reclassifies stays held, not redeemed from its old section", () => {
  const old = { snapshotId: "nov", accountId: "ACC-1", companyName: "Jupiter", quantity: 1277.06,
    rawRowJson: { statementClassification: "Mutual Fund", securityCode: "OMGSAAU ID(USD)", isin: "IE00BYVJR809USD" } };
  const moved = { ...old, snapshotId: "apr", rawRowJson: { ...old.rawRowJson, statementClassification: "Alternatives Fund" } };
  const mutual: any = { ...group, groupKey: "fund::Mutual Fund", classification: "Mutual Fund",
    holdings: [{ companyName: "New fund", accountId: "ACC-1", securityCode: "NEW", quantity: 10 }] };
  const alternatives: any = { ...group, groupKey: "fund::Alternatives Fund", classification: "Alternatives Fund",
    holdings: [{ companyName: "Jupiter", accountId: "ACC-1", securityCode: "OMGSAAU ID(USD)",
      isin: "IE00BYVJR809USD", quantity: 1277.06 }] };
  const evidence = scoped("entity-1", [
    { id: "nov", portfolioId: "one", asOfDate: "2025-11-30", sourceName: "DBS Investment Statement:nov" },
    { id: "apr", portfolioId: "one", asOfDate: "2026-04-30", sourceName: "DBS Investment Statement:apr" },
  ], [old, moved]);
  const buy: any = { ...row("BUY", 10), securityCode: "NEW", securityName: "New fund" };
  const reconcile = (sections: any[], closingQuantity = 1277.06) => reconcileDbsPreviewGroup({
    group: mutual, currentGroups: sections.map(section => section === alternatives
      ? { ...section, holdings: section.holdings.map((holding: any) => ({ ...holding, quantity: closingQuantity })) }
      : section),
    reportDate: "2026-05-31", transactions: [buy], evidence,
  });
  const result = reconcile([mutual, alternatives]);
  assert.equal(result.status, "RECONCILED");
  assert.equal(result.priorSnapshotId, "nov");
  assert.deepEqual(result.holdings.instruments.map((instrument: any) => instrument.identity), ["new"]);
  assert.equal(reconcile([mutual]).status, "MISMATCH", "unselected destination cannot erase an old holding");
  assert.equal(reconcile([mutual, alternatives], 1200).status, "MISMATCH", "changed units need movement evidence");
  assert.equal(reconcile([mutual, alternatives]).status, "RECONCILED");
  assert.equal(reconcileDbsPreviewGroup({
    group: mutual, currentGroups: [mutual, alternatives], reportDate: "2026-05-31",
    transactions: [buy], evidence: scoped("entity-1", [
      { id: "nov", portfolioId: "one", asOfDate: "2025-11-30", sourceName: "DBS Investment Statement:nov" },
      { id: "apr", portfolioId: "two", asOfDate: "2026-04-30", sourceName: "DBS Investment Statement:apr" },
    ], [old, moved]),
  }).status, "MISMATCH", "other owner's intermediary position cannot document a move");
  assert.equal(reconcileDbsPreviewGroup({
    group: mutual, currentGroups: [mutual, alternatives], reportDate: "2026-05-31",
    transactions: [], evidence,
  }).status, "MISMATCH", "a genuinely missing purchase remains blocked");
});

test("mismatch diagnostics retain the full quantity equation", () => {
  const result = reconcileDbsPreviewGroup({
    group, reportDate: "2026-08-31", transactions: [],
    evidence: scoped("entity-1", [{ id: "prior", portfolioId: "one", asOfDate: "2026-07-31", sourceName: "DBS Investment Statement:prior" }],
      [{ snapshotId: "prior", accountId: "ACC-1", companyName: "Example", quantity: 200000, rawRowJson: { statementClassification: "Equity", securityCode: "SEC-1" } }]),
  });
  assert.match(result.exceptions[0], /sec-1: opening 200000, selected movement 0, closing 130000, difference 70000/);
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
