import assert from "node:assert/strict";
import test from "node:test";
import {
  applyHoldingCorrectionOverlay,
  canLegacyDirectHoldingUpdate,
  equityHoldingIdentityCollision,
  successorEquityHoldingData,
  validateHoldingChanges,
  isLedgerIdentityCorrection,
} from "./holding-corrections";
import { extractHoldingIsin } from "./mf-reconciliation";
import { reconcilePrivateInvestmentEdit } from "@shared/private-investment-domain";

test("private investment total correction survives audit replay and later unrelated edits", () => {
  const source = Object.freeze({
    id: "pi-total", quantity: 30, avgCost: 10, marketPrice: 10,
    amountInvested: 300, currentValuation: 300, investmentDate: "2024-01-01",
  });
  const delta = reconcilePrivateInvestmentEdit(source, { amountInvested: 2500000 });
  const history = [{ afterValues: delta }, { afterValues: { companyName: "Corrected name" } }];
  const effective = applyHoldingCorrectionOverlay(source, history, "private_investment");
  assert.equal(effective.amountInvested, 2500000);
  assert.equal(effective.currentValuation, 300);
  assert.equal(effective.quantity, 30);
  assert.equal(source.amountInvested, 300);
  assert.equal(source.avgCost, 10);
  assert.deepEqual(Object.keys(delta).sort(), ["amountInvested", "avgCost"]);
});

test("ledger identity corrections never allow financial, date or owner changes", () => {
  assert.deepEqual(validateHoldingChanges(["isin", "accountId"], { isin: "INE009A01021" }), { isin: "INE009A01021" });
  assert.deepEqual(validateHoldingChanges(["isin", "accountId"], { accountId: "" }), { accountId: null });
  for (const family of ["equity_holding", "equity_line"]) {
    assert.equal(isLedgerIdentityCorrection(family, { isin: "INF200K01SH3", accountId: "123/90" }), true);
    assert.equal(isLedgerIdentityCorrection(family, { accountId: "123/90" }), true);
    assert.equal(isLedgerIdentityCorrection(family, {}), false);
    for (const key of ["quantity", "purchaseDate", "avgCost", "currentValue", "entityId", "entityName", "securityId"]) {
      assert.equal(isLedgerIdentityCorrection(family, { isin: "INF200K01SH3", [key]: 1 }), false);
    }
  }
  assert.equal(isLedgerIdentityCorrection("transaction-derived", { isin: "INF200K01SH3" }), false);
  assert.equal(isLedgerIdentityCorrection("debt_fund", { isin: "INF200K01SH3" }), false);
});

test("fund descriptions are audited metadata, support clearing and cannot alter financial fields", () => {
  const changes = validateHoldingChanges(["description"], { description: "  Long-term growth\nReviewed annually.  " });
  assert.deepEqual(changes, { description: "Long-term growth\nReviewed annually." });
  assert.equal(isLedgerIdentityCorrection("equity_holding", changes), true);
  assert.equal(isLedgerIdentityCorrection("equity_line", changes), false);
  assert.equal(isLedgerIdentityCorrection("equity_holding", { ...changes, quantity: 12 }), false);
  assert.throws(() => validateHoldingChanges(["description"], { description: { text: "bad" } }), /text or null/);
  assert.throws(() => validateHoldingChanges(["description"], { description: "x".repeat(2001) }), /2000/);
  const source = Object.freeze({ quantity: 4.491, currentValue: 9741.29 });
  const saved = applyHoldingCorrectionOverlay(source, [{ afterValues: changes }], "equity_holding");
  assert.equal(saved.description, changes.description);
  assert.equal(saved.quantity, source.quantity);
  assert.equal(saved.currentValue, source.currentValue);
  const cleared = applyHoldingCorrectionOverlay(saved, [
    { afterValues: validateHoldingChanges(["description"], { description: "  " }) },
  ], "equity_holding");
  assert.equal(cleared.description, null);
});

test("holding correction overlays compose without changing source evidence", () => {
  const source = Object.freeze({ id: "h1", quantity: 10, currentValue: 100, rawRowJson: { original: true } });
  const effective = applyHoldingCorrectionOverlay(source, [
    { afterValues: { quantity: 12 } },
    { afterValues: { currentValue: 144 } },
  ]);
  assert.deepEqual(source, { id: "h1", quantity: 10, currentValue: 100, rawRowJson: { original: true } });
  assert.deepEqual(effective, { id: "h1", quantity: 12, currentValue: 144, rawRowJson: { original: true } });
});

test("delta corrections survive unrelated later source updates", () => {
  // Imports may refresh source metadata after a correction. A delta must alter
  // only the reviewed field, rather than restoring an old complete source row.
  const refreshedSource = { id: "h1", quantity: 10, currentValue: 105, marketPrice: 10.5 };
  const effective = applyHoldingCorrectionOverlay(refreshedSource, [
    { afterValues: { quantity: 12 } },
  ]);
  assert.deepEqual(effective, { id: "h1", quantity: 12, currentValue: 105, marketPrice: 10.5 });
});

test("private investment correction totals recalculate without masking source prices", () => {
  const corrections = [{ afterValues: { quantity: 12 } }];
  const effective = applyHoldingCorrectionOverlay(
    { id: "pi1", quantity: 10, avgCost: 5, marketPrice: 8, amountInvested: 50, currentValuation: 80 },
    corrections,
    "private_investment",
  );
  assert.deepEqual(
    { quantity: effective.quantity, avgCost: effective.avgCost, marketPrice: effective.marketPrice, amountInvested: effective.amountInvested, currentValuation: effective.currentValuation },
    { quantity: 12, avgCost: 5, marketPrice: 8, amountInvested: 60, currentValuation: 96 },
  );
  assert.equal(effective.moic, 1.6);
  assert.equal(
    applyHoldingCorrectionOverlay(
      { id: "pi1", quantity: 10, avgCost: 6, marketPrice: 9, amountInvested: 60, currentValuation: 90 },
      corrections,
      "private_investment",
    ).currentValuation,
    108,
  );
});

test("private investment corrections recompute MOIC and IRR but retain stated IRR for unrelated changes", () => {
  const source = {
    id: "pi-metrics", quantity: 10, avgCost: 10, marketPrice: 11,
    amountInvested: 100, currentValuation: 110, investmentDate: "2024-01-01",
    status: "Active", moic: 1.1, irr: 7.5,
  };
  assert.equal(
    applyHoldingCorrectionOverlay(source, [{ afterValues: { companyName: "Renamed" } }], "private_investment").irr,
    7.5,
  );
  const corrected = applyHoldingCorrectionOverlay(source, [{ afterValues: { marketPrice: 12 } }], "private_investment");
  assert.equal(corrected.currentValuation, 120);
  assert.equal(corrected.moic, 1.2);
  assert.notEqual(corrected.irr, 7.5);
});

test("holding corrections reject source and unknown fields", () => {
  assert.throws(
    () => validateHoldingChanges(["quantity", "currentValue"], { rawRowJson: { forged: true } }),
    /not editable/,
  );
  assert.throws(
    () => validateHoldingChanges(["quantity"], {}),
    /At least one/,
  );
  assert.deepEqual(validateHoldingChanges(["quantity"], { quantity: 2.5 }), { quantity: 2.5 });
  assert.throws(
    () => validateHoldingChanges(["quantity"], { quantity: -1 }),
    /must not be negative/,
  );
  assert.throws(
    () => validateHoldingChanges(["exitAmount"], { exitAmount: -1 }),
    /must not be negative/,
  );
  assert.throws(
    () => validateHoldingChanges(["purchaseDate"], { purchaseDate: "not-a-date" }),
    /valid YYYY-MM-DD/,
  );
});

test("equity holding identity corrections normalize folio and ISIN", () => {
  assert.deepEqual(
    validateHoldingChanges(["accountId", "isin"], { accountId: "  1234/56  ", isin: " inf200k01rr0 " }),
    { accountId: "1234/56", isin: "INF200K01RR0" },
  );
  assert.deepEqual(validateHoldingChanges(["accountId"], { accountId: "  " }), { accountId: null });
  assert.throws(() => validateHoldingChanges(["isin"], { isin: "" }), /cannot be empty/);
  assert.throws(() => validateHoldingChanges(["isin"], { isin: null }), /cannot be empty/);
  assert.throws(
    () => validateHoldingChanges(["accountId"], { accountId: "x".repeat(61) }),
    /at most 60/,
  );
  assert.throws(
    () => validateHoldingChanges(["isin"], { isin: "US123" }),
    /12 characters/,
  );
  assert.throws(
    () => validateHoldingChanges(["isin"], { isin: "1NF200K01RR0" }),
    /2 letters/,
  );
  assert.throws(
    () => validateHoldingChanges(["isin"], { isin: "INF200K01RRA" }),
    /final digit/,
  );
});

test("equity holding identity correction overlays round-trip without mutating source", () => {
  const source = Object.freeze({ id: "mf1", accountId: "old-folio", isin: "INF200K01RR0" });
  const effective = applyHoldingCorrectionOverlay(source, [
    { afterValues: { accountId: "new-folio", isin: "INF200K01SS0" } },
  ], "equity_holding");
  assert.deepEqual(source, { id: "mf1", accountId: "old-folio", isin: "INF200K01RR0" });
  assert.equal(effective.accountId, "new-folio");
  assert.equal(effective.isin, "INF200K01SS0");
});

test("successor snapshot data retains effective identity, raw evidence, and strips correction display metadata", () => {
  const source = {
    id: "mf1", accountId: "source-folio", isin: null,
    rawRowJson: { isin: "INF200K01RR0", imported: true },
  };
  const effective = {
    ...applyHoldingCorrectionOverlay(source, [{ afterValues: { accountId: "confirmed-folio", isin: "INF200K01SS0" } }]),
    correction: { version: 1, sourceValues: source },
  };
  assert.deepEqual(successorEquityHoldingData(effective, "successor"), {
    snapshotId: "successor",
    positionId: "mf1",
    accountId: "confirmed-folio",
    isin: "INF200K01SS0",
    rawRowJson: { isin: "INF200K01RR0", imported: true },
  });
  assert.equal(source.isin, null, "raw source identity remains immutable");
});

test("an untouched missing top-level ISIN still resolves immutable raw-row evidence", () => {
  const source = { id: "mf-raw", isin: null, rawRowJson: { ISIN: "INF200K01RR0" } };
  const effective = applyHoldingCorrectionOverlay(source, [{ afterValues: { accountId: "confirmed-folio" } }]);
  assert.equal(extractHoldingIsin(effective.isin as null, effective.rawRowJson as Record<string, unknown>), "INF200K01RR0");
  assert.throws(() => validateHoldingChanges(["isin"], { isin: "   " }), /cannot be empty/);
});

test("equity holding identity corrections reject normalized debt and MF collisions", () => {
  const isin = "INF200K01RR0";
  assert.equal(
    equityHoldingIdentityCollision("self", isin, "123/4", [{ isin: isin.toLowerCase(), folio: " 123/4 " }], []),
    "DEBT_FUND",
  );
  assert.equal(
    equityHoldingIdentityCollision("self", isin, "123/4", [], [
      { id: "other", isin, accountId: "123/4" },
    ]),
    "MF_HOLDING",
  );
  assert.equal(
    equityHoldingIdentityCollision("self", isin, "123/4", [], [
      { id: "self", isin, accountId: "123/4" },
      { id: "different", isin, accountId: "another-folio" },
    ]),
    null,
  );
});

test("corrected effective values are the inputs an aggregate must total", () => {
  const rows = [
    applyHoldingCorrectionOverlay({ id: "a", currentValue: 100 }, [{ afterValues: { currentValue: 150 } }]),
    applyHoldingCorrectionOverlay({ id: "b", currentValue: 200 }, []),
  ];
  assert.equal(rows.reduce((total, row) => total + Number(row.currentValue || 0), 0), 350);
});

test("legacy source-backed updates are rejected while explicit manual rows remain compatible", () => {
  assert.equal(canLegacyDirectHoldingUpdate("equity_line", { source: "Wealth Register Report" }), false);
  assert.equal(canLegacyDirectHoldingUpdate("real_estate", { source: "Import (PDF)" }), false);
  assert.equal(canLegacyDirectHoldingUpdate("equity_line", { source: "manual" }), true);
  assert.equal(canLegacyDirectHoldingUpdate("real_estate", { source: null }), false);
  assert.equal(canLegacyDirectHoldingUpdate("private_investment", { source: "Manual" }), true);
  assert.equal(canLegacyDirectHoldingUpdate("private_investment", { source: "Import" }), false);
  assert.equal(canLegacyDirectHoldingUpdate("private_investment", { source: null }), false);
  // Legacy families without a provenance flag are intentionally conservative.
  assert.equal(canLegacyDirectHoldingUpdate("debt_fund", { source: "manual" }), false);
});