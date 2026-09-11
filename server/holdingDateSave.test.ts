import test from "node:test";
import assert from "node:assert/strict";
import { saveHoldingDate } from "../client/src/lib/save-holding-date";

for (const date of ["2026-08-14", null]) {
  test(`PE inline date ${date ?? "clear"} writes a versioned investmentDate correction`, async () => {
    const calls: any[] = [];
    await saveHoldingDate(async (method, url, data) => {
      calls.push({ method, url, data });
      return { json: async () => ({ version: 3, editableFields: ["investmentDate"], sourceKind: "IMPORTED", effectiveValues: { investmentDate: date } }) };
    }, { id: "fund", purchaseDate: date, correctionFamily: "private_equity", endpoint: "/api/private-equity/fund", method: "PATCH" });
    assert.equal(calls.length, 3);
    assert.equal(calls[1].method, "POST");
    assert.equal(calls[1].url, "/api/holding-corrections/private_equity/fund");
    assert.deepEqual(calls[1].data.changes, { investmentDate: date });
    assert.equal(calls[1].data.expectedVersion, 3);
  });
}

test("legacy date endpoints retain their existing payload", async () => {
  const calls: any[] = [];
  await saveHoldingDate(async (...args) => {
    calls.push(args);
    return { json: async () => ({}) };
  }, { id: "pms", purchaseDate: "2026-01-01", endpoint: "/api/pms/pms", method: "PATCH" });
  assert.deepEqual(calls, [["PATCH", "/api/pms/pms", { purchaseDate: "2026-01-01" }]]);
});

test("failed correction never falls back to overwriting the source", async () => {
  const calls: string[] = [];
  await assert.rejects(saveHoldingDate(async (method) => {
    calls.push(method);
    if (method === "POST") throw new Error("Version conflict");
    return { json: async () => ({ version: 0, editableFields: ["purchaseDate"] }) };
  }, { id: "holding", purchaseDate: null, correctionFamily: "equity_holding", endpoint: "/api/holdings/holding", method: "PATCH" }), /Version conflict/);
  assert.deepEqual(calls, ["GET", "POST"]);
});