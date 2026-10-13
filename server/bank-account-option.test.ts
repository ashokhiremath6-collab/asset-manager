import { test } from "node:test";
import assert from "node:assert/strict";
import { bankAccountOptionLabel, maskBankAccountNumber } from "../shared/bank-account-option";

test("account options reveal only the last four characters of a full account number", () => {
  assert.equal(maskBankAccountNumber(" 1234 5678 9012 "), "••••9012");
  assert.equal(maskBankAccountNumber("XXXX9012"), "••••9012");
  assert.equal(maskBankAccountNumber("1234"), "••••");
});

test("missing account numbers are explicit", () => {
  assert.equal(maskBankAccountNumber(null), null);
  assert.equal(maskBankAccountNumber(" "), null);
  assert.equal(bankAccountOptionLabel({ id: "bank", name: "Kotak", entityName: "Test owner" }),
    "Kotak — Account number not recorded — Test owner");
});

test("same-bank options distinguish account numbers and owners without changing their IDs", () => {
  const account = { id: "account-a", name: "Kotak", accountNumberMasked: "••••1234", entityName: "Test owner A" };
  assert.equal(bankAccountOptionLabel(account), "Kotak — ••••1234 — Test owner A");
  assert.notEqual(bankAccountOptionLabel(account),
    bankAccountOptionLabel({ ...account, id: "account-b", accountNumberMasked: "••••5678" }));
  assert.notEqual(bankAccountOptionLabel(account),
    bankAccountOptionLabel({ ...account, entityName: "Test owner B" }));
  assert.equal(account.id, "account-a");
});

test("missing owners are not guessed", () => {
  assert.equal(bankAccountOptionLabel({ id: "bank", name: "Kotak", accountNumberMasked: "••••1234" }),
    "Kotak — ••••1234 — Owner not recorded");
});
