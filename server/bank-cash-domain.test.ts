import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bankParseSessionBelongsTo,
  bankBalancesOnOrBefore,
  bankBoundaryEvidence,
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
});

test("bank account matching refuses ambiguous or conflicting identifiers", () => {
  const duplicateCrn = [...accounts, { id: "account-c", accountNumber: "55443322", crn: "CRN-A", bankName: "Gamma Bank" }];
  assert.equal(findExactBankAccountCandidate(duplicateCrn, null, "CRN-A"), null);
  assert.equal(findExactBankAccountCandidate(accounts, "00112233", "CRN-B"), null);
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

test("bank opening coverage ignores balances after the requested boundary", () => {
  const balances = bankBalancesOnOrBefore([
    { id: "opening", accountId: "account-a", balanceDate: "2026-08-28", createdAt: "2026-08-28T10:00:00Z" },
    { id: "future", accountId: "account-a", balanceDate: "2026-08-29", createdAt: "2026-08-29T10:00:00Z" },
    { id: "old", accountId: "account-b", balanceDate: "2026-08-20", createdAt: "2026-08-20T10:00:00Z" },
  ], "2026-08-28");
  assert.equal((balances.get("account-a") as any).id, "opening");
  assert.equal((balances.get("account-b") as any).id, "old");
});

test("bank boundary evidence uses the latest explicit date and a seven-day freshness window", () => {
  const balances = [
    { id: "old-inserted-late", accountId: "account-a", balanceDate: "2026-08-10", createdAt: "2026-09-01T12:00:00Z" },
    { id: "latest-explicit", accountId: "account-a", balanceDate: "2026-08-24", createdAt: "2026-08-24T12:00:00Z" },
    { id: "after-boundary", accountId: "account-a", balanceDate: "2026-09-01", createdAt: "2026-09-01T12:00:00Z" },
  ];
  const fresh = bankBoundaryEvidence(balances, "account-a", "2026-08-31");
  assert.equal((fresh.balance as any).id, "latest-explicit");
  assert.equal(fresh.ageDays, 7);
  assert.equal(fresh.status, "fresh");
  assert.equal(bankBoundaryEvidence(balances, "account-a", "2026-09-01").status, "fresh");
  assert.equal(bankBoundaryEvidence(balances, "account-a", "2026-09-08").status, "fresh");
});

test("bank boundary evidence clearly distinguishes stale and missing evidence", () => {
  const balances = [
    { accountId: "account-a", balanceDate: "2026-08-23", createdAt: "2026-08-31T23:59:59Z" },
  ];
  const stale = bankBoundaryEvidence(balances, "account-a", "2026-08-31");
  assert.equal(stale.status, "stale");
  assert.equal(stale.ageDays, 8);
  assert.equal(bankBoundaryEvidence(balances, "account-b", "2026-08-31").status, "missing");
  assert.throws(() => bankBoundaryEvidence(balances, "account-a", "not-a-date"), /valid boundary/);
});

test("parse sessions are bound to both tenant and user and expire", () => {
  const session = { tenantId: "tenant-a", userId: "user-a", expiresAt: 2_000 };
  assert.equal(bankParseSessionBelongsTo(session, "tenant-a", "user-a", 1_999), true);
  assert.equal(bankParseSessionBelongsTo(session, "tenant-b", "user-a", 1_999), false);
  assert.equal(bankParseSessionBelongsTo(session, "tenant-a", "user-b", 1_999), false);
  assert.equal(bankParseSessionBelongsTo(session, "tenant-a", "user-a", 2_000), false);
});