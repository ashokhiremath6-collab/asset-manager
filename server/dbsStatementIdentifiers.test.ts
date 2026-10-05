import test from "node:test";
import assert from "node:assert/strict";
import { normalizeDbsAccountId, normalizeDbsIsin, sameDbsSecurity } from "./dbs-statement-identifiers";
import { reconcileLrsHoldings } from "./dbs-lrs-transactions";
import { reconcileDbsPreviewGroup, scopeDbsEntityEvidence } from "./dbs-lrs-preview-reconciliation";

test("printed ISIN labels, spacing, currency and parenthesized class marks share an identity", () => {
  for (const printed of ["US02079K3059", "isin: US 02079 K3059", "US02079K3059USD", "US02079K3059(USD)", "US02079K3059(C)"]) {
    assert.equal(normalizeDbsIsin(printed), "US02079K3059", printed);
    assert.ok(sameDbsSecurity({ isin: printed, securityCode: "OLD UW" }, { isin: "US02079K3059", securityCode: "NEW UW" }));
  }
  assert.equal(normalizeDbsIsin("SG9999003826C"), "SG9999003826C", "bare class suffix must not be guessed away");
  assert.equal(normalizeDbsIsin("Synthetic Security"), null);
});

test("other printed marks are exact evidence, not fuzzy company-name or punctuation matches", () => {
  assert.ok(sameDbsSecurity({ securityCode: "Ticker: TEST UW" }, { securityCode: "test   uw" }));
  assert.ok(sameDbsSecurity({ securityCode: "ISIN: US02079K3059" }, { isin: "US02079K3059" }));
  assert.equal(sameDbsSecurity({ securityCode: "BRK.B" }, { securityCode: "BRKB" }), false);
  assert.equal(sameDbsSecurity({ isin: "US02079K3059", securityCode: "SAME" },
    { isin: "US30303M1027", securityCode: "SAME" }), false);
  assert.equal(sameDbsSecurity({ isin: "US02079K3059", securityCode: "US30303M1027" },
    { isin: "US02079K3059" }), false);
});

test("decorated ISIN and former ticker reconcile holdings and exact transaction aliases", () => {
  const opening = [{ securityName: "Old name", securityCode: "OLD UW", isin: "US02079K3059USD", quantity: 10 }];
  const closing = [{ securityName: "New name", securityCode: "NEW UW", isin: "ISIN: US02079K3059", quantity: 12 }];
  assert.ok(reconcileLrsHoldings(opening, closing, [
    { legKind: "SECURITY", securityCode: "Ticker: OLD UW", securityName: "Old name",
      action: "BUY", quantity: 2, settlementStatus: "SETTLED" } as any,
  ]).reconciled);
  assert.equal(reconcileLrsHoldings(opening, closing, []).reconciled, false);
});

test("conflicting aliases, absent identifiers and ticker punctuation remain blocked", () => {
  const position = (code: string | null, isin: string | null, quantity = 10) =>
    ({ securityCode: code, isin, securityName: "Same name", quantity });
  const ambiguous = reconcileLrsHoldings([position("SAME", "US02079K3059")],
    [position("SAME", "US30303M1027")], [{ legKind: "SECURITY", securityCode: "SAME",
      securityName: "Same name", action: "BUY", quantity: 10, settlementStatus: "SETTLED" } as any]);
  assert.equal(ambiguous.reconciled, false);
  assert.match(ambiguous.exceptions.join(" "), /multiple ISINs/);
  const exact = [position("SAME", "US02079K3059"), position("SAME", "US30303M1027")];
  assert.ok(reconcileLrsHoldings(exact, exact, []).reconciled, "complete ISIN evidence does not need an ambiguous ticker alias");
  assert.equal(reconcileLrsHoldings([position(null, null)], [position(null, null)], []).reconciled, false);
  assert.equal(reconcileLrsHoldings([position("BRK.B", null)], [position("BRKB", null)], []).reconciled, false);
});

test("account labels normalize without dropping significant digits or separators", () => {
  assert.equal(normalizeDbsAccountId("Portfolio Number: s- 001"), "S-001");
  assert.equal(normalizeDbsAccountId("Account No. S-001"), "S-001");
  assert.notEqual(normalizeDbsAccountId("S-001"), normalizeDbsAccountId("S-01"));
  assert.notEqual(normalizeDbsAccountId("S-001"), normalizeDbsAccountId("S001"));
});

test("alternate marks bridge classification only inside the exact owner and account", () => {
  const group: any = { groupKey: "equity::Equity", classification: "Equity",
    holdings: [{ companyName: "New label", accountId: "Account No. S-001", quantity: 10,
      isin: "US02079K3059", securityCode: "NEW UW" }] };
  const evidence = scopeDbsEntityEvidence({ entityId: "one",
    portfolios: [{ id: "p", entityId: "one" }, { id: "other", entityId: "two" }],
    snapshots: [{ id: "s", portfolioId: "p", asOfDate: "2026-08-31", sourceName: "DBS Investment Statement:test" }],
    holdings: [{ snapshotId: "s", companyName: "Old label", accountId: "Portfolio Number: S-001", quantity: 10,
      rawRowJson: { statementClassification: "Mutual Fund", securityCode: "OLD UW", ISIN: "US02079K3059USD" } }],
  });
  const run = () => reconcileDbsPreviewGroup({ group, reportDate: "2026-09-30", evidence, transactions: [] });
  assert.equal(run().status, "RECONCILED");
  group.holdings[0].accountId = "S-002";
  assert.equal(run().status, "UNAVAILABLE");
  group.holdings[0].accountId = "S-001";
  assert.equal(reconcileDbsPreviewGroup({ group, reportDate: "2026-09-30", transactions: [],
    evidence: scopeDbsEntityEvidence({ entityId: "two", portfolios: [{ id: "p", entityId: "one" }],
      snapshots: evidence.snapshots, holdings: evidence.holdings }) }).status, "UNAVAILABLE");
});
