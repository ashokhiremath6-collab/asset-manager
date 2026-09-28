import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { issueAprilOpeningReceipt, parseAprilOpeningWorkbook, verifyAprilOpeningReceipt } from "./april-opening-basis";

const approved = readFileSync("exports/April_2026_Opening_Balance.xlsx");

test("approved workbook keeps source date, effective estimate, and non-additive LRS detail separate", () => {
  const basis = parseAprilOpeningWorkbook(approved);
  assert.equal(basis.effectiveDate, "2026-04-01");
  assert.equal(basis.sourceDate, "2026-04-06");
  assert.equal(basis.estimated, true);
  assert.equal(Math.round(basis.classes.reduce((sum, row) => sum + row.amount, 0) * 100), Math.round(basis.total * 100));
  assert.equal(Math.round(basis.lrsDetail.reduce((sum, row) => sum + row.amount, 0) * 100),
    Math.round(basis.classes.find(row => row.name === "LRS")!.amount * 100));
});

test("rejects a changed source date, unreconciled class, or duplicate LRS addition", () => {
  for (const [sheet, cell, value] of [
    ["Opening basis", "B3", "01-Apr-2026"],
    ["Opening basis", "B9", 1],
    ["LRS detail (not additive)", "B5", 1],
  ] as const) {
    const workbook = XLSX.read(approved, { type: "buffer" });
    workbook.Sheets[sheet][cell].v = value;
    assert.throws(() => parseAprilOpeningWorkbook(Buffer.from(XLSX.write(workbook, { bookType: "xlsx", type: "buffer" }))));
  }
});

test("receipt is bound to reviewer and workspace and cannot be modified", () => {
  const receipt = issueAprilOpeningReceipt(parseAprilOpeningWorkbook(approved), "tenant-a", "reviewer-a", "test-secret");
  assert.equal(verifyAprilOpeningReceipt(receipt, "tenant-a", "reviewer-a", "test-secret").estimated, true);
  assert.throws(() => verifyAprilOpeningReceipt(receipt, "tenant-b", "reviewer-a", "test-secret"));
  assert.throws(() => verifyAprilOpeningReceipt(receipt, "tenant-a", "reviewer-b", "test-secret"));
  assert.throws(() => verifyAprilOpeningReceipt(receipt.slice(0, -1) + (receipt.endsWith("A") ? "B" : "A"), "tenant-a", "reviewer-a", "test-secret"));
});