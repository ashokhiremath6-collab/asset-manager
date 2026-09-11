import assert from "node:assert/strict";
import test from "node:test";
import {
  isRecognizedLrsInvestmentType,
  isLrsCashBalanceType,
  LRS_INVESTMENT_TYPES,
  toLrsDisplayInvestmentType,
} from "../shared/lrs-entry";
import {
  advisorRemovalAction,
  isStrictIsoDate,
  projectLrsCurrentSnapshot,
} from "./lrs-entry-domain";
import { applyLrsCurrentView, selectDashboardSnapshotForScope } from "./dashboard-snapshot-scope";
import {
  applyCanonicalHoldingCorrections,
  canonicalPortfolioIdentityKey,
  projectCanonicalPortfolios,
} from "./current-value-aggregation";
import { familyPortfolioSliceKey } from "./familySummaryBucketing";

test("LRS investment type contract merges ELNs and normalizes stock descriptions", () => {
  assert.deepEqual(LRS_INVESTMENT_TYPES, [
    "ELN", "ORDINARY SHARES",
    "MUTUAL FUNDS", "PARTICIPATION CERTIFICATE", "BONDS & DEBENTURES",
    "ALTERNATIVE FUNDS", "CASH INVESTMENTS", "BANK CASH", "SAVINGS", "INVESTMENT ACCOUNT",
  ]);
  assert.equal(toLrsDisplayInvestmentType(
    "ALTERNATIVE FUNDS",
    "Ordinary Share, Issuer: Alphabet Inc; Custodian: Bank of New York",
  ), "ORDINARY SHARES");
  assert.equal(toLrsDisplayInvestmentType(
    "ALTERNATIVE FUNDS",
    "Exchange Traded Fund, Issuer: Invesco QQQ Trust Series 1",
  ), "ORDINARY SHARES");
  assert.equal(toLrsDisplayInvestmentType("ELN (OTHER)", "Structured note"), "ELN");
  assert.equal(toLrsDisplayInvestmentType("ELN (FIXED COUPON RATE)", "Structured note"), "ELN");
  assert.equal(isRecognizedLrsInvestmentType("ELN (OTHER)"), true);
});

test("Savings and Investment Account are cash-only categories; other investments keep their classifications", () => {
  for (const type of ["SAVINGS", "INVESTMENT ACCOUNT"]) {
    assert.equal(isRecognizedLrsInvestmentType(type), true);
    assert.equal(isLrsCashBalanceType(type), true);
    assert.equal(toLrsDisplayInvestmentType(type, "USD account balance"), type);
  }
  for (const type of ["ORDINARY SHARES", "MUTUAL FUNDS", "ELN", "BONDS & DEBENTURES"]) {
    assert.equal(isLrsCashBalanceType(type), false);
    assert.equal(toLrsDisplayInvestmentType(type, "Existing investment"), type);
  }
});

test("current projection removes a tombstone and replaces stale headline value", () => {
  const stored = {
    latest: { id: "statement", totalValue: 150 },
    holdings: [
      { id: "keep", currentValue: 40 },
      { id: "removed", currentValue: 110 },
    ],
  };
  const deletionSnapshot = { holding: { ...stored.holdings[1] }, reason: "USER_REMOVED_CURRENT_LRS_ENTRY" };
  const projected = projectLrsCurrentSnapshot(stored, new Map([
    ["removed", { holdingId: "removed", deletedAt: "2026-09-01" }],
  ]));

  assert.deepEqual(projected.holdings.map((row) => row.id), ["keep"]);
  assert.equal(projected.latest.totalValue, 40, "headline cannot retain the deleted asset");
  assert.equal(stored.latest.totalValue, 150, "statement evidence is not mutated");
  assert.equal(stored.holdings.length, 2, "historical holding evidence remains stored");
  assert.equal(deletionSnapshot.holding.currentValue, 110, "server removal evidence preserves original value");
});

test("manual pricing remains authoritative when no row is removed", () => {
  const stored = {
    latest: { id: "manual", totalValue: 72.5 },
    holdings: [{ id: "manual-holding", currentValue: 72.5 }],
  };
  const projected = projectLrsCurrentSnapshot(stored, new Map([
    ["manual-holding", { holdingId: "manual-holding", isManualEntry: true }],
  ]));
  assert.strictEqual(projected, stored);
  assert.equal(projected.latest.totalValue, 72.5);
});

test("advisor removal rejects active use and archives historical use", () => {
  assert.equal(advisorRemovalAction(1, 1), "reject");
  assert.equal(advisorRemovalAction(0, 1), "archive");
  assert.equal(advisorRemovalAction(0, 0), "delete");
});

test("manual LRS dates reject impossible calendar values", () => {
  assert.equal(isStrictIsoDate("2026-02-28"), true);
  assert.equal(isStrictIsoDate("2026-02-30"), false);
  assert.equal(isStrictIsoDate("2026-13-01"), false);
  assert.equal(isStrictIsoDate("01-01-2026"), false);
});

test("projection cannot remove a different tenant's holding without its exact id", () => {
  const tenantA = {
    latest: { id: "a", totalValue: 25 },
    holdings: [{ id: "tenant-a-holding", currentValue: 25 }],
  };
  const projected = projectLrsCurrentSnapshot(tenantA, new Map([
    ["tenant-b-holding", { holdingId: "tenant-b-holding", deletedAt: "2026-09-01" }],
  ]));
  assert.strictEqual(projected, tenantA);
  assert.equal(projected.latest.totalValue, 25);
});

test("dashboard tombstone claims its owner so an older snapshot cannot resurrect it", () => {
  const projected = projectLrsCurrentSnapshot({
    latest: { id: "new", totalValue: 80 },
    holdings: [{ id: "removed", entityId: "owner", currentValue: 80 }],
  }, new Map([
    ["removed", { holdingId: "removed", deletedAt: "2026-09-01" }],
  ]), true);
  assert.equal(projected.latest.totalValue, 0);
  assert.deepEqual(projected.holdings, [{
    id: "removed", entityId: "owner", currentValue: 0, quantity: 0,
    __lrsRemovalTombstone: true,
  }]);
});

test("DBS supersession runs before tombstone hiding so Wealth Register cannot resurrect", () => {
  const metadata = new Map([["dbs-row", { holdingId: "dbs-row", deletedAt: "2026-09-01" }]]);
  const candidates = [
    {
      portfolio: { id: "wealth", type: "FOREIGN_STOCKS", name: "LRS Wealth", entityId: "owner" },
      latest: { id: "wealth-snapshot", sourceName: "Wealth Register Report" },
      holdings: [{ id: "wealth-row", entityId: "owner", companyName: "DBS bond", currentValue: 90 }],
    },
    {
      portfolio: { id: "dbs", type: "FOREIGN_STOCKS", name: "LRS DBS", entityId: "owner" },
      latest: { id: "dbs-snapshot", evidenceKind: "DBS_RECONCILED" },
      holdings: [{ id: "dbs-row", entityId: "owner", companyName: "DBS bond", currentValue: 100 }],
    },
  ];
  const selected = applyLrsCurrentView(candidates);
  assert.equal(selected.length, 1, "authoritative DBS suppresses Wealth Register while its claim exists");
  const visible = selected.flatMap((entry) =>
    projectLrsCurrentSnapshot(entry, metadata).holdings);
  assert.deepEqual(visible, [], "tombstone is hidden only after supersession");
});

test("holding corrections cannot restore a projected removal tombstone", () => {
  const projected = projectLrsCurrentSnapshot({
    latest: { id: "current", totalValue: 100 },
    holdings: [{ id: "removed", entityId: "owner", currentValue: 100 }],
  }, new Map([["removed", { holdingId: "removed", deletedAt: "2026-09-01" }]]), true);
  const corrected = applyCanonicalHoldingCorrections([projected], [
    { id: "removed", entityId: "corrected-owner", accountId: "corrected-account", currentValue: 125 },
  ]);
  assert.equal((corrected[0].holdings[0] as any).__lrsRemovalTombstone, true);
  assert.equal(corrected[0].holdings[0].currentValue, 0);
  assert.equal(corrected[0].holdings[0].entityId, "corrected-owner");
  assert.equal((corrected[0].holdings[0] as any).accountId, "corrected-account");
});

test("same-name manual positions stay independent and backdated revision remains current", () => {
  const first = { id: "position-a", type: "FOREIGN_STOCKS", name: "USD Cash", entityId: "owner", provenance: "LRS_MANUAL_PRICING" };
  const second = { id: "position-b", type: "FOREIGN_STOCKS", name: "USD Cash", entityId: "owner", provenance: "LRS_MANUAL_PRICING" };
  assert.notEqual(canonicalPortfolioIdentityKey(first), canonicalPortfolioIdentityKey(second));
  assert.notEqual(
    familyPortfolioSliceKey("family", first),
    familyPortfolioSliceKey("family", second),
    "family bucketing must use the same independent manual-position identity",
  );
  const projected = projectCanonicalPortfolios([
    {
      portfolio: first,
      latest: { id: "old", asOfDate: "2026-09-30", totalValue: 0 },
      holdings: [{ id: "old-row", entityId: "owner", currentValue: 0, __lrsRemovalTombstone: true }],
    },
    {
      portfolio: second,
      latest: { id: "backdated-revision", asOfDate: "2026-08-31", totalValue: 75 },
      holdings: [{ id: "new-row", entityId: "owner", currentValue: 75 }],
    },
  ]);
  assert.equal(projected.length, 2);
  assert.equal(projected.reduce((sum, entry) => sum + (entry.latest.totalValue || 0), 0), 75);
});

test("removed rows claim their corrected owner rather than resurrecting an older owner snapshot", () => {
  const entries = [
    projectLrsCurrentSnapshot({
      latest: { id: "new", asOfDate: "2026-09-08", totalValue: 80 },
      holdings: [{ id: "new-row", entityId: "owner-a", currentValue: 80 }],
    }, new Map([["new-row", { holdingId: "new-row", deletedAt: "2026-09-08" }]]), true),
    {
      latest: { id: "old", asOfDate: "2026-08-01", totalValue: 70 },
      holdings: [{ id: "old-row", entityId: "owner-b", currentValue: 70 }],
    },
  ];
  const effective = applyCanonicalHoldingCorrections(entries, [
    { id: "new-row", entityId: "owner-b", currentValue: 80 } as any,
  ]);
  const selected = selectDashboardSnapshotForScope(
    { entityId: null }, effective, new Set(["owner-b"]), false,
  );
  assert.ok(selected);
  assert.deepEqual(selected.holdings.map(h => h.id), ["new-row"]);
  assert.equal(selected.holdings[0].currentValue, 0);
});