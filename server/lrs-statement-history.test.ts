import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLrsStatementBridge, lrsStatementDates, nearestLrsStatementDate } from "./lrs-statement-history";

test("arbitrary dates resolve to nearest evidence, with earlier ties and disclosed endpoints", () => {
  const dates = ["2022-04-30", "2025-04-30", "2025-05-31", "2025-06-30"];
  assert.equal(nearestLrsStatementDate(dates, "2025-05-01"), "2025-04-30");
  assert.equal(nearestLrsStatementDate(dates, "2025-05-29"), "2025-05-31");
  assert.equal(nearestLrsStatementDate([...dates].reverse(), "2025-06-15"), "2025-05-31");
  assert.equal(nearestLrsStatementDate(dates, "2020-01-01"), "2022-04-30");
  assert.equal(nearestLrsStatementDate(dates, "2026-10-15"), "2025-06-30");
  assert.equal(nearestLrsStatementDate([], "2025-05-01"), null);
  assert.equal(nearestLrsStatementDate(dates, "invalid"), null);
});

const portfolios = [
  { id: "p1", name: "LRS – DBS Equity", entityId: "owner" },
  { id: "p2", name: "LRS – DBS Fixed Income", entityId: "owner" },
];
const statement = (id: string, portfolioId: string, date: string, imported: string) => ({
  id, portfolioId, asOfDate: date,
  sourceName: `DBS Investment Statement:${date}`,
  createdAt: new Date(imported),
});
const getFx = async (_currency: string, date: string) => ({
  status: "available", rateToInr: date.startsWith("2023") ? 80 : 95,
  date, // must be the statement's rate, not today's
});

test("twelve-plus quarterly statements remain available across a three-year backfill", async () => {
  const snapshots = Array.from({ length: 16 }, (_, index) => {
    const year = 2023 + Math.floor(index / 4);
    const month = String((index % 4 + 1) * 3).padStart(2, "0");
    const day = month === "06" || month === "09" ? "30" : "31";
    return statement(`q${index}`, "p1", `${year}-${month}-${day}`, "2026-09-24");
  });
  const dates = lrsStatementDates(snapshots);
  assert.equal(dates.length, 16);
  const result = await buildLrsStatementBridge({
    portfolios, snapshots,
    from: "2023-03-31", to: "2026-09-30",
    getHoldings: async id => [{ companyName: "Global Fund", currency: "INR",
      currentValue: 999_999, rawRowJson: { nativeCurrency: "USD", nativeCurrentValue: id === "q0" ? 100 : 150 } }],
    getFx,
  });
  assert.equal(result.complete, true);
  assert.equal(result.startValueInr, 8_000);
  assert.equal(result.endValueInr, 14_250);
  assert.equal(result.changeInr, 6_250);
});

test("reimports replace only the same quarter; missing sections and FX block full totals", async () => {
  const snapshots = [
    statement("early", "p1", "2023-03-31", "2023-04-01"),
    statement("corrected", "p1", "2023-03-31", "2026-09-24"),
    statement("end", "p1", "2026-06-30", "2026-07-01"),
    statement("bond", "p2", "2026-06-30", "2026-07-01"),
  ];
  const result = await buildLrsStatementBridge({
    portfolios, snapshots, from: "2023-03-31", to: "2026-06-30",
    getHoldings: async id => [{ companyName: "Note", currency: "INR",
      currentValue: 1, rawRowJson: { nativeCurrency: "USD", nativeCurrentValue: id === "corrected" ? 20 : 10 } }],
    getFx,
  });
  assert.equal(result.complete, false);
  assert.equal(result.startValueInr, null);
  assert.equal(result.endValueInr, null);
  assert.equal(result.groups[0].startValueInr, 1_600);
  assert.match(result.groups[1].reasons.join(" "), /No 2023-03-31 DBS statement/);

  const unavailableFx = await buildLrsStatementBridge({
    portfolios: [portfolios[0]], snapshots: snapshots.filter(s => s.portfolioId === "p1"),
    from: "2023-03-31", to: "2026-06-30",
    getHoldings: async () => [{ companyName: "Note", currency: "INR",
      currentValue: 500, rawRowJson: { nativeCurrency: "USD", nativeCurrentValue: 10 } }],
    getFx: async (_currency, date) => ({
      status: date.startsWith("2023") ? "unavailable" : "available",
      rateToInr: date.startsWith("2023") ? null : 95, date,
    }),
  });
  assert.equal(unavailableFx.complete, false);
  assert.match(unavailableFx.groups[0].reasons.join(" "), /dated rate unavailable/);
});

test("an exit or owner change is not treated as a zero position or a gain", async () => {
  const owners = [
    { id: "first", name: "LRS – DBS Equity", entityId: "a" },
    { id: "second", name: "LRS – DBS Equity", entityId: "b" },
  ];
  const snapshots = [
    statement("a-start", "first", "2023-03-31", "2023-04-01"),
    statement("b-end", "second", "2026-03-31", "2026-04-01"),
    statement("future", "first", "2026-06-30", "2026-07-01"),
  ];
  const result = await buildLrsStatementBridge({
    portfolios: owners, snapshots, from: "2023-03-31", to: "2026-03-31",
    getHoldings: async () => [{ companyName: "Note", currency: "INR", currentValue: 100 }],
    getFx,
  });
  assert.equal(result.complete, false);
  assert.equal(result.changeInr, null);
  assert.equal(result.groups.length, 2);
  assert.equal(result.groups[0].endValueInr, null);
  assert.match(result.groups[0].reasons.join(" "), /No 2026-03-31 DBS statement/);
  assert.equal(result.groups[1].startValueInr, null);
});