import assert from "node:assert/strict";
import test from "node:test";
import {
  selectNewestDirectEquityHoldings,
  suppressAmbiguousLegacyStockCategoryAllocations,
} from "../client/src/lib/direct-equity-consolidation";

test("duplicate register records keep only each owner's newest snapshot", () => {
  const selected = selectNewestDirectEquityHoldings([
    {
      snapshotId: "current",
      snapshotDate: "2026-08-20",
      portfolioId: "register-a",
      portfolioName: "Direct Equity",
      holdings: [
        { id: "ashok-current", entityId: "ashok", entityName: "Ashok", currentValue: 16 },
        { id: "chitra-current", entityId: "chitra", entityName: "Chitra", currentValue: 13 },
      ],
    },
    {
      snapshotId: "old-copy",
      snapshotDate: "2026-03-08",
      portfolioId: "register-b",
      portfolioName: "Direct Equity",
      holdings: [
        { id: "ashok-old", entityId: "ashok", entityName: "Ashok", currentValue: 11 },
        { id: "chitra-old", entityId: "chitra", entityName: "Chitra", currentValue: 9 },
      ],
    },
  ], () => true);

  assert.deepEqual(selected.map((holding) => holding.id), ["ashok-current", "chitra-current"]);
  assert.equal(selected.reduce((sum, holding) => sum + holding.currentValue, 0), 29);
});

test("newer branch-only snapshot does not replace other owners", () => {
  const selected = selectNewestDirectEquityHoldings([
    {
      snapshotId: "varun-new",
      snapshotDate: "2026-08-25",
      portfolioId: "register",
      portfolioName: "Direct Equity",
      holdings: [{ id: "varun", entityId: "varun", entityName: "Varun", currentValue: 71 }],
    },
    {
      snapshotId: "family-current",
      snapshotDate: "2026-08-20",
      portfolioId: "register",
      portfolioName: "Direct Equity",
      holdings: [{ id: "ashok", entityId: "ashok", entityName: "Ashok", currentValue: 29 }],
    },
  ], () => true);

  assert.deepEqual(selected.map((holding) => holding.id), ["varun", "ashok"]);
});

test("unassigned row in another branch's mixed snapshot cannot enter primary scope", () => {
  const selected = selectNewestDirectEquityHoldings([
    {
      snapshotId: "varun-mixed",
      snapshotDate: "2026-08-25",
      portfolioId: "register",
      portfolioName: "Direct Equity",
      holdings: [
        { id: "varun", entityId: "varun", entityName: "Varun", currentValue: 71 },
        { id: "unassigned", entityId: null, entityName: null, currentValue: 0.07 },
      ],
    },
    {
      snapshotId: "family-current",
      snapshotDate: "2026-08-20",
      portfolioId: "register",
      portfolioName: "Direct Equity",
      holdings: [{ id: "ashok", entityId: "ashok", entityName: "Ashok", currentValue: 29 }],
    },
  ], (holding) => holding.entityId === "ashok" || !holding.entityId);

  assert.deepEqual(selected.map((holding) => holding.id), ["ashok"]);
});

test("legacy strategy tags are suppressed when the same security has multiple owners", () => {
  const reference = [
    {
      id: "ashok-antelopus",
      securityId: "antelopus",
      entityId: "ashok",
      entityName: "Ashok",
      stockCategoryAllocations: [{ id: "stocks-1", name: "Stocks India 1", quantity: 3384, legacy: true }],
    },
    {
      id: "varun-antelopus",
      securityId: "antelopus",
      entityId: "varun",
      entityName: "Varun",
      stockCategoryAllocations: [{ id: "stocks-1", name: "Stocks India 1", quantity: 7000, legacy: true }],
    },
  ];

  const [varun] = suppressAmbiguousLegacyStockCategoryAllocations([reference[1]], reference);
  assert.deepEqual(varun.stockCategoryAllocations, []);
  assert.equal(varun.stockCategory, null);
  assert.equal(varun.stockCategoryAllocationNeedsReview, true);
});

test("owner-specific strategy allocation suppresses another owner's legacy fallback", () => {
  const reference = [
    {
      securityId: "airtel",
      entityId: "ashok",
      stockCategoryAllocations: [{ id: "algorithm", name: "Algorithm", quantity: 60, legacy: false }],
    },
    {
      securityId: "airtel",
      entityId: "varun",
      stockCategoryAllocations: [{ id: "algorithm", name: "Algorithm", quantity: 100, legacy: true }],
    },
  ];

  const cleaned = suppressAmbiguousLegacyStockCategoryAllocations(reference);
  assert.equal(cleaned[0].stockCategoryAllocations?.length, 1);
  assert.deepEqual(cleaned[1].stockCategoryAllocations, []);
});

test("legacy strategy tags remain visible for a security held by only one owner", () => {
  const [holding] = suppressAmbiguousLegacyStockCategoryAllocations([{
    securityId: "unique-security",
    entityId: "ashok",
    stockCategoryAllocations: [{ id: "algorithm", name: "Algorithm", quantity: 25, legacy: true }],
  }]);

  assert.equal(holding.stockCategoryAllocations?.length, 1);
  assert.equal(holding.stockCategoryAllocationNeedsReview, undefined);
});