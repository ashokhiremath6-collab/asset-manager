import test from "node:test";
import assert from "node:assert/strict";
import { privateEquityStatementRow } from "../shared/private-equity-fund-statement";

test("fund statement preserves recorded metrics without treating distributions as returned capital", () => {
  const input = {
    id: "fund", fundName: "Growth Fund", strategy: "Growth Equity", currency: "USD",
    committedCapital: 200000, calledCapital: 120000, nav: 125000, distributions: 10000,
    investmentDate: "07-07-21", maturityDate: "2031-07-07", lastStatementDate: "2026-09-30",
    latestEntryDate: "2026-11-26", irr: 15, dpi: 0.1, tvpi: 1.3,
  };
  const before = structuredClone(input);
  const row = privateEquityStatementRow(input, "Owner");
  assert.deepEqual(input, before);
  assert.equal(row.currency, "USD");
  assert.equal(row.entityName, "Owner");
  assert.equal(row.purchaseDate, "2021-07-07");
  assert.equal(row.maturityDate, "2031-07-07");
  assert.equal(row.statement.asOfDate, "2026-09-30");
  assert.equal(row.statement.outstanding, 80000);
  assert.equal(row.statement.value, 125000);
  assert.equal(row.statement.distributions, 10000);
  for (const key of ["returned", "netInvested", "unitsHeld", "navPerUnit", "unrealized"] as const)
    assert.equal(row.statement[key], null);
  assert.equal(row.irr, null);
});

test("documented zero is retained; absent, invalid and inconsistent amounts remain unavailable", () => {
  const zero = privateEquityStatementRow({
    id: "zero", fundName: "Zero", committedCapital: "0", calledCapital: 0, nav: 0, distributions: 0,
  });
  assert.equal(zero.statement.value, 0);
  assert.equal(zero.statement.distributions, 0);
  assert.equal(zero.statement.outstanding, 0);
  const missing = privateEquityStatementRow({
    id: "missing", fundName: "Missing", committedCapital: "", calledCapital: null, nav: NaN, distributions: Infinity,
  });
  assert.equal(missing.statement.commitment, null);
  assert.equal(missing.statement.called, null);
  assert.equal(missing.statement.outstanding, null);
  assert.equal(missing.statement.value, null);
  assert.equal(missing.statement.distributions, null);
  assert.equal(privateEquityStatementRow({
    id: "conflict", fundName: "Conflict", committedCapital: 10, calledCapital: 20,
  }).statement.outstanding, null);
});

test("entry metadata, realized status and reported ratios do not manufacture financial evidence", () => {
  const source = {
    id: "closed", fundName: "Exited", status: "Fully Realized", latestEntryDate: "2026-11-26",
    investmentDate: "2021-01-01", nav: null, calledCapital: 100, distributions: 130, irr: 30, tvpi: 1.3,
  };
  const row = privateEquityStatementRow(source);
  assert.equal(row.statement.asOfDate, null);
  assert.equal(row.statement.value, null);
  assert.equal(row.statement.returned, null);
  assert.equal(row.statement.netInvested, null);
  assert.equal(row.irr, null);
});

test("same-named funds stay separate by owner and currency", () => {
  const rows = [
    privateEquityStatementRow({ id: "inr", fundName: "Fund", currency: "INR", nav: 100 }, "First owner"),
    privateEquityStatementRow({ id: "usd", fundName: "Fund", currency: "USD", nav: 200 }, "Second owner"),
  ];
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].id, rows[1].id);
  assert.notEqual(rows[0].entityName, rows[1].entityName);
  assert.equal(rows[0].statement.value, 100);
  assert.equal(rows[1].statement.value, 200);
});
