import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeBankStatementExtraction } from "./bank-statement-parser";

test("bank statement extraction preserves signed balance and rejects non-ISO dates", () => {
  const result = normalizeBankStatementExtraction({
    bankName: "Example Bank",
    accountNumber: "12345678",
    currency: "inr",
    balanceDate: "2026-03-31",
    latestBalance: "-12,345.67",
    documentType: "account_statement",
  });
  assert.equal(result.extracted.currency, "INR");
  assert.equal(result.extracted.latestBalance, -12345.67);
  assert.equal(result.extracted.balanceDate, "2026-03-31");

  const invalid = normalizeBankStatementExtraction({ balanceDate: "31/03/2026", latestBalance: "not money" });
  assert.equal(invalid.extracted.balanceDate, null);
  assert.equal(invalid.extracted.latestBalance, null);
  assert.ok(invalid.warnings.some((warning) => warning.includes("Closing balance")));

  const impossible = normalizeBankStatementExtraction({ balanceDate: "2026-02-30", latestBalance: 100 });
  assert.equal(impossible.extracted.balanceDate, null);
});

test("bank statement extraction normalizes printed currency names to ISO codes", () => {
  assert.equal(
    normalizeBankStatementExtraction({ currency: "INDIAN RUPEE" }).extracted.currency,
    "INR",
  );
  assert.equal(
    normalizeBankStatementExtraction({ currency: "Singapore Dollars" }).extracted.currency,
    "SGD",
  );
});