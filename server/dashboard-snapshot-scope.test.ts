import assert from "node:assert/strict";
import test from "node:test";
import {
  applyLrsCurrentView,
  selectDashboardSnapshotForScope,
  suppressSupersededDbsHoldings,
} from "./dashboard-snapshot-scope";

test("a newer DBS classification supersedes the same account/security without deleting other positions", () => {
  const holding = (code: string, currency = "USD") => ({
    entityId: "owner", accountId: "S-123456-0", companyName: code,
    rawRowJson: { securityCode: code, nativeCurrency: currency },
  });
  const older = {
    portfolio: { id: "funds", type: "FOREIGN_STOCKS", entityId: "owner" },
    latest: { id: "aug", asOfDate: "2026-08-31", evidenceKind: "DBS_RECONCILED" },
    holdings: [holding("POLAR"), holding("BGF"), holding("GOLD"), holding("AMOVA", "SGD"), holding("OTHER")],
  };
  const newer = {
    portfolio: { id: "equity", type: "FOREIGN_STOCKS", entityId: "owner" },
    latest: { id: "sep", asOfDate: "2026-09-30", evidenceKind: "DBS_RECONCILED" },
    holdings: older.holdings.slice(0, 4).map(h => ({ ...h, companyName: `${h.companyName} renamed` })),
  };
  const result = applyLrsCurrentView([older, newer]);
  assert.deepEqual(result[0].holdings.map(h => h.companyName), ["OTHER"]);
  assert.equal(result[1].holdings.length, 4);
  assert.equal(older.holdings.length, 5, "source snapshots stay untouched");
  assert.equal(result[0].partial, true);
  // Name-only, a different account/owner/currency, same-date evidence or
  // HISTORY_ONLY evidence cannot replace the earlier position.
  for (const changed of [
    { ...newer, holdings: newer.holdings.map(h => ({ ...h, accountId: "other" })) },
    { ...newer, holdings: newer.holdings.map(h => ({ ...h, entityId: "other" })) },
    { ...newer, holdings: newer.holdings.map(h => ({ ...h, rawRowJson: { ...h.rawRowJson, nativeCurrency: "EUR" } })) },
    { ...newer, holdings: newer.holdings.map(h => ({ ...h, rawRowJson: { nativeCurrency: "USD" } })) },
    { ...newer, latest: { ...newer.latest, asOfDate: "2026-08-31" } },
    { ...newer, latest: { ...newer.latest, evidenceKind: "HISTORY_ONLY" } },
  ]) {
    assert.equal(applyLrsCurrentView([older, changed as typeof newer])[0].holdings.length, 5);
  }
});

const portfolio = { entityId: null };
const entries = [
  {
    latest: { id: "varun-newer", asOfDate: "2026-08-25", createdAt: "2026-08-25T10:00:00Z" },
    holdings: [{ entityId: "varun", value: 54 }],
  },
  {
    latest: { id: "family-current", asOfDate: "2026-08-20", createdAt: "2026-08-21T10:00:00Z" },
    holdings: [{ entityId: "ashok", value: 20 }, { entityId: "chitra", value: 9 }],
  },
];

test("dashboard selects the newest snapshot containing the active family scope", () => {
  const selected = selectDashboardSnapshotForScope(
    portfolio,
    entries,
    new Set(["ashok", "chitra"]),
    true,
  );
  assert.equal(selected?.latest.id, "family-current");
  assert.deepEqual(selected?.holdings.map((holding) => holding.entityId), ["ashok", "chitra"]);
});

test("a newer unassigned row is merged without dropping the selected family's older owner slices", () => {
  const selected = selectDashboardSnapshotForScope(
    portfolio,
    [
      {
        latest: { id: "mixed-varun-newer", asOfDate: "2026-08-25" },
        holdings: [
          { entityId: "varun", value: 54 },
          { entityId: null, value: 0.07 },
        ],
      },
      {
        latest: { id: "family-current", asOfDate: "2026-08-20" },
        holdings: [
          { entityId: "ashok", value: 20 },
          { entityId: "chitra", value: 9 },
        ],
      },
    ],
    new Set(["ashok", "chitra"]),
    true,
  );
  assert.equal(selected?.latest.id, "mixed-varun-newer");
  assert.deepEqual(
    selected?.holdings.map((holding) => holding.entityId),
    [null, "ashok", "chitra"],
  );
  assert.equal(selected?.partial, true);
});

test("filtered family scope merges each selected owner's newest eligible snapshot", () => {
  const selected = selectDashboardSnapshotForScope(
    portfolio,
    [
      {
        latest: { id: "ashok-current", asOfDate: "2026-08-31" },
        holdings: [
          { entityId: "ashok", value: 64 },
          { entityId: "varun", value: 35 },
        ],
      },
      {
        latest: { id: "chitra-current", asOfDate: "2026-07-31" },
        holdings: [
          { entityId: "ashok", value: 60 },
          { entityId: "chitra", value: 21 },
        ],
      },
    ],
    new Set(["ashok", "chitra"]),
    true,
  );

  assert.equal(selected?.latest.id, "ashok-current");
  assert.equal(selected?.partial, true);
  assert.deepEqual(
    selected?.holdings.map((holding) => holding.entityId),
    ["ashok", "chitra"],
  );
  assert.equal(
    selected?.holdings.reduce((sum, holding) => sum + holding.value, 0),
    85,
  );
});

test("holding entity tags override a portfolio-level entity", () => {
  const selected = selectDashboardSnapshotForScope(
    { entityId: "ashok" },
    [{
      latest: { id: "mixed", asOfDate: "2026-08-20" },
      holdings: [{ entityId: "varun" }, { entityId: null }],
    }],
    new Set(["ashok"]),
    false,
  );
  assert.equal(selected?.holdings.length, 1);
  assert.equal(selected?.holdings[0].entityId, null);
  assert.equal(selected?.partial, true);
});

test("unassigned holdings are included only when the selected group owns them", () => {
  const unassignedEntry = [{
    latest: { id: "unassigned", asOfDate: "2026-08-20" },
    holdings: [{ entityId: null }],
  }];
  assert.equal(
    selectDashboardSnapshotForScope(portfolio, unassignedEntry, new Set(["ashok"]), false),
    null,
  );
  assert.equal(
    selectDashboardSnapshotForScope(portfolio, unassignedEntry, new Set(["ashok"]), true)?.latest.id,
    "unassigned",
  );
});

test("unfiltered dashboard uses statement date rather than upload order", () => {
  const selected = selectDashboardSnapshotForScope(portfolio, [
    {
      latest: { id: "historical-uploaded-later", asOfDate: "2025-03-31", createdAt: "2026-08-25T10:00:00Z" },
      holdings: [{ entityId: "ashok" }],
    },
    {
      latest: { id: "current", asOfDate: "2026-08-20", createdAt: "2026-08-21T10:00:00Z" },
      holdings: [{ entityId: "ashok" }],
    },
  ], null, false);
  assert.equal(selected?.latest.id, "current");
});

test("unfiltered dashboard merges each owner's newest eligible snapshot", () => {
  const selected = selectDashboardSnapshotForScope(portfolio, [
    {
      latest: { id: "varun-supriya-current", asOfDate: "2026-08-25" },
      holdings: [
        { entityId: "varun", value: 71.34 },
        { entityId: "supriya", value: 0.3988 },
      ],
    },
    {
      latest: { id: "family-current", asOfDate: "2026-08-20" },
      holdings: [
        { entityId: "ashok", value: 28.8 },
        { entityId: "chitra", value: 0.0712 },
      ],
    },
  ], null, false);

  assert.equal(selected?.latest.id, "varun-supriya-current");
  assert.equal(selected?.partial, true);
  assert.deepEqual(
    selected?.holdings.map((holding) => holding.entityId),
    ["varun", "supriya", "ashok", "chitra"],
  );
  assert.equal(
    selected?.holdings.reduce((sum, holding) => sum + holding.value, 0),
    100.61,
  );
});

test("unfiltered dashboard does not retain an older copy of an owner already present", () => {
  const selected = selectDashboardSnapshotForScope(portfolio, [
    {
      latest: { id: "new", asOfDate: "2026-08-25" },
      holdings: [{ entityId: "ashok", security: "A" }],
    },
    {
      latest: { id: "old", asOfDate: "2026-08-20" },
      holdings: [
        { entityId: "ashok", security: "OLD-A" },
        { entityId: "chitra", security: "B" },
      ],
    },
  ], null, false);

  assert.deepEqual(
    selected?.holdings.map((holding) => holding.security),
    ["A", "B"],
  );
});

test("opening-evidence DBS snapshots remain historical and do not inflate current holdings", () => {
  const selected = selectDashboardSnapshotForScope(portfolio, [
    {
      latest: {
        id: "accepted-opening-evidence",
        asOfDate: "2026-07-31",
        sourceName: "DBS Investment Statement:file-hash",
        evidenceKind: "HISTORY_ONLY",
      },
      holdings: [{ entityId: "ashok", security: "AMD" }],
    },
  ], null, false);

  assert.equal(selected, null);
});

test("legacy unmarked DBS imports fail closed while reconciled DBS snapshots are current", () => {
  const selected = selectDashboardSnapshotForScope(portfolio, [
    {
      latest: {
        id: "legacy-july",
        asOfDate: "2026-07-31",
        sourceName: "DBS Investment Statement:old-file",
        evidenceKind: null,
      },
      holdings: [{ entityId: "ashok", security: "OLD-AMD" }],
    },
    {
      latest: {
        id: "reconciled-august",
        asOfDate: "2026-08-31",
        sourceName: "DBS Investment Statement:new-file",
        evidenceKind: "DBS_RECONCILED",
      },
      holdings: [{ entityId: "ashok", security: "AMD" }],
    },
  ], null, false);

  assert.equal(selected?.latest.id, "reconciled-august");
  assert.deepEqual(selected?.holdings.map((holding) => holding.security), ["AMD"]);
});

test("a reconciled DBS statement replaces legacy DBS rows for that entity only", () => {
  const selected = suppressSupersededDbsHoldings([
    {
      portfolio: { name: "LRS – Stocks DBS Singapore", entityId: null },
      latest: { id: "legacy", evidenceKind: null },
      holdings: [
        { entityId: "ashok", companyName: "AMD" },
        { entityId: "chitra", companyName: "Alphabet" },
      ],
    },
    {
      portfolio: { name: "LRS – DBS Equity", entityId: "ashok" },
      latest: { id: "august", evidenceKind: "DBS_RECONCILED" },
      holdings: [{ entityId: "ashok", companyName: "AMD" }],
    },
  ]);

  assert.equal(selected.length, 2);
  assert.deepEqual(selected[0].holdings.map((holding) => holding.entityId), ["chitra"]);
  assert.equal(selected[0].partial, true);
  assert.deepEqual(selected[1].holdings.map((holding) => holding.entityId), ["ashok"]);
});

test("a reconciled DBS statement replaces DBS bank rows even in a generic LRS portfolio", () => {
  const selected = suppressSupersededDbsHoldings([
    {
      portfolio: { name: "LRS – Bank Cash", entityId: null },
      latest: { id: "legacy", evidenceKind: null },
      holdings: [{ entityId: "ashok", companyName: "DBS Bank-EUR-Savings" }],
    },
    {
      portfolio: { name: "LRS – DBS Cash", entityId: "ashok" },
      latest: { id: "august", evidenceKind: "DBS_RECONCILED" },
      holdings: [{ entityId: "ashok", companyName: "Cash" }],
    },
  ]);

  assert.equal(selected.length, 1);
  assert.equal(selected[0].latest.id, "august");
});

test("a reconciled DBS statement replaces generic Wealth Register rows from the same DBS account", () => {
  const selected = suppressSupersededDbsHoldings([
    {
      portfolio: { name: "LRS – Bonds and Debentures", entityId: null },
      latest: { id: "legacy", sourceName: "Wealth Register Report", evidenceKind: null },
      holdings: [
        { entityId: "ashok", accountId: "S-392549-0", companyName: "Equity Linked Note" },
        { entityId: "ashok", accountId: "OTHER-BANK-1", companyName: "Export Import Bank Note" },
      ],
    },
    {
      portfolio: { name: "LRS – DBS Fixed Income", entityId: "ashok" },
      latest: { id: "august", sourceName: "DBS Investment Statement:new", evidenceKind: "DBS_RECONCILED" },
      holdings: [{ entityId: "ashok", accountId: "S-392549-0", companyName: "Sumitomo Life Note" }],
    },
  ]);

  assert.equal(selected.length, 2);
  assert.deepEqual(selected[0].holdings.map((holding) => holding.companyName), ["Export Import Bank Note"]);
  assert.equal(selected[0].partial, true);
  assert.equal(selected[1].latest.id, "august");
});

test("a reconciled DBS statement replaces a matching generic fund despite a stale legacy account alias", () => {
  const selected = suppressSupersededDbsHoldings([
    {
      portfolio: { name: "LRS – Equity Mutual Funds", entityId: null },
      latest: { id: "legacy", sourceName: "Wealth Register Report", evidenceKind: null },
      holdings: [
        { entityId: "ashok", accountId: "2549", companyName: "Amova Singapore Dividend Equity Fund" },
        { entityId: "ashok", accountId: "OTHER-BANK-1", companyName: "Unrelated Global Fund" },
      ],
    },
    {
      portfolio: { name: "LRS – DBS Mutual Fund", entityId: "ashok" },
      latest: { id: "august", sourceName: "DBS Investment Statement:new", evidenceKind: "DBS_RECONCILED" },
      holdings: [{
        entityId: "ashok",
        accountId: "S-392549-0",
        companyName: "Amova Singapore Dividend Equity Fund - SGD - Mdis - Cash",
      }],
    },
  ]);

  assert.equal(selected.length, 2);
  assert.deepEqual(selected[0].holdings.map((holding) => holding.companyName), ["Unrelated Global Fund"]);
  assert.equal(selected[0].partial, true);
});

test("matching accounts in non-Wealth-Register portfolios are not broadly suppressed", () => {
  const selected = suppressSupersededDbsHoldings([
    {
      portfolio: { name: "Manual International Holdings", entityId: "ashok" },
      latest: { id: "manual", sourceName: "Manual", evidenceKind: null },
      holdings: [{ entityId: "ashok", accountId: "S-392549-0", companyName: "Separately recorded asset" }],
    },
    {
      portfolio: { name: "LRS – DBS Equity", entityId: "ashok" },
      latest: { id: "august", sourceName: "DBS Investment Statement:new", evidenceKind: "DBS_RECONCILED" },
      holdings: [{ entityId: "ashok", accountId: "S-392549-0", companyName: "AMD" }],
    },
  ]);

  assert.equal(selected.length, 2);
  assert.equal(selected[0].latest.id, "manual");
});

test("a uniquely matching masked Wealth Register account is superseded by DBS", () => {
  const selected = suppressSupersededDbsHoldings([
    {
      portfolio: { name: "LRS – Equity Mutual Funds", entityId: null },
      latest: { id: "legacy", sourceName: "Wealth Register Report", evidenceKind: null },
      holdings: [{
        entityId: "ashok",
        accountId: "S-xx8744-0",
        companyName: "Polar Capital Artificial Intelligence Fund",
      }],
    },
    {
      portfolio: { name: "LRS – DBS Mutual Fund", entityId: "ashok" },
      latest: { id: "august", sourceName: "DBS Investment Statement:new", evidenceKind: "DBS_RECONCILED" },
      holdings: [{
        entityId: "ashok",
        accountId: "S-618744-0",
        companyName: "Polar Capital Artificial Intelligence ARINFRU ID(USD) Fund - RX - USD - Acc",
      }],
    },
  ]);

  assert.equal(selected.length, 1);
  assert.equal(selected[0].latest.id, "august");
});

test("dashboard applies the same DBS supersession projection as the LRS summary", () => {
  const selected = applyLrsCurrentView([
    {
      portfolio: { type: "FOREIGN_STOCKS", name: "LRS – Bonds and Debentures", entityId: null },
      latest: { id: "legacy", sourceName: "Wealth Register Report", evidenceKind: null },
      holdings: [
        { entityId: "ashok", accountId: "S-392549-0", companyName: "Equity Linked Note" },
        { entityId: "ashok", accountId: "OTHER-BANK-1", companyName: "Export Import Bank Note" },
      ],
    },
    {
      portfolio: { type: "FOREIGN_STOCKS", name: "LRS – DBS Fixed Income", entityId: "ashok" },
      latest: { id: "august", sourceName: "DBS Investment Statement:new", evidenceKind: "DBS_RECONCILED" },
      holdings: [{ entityId: "ashok", accountId: "S-392549-0", companyName: "Sumitomo Life Note" }],
    },
    {
      portfolio: { type: "FIXED_INCOME", name: "Domestic Fixed Income", entityId: "ashok" },
      latest: { id: "domestic", sourceName: "Wealth Register Report", evidenceKind: null },
      holdings: [{ entityId: "ashok", accountId: "S-392549-0", companyName: "Domestic Bond" }],
    },
  ]);

  assert.equal(selected.length, 3);
  assert.deepEqual(selected[0].holdings.map((holding) => holding.companyName), ["Export Import Bank Note"]);
  assert.equal(selected[0].partial, true);
  assert.equal(selected[1].latest.id, "august");
  assert.equal(selected[2].latest.id, "domestic");
});