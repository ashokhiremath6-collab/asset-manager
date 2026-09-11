import test from "node:test";
import assert from "node:assert/strict";
import { saveHoldingDate } from "../client/src/lib/save-holding-date";
import { applyHoldingCorrectionOverlay } from "./holding-corrections";

for (const family of ["debt_fund", "fixed_income", "private_investment", undefined]) {
  test(`${family || "alternatives"} confirms a durable date and preserves it across unrelated edits and reload`, async () => {
    const field = family === "private_investment" ? "investmentDate" : "purchaseDate";
    const source = { id: "fixture", [field]: null, currentValue: 100 };
    const corrections: Array<{ afterValues: Record<string, unknown> }> = [];
    let version = 0;
    const reload = () => JSON.parse(JSON.stringify(applyHoldingCorrectionOverlay(source, corrections)));
    const request = async (method: string, _url: string, body?: any) => {
      if (method === "POST") {
        assert.equal(body.expectedVersion, version++);
        assert.deepEqual(Object.keys(body.changes), [field]);
        corrections.push({ afterValues: body.changes });
      } else if (method === "PATCH") Object.assign(source, body);
      return { json: async () => family
        ? { version, editableFields: [field], effectiveValues: reload() }
        : reload() };
    };
    await saveHoldingDate(request, { id: "fixture", purchaseDate: "2023-11-15", correctionFamily: family, endpoint: "/api/portfolios/fixture", method: "PATCH" });
    assert.equal(reload()[field], "2023-11-15");
    corrections.push({ afterValues: { currentValue: 150 } });
    assert.equal(reload()[field], "2023-11-15");
    assert.equal(reload().currentValue, 150);
  });
}

test("does not confirm a date when the server accepts but fails to retain it", async () => {
  const request = async () => ({ json: async () => ({ purchaseDate: null }) });
  await assert.rejects(saveHoldingDate(request, {
    id: "a", purchaseDate: "2024-01-01", endpoint: "/api/portfolios/a", method: "PATCH",
  }), /could not be verified/);
});

test("audited date saves fail visibly when the stored overlay is missing", async () => {
  const request = async () => ({ json: async () => ({
    version: 0, editableFields: ["purchaseDate"], effectiveValues: { purchaseDate: null },
  }) });
  await assert.rejects(saveHoldingDate(request, {
    id: "a", purchaseDate: "2024-01-01", correctionFamily: "debt_fund", endpoint: "", method: "PATCH",
  }), /could not be verified/);
});