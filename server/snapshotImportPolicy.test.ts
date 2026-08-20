import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveSnapshotImportDate,
  sameDatedSnapshotExists,
  snapshotHoldingDedupKey,
  SnapshotImportPolicyError,
} from "./snapshot-import-policy";
import {
  snapshotDateToIso,
  sortSnapshotsByStatementDate,
} from "../shared/snapshot-date";
import { findDirectSnapshotUploadDate } from "../shared/historical-snapshot-cta";

test("historical snapshot accepts and normalizes 31 March", () => {
  assert.equal(
    resolveSnapshotImportDate({
      rawDate: "31-Mar-2026",
      historical: true,
      todayIso: "2026-08-20",
    }),
    "2026-03-31",
  );
});

test("historical snapshot requires a real date that is not in the future", () => {
  assert.throws(
    () => resolveSnapshotImportDate({
      rawDate: "",
      historical: true,
      todayIso: "2026-08-20",
    }),
    SnapshotImportPolicyError,
  );
  assert.throws(
    () => resolveSnapshotImportDate({
      rawDate: "2026-02-30",
      historical: true,
      todayIso: "2026-08-20",
    }),
    /real statement date/,
  );
  assert.throws(
    () => resolveSnapshotImportDate({
      rawDate: "2026-08-21",
      historical: true,
      todayIso: "2026-08-20",
    }),
    /future/,
  );
});

test("ordinary snapshot without a detected date falls back to today", () => {
  assert.equal(
    resolveSnapshotImportDate({
      rawDate: null,
      historical: false,
      todayIso: "2026-08-20",
    }),
    "2026-08-20",
  );
});

test("duplicate-date detection accepts either stored date format", () => {
  assert.equal(
    sameDatedSnapshotExists([{ asOfDate: "31-Mar-2026" }], "2026-03-31"),
    true,
  );
  assert.equal(snapshotDateToIso("29-Feb-2024"), "2024-02-29");
  assert.equal(snapshotDateToIso("29-Feb-2023"), null);
});

test("current snapshot ordering uses statement date before upload time", () => {
  const ordered = sortSnapshotsByStatementDate([
    {
      id: "late-upload-old-statement",
      asOfDate: "31-Mar-2026",
      createdAt: "2026-08-20T12:00:00Z",
    },
    {
      id: "early-upload-current-statement",
      asOfDate: "16-Aug-2026",
      createdAt: "2026-08-17T12:00:00Z",
    },
  ]);
  assert.equal(ordered[0].id, "early-upload-current-statement");
});

test("holding dedup identity preserves separate accounts and differing statement values", () => {
  const base = {
    companyName: "Example Ltd",
    isin: "INE000A01001",
    entityName: "Family",
    quantity: 100,
    avgCost: 20,
    purchaseValue: 2000,
    marketPrice: 30,
    currentValue: 3000,
  };
  assert.notEqual(
    snapshotHoldingDedupKey({ ...base, accountId: "DP-1" }),
    snapshotHoldingDedupKey({ ...base, accountId: "DP-2" }),
  );
  assert.notEqual(
    snapshotHoldingDedupKey(base),
    snapshotHoldingDedupKey({ ...base, currentValue: 3100 }),
  );
  assert.equal(snapshotHoldingDedupKey(base), snapshotHoldingDedupKey({ ...base }));
});

test("Transactions CTA follows the gains-summary boundary source contract", () => {
  const openingDate = findDirectSnapshotUploadDate({
    period: { openingDate: "2026-03-31" },
    valuations: {
      opening: {
        requestedDate: "2026-03-31",
        sources: [{ portfolioType: "DIRECT_EQUITY", status: "missing_snapshot" }],
      },
      closing: {
        requestedDate: "2026-08-20",
        sources: [{ portfolioType: "DIRECT_EQUITY", status: "complete" }],
      },
    },
  }, { openingDate: "2026-04-01", closingDate: "2026-08-20" });
  assert.equal(openingDate, "2026-03-31");

  const completeDate = findDirectSnapshotUploadDate({
    valuations: {
      opening: { sources: [{ portfolioType: "DIRECT_EQUITY", status: "complete" }] },
      closing: { sources: [{ portfolioType: "DIRECT_EQUITY", status: "empty_snapshot" }] },
    },
  }, { openingDate: "2026-03-31", closingDate: "2026-08-20" });
  assert.equal(completeDate, null);
});