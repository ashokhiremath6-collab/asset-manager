import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pmsHistorySchema, reconcilePmsHistory } from "@shared/pms-history-entry";

const input = () => pmsHistorySchema.parse({
  initialDate: "2020-10-07", statementDate: "2026-09-06",
  initialAmount: 100, additionalAmount: 250.11, withdrawalsAmount: 20.77, confirmed: true,
  entries: [
    { date: "2020-10-07", amount: 100, type: "INVESTMENT" },
    { date: "2022-04-01", amount: 200, type: "INVESTMENT" },
    { date: "2023-06-15", amount: 50.11, type: "INVESTMENT" },
    { date: "2024-08-01", amount: 20.77, type: "WITHDRAWAL" },
  ],
});
test("history totals preserve paise and distinguish initial, top-ups and withdrawals", () => {
  const result = reconcilePmsHistory(input(), [], "2026-09-14");
  assert.deepEqual(result.gaps, []);
  assert.equal(result.fresh.length, 4);
  assert.equal(result.totals.additionalAmount, 250.11);
});
test("retries and retained imported contribution aliases do not create duplicate history", () => {
  const saved = input().entries.map(e => ({ ...e, type: e.type === "INVESTMENT" ? "CONTRIBUTION" : e.type }));
  const result = reconcilePmsHistory(input(), saved, "2026-09-14");
  assert.equal(result.fresh.length, 0);
  assert.equal(result.skipped, 4);
  assert.deepEqual(result.gaps, []);
});
test("missing dates, negative amounts, forged scope and missing confirmation are rejected", () => {
  for (const change of [{ confirmed: false }, { tenantId: "forged" }, { initialDate: "2026-02-30" },
    { additionalAmount: -1 }, { entries: [{ ...input().entries[0], date: "" }] }]) {
    assert.equal(pmsHistorySchema.safeParse({ ...input(), ...change }).success, false);
  }
});
test("unentered top-ups remain an explicit reconciliation gap", () => {
  const data = input(); data.entries.splice(1, 1);
  assert.match(reconcilePmsHistory(data, [], "2026-09-14").gaps.join(" "), /remaining 200.00/);
});
test("events after the statement cannot be mixed with one-time historical totals", () => {
  const data = input(); data.entries[1].date = "2026-09-10";
  assert.throws(() => reconcilePmsHistory(data, [], "2026-09-14"), /between inception/);
  assert.deepEqual(reconcilePmsHistory(input(), [{ date: "2026-09-10", amount: 50, type: "INVESTMENT" }], "2026-09-14").gaps, []);
});
test("history endpoint enforces tenant role, locked group, reconciliation and atomic inserts", () => {
  const source = readFileSync("server/routes.ts", "utf8").split('app.post("/api/portfolios/:id/cash-flows/history"')[1].split('app.post("/api/portfolios/:id/cash-flows/batch"')[0];
  assert.match(source, /checkTenantRole\(req, res, tenantId, "analyst"\)/);
  assert.match(source, /assertRecordBelongsToTenant/);
  assert.match(source, /withTenantDbContext/);
  assert.match(source, /pg_advisory_xact_lock/);
  assert.match(source, /buildPmsFundGroupKey\(p\) === groupKey/);
  assert.ok(source.indexOf("if (review.gaps.length)") < source.indexOf("storage.createPmsCashFlow"));
  assert.match(source, /activeCashFlows\(stored, true\)/);
});