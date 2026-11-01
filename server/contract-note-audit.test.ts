import test from "node:test";
import assert from "node:assert/strict";
import { contractNoteAuditEvent, type ContractNoteAuditEvidence } from "./contract-note-audit";

const note: ContractNoteAuditEvidence = {
  id: "note", noteNumber: "22776721", tradeDate: "2026-10-30",
  createdAt: new Date("2026-10-31T04:21:59.397Z"), broker: "Broker",
  entityName: "Investor", tradesCount: 207, entryMode: "HISTORY_ONLY", reversalOfImportId: null,
};
test("old imports appear from saved evidence without inventing their uploader or using trade date as timestamp", () => {
  const event = contractNoteAuditEvent(note, "import", null);
  assert.equal(event.actor, "Uploader not recorded");
  assert.equal(event.createdAt.toISOString(), "2026-10-31T04:21:59.397Z");
  assert.match(event.description, /Trade date 2026-10-30/);
  assert.match(event.description, /207 trade rows/);
  assert.match(event.description, /Imported/);
});
test("holding application has its own known actor and timestamp, not an inferred upload actor", () => {
  const appliedAt = new Date("2026-10-31T04:23:29.097Z");
  const event = contractNoteAuditEvent(note, "application", "Staff", appliedAt);
  assert.equal(event.actor, "Staff");
  assert.equal(event.createdAt, appliedAt);
  assert.match(event.description, /Applied to holdings/);
  assert.notEqual(event.id, contractNoteAuditEvent(note, "import", null).id);
  assert.throws(() => contractNoteAuditEvent(note, "application", "Staff"), /recorded timestamp/);
});
test("persisted reversal evidence is labelled without modifying the original", () => {
  assert.match(contractNoteAuditEvent({ ...note, reversalOfImportId: "prior" }, "import", "Owner").description,
    /Recorded reversal/);
  assert.equal(note.reversalOfImportId, null);
});
