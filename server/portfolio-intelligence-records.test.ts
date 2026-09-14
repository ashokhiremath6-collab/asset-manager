import { test } from "node:test";
import assert from "node:assert/strict";
import { createIntelligenceRecordTools } from "./portfolio-intelligence-records";

function data() {
  return {
    entities: [{ id: "a", name: "Owner A", pan: "NEVER_SEND_THIS" }, { id: "b", name: "Owner B" }],
    portfolios: [
      { id: "pa", name: "Wallfort PMS", type: "PMS", entityId: "a", currency: "INR", apiKey: "NEVER_SEND_KEY" },
      { id: "pb", name: "Secret book B", type: "PMS", entityId: "b", currency: "USD" },
      { id: "pu", name: "Unassigned", type: "PMS", entityId: null, currency: "INR" },
      { id: "pm", name: "Mixed book", type: "DIRECT_EQUITY", entityId: null, currency: "INR" },
    ],
    snapshots: [
      { id: "sa", portfolioId: "pa", asOfDate: "2026-09-02", totalValue: 100, createdAt: "2026-09-03", fileName: "NEVER_SEND_FILE" },
      { id: "sb", portfolioId: "pb", asOfDate: "2026-09-01", totalValue: 987654321, createdAt: "2026-09-03" },
      { id: "su", portfolioId: "pu", asOfDate: "2026-09-01", totalValue: 500, createdAt: "2026-09-03" },
      { id: "sm", portfolioId: "pm", asOfDate: "2026-09-01", totalValue: 987654321, createdAt: "2026-09-03" },
    ],
  };
}
const holdings = async (snapshotId: string) => snapshotId !== "sm" ? [] : [
  { companyName: "Allowed stock", entityId: "a" },
  { companyName: "Secret stock B", entityId: "b" },
  { companyName: "Unassigned stock", entityId: null },
];
test("scheme calculations only receive selected owner's latest holdings and whitelisted public links", async () => {
  const fixture = data();
  fixture.portfolios.find(p => p.id === "pm")!.type = "MUTUAL_FUND";
  let received: unknown;
  const tools = createIntelligenceRecordTools(fixture, ["a"], false, holdings, async funds => {
    received = funds;
    return { status: "unavailable", reason: "fixture" };
  });
  await tools.fundPerformance!({ target: "", months: 24, openingDate: null, endDate: null, equityOnly: true, offset: 0 }, "2026-09-13");
  const json = JSON.stringify(received);
  assert.match(json, /Allowed stock/);
  assert.doesNotMatch(json, /Secret|Unassigned|Owner B/);
});
test("only scoped whitelisted records reach the model; mixed books do not leak totals or owners", async () => {
  const tools = createIntelligenceRecordTools(data(), ["a"], false, holdings);
  const result = JSON.stringify(await tools.search({ name: "", offset: 0, includeHoldings: true }));
  assert.match(result, /Wallfort PMS/);
  assert.match(result, /Allowed stock/);
  for (const forbidden of ["NEVER_SEND", "Secret book", "Secret stock", "987654321", "Owner B", "Unassigned stock"])
    assert.ok(!result.includes(forbidden), forbidden);
});
test("unassigned records are only added when the selected scope includes them", async () => {
  const tools = createIntelligenceRecordTools(data(), ["a"], true, holdings);
  const result = JSON.stringify(await tools.search({ name: "", offset: 0, includeHoldings: true }));
  assert.match(result, /Unassigned stock/);
  assert.doesNotMatch(result, /Secret book B/);
});
test("unknown owners are rejected even before an AI tool is called", () => {
  assert.throws(() => createIntelligenceRecordTools(data(), ["outsider"], true, holdings),
    (error: any) => error.status === 400);
});
test("typo lookup remains scoped and discloses its matched spelling", async () => {
  const tools = createIntelligenceRecordTools(data(), ["a"], false, holdings);
  const result: any = await tools.search({ name: "Walfort", offset: 0, includeHoldings: false });
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].valuations[0].value, 100);
  assert.deepEqual(result.matchedSpelling, ["Wallfort PMS"]);
  assert.deepEqual((await tools.search({ name: "Secret book B", offset: 0, includeHoldings: false }) as any).records, []);
});
test("mixed books with no matching holding are not exposed", async () => {
  const tools = createIntelligenceRecordTools(data(), ["a"], false, async () => [{ companyName: "Other stock", entityId: "b" }]);
  const result: any = await tools.search({ name: "Mixed book", offset: 0, includeHoldings: false });
  assert.deepEqual(result.records, []);
});

test("PMS reported horizons are available without cash-flow history, dated and never relabelled XIRR", async () => {
  const fixture = data();
  Object.assign(fixture.snapshots[0], { r1m: 0, r1y: -3.5, r3y: 14.5, rSI: 18, r5y: Infinity });
  Object.assign(fixture.snapshots[1], { r1y: 99.99 });
  const tools = createIntelligenceRecordTools(fixture, ["a"], false, holdings);
  const result: any = await tools.search({ name: "", offset: 0, includeHoldings: true });
  const pms = result.records.find((r: any) => r.name === "Wallfort PMS");
  assert.deepEqual(pms.reportedPerformance.returnsPct, { "1M": 0, "1Y": -3.5, "3Y": 14.5, sinceInception: 18 });
  assert.equal(pms.reportedPerformance.asOfDate, "2026-09-02");
  assert.match(pms.reportedPerformance.basis, /not independently calculated personal XIRR/);
  assert.equal(pms.transactionHistory.recordedRows, 0);
  assert.doesNotMatch(JSON.stringify(result), /99.99/);
});

test("an older statement's reported return is not silently carried to a newer date", async () => {
  const fixture = data();
  Object.assign(fixture.snapshots[0], { r1y: 25 });
  fixture.snapshots.push({ id: "newer", portfolioId: "pa", asOfDate: "2026-09-10", totalValue: 105, createdAt: "2026-09-11" });
  const tools = createIntelligenceRecordTools(fixture, ["a"], false, holdings);
  const result: any = await tools.search({ name: "Wallfort", offset: 0, includeHoldings: false });
  assert.equal(result.records[0].reportedPerformance, null);
});

test("truncated holdings can be retrieved without leaking another owner's holdings", async () => {
  const tools = createIntelligenceRecordTools(data(), ["a"], false, async snapshotId => snapshotId !== "sm" ? [] : [
    ...Array.from({ length: 135 }, (_, i) => ({ companyName: `Allowed stock ${i}`, entityId: "a" })),
    { companyName: "Secret stock", entityId: "b" },
  ]);
  const first: any = await tools.search({ name: "Mixed book", offset: 0, includeHoldings: true });
  assert.equal(first.records[0].holdings.length, 100);
  assert.equal(first.records[0].holdingsOmitted, 35);
  assert.equal(first.records[0].holdingsNextOffset, 100);
  const second: any = await tools.search(first.records[0].holdingsContinuation);
  assert.equal(second.records[0].holdings.length, 35);
  assert.equal(second.records[0].holdings[0].name, "Allowed stock 100");
  assert.equal(second.records[0].holdingsNextOffset, null);
  assert.doesNotMatch(JSON.stringify(second), /Secret stock|Owner B|987654321/);
});