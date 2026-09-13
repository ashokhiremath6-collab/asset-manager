import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPeriodPerformanceReport, type PeriodPerformanceOptions } from "./period-performance";
import { resolveIntelligenceStatementWindow, validateIntelligenceIntent, answerPortfolioQuestion } from "./portfolio-intelligence";

const intent = validateIntelligenceIntent({ action: "xirr", target: "Wallfort", assetClass: "PMS", months: 6 }, "2026-09-13");
function options(): PeriodPerformanceOptions {
  return {
    startDate: intent.start, endDate: intent.end, requireExactPmsBoundaries: true,
    portfolios: [{ id: "p", name: "Wallfort PMS", type: "PMS", entityId: "a", currency: "INR" }],
    snapshots: [
      { id: "s1", portfolioId: "p", asOfDate: "2026-05-31", totalValue: 100, createdAt: "2026-06-01" },
      { id: "s2", portfolioId: "p", asOfDate: "2026-09-02", totalValue: 110, createdAt: "2026-09-03" },
    ],
    pmsCashFlows: [], tradeTransactions: [], getHoldings: async () => [], matchesEntity: () => true,
  };
}
async function resolve(input = options(), query = intent) {
  const initial = await buildPeriodPerformanceReport(input);
  return { initial, result: await resolveIntelligenceStatementWindow(query, initial, input) };
}
test("mutual funds use a common saved window without dropping an owner", async () => {
  const query = validateIntelligenceIntent({ action: "xirr", assetClass: "MUTUAL_FUND", months: 24 }, "2026-09-13");
  const input = options();
  input.startDate = query.start;
  input.portfolios = [{ id: "p", name: "Funds", type: "MUTUAL_FUND", entityId: "a" }];
  const { result } = await resolve(input, query);
  assert.equal(result.openingDate, "2026-05-31");
  assert.equal(result.endDate, "2026-09-02");
  input.portfolios.push({ id: "other", name: "Other owner", type: "MUTUAL_FUND", entityId: "b" });
  const { result: incomplete, initial } = await resolve(input, query);
  assert.equal(incomplete, initial, "No partial family window when one owner has no common statement history");
});

test("automatically answers from May 31 through September 2, disclosing the shorter window", async () => {
  const { initial, result } = await resolve();
  assert.equal(initial.investments[0].status, "unavailable");
  assert.equal(result.openingDate, "2026-05-31");
  assert.equal(result.endDate, "2026-09-02");
  assert.equal(result.investments[0].status, "ok");
  assert.ok(result.investments[0].irrPct! > 40);
  const answer = answerPortfolioQuestion("Wallfort six months", intent, result);
  assert.equal(answer.requestedEndDate, "2026-09-13");
  assert.equal(answer.endDate, "2026-09-02");
  assert.equal(answer.rows[0].opening, 100);
  assert.match(answer.notes.join(" "), /not the full requested-period/);
});
test("counts flows only within the displayed window, not after the last valuation", async () => {
  const input = options();
  input.pmsCashFlows = [
    { portfolioId: "p", date: "2026-06-15", type: "INVESTMENT", amount: 5 },
    { portfolioId: "p", date: "2026-07-15", type: "DISTRIBUTION", amount: 2 },
    { portfolioId: "p", date: "2026-09-05", type: "INVESTMENT", amount: 50 },
  ];
  const { result } = await resolve(input);
  assert.equal(result.investments[0].invested, 5);
  assert.equal(result.investments[0].withdrawn, 2);
  assert.match(result.warnings.join(" "), /after that date are outside/);
});
test("does not drop another owner's account to find common dates", async () => {
  const input = options();
  input.portfolios.push({ id: "other", name: "Wallfort PMS", type: "PMS", entityId: "b" });
  input.snapshots.push({ id: "other1", portfolioId: "other", asOfDate: "2026-08-01", totalValue: 50, createdAt: "2026-08-01" });
  const { initial, result } = await resolve(input);
  assert.equal(result, initial);
});
test("uses common owner boundaries and honors the selected owner scope", async () => {
  const input = options();
  input.portfolios.push({ id: "other", name: "Wallfort PMS", type: "PMS", entityId: "b" });
  input.matchesEntity = id => id === "a";
  const { result } = await resolve(input);
  assert.equal(result.endDate, "2026-09-02");
  assert.equal(result.investments.length, 1);
});
test("unions statement histories across re-import rows", async () => {
  const input = options();
  input.portfolios.push({ ...input.portfolios[0], id: "reimport" });
  input.snapshots[1].portfolioId = "reimport";
  const { result } = await resolve(input);
  assert.equal(result.investments.length, 1);
  assert.equal(result.investments[0].status, "ok");
});
test("preserves recorded inception flows when only the end date needs changing", async () => {
  const input = options();
  input.snapshots.shift();
  input.pmsCashFlows = [{ portfolioId: "p", date: "2026-04-01", type: "INVESTMENT", amount: 100 }];
  const { result } = await resolve(input);
  assert.equal(result.openingDate, "2026-03-13");
  assert.equal(result.endDate, "2026-09-02");
  assert.equal(result.investments[0].invested, 100);
});
test("does not change ranking periods or resolve ambiguous names", async () => {
  const input = options();
  let checked = await resolve(input, { ...intent, action: "rank" });
  assert.equal(checked.result, checked.initial);
  input.portfolios.push({ id: "second", name: "Wallfort Growth", type: "PMS", entityId: "a" });
  checked = await resolve(input);
  assert.equal(checked.result, checked.initial);
});
test("single statement without inception evidence cannot manufacture a return", async () => {
  const input = options();
  input.snapshots.shift();
  const { initial, result } = await resolve(input);
  assert.equal(result, initial);
});

test("typos resolve consistently for fallback dates and the final calculation", async () => {
  const query = { ...intent, target: "Walfort" };
  const { result } = await resolve(options(), query);
  assert.equal(result.endDate, "2026-09-02");
  const answer = answerPortfolioQuestion("Walfort six months", query, result);
  assert.equal(answer.rows[0].name, "Wallfort PMS");
  assert.notEqual(answer.rows[0].xirr, null);
  assert.match(answer.notes.join(" "), /Matched “Walfort” to “Wallfort PMS”/);
});

test("earlier-statement questions answer coverage without repeating the previous XIRR", async () => {
  const query = validateIntelligenceIntent({ action: "coverage", target: "Walfort", assetClass: "PMS", months: 6 }, "2026-09-13");
  const { initial, result } = await resolve(options(), query);
  assert.equal(result, initial, "coverage must not substitute a shorter calculation");
  const answer = answerPortfolioQuestion("If I uploaded earlier statements of Walfort could you tell me six month XIRR?", query, result);
  assert.equal(answer.responseKind, "coverage");
  assert.match(answer.answer, /^Yes—earlier statements can help/);
  assert.equal(answer.rows.length, 0);
  assert.match(answer.notes.join(" "), /2026-03-13/);
  assert.match(answer.notes.join(" "), /2026-09-02/);
  assert.match(answer.notes.join(" "), /extracted and saved/);
  assert.match(answer.notes.join(" "), /Matched “Walfort”/);
});

test("ambiguous fuzzy names ask for clarification rather than calculating", async () => {
  const input = options();
  input.portfolios.push({ id: "another", name: "Walford PMS", entityId: "a", type: "PMS" });
  const query = { ...intent, target: "Walfort" };
  const { initial, result } = await resolve(input, query);
  assert.equal(initial, result);
  const answer = answerPortfolioQuestion("Walfort XIRR", query, result);
  assert.match(answer.answer, /Please specify/);
  assert.equal(answer.rows.length, 0);
});