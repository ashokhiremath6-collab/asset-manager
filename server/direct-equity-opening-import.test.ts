import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import {
  createOpeningReviewReceipt,
  parseDirectEquityOpeningWorkbook,
  validateOpeningStockRows,
  verifyOpeningReviewReceipt,
} from "./direct-equity-opening-import";

const owners = [{ id: "family-1", name: "Family Owner" }, { id: "family-2", name: "Other Owner" }];
const aliases = [{ entityId: "family-1", alias: "Family Alias" }];
const stock = ["Family Alias", "Example Ltd", "INE123A01016", 25, 1000, "01-Apr-2026"];

function workbook(rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Opening");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const headers = ["Owner", "Stock", "ISIN", "Shares", "Market Value", "As of Date"];

test("opening workbook retains exact owner and stock identity without inventing transactions or purchase cost", () => {
  const result = parseDirectEquityOpeningWorkbook(workbook([headers, stock]));
  const verified = validateOpeningStockRows(result, owners, aliases);
  assert.equal(verified.length, 1);
  assert.equal(verified[0].entityId, "family-1");
  assert.equal(verified[0].holding.quantity, 25);
  assert.equal(verified[0].holding.marketPrice, 40);
  assert.equal(verified[0].holding.currentValue, 1000);
  assert.equal(verified[0].holding.purchaseDate, null);
  assert.equal(verified[0].holding.purchaseValue, null);
  assert.equal(verified[0].holding.isin, "INE123A01016");
});

test("opening import rejects a conflicting date, unknown owner, fund ISIN and duplicated position", () => {
  assert.throws(() => parseDirectEquityOpeningWorkbook(workbook([headers, [...stock.slice(0, 5), "02-Apr-2026"]])), /must be 1 April/);
  const parsed = parseDirectEquityOpeningWorkbook(workbook([headers, stock]));
  assert.throws(() => validateOpeningStockRows([{ ...parsed[0], entityName: "Unrelated owner" }], owners, aliases), /not a unique workspace entity/);
  assert.throws(() => validateOpeningStockRows([{ ...parsed[0], isin: "INF123A01016" }], owners, aliases), /Indian equity ISIN/);
  assert.throws(() => validateOpeningStockRows([parsed[0], parsed[0]], owners, aliases), /duplicate owner/);
});

test("opening import fails closed on missing security or price and inconsistent position value", () => {
  assert.throws(() => parseDirectEquityOpeningWorkbook(workbook([
    ["Owner", "Stock", "Shares", "Market Value"], ["Family Owner", "Example Ltd", 25, 1000],
  ])), /ISIN or Ticker/);
  assert.throws(() => parseDirectEquityOpeningWorkbook(workbook([
    ["Owner", "Stock", "ISIN", "Shares", "Market Price", "Market Value", "As of Date"],
    ["Family Owner", "Example Ltd", "INE123A01016", 25, 40, 2000, "2026-04-01"],
  ])), /does not agree/);
  assert.throws(() => parseDirectEquityOpeningWorkbook(workbook([
    ["Owner", "Stock", "ISIN", "Shares", "Market Value"],
    stock.slice(0, 5),
  ])), /As of Date/);
  assert.throws(() => parseDirectEquityOpeningWorkbook(workbook([headers, [...stock.slice(0, 5), ""]])), /As of Date/);
});

test("different accounts may hold the same security separately", () => {
  const result = parseDirectEquityOpeningWorkbook(workbook([
    ["Owner", "Stock", "Ticker", "Shares", "Price", "Account", "As of Date"],
    ["Family Owner", "Example Ltd", "EXAMPLE", 25, 40, "DP-1", "2026-04-01"],
    ["Family Owner", "Example Ltd", "EXAMPLE", 10, 40, "DP-2", "2026-04-01"],
  ]));
  assert.equal(validateOpeningStockRows(result, owners, aliases).length, 2);
});

test("confirmation receipt is bound to the reviewed positions, workspace, and portfolio", () => {
  const rows = validateOpeningStockRows(parseDirectEquityOpeningWorkbook(workbook([headers, stock])), owners, aliases)
    .map(row => row.holding);
  const receipt = createOpeningReviewReceipt(rows, "workspace-a", "direct-stocks", "test-secret");
  assert.doesNotThrow(() => verifyOpeningReviewReceipt(receipt, rows, "workspace-a", "direct-stocks", "test-secret"));
  assert.throws(() => verifyOpeningReviewReceipt(receipt, [{ ...rows[0], currentValue: 1200 }], "workspace-a", "direct-stocks", "test-secret"), /expired or changed/);
  assert.throws(() => verifyOpeningReviewReceipt(receipt, rows, "workspace-b", "direct-stocks", "test-secret"), /expired or changed/);
  assert.throws(() => verifyOpeningReviewReceipt(receipt, rows, "workspace-a", "other-portfolio", "test-secret"), /expired or changed/);
});