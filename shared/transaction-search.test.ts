import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesTransactionSearch } from "./transaction-search";

const row = {
  name: "Example Medium Term Fund", entityName: "Test Owner",
  assetType: "debt_fund", action: "SELL", accountId: "123456",
  evidenceJson: { FOLIO_NUMBER: "123456/66", SCHEME_NAME: "Example Old Scheme Name" },
  amount: 10188297.34, currency: "INR", tradeDate: "2026-09-16",
  isin: "INF000000123", sourceReference: "REF-901", brokerOrderId: "ORDER-5",
  rawIdentifiers: { settlement: "SETTLE-9" }, notes: "Reviewed statement",
};
test("transaction search covers owners, canonical and source folios, references, amounts and dates", () => {
  for (const query of ["  example   REDEMPTION owner ", "123456", "123456/66", "old scheme",
    "INF000000123", "REF-901", "ORDER-5", "SETTLE-9", "1,01,88,297.34", "16/09/26",
    "16-09-2026", "16 Sep 2026", "2026-09-16", "reviewed statement", "  "]) {
    assert.equal(matchesTransactionSearch(row, query), true, query);
  }
  for (const query of ["another owner", "subscription", "17/09/26", "123456/67"]) {
    assert.equal(matchesTransactionSearch(row, query), false, query);
  }
});
test("search handles missing optional fields without inventing searchable undefined values", () => {
  assert.equal(matchesTransactionSearch({ name: "Cash entry" }, "cash"), true);
  assert.equal(matchesTransactionSearch({ name: "Cash entry" }, "undefined"), false);
});