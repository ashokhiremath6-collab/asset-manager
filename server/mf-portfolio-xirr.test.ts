import test from "node:test";
import assert from "node:assert/strict";
import { calculateMfPortfolioXirr as calculateAtDate, type MfPortfolioPosition } from "../shared/mf-portfolio-xirr";
import { calculateXIRR } from "../shared/xirr";
import { calculateMfHoldingPerformance } from "./mf-holding-performance";
import { buildMfPortfolioPositions } from "./mf-portfolio-positions";
const calculateMfPortfolioXirr = (rows: MfPortfolioPosition[]) => calculateAtDate(rows, new Date("2025-01-01T12:00:00Z"));

const position = (id: string, date: string, amount: number, value: number): MfPortfolioPosition => ({
  id, companyName: id, entityName: "Owner", portfolioId: "p", currency: "INR",
  valuationDate: "2025-01-01", ledgerIds: [],
  flows: [{ date, amount: -amount }, { date: "2025-01-01", amount: value }], reason: null,
});
test("headline solves combined dated flows, not a weighted average of holding rates", () => {
  const rows = [position("old", "2020-01-01", 1000, 2000), position("new", "2024-01-01", 10000, 11000)];
  const result = calculateMfPortfolioXirr(rows);
  const expected = calculateXIRR(rows.flatMap(p => p.flows!.map(f => ({ ...f, date: new Date(f.date) }))))! * 100;
  assert.equal(result.value, expected);
  const weighted = rows.reduce((sum, row) => sum +
    calculateMfPortfolioXirr([row]).value! * row.flows!.at(-1)!.amount, 0) / 13000;
  assert.ok(Math.abs(result.value! - weighted) > 0.5);
});
test("scope, mixed currency, inconsistent dates, duplicate ledger allocation and missing coverage", () => {
  const row = position("ok", "2024-01-01", 1000, 1200);
  assert.equal(calculateMfPortfolioXirr([row]).status, "calculated");
  for (const bad of [
    { ...row, id: "bad", flows: null, reason: "Invalid saved purchase date" },
    { ...row, id: "bad", currency: "USD" },
    { ...row, id: "bad", valuationDate: null },
  ]) assert.equal(calculateMfPortfolioXirr([row, bad]).status, "unavailable");
  assert.equal(calculateMfPortfolioXirr([{ ...row, ledgerIds: ["trade"] }, { ...row, id: "other", ledgerIds: ["trade"] }]).status, "unavailable");
});
test("portfolio XIRR warning identifies the owner when two entities hold the same fund", () => {
  const cellular = { ...position("uti", "2022-06-02", 1000, 1200), entityName: "Cellular Family Trust" };
  const chitra = { ...position("uti", "2024-02-19", 500, 0), entityName: "Chitra Hiremath",
    flows: null, reason: "The saved transactions cannot be reconciled with this holding. Review its dated history." };
  const result = calculateMfPortfolioXirr([cellular, chitra]);
  assert.equal(result.status, "unavailable");
  assert.equal(result.reason,
    "uti (Chitra Hiremath): The saved transactions cannot be reconciled with this holding. Review its dated history.");
});
const portfolios = [{ id: "p", currency: "INR" }];
const owners = [{ id: "owner", name: "Owner" }];
const buy = { id: "buy", portfolioId: "p", entityId: "owner", name: "Exited", isin: "INF000000001",
  action: "BUY", quantity: 100, amount: 1000, currency: "INR", tradeDate: "2023-01-01" };
const sell = { ...buy, id: "sell", action: "SELL", amount: 1300, tradeDate: "2024-01-01" };
test("exited investments retain purchase and redemption cash flows; unmatched balances block the aggregate", () => {
  const positions = buildMfPortfolioPositions([], [buy, sell], portfolios, owners);
  assert.equal(positions.length, 1);
  assert.equal(positions[0].closed, true);
  assert.equal(calculateMfPortfolioXirr(positions).status, "calculated");
  assert.equal(calculateMfPortfolioXirr(buildMfPortfolioPositions([], [buy], portfolios, owners)).status, "unavailable");
});
test("saved purchase fallback, ledger correction and distribution changes feed the same aggregate inputs", () => {
  const holding = { id: "h", companyName: "Open", entityId: "owner", currency: "INR", quantity: 100,
    purchaseValue: 1000, purchaseDate: "2023-01-01" };
  const opts = { holding, portfolioId: "p", allowIdentityMatch: true, transactions: [] as any[],
    currentValue: 1200, valuationDate: "2025-01-01", statementDate: "2025-01-01" };
  const input = (transactions: any[]) => {
    const performance = calculateMfHoldingPerformance({ ...opts, transactions });
    return buildMfPortfolioPositions([{ ...holding, entityName: "Owner", portfolioId: "p", performance }], transactions, portfolios, owners);
  };
  const baseline = calculateMfPortfolioXirr(input([]));
  const purchase = { ...buy, isin: null, name: "Open", appliedHoldingId: "h" };
  assert.equal(calculateMfPortfolioXirr(input([purchase])).value, baseline.value);
  const corrected = { ...purchase, id: "correction", correctionOfTransactionId: purchase.id, amount: 900 };
  assert.ok(calculateMfPortfolioXirr(input([purchase, corrected])).value! > baseline.value!);
  const dividend = { ...purchase, id: "dividend", action: "DIVIDEND", quantity: 0, amount: 100, tradeDate: "2024-01-01" };
  assert.ok(calculateMfPortfolioXirr(input([purchase, dividend])).value! > baseline.value!);
  assert.equal(calculateMfPortfolioXirr(input([])).value, baseline.value);
});
test("same-day internal switch cash flows cancel in the portfolio calculation", () => {
  const first = position("sold", "2023-01-01", 1000, 0);
  first.closed = true;
  first.flows!.splice(1, 0, { date: "2024-01-01", amount: 1100 });
  const second = position("bought", "2024-01-01", 1100, 1250);
  assert.equal(calculateMfPortfolioXirr([first, second]).value,
    calculateMfPortfolioXirr([position("combined", "2023-01-01", 1000, 1250)]).value);
});

test("today and yesterday NAVs permit an estimated combined XIRR without changing cash-flow dates", () => {
  const today = position("today", "2023-01-01", 1000, 1300);
  const yesterday = position("yesterday", "2023-01-01", 2000, 2500);
  yesterday.valuationDate = "2024-12-31";
  yesterday.flows![1].date = "2024-12-31";
  const before = JSON.stringify([today, yesterday]);
  const result = calculateMfPortfolioXirr([today, yesterday]);
  assert.equal(result.status, "calculated");
  assert.equal(result.estimated, true);
  assert.equal(result.value, calculateXIRR([today, yesterday].flatMap(p =>
    p.flows!.map(f => ({ ...f, date: new Date(f.date) }))))! * 100);
  assert.equal(JSON.stringify([today, yesterday]), before);
  assert.equal(calculateMfPortfolioXirr([yesterday]).status, "calculated");
  assert.equal(calculateMfPortfolioXirr([yesterday]).estimated, false);
});

test("missing, invalid and future dates block calculation, but older valuations remain usable", () => {
  const row = position("fund", "2023-01-01", 1000, 1300);
  for (const date of [null, "invalid", "2024-02-30", "2025-01-02"]) {
    assert.equal(calculateMfPortfolioXirr([{ ...row, valuationDate: date }]).status, "unavailable", String(date));
  }
  // 18:30 UTC is midnight in India. Dec 31 becomes two days old.
  assert.equal(calculateAtDate([{ ...row, valuationDate: "2024-12-31" }],
    new Date("2025-01-01T18:29:59Z")).status, "calculated");
  assert.equal(calculateAtDate([{ ...row, valuationDate: "2024-12-31" }],
    new Date("2025-01-01T18:30:00Z")).estimated, true);
});

test("weekends and the September 14 holiday do not make Friday's NAV too old", () => {
  const row = position("fund", "2023-01-01", 1000, 1300);
  row.valuationDate = "2026-09-11";
  row.flows![1].date = row.valuationDate;
  for (const date of ["2026-09-12", "2026-09-13", "2026-09-14", "2026-09-15"]) {
    assert.equal(calculateAtDate([row], new Date(`${date}T12:00:00Z`)).status, "calculated", date);
  }
  assert.equal(calculateAtDate([row], new Date("2026-09-16T12:00:00Z")).status, "calculated");
  assert.equal(calculateAtDate([row], new Date("2026-09-16T12:00:00Z")).estimated, true);
});

test("consecutive holidays, holiday weekends and an extra election holiday are excluded", () => {
  for (const [navDate, accepted, rejected] of [
    ["2025-10-20", "2025-10-23", "2025-10-24"],
    ["2026-04-02", "2026-04-06", "2026-04-07"],
    ["2026-01-14", "2026-01-16", "2026-01-19"],
    ["2025-12-31", "2026-01-01", "2026-01-02"],
  ]) {
    const row = position("fund", "2023-01-01", 1000, 1300);
    row.valuationDate = navDate;
    row.flows![1].date = navDate;
    assert.equal(calculateAtDate([row], new Date(`${accepted}T12:00:00Z`)).status, "calculated", accepted);
    assert.equal(calculateAtDate([row], new Date(`${rejected}T12:00:00Z`)).status, "calculated", rejected);
    assert.equal(calculateAtDate([row], new Date(`${rejected}T12:00:00Z`)).estimated, true, rejected);
  }
});

test("unpublished holiday years are not silently treated as normal weekdays", () => {
  const row = position("fund", "2023-01-01", 1000, 1300);
  row.valuationDate = "2026-12-31";
  assert.equal(calculateAtDate([row], new Date("2027-01-01T12:00:00Z")).status, "calculated");
  assert.equal(calculateAtDate([row], new Date("2027-01-01T12:00:00Z")).estimated, true);
});

test("old statement and newer NAVs contribute their exact flows without changing dates or excluding positions", () => {
  const rows = [
    position("Statement-only fund", "2021-06-07", 1000, 1300),
    position("NAV fund", "2020-01-01", 2000, 4000),
  ];
  rows.forEach((row, index) => {
    row.valuationDate = index === 0 ? "2026-09-04" : "2026-09-15";
    row.flows![1].date = row.valuationDate;
  });
  const before = JSON.stringify(rows);
  const result = calculateAtDate(rows, new Date("2026-09-16T12:00:00Z"));
  const expected = calculateXIRR(rows.flatMap(row => row.flows!.map(flow => ({
    ...flow, date: new Date(flow.date),
  }))))! * 100;
  assert.equal(result.value, expected);
  assert.equal(result.positionCount, 2);
  assert.equal(result.estimated, true);
  assert.match(result.description, /2026-09-04 to 2026-09-15/);
  assert.equal(JSON.stringify(rows), before);
  assert.equal(calculateAtDate(rows, new Date("2028-09-16T12:00:00Z")).value, expected,
    "Neither elapsed time nor an unavailable holiday calendar suppresses the dated return");
});