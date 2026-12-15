import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDuplicateTradeReview,
  findNewerAuthoritativeStatement,
} from "./contract-note-reconciliation-review";

test("review preview exposes manual quantity matches and preserves date and amount differences", () => {
  const preview = buildDuplicateTradeReview({
    note: {
      id: "note-29", noteNumber: "12626580", tradeDate: "2026-07-29", entryMode: "HISTORY_ONLY",
      holdingApplicationStatus: "APPLIED", portfolioId: "portfolio", entityId: "ashok", entityName: "Ashok",
      currency: "INR", holdingApplicationJson: {
        sourceSnapshots: [{ portfolioId: "portfolio", snapshotId: "snapshot-bad" }],
      },
    },
    fills: [
      { id: "fill-b", contractNoteImportId: "note-29", action: "BUY", name: "Antelopus", isin: "INE000A01001", quantity: 1_500, amount: 100_000, tradeDate: "2026-07-29", portfolioId: "portfolio", entityId: "ashok", currency: "INR" },
      { id: "fill-a", contractNoteImportId: "note-29", action: "BUY", name: "Antelopus", isin: "INE000A01001", quantity: 1_550, amount: 102_470.5, tradeDate: "2026-07-29", portfolioId: "portfolio", entityId: "ashok", currency: "INR" },
    ],
    manualRows: [
      { id: "manual-29", action: "BUY", name: "Antelopus", isin: null, ticker: null, exchange: null, series: null,
        quantity: 3_050, amount: 200_000, tradeDate: "2026-07-29", portfolioId: "portfolio", entityId: "ashok", currency: "INR", entryMode: "HISTORY_ONLY" },
      { id: "other-owner", action: "BUY", name: "Antelopus", isin: "INE000A01001", quantity: 3_050, amount: 200_000, tradeDate: "2026-07-29", portfolioId: "portfolio", entityId: "other", currency: "INR", entryMode: "HISTORY_ONLY" },
    ],
    snapshots: [
      { id: "snapshot-bad", asOfDate: "29-Jul-2026", sourceName: "Reviewed contract note application",
        holdings: [{ id: "holding-11650", isin: "INE000A01001", quantity: 11_650, entityId: "ashok" }] },
      { id: "snapshot-current", asOfDate: "15-Sep-2026", sourceName: "Statement",
        holdings: [{ id: "holding-8600", isin: "INE000A01001", quantity: 8_600, entityId: "ashok" }] },
      { id: "other-owner-later", asOfDate: "16-Sep-2026", sourceName: "Other owner's statement",
        holdings: [{ id: "another-holding", isin: "INE000A01001", quantity: 7_000, entityId: "other" }] },
    ],
  });

  assert.equal(preview.readOnly, true);
  assert.equal(preview.applyAvailable, false);
  assert.deepEqual(preview.trades[0].fillIds, ["fill-a", "fill-b"]);
  assert.equal(preview.trades[0].noteQuantity, 3_050);
  assert.equal(preview.trades[0].status, "IDENTITY_UNVERIFIED_CANDIDATE");
  assert.equal(preview.trades[0].manualCandidates.length, 1);
  assert.equal(preview.trades[0].manualCandidates[0].id, "manual-29");
  assert.equal(preview.trades[0].manualCandidates[0].transaction.id, "manual-29");
  assert.equal(preview.trades[0].manualCandidates[0].identityVerified, false);
  assert.equal(preview.trades[0].manualCandidates[0].amountDifference, -2_470.5);
  assert.equal(preview.trades[0].manualCandidates[0].dateDifferenceDays, 0);
  assert.equal(preview.applicationSnapshots[0].securities[0].quantity, 11_650);
  assert.equal(preview.laterAuthoritativeStatement?.id, "snapshot-current");
  assert.equal(preview.laterAuthoritativeStatement?.date, "2026-09-15");
});

test("review reports July 27 versus July 28 and refuses fuzzy owner/book/ISIN matches", () => {
  const base = {
    note: {
      id: "note-28", noteNumber: "12553388", tradeDate: "2026-07-28", entryMode: "HISTORY_ONLY",
      holdingApplicationStatus: "NOT_APPLIED", portfolioId: "portfolio", entityId: "ashok", currency: "INR",
    },
    fills: [
      { id: "fill-2500", contractNoteImportId: "note-28", action: "BUY", name: "Antelopus", isin: "INE000A01001",
        quantity: 2_500, amount: 120_000, tradeDate: "2026-07-28", portfolioId: "portfolio", entityId: "ashok", currency: "INR" },
    ],
    snapshots: [],
  };
  const matched = buildDuplicateTradeReview({
    ...base,
    manualRows: [
      { id: "manual-2500", action: "BUY", name: "Antelopus", isin: null, ticker: null, exchange: null, series: null, quantity: 2_500,
        amount: 120_000, tradeDate: "2026-07-27", portfolioId: "portfolio", entityId: "ashok", currency: "INR", entryMode: "HISTORY_ONLY" },
    ],
  });
  assert.equal(matched.trades[0].manualCandidates[0].dateDifferenceDays, -1);
  assert.equal(matched.trades[0].manualCandidates[0].identityVerified, false);
  assert.equal(matched.trades[0].status, "IDENTITY_UNVERIFIED_CANDIDATE");

  const rejected = buildDuplicateTradeReview({
    ...base,
    manualRows: [
      { id: "wrong-owner", action: "BUY", name: "Antelopus", isin: "INE000A01001", quantity: 2_500,
        amount: 120_000, tradeDate: "2026-07-27", portfolioId: "portfolio", entityId: "other", currency: "INR", entryMode: "HISTORY_ONLY" },
      { id: "wrong-isin", action: "BUY", name: "Antelopus", isin: "INE000A01002", quantity: 2_500,
        amount: 120_000, tradeDate: "2026-07-27", portfolioId: "portfolio", entityId: "ashok", currency: "INR", entryMode: "HISTORY_ONLY" },
      { id: "wrong-book", action: "BUY", name: "Antelopus", isin: "INE000A01001", quantity: 2_500,
        amount: 120_000, tradeDate: "2026-07-27", portfolioId: "another-book", entityId: "ashok", currency: "INR", entryMode: "HISTORY_ONLY" },
    ],
  });
  assert.equal(rejected.trades[0].status, "NO_CANDIDATE");
});

test("null-identity manual rows with different names are shown and quantity collisions stay ambiguous", () => {
  const preview = buildDuplicateTradeReview({
    note: {
      id: "selan-note", noteNumber: "12626580", tradeDate: "2026-07-29", entryMode: "HISTORY_ONLY",
      holdingApplicationStatus: "APPLIED", portfolioId: "portfolio", entityId: "ashok", entityName: "Ashok", currency: "INR",
    },
    fills: [
      { id: "selan-fill", contractNoteImportId: "selan-note", action: "BUY", name: "SELAN EXPLORATION TE",
        isin: "INE818A01017", ticker: null, exchange: null, series: null, quantity: 3_050, amount: 1_002_470.5,
        tradeDate: "2026-07-29", portfolioId: "portfolio", entityId: "ashok", currency: "INR" },
    ],
    manualRows: [
      { id: "manual-jul29", action: "BUY", name: "Antelopus Selan", isin: null, ticker: null, exchange: null, series: null,
        quantity: 3_050, amount: 1_000_000, tradeDate: "2026-07-29", portfolioId: "portfolio",
        entityId: "ashok", currency: "INR", entryMode: "HISTORY_ONLY" },
      { id: "manual-jul31", action: "BUY", name: "Antelopus Selan", isin: null, ticker: null, exchange: null, series: null,
        quantity: 3_050, amount: 1_005_000, tradeDate: "2026-07-31", portfolioId: "portfolio",
        entityId: "ashok", currency: "INR", entryMode: "HISTORY_ONLY" },
    ],
    snapshots: [],
  });

  const trade = preview.trades[0];
  assert.equal(trade.name, "SELAN EXPLORATION TE");
  assert.equal(trade.isin, "INE818A01017");
  assert.equal(trade.status, "AMBIGUOUS");
  assert.deepEqual(trade.manualCandidates.map((row) => row.id), ["manual-jul29", "manual-jul31"]);
  assert.deepEqual(trade.manualCandidates.map((row) => row.name), ["Antelopus Selan", "Antelopus Selan"]);
  assert.ok(trade.manualCandidates.every((row) => row.identityVerified === false));
  assert.deepEqual(trade.manualCandidates.map((row) => row.dateDifferenceDays), [0, 2]);
  assert.deepEqual(trade.manualCandidates.map((row) => row.amountDifference), [-2_470.5, 2_529.5]);
  assert.equal(preview.applyAvailable, false);
});

test("only newer non-history statements are authoritative application blockers", () => {
  const snapshots = [
    { id: "older", asOfDate: "2026-07-20" },
    { id: "history", asOfDate: "2026-09-15", evidenceKind: "HISTORY_ONLY" },
    { id: "authoritative", asOfDate: "15-Sep-2026", evidenceKind: null },
    { id: "later-note", asOfDate: "2026-12-14", sourceName: "Reviewed contract note application — 27699285", evidenceKind: null },
  ];
  assert.equal(findNewerAuthoritativeStatement("2026-07-29", snapshots)?.id, "authoritative");
  assert.equal(findNewerAuthoritativeStatement("29-Jul-2026", snapshots)?.id, "authoritative");
  assert.equal(findNewerAuthoritativeStatement("2026-09-16", snapshots), null);
  assert.equal(findNewerAuthoritativeStatement("2026-12-11", snapshots), null);
});