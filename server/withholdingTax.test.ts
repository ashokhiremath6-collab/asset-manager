import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWithholdingPayment } from "./withholding-tax";

test("Singapore withholding tax converts gross income to the net XIRR cash flow", () => {
  const payment = normalizeWithholdingPayment({
    type: "DIVIDEND",
    grossAmount: 1_000,
    withholdingTax: 150,
    taxJurisdiction: "Singapore",
  });
  assert.deepEqual(payment, {
    ok: true,
    grossAmount: 1_000,
    withholdingTax: 150,
    netAmount: 850,
    taxJurisdiction: "Singapore",
  });
});

test("principal repayments cannot accidentally carry withholding tax", () => {
  const payment = normalizeWithholdingPayment({
    type: "PRINCIPAL_REPAYMENT",
    grossAmount: 1_000,
    withholdingTax: 150,
  });
  assert.deepEqual(payment, {
    ok: true,
    grossAmount: null,
    withholdingTax: null,
    netAmount: 1_000,
    taxJurisdiction: null,
  });
});

test("withholding tax cannot consume the full gross payment", () => {
  assert.deepEqual(
    normalizeWithholdingPayment({ type: "INTEREST", grossAmount: 100, withholdingTax: 100 }),
    { ok: false, message: "withholding tax must be zero or less than the gross amount" },
  );
});

test("withholding statement is tenant-scoped, currency-separated, and downloadable", () => {
  const route = readFileSync("server/routes.ts", "utf8")
    .match(/app\.get\("\/api\/reports\/withholding-tax"[\s\S]*?\n  \}\);/)?.[0] || "";
  assert.match(route, /resolveActiveTenantId/);
  assert.match(route, /withTenantDbContext/);
  assert.match(route, /totalsByCurrency/);
  assert.match(route, /Content-Disposition/);
  assert.match(route, /financialYear/);
  assert.match(route, /\^\[=\+\\-@\]/);
  assert.match(route, /portfolio\.currency/);
  assert.match(route, /storage\.getTradeTransactions\(tenantId, tx\)/);
  assert.match(route, /trade\.portfolioType === "FOREIGN_STOCKS"/);
});

test("Private Equity exposes full edit actions and committed-capital fallback", () => {
  const page = readFileSync("client/src/pages/PrivateEquity.tsx", "utf8");
  assert.match(page, /fund\.calledCapital \?\? fund\.committedCapital/);
  assert.match(page, /label: "Edit investment", onClick: \(\) => openEdit\(fund\)/);
  assert.match(page, /<ActionsMenu[\s\S]*?onSelect: \(\) => openEdit\(fund\)[\s\S]*?testId: `button-edit-pe-\$\{fund\.id\}`/);
  assert.match(page, /editMethod="PATCH"/);
});

test("cash-flow edits preserve gross-tax-net consistency", () => {
  const route = readFileSync("server/routes.ts", "utf8")
    .match(/app\.patch\("\/api\/cash-flows\/:id"[\s\S]*?\n  \}\);/)?.[0] || "";
  assert.match(route, /const EDITABLE =/);
  assert.match(route, /normalizeWithholdingPayment/);
  assert.match(route, /amount: normalizedPayment\.netAmount/);
  assert.doesNotMatch(route, /storage\.updatePmsCashFlow\(id, body, tx\)/);
});

test("Private Equity summaries are separated by currency", () => {
  const route = readFileSync("server/routes.ts", "utf8")
    .match(/app\.get\("\/api\/private-equity\/summary"[\s\S]*?\n  \}\);/)?.[0] || "";
  const page = readFileSync("client/src/pages/PrivateEquity.tsx", "utf8");
  assert.match(route, /totalsByCurrency/);
  assert.match(page, /Totals by currency/);
  assert.match(page, /Currencies are never combined/);
});

test("LRS history records gross Singapore income, tax withheld, and net cash", () => {
  const route = readFileSync("server/routes.ts", "utf8")
    .match(/app\.post\("\/api\/portfolios\/:portfolioId\/snapshots\/:snapshotId\/holdings\/:holdingId\/history-reconstruction\/confirm"[\s\S]*?\n  \}\);/)?.[0] || "";
  const page = readFileSync("client/src/pages/StockPosition.tsx", "utf8");
  assert.match(route, /normalizeWithholdingPayment/);
  assert.match(route, /withholdingTax: portfolio\.type === "FOREIGN_STOCKS"/);
  assert.match(page, /Singapore tax/);
  assert.match(page, /Tax withheld/);
  assert.match(page, /taxJurisdiction:.*"Singapore"/s);
  assert.match(page, /download-lrs-withholding-tax/);
});