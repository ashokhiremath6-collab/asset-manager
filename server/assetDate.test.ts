import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  assetDateInputValue,
  assetDateToIso,
  formatAssetDate,
  formatAssetTimestamp,
  isFutureAssetDate,
} from "@shared/asset-date";

test("Asset Manager dates display consistently as DD-MM-YY", () => {
  assert.equal(formatAssetDate("2026-08-22"), "22-08-26");
  assert.equal(formatAssetDate("2026-08-22T12:30:00.000Z"), "22-08-26");
  assert.equal(formatAssetDate("22-Aug-2026"), "22-08-26");
  assert.equal(formatAssetDate("22-08-2026"), "22-08-26");
  assert.equal(formatAssetDate("Live"), "Live");
  assert.equal(formatAssetDate(null), "—");
});

test("DD-MM-YY input converts to canonical ISO without changing API contracts", () => {
  assert.equal(assetDateToIso("22-08-26"), "2026-08-22");
  assert.equal(assetDateToIso("31-12-99"), "1999-12-31");
  assert.equal(assetDateToIso("01/02/24"), "2024-02-01");
  assert.equal(assetDateToIso("22-Aug-2026"), "2026-08-22");
  assert.equal(assetDateToIso("29-02-24"), "2024-02-29");
  assert.equal(assetDateToIso("29-02-23"), null);
  assert.equal(assetDateToIso("31-04-24"), null);
});

test("date inputs format known values but preserve partial invalid text", () => {
  assert.equal(assetDateInputValue("2024-03-31"), "31-03-24");
  assert.equal(assetDateInputValue("3"), "3");
  assert.equal(assetDateInputValue("31-0"), "31-0");
  assert.equal(assetDateInputValue(""), "");
});

test("reconciliation dates preserve raw text while editing and normalize at blur", () => {
  const source = readFileSync("client/src/pages/Dashboard.tsx", "utf8");
  assert.match(
    source,
    /<AssetDateInput[\s\S]{0,160}aria-label="Bridge start date"[\s\S]{0,160}value=\{draftRange\.startDate\}/,
  );
  assert.match(
    source,
    /<AssetDateInput[\s\S]{0,160}aria-label="Bridge end date"[\s\S]{0,160}value=\{draftRange\.endDate\}/,
  );
  assert.equal(assetDateToIso("27-08-26"), "2026-08-27");
});

test("September bridge keeps bank and delayed PMS evidence dates separate", () => {
  const source = readFileSync("client/src/pages/Dashboard.tsx", "utf8");
  assert.match(source, /const setupStartDate = "2026-09-01"/);
  assert.match(source, /const setupPmsStatementDate = "2026-07-31"/);
  assert.match(source, /statementDates \|\| \[\]\)\.includes\(setupPmsStatementDate\)/);
  assert.match(source, /asOfDate=\$\{encodeURIComponent\(setupPmsStatementDate\)\}/);
  assert.match(source, /60-day PMS tolerance/);
});

test("future-date validation compares canonical values", () => {
  assert.equal(isFutureAssetDate("23-08-26", "2026-08-22"), true);
  assert.equal(isFutureAssetDate("22-08-26", "2026-08-22"), false);
  assert.equal(isFutureAssetDate("not-a-date", "2026-08-22"), false);
});

test("timestamp display preserves local-calendar timezone semantics", () => {
  const nearIndiaMidnight = "2026-08-21T20:00:00.000Z";
  assert.equal(formatAssetTimestamp(nearIndiaMidnight, "—", "UTC"), "21-08-26");
  assert.equal(formatAssetTimestamp(nearIndiaMidnight, "—", "Asia/Kolkata"), "22-08-26");
  assert.equal(formatAssetDate("2026-08-21"), "21-08-26");
});

test("Asset Manager date-entry surfaces do not use browser-locale date controls", () => {
  const dateEntrySources = [
    "client/src/pages/Portfolio.tsx",
    "client/src/pages/EquityHoldingsPage.tsx",
    "client/src/pages/ManualPortfolio.tsx",
    "client/src/pages/Transactions.tsx",
    "client/src/pages/DebtFunds.tsx",
    "client/src/pages/RealEstate.tsx",
    "client/src/pages/PrivateInvestments.tsx",
    "client/src/pages/PrivateEquity.tsx",
    "client/src/pages/PMS.tsx",
    "client/src/pages/PMSDetail.tsx",
    "client/src/pages/Alternatives.tsx",
    "client/src/pages/FixedIncome.tsx",
    "client/src/pages/InsurancePolicies.tsx",
    "client/src/components/ChevronHoldingsTable.tsx",
    "client/src/components/ManualTradeDialog.tsx",
    "client/src/components/EditTradeTransactionDialog.tsx",
    "client/src/components/ContractNotePanel.tsx",
  ];

  for (const path of dateEntrySources) {
    const source = readFileSync(path, "utf8");
    assert.doesNotMatch(source, /type=["']date["']/, `${path} must not use a locale-controlled native date input`);
    assert.doesNotMatch(source, /inputMode=["']numeric["'][\s\S]{0,160}(assetDateInputValue|DD-MM-YY)/, `${path} must permit named-month legacy input`);
    assert.doesNotMatch(source, /maxLength=\{10\}[\s\S]{0,160}(assetDateInputValue|DD-MM-YY)/, `${path} must not truncate DD-MMM-YYYY input`);
    assert.match(source, /(assetDateToIso|purchaseDateToIso|snapshotDateToIso)/, `${path} must normalize entered dates at its ISO boundary`);
  }
});

test("Asset Manager calendar-date displays use the shared formatter", () => {
  const displaySources = [
    "client/src/pages/Portfolio.tsx",
    "client/src/pages/Transactions.tsx",
    "client/src/pages/ManualPortfolio.tsx",
    "client/src/pages/DebtFunds.tsx",
    "client/src/pages/RealEstate.tsx",
    "client/src/pages/PrivateInvestments.tsx",
    "client/src/pages/PrivateEquity.tsx",
    "client/src/pages/PMS.tsx",
    "client/src/pages/PMSDetail.tsx",
    "client/src/pages/Alternatives.tsx",
    "client/src/pages/MutualFunds.tsx",
    "client/src/pages/MFConsolidated.tsx",
    "client/src/pages/FixedIncome.tsx",
    "client/src/pages/InsurancePolicies.tsx",
    "client/src/pages/ForeignStocks.tsx",
    "client/src/components/ChevronHoldingsTable.tsx",
    "client/src/components/ContractNotePanel.tsx",
  ];

  for (const path of displaySources) {
    assert.match(readFileSync(path, "utf8"), /formatAssetDate/, `${path} must use the shared DD-MM-YY formatter`);
  }
});