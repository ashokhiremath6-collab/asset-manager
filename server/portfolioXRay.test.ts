import assert from "node:assert/strict";
import test from "node:test";
import {
  selectCurrentXraySnapshots,
  xraySecurityKey,
} from "../shared/portfolio-xray";

test("X-Ray drops an older duplicate same-scope portfolio", () => {
  const portfolios = [
    { id: "old-direct", name: "Direct Equity", type: "DIRECT_EQUITY", entityId: null },
    { id: "new-direct", name: " direct equity ", type: "DIRECT_EQUITY", entityId: null },
  ];
  const snapshots = [
    {
      id: "march",
      portfolioId: "old-direct",
      asOfDate: "08-Mar-2026",
      createdAt: "2026-08-19T00:00:00Z",
    },
    {
      id: "august",
      portfolioId: "new-direct",
      asOfDate: "16-Aug-2026",
      createdAt: "2026-08-17T00:00:00Z",
    },
  ];

  const selected = selectCurrentXraySnapshots(portfolios, snapshots);

  assert.equal(selected.length, 1);
  assert.equal(selected[0].portfolioId, "new-direct");
  assert.equal(selected[0].snapshot.id, "august");
});

test("X-Ray chooses statement date before upload time within a portfolio", () => {
  const portfolios = [
    { id: "direct", name: "Direct Equity", type: "DIRECT_EQUITY", entityId: null },
  ];
  const snapshots = [
    {
      id: "newer-upload-old-statement",
      portfolioId: "direct",
      asOfDate: "08-Mar-2026",
      createdAt: "2026-08-20T00:00:00Z",
    },
    {
      id: "older-upload-new-statement",
      portfolioId: "direct",
      asOfDate: "16-Aug-2026",
      createdAt: "2026-08-17T00:00:00Z",
    },
  ];

  const selected = selectCurrentXraySnapshots(portfolios, snapshots);

  assert.equal(selected[0].snapshot.id, "older-upload-new-statement");
});

test("X-Ray keeps same-name portfolios belonging to different entities", () => {
  const portfolios = [
    { id: "pms-a", name: "Wallfort PMS", type: "PMS", entityId: "entity-a" },
    { id: "pms-b", name: "Wallfort PMS", type: "PMS", entityId: "entity-b" },
  ];
  const snapshots = [
    { id: "snap-a", portfolioId: "pms-a", asOfDate: "16-Aug-2026" },
    { id: "snap-b", portfolioId: "pms-b", asOfDate: "16-Aug-2026" },
  ];

  const selected = selectCurrentXraySnapshots(portfolios, snapshots);

  assert.deepEqual(
    selected.map((entry) => entry.portfolioId).sort(),
    ["pms-a", "pms-b"],
  );
});

test("X-Ray stock identity prefers durable identifiers over display names", () => {
  assert.equal(
    xraySecurityKey({ isin: " ine149a01033 ", ticker: "OTHER", companyName: "Other" }),
    "isin:INE149A01033",
  );
  assert.equal(
    xraySecurityKey({ ticker: "cholahldng.ns", companyName: "Cholamandalam" }),
    "ticker:CHOLAHLDNG.NS",
  );
  assert.equal(
    xraySecurityKey({ companyName: "  Cholamandalam   Financial Holdings Ltd. " }),
    "name:CHOLAMANDALAM FINANCIAL HOLDINGS LTD.",
  );
});