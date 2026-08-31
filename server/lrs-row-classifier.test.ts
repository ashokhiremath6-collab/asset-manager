import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyLrsRow,
  deduplicateLrsReviewCandidates,
  lrsReviewCandidateKey,
} from "./lrs-row-classifier";

test("explicit raw instrument fields take precedence over a misleading name", () => {
  assert.equal(classifyLrsRow({
    companyName: "Acme Holdings Ltd",
    rawRowJson: { instrumentType: "Mutual Fund" },
  }).kind, "INTERNATIONAL_FUND");
  assert.equal(classifyLrsRow({
    companyName: "Global Equity ETF",
    rawRowJson: { productType: "Structured Note" },
  }).kind, "NON_PRICEABLE");
  assert.equal(classifyLrsRow({
    companyName: "Anything Fund",
    rawRowJson: { securityType: "ADR" },
  }).kind, "LISTED_SECURITY");
});

test("excluded notes, cash, private vehicles, and unsupported rows are never review candidates", () => {
  for (const companyName of [
    "HSBC Equity-Linked Note", "DBS Fixed Coupon Note", "Fixed Deposit",
    "Bank Balance USD", "Cash Balance", "Atlas VCC", "Private Equity Fund",
    "Unlisted Shares - no price",
  ]) assert.equal(classifyLrsRow({ companyName }).kind, "NON_PRICEABLE", companyName);
  for (const companyName of [
    "DBS Bank-Singapore-Bank",
    "DBS Bank-EUR-Savings",
    "DBS-Bank",
    "Export Import Bank Of Inda 55%",
    "Silverdale Fund VCC-October 2026",
    "Azure Power Global Limited",
    "Selan Exploration Technology Ltd.",
  ]) assert.equal(classifyLrsRow({ companyName }).kind, "NON_PRICEABLE", companyName);
});

test("conservative name patterns identify public securities and public funds", () => {
  assert.equal(classifyLrsRow({ companyName: "Microsoft Corporation" }).kind, "LISTED_SECURITY");
  assert.equal(classifyLrsRow({ companyName: "Vanguard FTSE All-World ETF" }).kind, "LISTED_SECURITY");
  assert.equal(classifyLrsRow({ companyName: "BlackRock Global Allocation Mutual Fund" }).kind, "INTERNATIONAL_FUND");
  assert.equal(classifyLrsRow({ companyName: "Acme Fund II" }).kind, "REVIEW");
  assert.equal(classifyLrsRow({ companyName: "Vintage 2024 Opportunities Fund" }).kind, "REVIEW");
  assert.equal(classifyLrsRow({ companyName: "Opportunities Fund" }).kind, "REVIEW");
  assert.equal(classifyLrsRow({ companyName: "Invesco NASDAQ 100 ETF" }).kind, "LISTED_SECURITY");
  assert.equal(classifyLrsRow({ companyName: "Vanguard FTSE All-World UCITS ETF" }).kind, "LISTED_SECURITY");
});

test("review candidate deduplication uses row ids first and durable statement identities otherwise", () => {
  const rows = [
    { portfolioId: "p1", id: "h1", companyName: "Unknown" },
    { portfolioId: "p1", id: "h2", companyName: "Unknown" },
    { portfolioId: "p1", isin: "US5949181045", companyName: "Microsoft" },
    { portfolioId: "p1", rawRowJson: { ISIN: "us5949181045" }, companyName: "Microsoft renamed" },
    { portfolioId: "p1", companyName: "No identifier" },
    { portfolioId: "p1", companyName: "No identifier" },
    { portfolioId: "p2", companyName: "No identifier" },
  ];
  assert.equal(deduplicateLrsReviewCandidates(rows).length, 4);
  assert.equal(lrsReviewCandidateKey(rows[2]), lrsReviewCandidateKey(rows[3]));
});