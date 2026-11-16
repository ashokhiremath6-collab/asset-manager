import test from "node:test";
import assert from "node:assert/strict";
import { projectBrokerCash } from "./broker-cash";
import { buildCanonicalRowSlices, canonicalClassTotals } from "./current-value-aggregation";
import { brokerOpeningSchema, brokerTransferSchema, moneyPaise, paiseMoney } from "@shared/broker-cash";

const account: any = { id: "account", entityId: "owner", tradingCode: "TEST1", openingDate: "2026-11-16",
  openingBalance: "100000.00", includeManualTrades: true };
const trade = (values: any): any => ({ id: "sale", entityId: "owner", action: "SELL", name: "Synthetic stock",
  amount: 12500.55, tradeDate: "2026-11-17", currency: "INR", assetType: "equity", portfolioType: "DIRECT_EQUITY",
  entryMode: "APPLIED", ...values });
const note: any = { id: "note", broker: "Kotak Securities Ltd", entryMode: "HISTORY_ONLY",
  holdingApplicationStatus: "APPLIED", sourceMetadata: {} };
const projected = (trades: any[], notes: any[] = [], transfers: any[] = []) =>
  projectBrokerCash(account, trades, notes, transfers, "2026-11-20");

test("broker cash starts at opening; later purchases and sales change cash, not old/future/foreign trades", () => {
  const result = projected([
    trade({ id: "sale" }), trade({ id: "buy", action: "BUY", amount: 2500.10 }),
    trade({ id: "opening-day", tradeDate: "2026-11-16" }),
    trade({ id: "past", tradeDate: "2026-11-01" }),
    trade({ id: "future", tradeDate: "2026-12-01" }),
    trade({ id: "other", entityId: "other-owner" }),
    trade({ id: "usd", currency: "USD" }),
    trade({ id: "foreign-broker", accountId: "OTHER" }),
    trade({ id: "history-only", entryMode: "HISTORY_ONLY" }),
    trade({ id: "fund", portfolioType: "MUTUAL_FUND", assetType: "mutual_fund" }),
  ]);
  assert.equal(result.balance, "110000.45");
  assert.equal(result.movements.length, 2);
  assert.deepEqual(result.issues, []);
  assert.equal(projectBrokerCash({ ...account, openingBalance: "-76.70" }, [], [], [], "2026-11-20").balance, "-76.70");
});

test("Kotak notes, reversals, linked manual history and corrections contribute once", () => {
  const rows = [
    trade({ id: "source", contractNoteImportId: "note", entryMode: "HISTORY_ONLY" }),
    trade({ id: "original", amount: 500 }),
    trade({ id: "inverse", action: "BUY", amount: -500, reversalOfTransactionId: "original" }),
    trade({ id: "replacement", amount: 400, correctionOfTransactionId: "original" }),
    trade({ id: "manual", amount: 100, entryMode: "HISTORY_ONLY" }),
    trade({ id: "linked", contractNoteImportId: "note", reconciliationStatus: "MATCHED_EXISTING",
      reconciliationJson: { matchedTransactionIds: ["manual"] } }),
    trade({ id: "linked-twice", contractNoteImportId: "note", reconciliationStatus: "MATCHED_EXISTING",
      reconciliationJson: { matchedTransactionIds: ["manual"] } }),
    trade({ id: "other-note", contractNoteImportId: "another-note" }),
  ];
  const result = projected(rows, [note, { ...note, id: "another-note", broker: "Different broker" }]);
  assert.equal(result.balance, "113000.55");
  assert.equal(result.movements.length, 3);
  assert.equal(projected(rows, [{ ...note, holdingApplicationStatus: "NOT_APPLIED" }]).balance, "100400.00");
  const snapshot = JSON.stringify(rows);
  projected(rows, [note]); assert.equal(JSON.stringify(rows), snapshot);
});

test("broker cash keeps unknown settlements visible and rejects conflicting trading codes", () => {
  const result = projected([trade({ amount: null }), trade({ id: "conflict", contractNoteImportId: "note" })],
    [{ ...note, sourceMetadata: { clientCode: "OTHER" } }]);
  assert.equal(result.balance, "100000.00");
  assert.equal(result.issues.length, 2);
});

test("broker cash transfers conserve wealth, preserve paise and reverse once without affecting stock values", () => {
  const transfers: any[] = [{ id: "transfer", accountId: "account", date: "2026-11-18",
    amount: "9000.55", direction: "TO_BANK", reference: "TEST", createdBy: "staff" }];
  const result = projected([trade({})], [], transfers);
  assert.equal(result.balance, "103500.00");
  assert.equal(moneyPaise(result.balance) + moneyPaise("59000.55"), moneyPaise("162500.55"));
  const reversed = projected([trade({})], [], [...transfers, { ...transfers[0],
    id: "reverse", direction: "FROM_BANK", reversalOf: "transfer" }]);
  assert.equal(reversed.balance, "112500.55");
  assert.equal(paiseMoney(moneyPaise("-763.86") - moneyPaise("76.70")), "-840.56");
  const totals = canonicalClassTotals(buildCanonicalRowSlices({
    brokerCash: [{ id: "broker", entityId: "owner", currentValue: Number(result.balance), currency: "INR" }],
    bankCash: [{ id: "bank", entityId: "owner", currentValue: 59000.55, currency: "INR" }],
  }, new Map([["INR", 1]])).slices);
  assert.deepEqual(totals, { "Kotak Securities": 103500, "Bank Cash": 59000.55 });
});

test("opening and transfer inputs reject malformed amounts, dates and caller tenant IDs", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  assert.equal(brokerOpeningSchema.safeParse({ accounts: [{
    entityId: id, tradingCode: "TEST1", openingDate: "2026-11-16", openingBalance: "-763.86",
  }] }).success, true);
  assert.equal(brokerOpeningSchema.safeParse({ accounts: [{
    entityId: id, tradingCode: "TEST1", openingDate: "2026-02-30", openingBalance: "1.00",
  }] }).success, false);
  const transfer = { requestId: id, accountId: id, bankAccountId: id, date: "2026-11-18", direction: "TO_BANK",
    amount: "1000.50", reference: "TEST", bankAlreadyIncluded: false, expectedBankBalanceId: id };
  assert.equal(brokerTransferSchema.safeParse(transfer).success, true);
  assert.equal(brokerTransferSchema.safeParse({ ...transfer, amount: "-1000" }).success, false);
  assert.equal(brokerTransferSchema.safeParse({ ...transfer, tenantId: id }).success, false);
});
