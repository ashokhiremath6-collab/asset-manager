import assert from "node:assert/strict";
import test from "node:test";
import { selectNewestDirectEquityHoldings } from "../client/src/lib/direct-equity-consolidation";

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