import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCanonicalRowSlices,
  applyCanonicalHoldingCorrections,
  canonicalClassTotals,
  canonicalInrValue,
  canonicalPortfolioClass,
  canonicalSnapshotBaseValue,
  materializePortfolioHoldingOwners,
  projectCanonicalPortfolios,
  resolveCanonicalInrRates,
  selectCanonicalOwnerSlices,
  selectCanonicalSnapshot,
  type CanonicalSlice,
} from "./current-value-aggregation";
import { makeResolveGroupForEntity, makeResolveGroupForName } from "./familySummaryBucketing";

test("dashboard classes equal consolidated family classes for one canonical current fixture", async () => {
  const { rates, unavailable } = await resolveCanonicalInrRates(
    ["INR", "USD", "EUR"],
    async (currency) => ({ USD: 83, EUR: 90 })[currency],
  );
  assert.deepEqual(unavailable, []);

  const rows = buildCanonicalRowSlices({
    privateInvestments: [
      { id: "pi-active", status: "Active", currentValuation: 10, currency: "USD", entityId: "ashok" },
      { id: "pi-partial", status: "Partially Exited", currentValuation: 7, currency: "INR", entityId: "ashok" },
      { id: "pi-inactive", status: "Inactive", currentValuation: 999, currency: "INR", entityId: "ashok" },
    ],
    privateEquity: [
      { id: "pe-active", status: "Partially Realized", nav: 20, currency: "EUR", entityId: "varun" },
      { id: "pe-closed", status: "Exited", nav: 999, currency: "INR", entityId: "varun" },
    ],
    insurance: [
      { id: "insurance-investment", purpose: "INVESTMENT", currentValue: 30, currency: "INR", entityId: null },
      { id: "insurance-protection", purpose: "PROTECTION", sumAssured: 1_000_000, currency: "INR", entityId: "ashok" },
    ],
    debtFunds: [{ id: "debt", currentValue: 40, currency: "USD", entityId: "ashok" }],
    realEstate: [
      { id: "home", status: "Held", currentValue: 50, currency: "INR", entityId: "ashok" },
      { id: "sold-home", status: "Sold", currentValue: 999, currency: "INR", entityId: "ashok" },
    ],
    fixedIncome: [{ id: "fi", currentValue: 60, currency: "EUR", entityId: "varun" }],
    promoter: [{ id: "promoter", currentValue: 70, currency: "INR", entityName: "Ashok" }],
    iifl: [{ id: "iifl", currentValue: 80, currency: "INR", entityName: "Unknown owner" }],
    bankCash: [{ id: "cash", currentValue: 90, currency: "INR", entityId: null }],
    shortTermFunds: [{ id: "stf", currentValue: 100, currency: "USD", entityName: "Varun" }],
  }, rates);

  const portfolioEntries = projectCanonicalPortfolios([
    {
      portfolio: { id: "de", type: "DIRECT_EQUITY", name: "Stocks", entityId: "ashok" },
      latest: { id: "de-current", asOfDate: "2026-08-31" },
      holdings: [{ entityId: "ashok", currentValue: 110 }],
    },
    {
      portfolio: { id: "pms", type: "PMS", name: "PMS", entityId: "varun" },
      latest: { id: "pms-current", asOfDate: "2026-08-31" },
      holdings: [{ entityId: "varun", currentValue: 120 }],
    },
    {
      portfolio: { id: "mf", type: "MUTUAL_FUND", name: "MF", entityId: null },
      latest: { id: "mf-current", asOfDate: "2026-08-31" },
      holdings: [{ entityId: null, currentValue: 130 }],
    },
    {
      portfolio: { id: "alt-gold", type: "ALTERNATIVES", name: "Gold", category: "Commodities", entityId: "ashok" },
      latest: { id: "alt-current", asOfDate: "2026-08-31" },
      holdings: [{ entityId: "ashok", currentValue: 140 }],
    },
    {
      portfolio: { id: "alt-other", type: "ALTERNATIVES", name: "Other", category: "", entityId: null },
      latest: { id: "alt-other-current", asOfDate: "2026-08-31" },
      holdings: [{ entityId: null, currentValue: 150 }],
    },
    {
      portfolio: { id: "legacy-dbs", type: "FOREIGN_STOCKS", name: "LRS – DBS legacy", entityId: "ashok", currency: "USD" },
      latest: { id: "legacy", asOfDate: "2026-07-31", sourceName: "Wealth Register Report" },
      holdings: [{ entityId: "ashok", companyName: "DBS old", currentValue: 999 }],
    },
    {
      portfolio: { id: "dbs", type: "FOREIGN_STOCKS", name: "LRS – DBS current", entityId: "ashok", currency: "USD" },
      latest: { id: "dbs-current", asOfDate: "2026-08-31", evidenceKind: "DBS_RECONCILED" },
      holdings: [{ entityId: "ashok", companyName: "DBS new", currentValue: 2 }],
    },
  ]);

  const portfolioSlices: CanonicalSlice[] = portfolioEntries.map((entry) => {
    const nativeValue = entry.holdings.reduce((sum, holding) => sum + holding.currentValue, 0);
    const valueInr = canonicalInrValue(nativeValue, entry.portfolio.currency, rates);
    assert.notEqual(valueInr, null);
    return {
      assetClass: canonicalPortfolioClass(entry.portfolio),
      sourceType: entry.portfolio.type!,
      valueInr: valueInr!,
      entityId: entry.portfolio.entityId,
      sourceId: entry.portfolio.id,
    };
  });
  const canonical = [...portfolioSlices, ...rows.slices];
  const dashboardTotals = canonicalClassTotals(canonical);

  const groupData = new Map([["primary", {}], ["other", {}]]);
  const entityNames = new Map([["ashok", "Ashok"], ["varun", "Varun"]]);
  const members = new Map([["ashok", "primary"], ["varun", "other"]]);
  const byEntity = makeResolveGroupForEntity(entityNames, members, groupData);
  const byName = makeResolveGroupForName(members, groupData, "primary");
  const familySlices = new Map<string, CanonicalSlice[]>();
  for (const slice of canonical) {
    const group = slice.entityId
      ? byEntity(slice.entityId, "primary")
      : slice.entityName ? byName(slice.entityName) : "primary";
    const bucket = familySlices.get(group) || [];
    bucket.push(slice);
    familySlices.set(group, bucket);
  }
  const consolidatedFamilyTotals = canonicalClassTotals([...familySlices.values()].flat());
  assert.deepEqual(consolidatedFamilyTotals, dashboardTotals);
  assert.equal(dashboardTotals["LRS"], 2 * 83, "reconciled DBS supersedes legacy DBS");
  assert.equal(dashboardTotals["Private Investments"], (10 * 83) + 7,
    "active and partially exited PI are current; inactive PI is excluded");
  assert.equal(dashboardTotals["Private Equity"], 20 * 90, "disallowed PE status excluded");
  assert.equal(dashboardTotals["Real Estate"], 50, "sold property excluded");
  assert.equal(dashboardTotals["Insurance Investments"], 30, "protection-only policy excluded");
  assert.equal(dashboardTotals["Alternatives — Commodities"], 140);
  assert.equal(dashboardTotals["Alternatives (uncategorized)"], 150);
  assert.ok((familySlices.get("primary") || []).some((slice) => slice.sourceId === "cash"),
    "unassigned value falls back and is not dropped");
});

test("canonical snapshot selection rejects history-only DBS and orders by statement date", () => {
  const selected = selectCanonicalSnapshot({ entityId: "ashok" }, [
    {
      latest: {
        id: "uploaded-later-history",
        asOfDate: "2026-09-30",
        createdAt: "2026-10-10",
        sourceName: "DBS Investment Statement:opening",
        evidenceKind: "HISTORY_ONLY",
      },
      holdings: [{ entityId: "ashok" }],
    },
    {
      latest: { id: "current", asOfDate: "2026-08-31", createdAt: "2026-09-01" },
      holdings: [{ entityId: "ashok" }],
    },
    {
      latest: { id: "old-upload", asOfDate: "2026-07-31", createdAt: "2026-10-20" },
      holdings: [{ entityId: "ashok" }],
    },
  ], null, false);
  assert.equal(selected?.latest.id, "current");
});

test("portfolio projection applies corrections before global duplicate, owner merge and DBS projection", () => {
  const corrected = applyCanonicalHoldingCorrections([
    {
      portfolio: { id: "old", type: "PMS", name: "Mandate", entityId: "ashok" },
      latest: { id: "old-snapshot", asOfDate: "2026-07-31" },
      holdings: [{ id: "holding-old", entityId: "ashok", currentValue: 10 }],
    },
    {
      portfolio: { id: "new", type: "PMS", name: "Mandate", entityId: "ashok" },
      latest: { id: "new-snapshot", asOfDate: "2026-08-31" },
      holdings: [{ id: "holding-new", entityId: "ashok", currentValue: 20 }],
    },
    {
      portfolio: { id: "legacy", type: "FOREIGN_STOCKS", name: "LRS DBS legacy", entityId: "ashok" },
      latest: { id: "legacy-snapshot", asOfDate: "2026-08-01", sourceName: "Wealth Register Report" },
      holdings: [{ id: "legacy-holding", entityId: "ashok", companyName: "DBS bond", currentValue: 999 }],
    },
    {
      portfolio: { id: "reconciled", type: "FOREIGN_STOCKS", name: "LRS DBS current", entityId: "ashok" },
      latest: { id: "reconciled-snapshot", asOfDate: "2026-08-31", evidenceKind: "DBS_RECONCILED" },
      holdings: [{ id: "reconciled-holding", entityId: "ashok", companyName: "DBS bond", currentValue: 30 }],
    },
  ], [{ id: "holding-new", entityId: "ashok", currentValue: 25 }]) as any[];
  const projected = projectCanonicalPortfolios(corrected);
  assert.equal(projected.find((entry) => entry.portfolio.type === "PMS")?.latest.id, "new-snapshot",
    "newest statement wins regardless of source iteration order");
  assert.equal(projected.find((entry) => entry.portfolio.type === "PMS")?.holdings[0].currentValue, 25,
    "effective correction survives into the selected holding");
  const lrs = projected.filter((entry) => entry.portfolio.type === "FOREIGN_STOCKS");
  assert.equal(lrs.length, 1, "DBS projection removes superseded legacy holding");
  assert.equal(lrs[0].holdings[0].currentValue, 30);
});

test("same-name cross-owner portfolios preserve each source portfolio's owner fallback", () => {
  const ashokEntries = materializePortfolioHoldingOwners([{
    latest: { id: "ashok-newer", asOfDate: "2026-08-31" },
    holdings: [{ id: "ashok-untagged", entityId: null, currentValue: 60 }],
  }], "ashok");
  const chitraEntries = materializePortfolioHoldingOwners([{
    latest: { id: "chitra-older", asOfDate: "2026-07-31" },
    holdings: [{ id: "chitra-untagged", entityId: null, currentValue: 25 }],
  }], "chitra");

  const chitraOnly = selectCanonicalSnapshot(
    { entityId: null },
    [...ashokEntries, ...chitraEntries],
    new Set(["chitra"]),
    false,
  );
  assert.equal(chitraOnly?.latest.id, "chitra-older");
  assert.deepEqual(chitraOnly?.holdings.map((holding) => holding.entityId), ["chitra"]);

  const allOwners = selectCanonicalSnapshot(
    { entityId: null },
    [...ashokEntries, ...chitraEntries],
    null,
    false,
  );
  assert.deepEqual(
    allOwners?.holdings.map((holding) => holding.entityId),
    ["ashok", "chitra"],
  );
});

test("partial owner-merged snapshots use retained holdings instead of one headline total", () => {
  assert.equal(canonicalSnapshotBaseValue({
    latest: { totalValue: 62.29 },
    holdings: [{ currentValue: 33.73 }, { currentValue: 30.63 }],
    partial: true,
  }), 64.36);
  assert.equal(canonicalSnapshotBaseValue({
    latest: { totalValue: 62.29 },
    holdings: [{ currentValue: 64.36 }],
    partial: false,
  }), 62.29);
});

test("PMS statements replace older owner slices instead of carrying them forward", () => {
  const cellularId = "cellular";
  const ashokId = "ashok";
  const slices = selectCanonicalOwnerSlices(
    { type: "PMS", entityId: cellularId },
    [
      {
        latest: { id: "jul", asOfDate: "2026-07-31", totalValue: 19 },
        holdings: [{ entityId: cellularId, currentValue: 21.634286, purchaseValue: 9.926864, irr: 16.16 }],
      },
      {
        latest: { id: "apr", asOfDate: "2026-04-30", totalValue: 18 },
        holdings: [{ entityId: ashokId, currentValue: 20.642176, purchaseValue: 9.978364, irr: 15.32 }],
      },
      {
        latest: {
          id: "history",
          asOfDate: "2026-08-31",
          totalValue: 999,
          evidenceKind: "HISTORY_ONLY",
        },
        holdings: [{ entityId: "history-owner", currentValue: 999 }],
      },
    ],
  );
  const values = new Map(
    slices.map((slice) => [slice.entityId, canonicalSnapshotBaseValue(slice)]),
  );
  assert.deepEqual(new Set(values.keys()), new Set([cellularId]));
  assert.equal(values.get(cellularId), 19);
  assert.equal(values.has(ashokId), false);
});

test("one current PMS statement can still expose several owner slices", () => {
  const slices = selectCanonicalOwnerSlices(
    { type: "PMS", entityId: "owner-a" },
    [{
      latest: { id: "shared", asOfDate: "2026-07-31", totalValue: 110 },
      holdings: [
        { entityId: "owner-a", currentValue: 60 },
        { entityId: "owner-b", currentValue: 40 },
      ],
    }],
  );
  assert.deepEqual(
    slices.map((slice) => [slice.entityId, canonicalSnapshotBaseValue(slice)]).sort(),
    [["owner-a", 70], ["owner-b", 40]],
  );
});

test("value corrections adjust complete snapshot headlines without losing residuals or other owners", () => {
  const corrected = {
    entityId: "owner-a",
    currentValue: 115,
    correction: { correctedFields: ["currentValue"], sourceValues: { currentValue: 100 } },
  };
  const statement = {
    latest: { id: "corrected", asOfDate: "2026-08-31", totalValue: 160 },
    holdings: [corrected, { entityId: "owner-b", currentValue: 40 }],
  };
  assert.equal(canonicalSnapshotBaseValue(statement), 175, "retains the original 20 residual and applies the 15 correction");
  assert.equal(canonicalSnapshotBaseValue({ ...statement, partial: true }), 155);
  assert.equal(canonicalSnapshotBaseValue({ ...statement, authoritativeValue: 200 }), 200);
  const slices = selectCanonicalOwnerSlices({ type: "MUTUAL_FUND", entityId: "owner-a" }, [statement]);
  assert.deepEqual(
    slices.map(slice => [slice.entityId, canonicalSnapshotBaseValue(slice)]).sort(),
    [["owner-a", 135], ["owner-b", 40]],
  );
});