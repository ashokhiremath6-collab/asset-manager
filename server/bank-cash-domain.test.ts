import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bankLabelHasSupportingIdentity, reviewedBankLabelMatches } from "@shared/bank-statement-review";
import {
  bankParseSessionBelongsTo,
  convertBankCashRowsToInr,
  findExactBankAccountCandidate,
  latestBankBalancesByAccount,
} from "./bank-cash-domain";

const accounts = [
  { id: "account-a", accountNumber: "00112233", crn: "CRN-A", bankName: "Alpha Bank" },
  { id: "account-b", accountNumber: "99887766", crn: "CRN-B", bankName: "Beta Bank" },
];

test("bank account matching uses exact account number or CRN only", () => {
  assert.equal(findExactBankAccountCandidate(accounts, "00112233", null)?.id, "account-a");
  assert.equal(findExactBankAccountCandidate(accounts, null, "CRN-B")?.id, "account-b");
  assert.equal(findExactBankAccountCandidate(accounts, "001122", null), null);
  assert.equal(findExactBankAccountCandidate(accounts, "Alpha Bank", null), null);
  assert.equal(findExactBankAccountCandidate([{ id: "masked", accountNumber: "XXXX2233", crn: null }], "XXXX2233", null), null);
});

test("bank account matching refuses ambiguous or conflicting identifiers", () => {
  const duplicateCrn = [...accounts, { id: "account-c", accountNumber: "55443322", crn: "CRN-A", bankName: "Gamma Bank" }];
  assert.equal(findExactBankAccountCandidate(duplicateCrn, null, "CRN-A"), null);
  assert.equal(findExactBankAccountCandidate(accounts, "00112233", "CRN-B"), null);
});

test("Kotak account-type suffixes do not create a false bank mismatch", () => {
  const statementBank = "Kotak Mahindra Bank Ltd.";
  assert.equal(reviewedBankLabelMatches(statementBank, "Kotak Bank Ltd.-Savings"), true);
  assert.equal(reviewedBankLabelMatches(statementBank, "Kotak Mahindra Bank Limited - Current Account"), true);
  assert.equal(reviewedBankLabelMatches(statementBank, "ICICI Bank Ltd-Savings"), false);
  assert.equal(reviewedBankLabelMatches(statementBank, "Kotak Securities"), false);
});

test("changed bank headings need full account, owner and currency corroboration before user confirmation", () => {
  const identity = { reviewedAccountNumber: "1234-5678", savedAccountNumber: "12345678",
    reviewedBankName: "Example Bank New Division", savedBankName: "Example Bank Ltd",
    reviewedOwnerId: "owner", savedOwnerId: "owner", reviewedCurrency: "inr", savedCurrency: "INR" };
  assert.equal(bankLabelHasSupportingIdentity(identity), true);
  for (const change of [
    { reviewedAccountNumber: "XXXX5678" }, { reviewedAccountNumber: "" },
    { reviewedAccountNumber: "87654321" }, { reviewedOwnerId: "other" },
    { reviewedOwnerId: "" }, { reviewedCurrency: "USD" }, { reviewedCurrency: "" },
    { reviewedBankName: "Completely Different Bank" },
  ]) assert.equal(bankLabelHasSupportingIdentity({ ...identity, ...change }), false);
});

test("latest bank balance is selected by balance date then insertion time", () => {
  const latest = latestBankBalancesByAccount([
    { id: "old", accountId: "account-a", balanceDate: "2026-07-31", createdAt: "2026-08-01T00:00:00Z" },
    { id: "newer-date", accountId: "account-a", balanceDate: "2026-08-20", createdAt: "2026-08-20T09:00:00Z" },
    { id: "manual-correction", accountId: "account-a", balanceDate: "2026-08-20", createdAt: "2026-08-20T10:00:00Z" },
    { id: "other", accountId: "account-b", balanceDate: "2026-08-01", createdAt: "2026-08-02T00:00:00Z" },
  ]);
  assert.equal((latest.get("account-a") as any).id, "manual-correction");
  assert.equal((latest.get("account-b") as any).id, "other");
});

test("parse sessions are bound to both tenant and user and expire", () => {
  const session = { tenantId: "tenant-a", userId: "user-a", expiresAt: 2_000 };
  assert.equal(bankParseSessionBelongsTo(session, "tenant-a", "user-a", 1_999), true);
  assert.equal(bankParseSessionBelongsTo(session, "tenant-b", "user-a", 1_999), false);
  assert.equal(bankParseSessionBelongsTo(session, "tenant-a", "user-b", 1_999), false);
  assert.equal(bankParseSessionBelongsTo(session, "tenant-a", "user-a", 2_000), false);
});

test("family summary converts supported bank balances to INR and excludes unknown rates", () => {
  const result = convertBankCashRowsToInr([
    { id: "inr", currency: "INR", latestBalance: "100.25" },
    { id: "usd", currency: "usd", latestBalance: 2 },
    { id: "unknown", currency: "JPY", latestBalance: 1_000 },
  ], new Map([["USD", 84]]));
  assert.deepEqual(result.rows.map((row: any) => [row.id, row.currentValue]), [
    ["inr", 100.25],
    ["usd", 168],
  ]);
  assert.deepEqual(result.excludedCurrencies, ["JPY"]);
});

test("dashboard and family summary both use the canonical bank account projection", () => {
  const routes = readFileSync("server/routes.ts", "utf8");
  const dashboardStart = routes.indexOf('app.get("/api/dashboard"');
  const familySummaryStart = routes.indexOf("// ─── Family Groups Summary");
  const dashboard = routes.slice(dashboardStart, familySummaryStart);
  assert.match(dashboard, /bankAccountSummaries\(tenantId, true, tx\)/);
  assert.match(dashboard, /convertBankCashRowsToInr\(bankCashRows, dashboardBankCashRates\)/);
  assert.doesNotMatch(dashboard, /getEquityLineHoldings\("CASH"/);
  assert.doesNotMatch(dashboard, /family: "equity_line" as const, rows: rawCashHoldings/);
});