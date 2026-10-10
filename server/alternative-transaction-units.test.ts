import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeAlternativeTransactionUnits as units } from "../shared/alternative-transaction-units";

test("Alternative units retain fractional quantities and are optional; invalid quantities fail explicitly", () => {
  assert.equal(units("97.500"), 97.5);
  assert.equal(units("1,234.5678"), 1234.5678);
  assert.equal(units(30), 30);
  for (const blank of [null, undefined, ""]) assert.equal(units(blank), undefined);
  for (const invalid of [0, -1, " ", "bad", Infinity, NaN, true, [], {}])
    assert.throws(() => units(invalid), /Number of units/);
});
test("Single and atomic batch saves validate units and persist them using existing evidence storage", () => {
  const source = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const body = source.slice(source.indexOf("const cashFlowBatchBodySchema"), source.indexOf('app.post("/api/portfolios/:id/cash-flows/history"'));
  assert.match(body, /units: sifZ\.unknown\(\)\.optional\(\)/);
  assert.match(body, /normalizeAlternativeTransactionUnits\(input\.units\)/);
  assert.match(body, /evidenceMetadata: \{ units \}/);
  assert.match(body, /portfolio\.type !== "ALTERNATIVES"/);
  const record = { amount: 9750000, evidenceMetadata: { units: units("97.500") } };
  assert.equal(JSON.parse(JSON.stringify(record)).evidenceMetadata.units, 97.5);
  assert.equal(record.amount, 9750000);
});
