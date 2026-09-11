import test from "node:test";
import assert from "node:assert/strict";
import { classifyAmfiReconciliationDestination, resolveAmfiReconciliationSchemeFromMaster } from "./mf-data";
import { assertItemDestinationFromLookup, buildReconciliationTally, requiredReconciliationInputs } from "./mf-reconciliation-routes";

const isin = "INF000A01003";
const master = new Map([["gold", {
  code: "gold", schemeName: "Kotak Gold Fund - Growth (Regular Plan)",
  navName: "Kotak Gold Fund", schemeCategory: "Other Scheme - FoF Domestic",
  schemeType: "Open Ended", isinGrowth: isin,
} as any]]);
const lookup = resolveAmfiReconciliationSchemeFromMaster(master, { isin });
const item: any = {
  id: "gold", runId: "run", sourceKind: "SOA", sourceIsin: isin, sourceFolio: "GOLD-123",
  assignedEntityId: "owner", sourceSchemeName: "Kotak Gold Fund", sourceValue: 12000,
  matchStatus: "MISSING", resolution: "ASSIGNED", sourceRawJson: {},
};

test("exact AMFI gold feeder fund routes to Alternatives, not equity or debt", () => {
  assert.equal(lookup.status, "EXACT_ISIN");
  assert.equal(lookup.recommended?.destination, "ALTERNATIVES");
  assert.deepEqual(requiredReconciliationInputs(item, lookup), []);
  assert.doesNotThrow(() => assertItemDestinationFromLookup(item, "ALTERNATIVES", lookup));
  for (const wrong of ["MUTUAL_FUND", "SHORT_TERM_FUND"] as const) {
    assert.throws(() => assertItemDestinationFromLookup(item, wrong, lookup), /Alternatives/);
  }
});

test("alternatives values count once in the source total and still require owner and folio", () => {
  const tally = buildReconciliationTally([item], new Map([[item.id, lookup]]));
  assert.equal(tally.alternativesCount, 1);
  assert.equal(tally.alternativesValue, 12000);
  assert.equal(tally.equityValue, 0);
  assert.equal(tally.debtValue, 0);
  assert.equal(tally.sourceValue, 12000);
  assert.equal(tally.readyToConfirm, true);
  for (const incomplete of [{ ...item, sourceFolio: "" }, { ...item, assignedEntityId: null }]) {
    assert.equal(buildReconciliationTally([incomplete], new Map([[item.id, lookup]])).readyToConfirm, false);
  }
});

test("gold classification uses authoritative AMFI names without reclassifying ordinary equity/debt or unknown FoFs", () => {
  assert.equal(classifyAmfiReconciliationDestination("Equity Scheme - Large Cap Fund"), "MUTUAL_FUND");
  assert.equal(classifyAmfiReconciliationDestination("Debt Scheme - Gilt Fund"), "SHORT_TERM_FUND");
  assert.equal(classifyAmfiReconciliationDestination("Other Scheme - FoF Domestic"), "REVIEW");
  const result = resolveAmfiReconciliationSchemeFromMaster(new Map([["equity", {
    ...master.get("gold"), schemeName: "Ordinary Equity Fund", schemeCategory: "Equity Scheme",
  } as any]]), { isin, schemeName: "Fake Gold Fund" });
  assert.equal(result.recommended?.destination, "MUTUAL_FUND");
});

test("explicit confirmed Alternatives destination survives a later unavailable suggestion", () => {
  const confirmed = { ...item, sourceRawJson: {
    reconciliationDestination: "ALTERNATIVES",
    publicIdentity: { source: "AMFI", isin, destination: "ALTERNATIVES", confirmedAt: "2026-09-11T00:00:00Z" },
  } };
  const missing: any = { status: "NOT_FOUND", recommended: null, candidates: [], requiresConfirmation: true };
  assert.doesNotThrow(() => assertItemDestinationFromLookup(confirmed, "ALTERNATIVES", missing));
  assert.equal(buildReconciliationTally([confirmed], new Map([[item.id, missing]])).readyToConfirm, true);
});