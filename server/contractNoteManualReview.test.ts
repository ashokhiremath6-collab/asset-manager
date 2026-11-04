import { test } from "node:test";
import assert from "node:assert/strict";
import { buildManualNoteReview, manualNoteReviewSchema, manualNotePreview, readManualNoteSource } from "./contract-note-manual-review";
import { contractNoteImportRequestSchema } from "../shared/contract-note-review-request";

const input = {
  noteNumber: "SYNTHETIC-1", tradeDate: "2025-01-02", broker: "Test Broker", clientName: "Test Investor", accepted: true,
  trades: [{ name: "Example Ltd", isin: "INE000A01010", exchange: "NSE", action: "BUY", quantity: 10, price: 100, netAmount: 1002, tradeId: "123" }],
};
const file = { buffer: Buffer.from("synthetic original source"), originalname: "source.pdf", mimetype: "application/pdf" };

test("manual recovery retains the exact original, but never claims automatic verification", () => {
  const result = buildManualNoteReview(input, file);
  assert.equal(result.documentType, "USER_ENTERED");
  assert.equal(result.summaryReconciliationComplete, null);
  assert.equal(result.trades[0].needsReview, true);
  assert.equal(result.trades[0].summaryVerified, false);
  assert.equal(result.trades[0].netAmount, 1002);
  assert.equal(result.sourceMetadata.extractionComplete, false);
  assert.deepEqual(readManualNoteSource(result.sourceMetadata)?.buffer, file.buffer);
  assert.equal(readManualNoteSource(result.sourceMetadata)?.fileName, "source.pdf");
  assert.equal(manualNotePreview(result).sourceMetadata.originalDocument, undefined);
  assert.equal(manualNotePreview(result).sourceMetadata.sourceDocumentRetained, true);
});

test("manual recovery uses the existing source-bound import request and preserves every fill", () => {
  const data = { ...input, trades: Array.from({ length: 318 }, (_, i) => ({ ...input.trades[0], tradeId: String(i) })) };
  const result = buildManualNoteReview(data, file);
  assert.equal(result.trades.length, 318);
  const rowIds = result.trades.map(row => row.rowId);
  assert.equal(new Set(rowIds).size, 318);
  assert.equal(contractNoteImportRequestSchema.safeParse({
    parseSessionId: "00000000-0000-4000-8000-000000000001", bucket: "IIFL",
    selectedRowIds: rowIds, reviewedRowIds: rowIds,
  }).success, true);
  assert.notEqual(buildManualNoteReview({ ...input, trades: [{ ...input.trades[0], quantity: 11 }] }, file).trades[0].rowId,
    buildManualNoteReview(input, file).trades[0].rowId);
});

test("manual recovery rejects missing acceptance, invalid dates, missing identity, non-positive economics and duplicate fills", () => {
  for (const data of [
    { ...input, accepted: false }, { ...input, tradeDate: "2025-02-30" },
    { ...input, tradeDate: "9999-01-01" }, { ...input, clientName: "" },
    ...[{ isin: "" }, { quantity: -1 }, { price: 0 }, { netAmount: Infinity }, { tradeId: "" }, { action: "SWITCH" }]
      .map(change => ({ ...input, trades: [{ ...input.trades[0], ...change }] })),
    { ...input, trades: [input.trades[0], input.trades[0]] },
  ]) assert.equal(manualNoteReviewSchema.safeParse(data).success, false);
  assert.equal(readManualNoteSource(null), null);
  const result = buildManualNoteReview(input, file);
  (result.sourceMetadata.originalDocument as any).sha256 = "tampered";
  assert.throws(() => readManualNoteSource(result.sourceMetadata), /integrity/);
});
