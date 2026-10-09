import test from "node:test";
import assert from "node:assert/strict";
import { selectLrsImportPredecessor } from "./lrs-import-continuity";

const old = {
  holding: { id: "old", entityId: "owner", accountId: "S-123", currency: "INR",
    purchaseDate: "2020-08-10", rawRowJson: { securityCode: "ABC UW", investmentCurrency: "USD" } },
  portfolio: { entityId: "owner", currency: "INR" }, snapshotAsOfDate: "2026-06-30",
  metadata: { advisorId: "advisor", investmentType: "ORDINARY SHARES", couponRate: 0, isManualEntry: true },
};
const incoming = { accountId: "S-123", currency: "INR",
  rawRowJson: { securityCode: "ABC UW", nativeCurrency: "USD" } };
const run = (rows: any[] = [old], holding: any = incoming, owner = "owner", date = "2026-09-30") =>
  selectLrsImportPredecessor(rows, holding, owner, date);

test("carries confirmed dates and assignments, including manual history, without changing the baseline", () => {
  const before = JSON.stringify(old);
  const result = run();
  assert.equal(result.status, "linked");
  assert.equal(result.predecessorId, "old");
  assert.equal(result.purchaseDate, "2020-08-10");
  assert.deepEqual(result.metadata, { advisorId: "advisor", investmentType: "ORDINARY SHARES", couponRate: 0 });
  assert.equal(JSON.stringify(old), before);
});
test("links the immediate predecessor and fills its missing fields from older confirmed evidence", () => {
  const newer = { ...old, holding: { ...old.holding, id: "newer", purchaseDate: null },
    snapshotAsOfDate: "2026-08-31", metadata: null };
  const result = run([old, newer]);
  assert.equal(result.predecessorId, "newer");
  assert.equal(result.purchaseDate, "2020-08-10");
  assert.equal(result.metadata?.advisorId, "advisor");
});
test("a newer corrected date takes precedence over an older date", () => {
  const corrected = { ...old, holding: { ...old.holding, id: "corrected", purchaseDate: "2021-06-16" },
    snapshotAsOfDate: "2026-08-31" };
  assert.equal(run([old, corrected]).purchaseDate, "2021-06-16");
});
test("owner, account, native currency and security boundaries are exact", () => {
  assert.equal(run([old], incoming, "other").status, "unlinked");
  for (const patch of [{ accountId: "other" }, { rawRowJson: { securityCode: "XYZ UW", nativeCurrency: "USD" } },
    { rawRowJson: { securityCode: "ABC UW", nativeCurrency: "SGD" } }])
    assert.equal(run([old], { ...incoming, ...patch }).status, "unlinked");
});
test("duplicate predecessors, removed entries and backdated uploads cannot replace confirmed history", () => {
  assert.equal(run([old, { ...old, holding: { ...old.holding, id: "duplicate" } }]).status, "ambiguous");
  assert.equal(run([{ ...old, metadata: { deletedAt: new Date() } }]).status, "unlinked");
  assert.equal(run([old], incoming, "owner", "2026-05-31").status, "unlinked");
});
