import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contractNoteImportRequestSchema, contractNoteReconciliationRequestSchema,
  contractNoteRequestError, MAX_CONTRACT_NOTE_REVIEW_ROWS, CONTRACT_NOTE_ROW_LIMIT_MESSAGE,
} from "../shared/contract-note-review-request";

const session = { parseSessionId: "00000000-0000-4000-8000-000000000001", bucket: "IIFL" };
const ids = (count: number) => Array.from({ length: count }, (_, index) => index.toString(16).padStart(64, "0"));

test("all 1,435 fills, review acknowledgements and holding links pass request validation intact", () => {
  const selectedRowIds = ids(1435);
  const payload = { ...session, selectedRowIds, reviewedRowIds: selectedRowIds,
    holdingLinks: selectedRowIds.map(rowId => ({ rowId, holdingId: session.parseSessionId })) };
  assert.deepEqual(contractNoteImportRequestSchema.parse(payload), payload);
  assert.deepEqual(contractNoteReconciliationRequestSchema.parse({ ...session, selectedRowIds }).selectedRowIds, selectedRowIds);
});

test("review capacity is consistent and bounded with an actionable over-limit error", () => {
  const selectedRowIds = ids(MAX_CONTRACT_NOTE_REVIEW_ROWS);
  assert.equal(contractNoteImportRequestSchema.safeParse({ ...session, selectedRowIds }).success, true);
  assert.equal(contractNoteReconciliationRequestSchema.safeParse({ ...session, selectedRowIds }).success, true);
  const tooMany = ids(MAX_CONTRACT_NOTE_REVIEW_ROWS + 1);
  for (const schema of [contractNoteImportRequestSchema, contractNoteReconciliationRequestSchema]) {
    const result = schema.safeParse({ ...session, selectedRowIds: tooMany });
    assert.equal(result.success, false);
    if (!result.success) assert.equal(contractNoteRequestError(result.error, "Invalid"), CONTRACT_NOTE_ROW_LIMIT_MESSAGE);
  }
  assert.equal(contractNoteImportRequestSchema.safeParse({ ...session, selectedRowIds, reviewedRowIds: tooMany }).success, false);
  assert.equal(contractNoteImportRequestSchema.safeParse({ ...session, selectedRowIds,
    holdingLinks: tooMany.map(rowId => ({ rowId, holdingId: session.parseSessionId })) }).success, false);
});

test("empty selections, malformed IDs and client-supplied trade authority remain rejected or stripped", () => {
  for (const payload of [
    { ...session, selectedRowIds: [] },
    { ...session, selectedRowIds: ["not-a-row-id"] },
    { ...session, parseSessionId: "invalid", selectedRowIds: ids(1) },
    { ...session, selectedRowIds: ids(1), reviewedRowIds: ["invalid"] },
    { ...session, selectedRowIds: ids(1), holdingLinks: [{ rowId: ids(1)[0], holdingId: "invalid" }] },
  ]) assert.equal(contractNoteImportRequestSchema.safeParse(payload).success, false);
  const parsed = contractNoteImportRequestSchema.parse({ ...session, selectedRowIds: ids(1),
    trades: [{ quantity: 999 }], entryMode: "APPLY_HOLDINGS" });
  assert.equal("trades" in parsed, false);
  assert.equal("entryMode" in parsed, false);
  assert.deepEqual(parsed.reviewedRowIds, []);
  assert.deepEqual(parsed.holdingLinks, []);
  assert.equal(contractNoteReconciliationRequestSchema.safeParse(session).success, true);
});