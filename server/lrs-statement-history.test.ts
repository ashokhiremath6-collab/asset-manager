import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLrsStatementBridge, lrsBridgeMonthEnd, lrsStatementDates, nearestLrsStatementDate } from "./lrs-statement-history";
import { lrsBridgeMarketLookup } from "./lrs-bridge-market";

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

test("30 Sep to 20 Nov uses Sep/Oct evidence, dated stock closes, and fixed ELN face and FX", async () => {
  assert.equal(lrsBridgeMonthEnd("2026-09-30"), "2026-09-30");
  assert.equal(lrsBridgeMonthEnd("2026-11-20"), "2026-10-31");
  assert.equal(lrsBridgeMonthEnd("2024-03-04"), "2024-02-29");
  const result = await buildLrsStatementBridge({
    portfolios,
    snapshots: [
      statement("sep", "p1", "2026-09-30", "2026-10-07"),
      statement("oct", "p1", "2026-10-31", "2026-11-07"),
      statement("nov", "p1", "2026-11-30", "2026-12-07"),
      statement("midmonth", "p1", "2026-11-19", "2026-11-19"),
      statement("retired-section", "p2", "2026-08-31", "2026-09-01"),
    ],
    from: "2026-09-30", to: "2026-11-20", policy: "month-end",
    getHoldings: async id => {
      assert.ok(["sep", "oct"].includes(id));
      return [
        { companyName: "Ordinary Share, Issuer: Listed", quantity: 10,
          rawRowJson: { nativeCurrency: "USD", nativeCurrentValue: 100 } },
        { companyName: "ELN (Other), Mat. Date: 24-FEB-2028", quantity: 1_000,
          rawRowJson: { sourceKind: "dbs-investment-statement", nativeCurrency: "USD",
            nativePurchaseValue: 1000, nativeCurrentValue: id === "sep" ? 950 : 1200 } },
        { companyName: "Cash", quantity: 1, rawRowJson: { nativeCurrency: "USD", nativeCurrentValue: 50 } },
      ];
    },
    getFx: async (currency, date) => {
      assert.equal(currency, "USD");
      assert.equal(date, "2026-09-30");
      return { status: "available", date, rateToInr: 90 };
    },
    valueHolding: async (holding, _, date) => holding.companyName?.startsWith("Ordinary")
      ? { priceDate: date, marketValue: date === "2026-09-30" ? 130 : 160 }
      : holding.companyName === "Cash" ? { priceDate: "2026-11-21", marketValue: 9000 } : null,
  });
  assert.equal(result.complete, true);
  assert.equal(result.groups.length, 1);
  const [group] = result.groups;
  assert.equal(group.startStatementDate, "2026-09-30");
  assert.equal(group.endStatementDate, "2026-10-31");
  assert.deepEqual(group.endPositions.map(row => [row.nativeValue, row.markSource, row.markDate]), [
    [50, "statement", "2026-10-31"],
    [1000, "eln-face", "2026-10-31"],
    [160, "market", "2026-11-20"],
  ]);
  assert.equal(result.changeInr, 2700);
});

test("the same month-end can be carried twice, but neither missing face nor maturity imply a payoff", async () => {
  let reads = 0;
  const result = await buildLrsStatementBridge({
    portfolios, snapshots: [statement("oct", "p1", "2026-10-31", "2026-11-01")],
    from: "2026-11-02", to: "2026-11-20", policy: "month-end", getFx,
    getSelectedHoldings: async ids => {
      reads++;
      assert.deepEqual(ids, ["oct"]);
      return new Map([["oct", [
      { companyName: "Equity Linked Note, Maturity Date: 10-NOV-2026", quantity: 1000,
        rawRowJson: { nativeFaceValue: 1000, nativeCurrency: "USD", nativeCurrentValue: 985 } },
      { companyName: "ELN without explicit face, Maturity Date: 10-NOV-2027", quantity: 1,
        rawRowJson: { nativeCurrency: "USD", nativeCurrentValue: 1000, nativePurchaseValue: 1000 } },
      ]]]);
    },
  });
  assert.equal(reads, 1);
  assert.equal(result.groups[0].startStatementDate, "2026-10-31");
  assert.equal(result.groups[0].endStatementDate, "2026-10-31");
  assert.equal(result.groups[0].startPositions.find(row => row.name.startsWith("Equity"))?.nativeValue, 1000);
  assert.equal(result.changeInr, null);
  assert.match(result.groups[0].reasons.join(" "), /documented native face value unavailable/);
  assert.match(result.groups[0].reasons.join(" "), /maturity reached; dated settlement evidence is needed/);
});

test("price lookup uses the matching cached close, eligible categories and a single bounded call per symbol/date", async () => {
  let calls = 0;
  const price = lrsBridgeMarketLookup(holding => holding.ticker || undefined, {
    cachedClose: () => ({ marketValue: 50, priceDate: "2026-11-20" }),
    fetchClose: async ({ date, requireReportedCurrency }) => {
      assert.equal(requireReportedCurrency, true);
      calls++;
      return { marketValue: 40, priceDate: date, source: "historical_stock_close" };
    },
  });
  const holding = { ticker: "ETF", quantity: 2, companyName: "Exchange Traded Fund", rawRowJson: { nativeCurrency: "USD", statementClassification: "Equity" } };
  const portfolio = portfolios[0];
  assert.equal((await price(holding, portfolio, "2026-11-20"))?.marketValue, 100);
  assert.deepEqual((await Promise.all([
    price(holding, portfolio, "2026-09-30"),
    price({ ...holding, quantity: 3 }, portfolio, "2026-09-30"),
  ])).map(mark => mark?.marketValue), [80, 120]);
  assert.equal(await price({ ...holding, rawRowJson: { ...holding.rawRowJson, statementClassification: "Structured Products" } }, portfolio, "2026-11-20"), null);
  assert.equal(calls, 1);
});