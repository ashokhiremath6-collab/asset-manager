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
test("another statement for the same reporting date extends the confirmed position", () => {
  assert.equal(run([old], incoming, "owner", "2026-06-30").predecessorId, "old");
});
test("three repeated reporting-date statements follow the head and nearest confirmed ancestor", () => {
  const first = { ...old, snapshotAsOfDate: "2026-08-31" };
  const second = { ...first, holding: { ...first.holding, id: "second", purchaseDate: "2021-06-16",
    rawRowJson: { ...first.holding.rawRowJson, supersedesHoldingId: "old" } },
    metadata: { ...first.metadata, advisorId: "corrected-advisor", investmentType: "ETF" } };
  const third = { ...second, holding: { ...second.holding, id: "third", purchaseDate: null,
    rawRowJson: { ...second.holding.rawRowJson, supersedesHoldingId: "second" } }, metadata: null };
  const before = JSON.stringify([first, second, third]);
  for (const rows of [[first, second, third], [third, first, second]]) {
    const result = run(rows);
    assert.equal(result.predecessorId, "third");
    assert.equal(result.purchaseDate, "2021-06-16");
    assert.equal(result.metadata?.advisorId, "corrected-advisor");
    assert.equal(result.metadata?.investmentType, "ETF");
  }
  assert.equal(JSON.stringify([first, second, third]), before);
});
test("independent same-date positions and cyclic links are not guessed", () => {
  const duplicate = { ...old, holding: { ...old.holding, id: "duplicate" } };
  assert.equal(run([old, duplicate], incoming, "owner", "2026-06-30").status, "ambiguous");
  const first = { ...old, holding: { ...old.holding,
    rawRowJson: { ...old.holding.rawRowJson, supersedesHoldingId: "duplicate" } } };
  const second = { ...duplicate, holding: { ...duplicate.holding,
    rawRowJson: { ...duplicate.holding.rawRowJson, supersedesHoldingId: "old" } } };
  assert.equal(run([first, second]).status, "ambiguous");
});
test("later uploads keep corrected ownership and metadata without using another account or currency", () => {
  const latest = { ...old, snapshotAsOfDate: "2026-08-31",
    holding: { ...old.holding, id: "august", rawRowJson: { ...old.holding.rawRowJson, supersedesHoldingId: "old" } } };
  const other = { ...latest, holding: { ...latest.holding, id: "other-account", accountId: "S-999" },
    metadata: { ...latest.metadata, advisorId: "wrong-advisor" } };
  const result = run([old, latest, other]);
  assert.equal(result.predecessorId, "august");
  assert.equal(result.metadata?.advisorId, "advisor");
  assert.equal(result.purchaseDate, old.holding.purchaseDate);
});
