import assert from "node:assert/strict";
import test from "node:test";
import { OPENAI_DEFAULT_MODEL, OPENAI_FAST_MODEL } from "./ai-models";
import {
  applyDbsStatementReportingTotals,
  DBS_PDF_PROCESSING_LIMIT_CODE,
  DBS_PDF_PROCESSING_LIMIT_MESSAGE,
  dbsExtractedCashBalancesMatch,
  extractDbsStatementJson,
  extractDbsInvestmentSections,
  normalizeWealthRegisterPdfExtraction,
  extractDbsPortfolioDetailsText,
  parseDbsPortfolioDetailsDeterministically,
  parseDbsStatementDeterministically,
  parseDbsTransactionalDetailsDeterministically,
  supportedWealthRegisterPdfKind,
} from "./wealth-register-pdf-parser";
import { parseDbsConsolidatedPositionedPages } from "./dbs-consolidated-statement-parser";
import { dbsAlternativesPages, dbsCashEquivalentsPages, dbsPdf } from "./test-fixtures/dbs-investment";

test("printed header aliases and horizontally moved holding tables retain exact financial values", async () => {
  const { tryParseWealthRegisterPdf } = await import("./wealth-register-pdf-parser");
  const pages = dbsAlternativesPages();
  for (const page of pages.slice(1, 5)) {
    for (const row of page.lines) {
      row.items = row.items.map(item => ({ x: item.x + 35, text: ({
        "Description": "Security Description", "Security Code": "Security Identifier", "Cost Value": "Book Cost",
        "Your Total Equity": "Your Total Equities",
      } as Record<string, string>)[item.text] || item.text }));
      row.line = row.items.map(item => item.text).join(" ");
    }
  }
  const result = await tryParseWealthRegisterPdf(dbsPdf(pages, 6));
  assert.ok(result);
  assert.deepEqual(result.errors, []);
  assert.equal(result.reportingTotal, 8228);
  const equity = result.groups.find(g => g.classification === "Equity")!;
  assert.deepEqual(equity.holdings.map(h => [h.quantity, h.purchaseValue, h.marketPrice, h.currentValue]),
    [[200, 5000, 30, 6000], [2.5, 30, 20, 50]]);
  assert.deepEqual(result.groups.find(g => g.classification === "Alternatives")!.holdings.map(h => h.currentValue), [40, 30]);
});

test("labeled ISIN and ticker elsewhere in the position replace a missing identifier column", async () => {
  const { tryParseWealthRegisterPdf } = await import("./wealth-register-pdf-parser");
  const pages = dbsCashEquivalentsPages();
  for (const row of pages[2].lines) {
    row.items = row.items.filter(item => !["TEST UW", "US0000000001"].includes(item.text));
    row.line = row.items.map(item => item.text).join(" ");
  }
  const lines = pages[2].lines;
  lines.splice(8, 0, ...["ISIN: US0000000001", "Ticker: TEST UW"].map(text => ({
    page: 3, y: 0, items: [{ x: 180, text }], line: text,
  })));
  lines.forEach((row, i) => { row.y = 1200 - i * 25; });
  const result = await tryParseWealthRegisterPdf(dbsPdf(pages, 6));
  assert.ok(result);
  assert.deepEqual(result.errors, []);
  const holding = result.groups.find(g => g.classification === "Equity")!.holdings[0];
  assert.equal(holding.securityCode, "TEST UW");
  assert.equal(holding.isin, "ISIN: US0000000001");
  assert.equal(holding.currentValue, 6000);
  assert.doesNotMatch(holding.companyName, /ISIN|Ticker/);
});

test("cash-only statements are identified without a mandatory Equity heading", async () => {
  const { tryParseWealthRegisterPdf } = await import("./wealth-register-pdf-parser");
  const pages = dbsCashEquivalentsPages().filter(page => page.page !== 3);
  for (const page of pages) {
    page.lines = page.lines.filter(row => !row.line.includes("Equities"));
    for (const row of page.lines) {
      row.items = row.items.map(item => ({ ...item, text: item.text.replace(/8,005.00/g, "140.00") }));
      row.line = row.items.map(item => item.text).join(" ");
    }
  }
  pages[2].lines = pages[2].lines.slice(0, pages[2].lines.findIndex(row => row.line === "Equity Transactions:"));
  const result = await tryParseWealthRegisterPdf(dbsPdf(pages, 6));
  assert.ok(result);
  assert.deepEqual(result.errors, []);
  assert.equal(result.reportingTotal, 140);
  assert.deepEqual(result.groups.map(g => g.classification), ["Cash"]);
});

test("September Alternatives retains its own price bands, exact identities and pending buys", async () => {
  const { tryParseWealthRegisterPdf } = await import("./wealth-register-pdf-parser");
  const result = await tryParseWealthRegisterPdf(dbsPdf(dbsAlternativesPages(), 6));
  assert.ok(result);
  assert.deepEqual(result.errors, []);
  assert.equal(result.reportingTotal, 8228);
  assert.deepEqual(result.groups.map(g => [g.classification, g.reportingTotal]),
    [["Cash", 140], ["Equity", 7865], ["Fixed Income", 132], ["Alternatives", 91]]);
  const alternative = result.groups.find(g => g.classification === "Alternatives")!;
  assert.equal(alternative.assetType, "FOREIGN_STOCKS");
  assert.deepEqual(alternative.holdings.map(h => [h.securityCode, h.isin, h.quantity, h.purchaseValue, h.avgCost, h.marketPrice, h.currentValue]),
    [["TEST ID(USD)", "IE0000000001USD", 10, 37, 3.7, 4, 40],
      ["GOLD SW(C)", "CH0000000002(C)", 2.5, 40, 16, 12, 30]]);
  assert.doesNotMatch(alternative.holdings[0].companyName, /TEST|IE000/);
  const pending = result.transactionEvents!.filter(t => t.action === "BUY" && t.settlementStatus === "PENDING");
  assert.deepEqual(pending.map(t => [t.legKind, t.valueDate, t.signedCashAmount]),
    [["CASH", "2026-10-01", null], ["SECURITY", "2026-10-01", null]]);
});

test("Alternatives coverage still blocks missing positions and unsupported column headers", () => {
  for (const missingHeader of [false, true]) {
    const pages = dbsAlternativesPages();
    const alternative = pages[4];
    alternative.lines = alternative.lines.filter(row => missingHeader
      ? !row.items.some(item => item.text === "Net Capital Contribution")
      : !row.items.some(item => item.text === "GOLD SW(C)"));
    assert.throws(() => parseDbsConsolidatedPositionedPages(pages), /coverage|unsupported|unresolved|no parsed holdings|complete parsed holding/);
  }
});

test("cash-equivalents DBS PDF upload reads shifted columns and plural totals without AI", async () => {
  const { tryParseWealthRegisterPdf } = await import("./wealth-register-pdf-parser");
  const pages = dbsCashEquivalentsPages();
  const rawText = pages.flatMap(page => page.lines.map(row => row.line)).join("\n");
  const sections = extractDbsInvestmentSections(rawText)!;
  assert.ok(sections.portfolioDetails.startsWith("Your Total Cash and Cash Equivalents"));
  assert.doesNotMatch(sections.portfolioDetails, /999,999|Transactional Details 4/);
  const result = await tryParseWealthRegisterPdf(dbsPdf(pages, 6));
  assert.ok(result);
  assert.equal(result.sourceKind, "dbs-investment-statement");
  assert.equal(result.reportDate, "2026-09-30");
  assert.equal(result.reportingTotal, 8005);
  assert.equal(result.reportingCurrency, "SGD");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.groups.map(group => [group.classification, group.reportingTotal]), [["Cash", 140], ["Equity", 7865]]);
  const equity = result.groups.find(group => group.classification === "Equity")!;
  assert.deepEqual(equity.holdings.map(row => [row.quantity, row.purchaseValue, row.avgCost, row.marketPrice, row.currentValue]),
    [[200, 5000, 25, 30, 6000], [2.5, 30, 12, 20, 50]]);
  assert.doesNotMatch(equity.holdings[0].companyName, /Description|Security Code|ESG/);
  assert.deepEqual(result.groups[0].holdings.map(row => [row.currency, row.currentValue]), [["SGD", 10], ["USD", 100]]);
  assert.equal(result.transactionEvents?.length, 4);
  const pending = result.transactionEvents!.filter(row => row.settlementStatus === "PENDING");
  assert.equal(pending.length, 1);
  assert.equal(pending[0].valueDate, "2026-10-01");
});

test("missing security rows fail closed; a readable cash subtotal gap is reviewable", () => {
  for (const pageNumber of [2, 3]) {
    const pages = dbsCashEquivalentsPages();
    pages[pageNumber - 1].lines = pages[pageNumber - 1].lines.filter(row =>
      !(row.items[0]?.text === "USD" && row.items[1]?.text === (pageNumber === 2 ? "100.00" : "200")));
    if (pageNumber === 3) assert.throws(() => parseDbsConsolidatedPositionedPages(pages), /complete parsed holding|coverage|unresolved|completely/);
    else {
      const result = parseDbsConsolidatedPositionedPages(pages);
      assert.ok(result.recognized && (result.extraction.reportWarnings as string[]).length);
    }
  }
});

test("cash-equivalents PDF rejects omitted settled cash and uncovered summary totals", async () => {
  const { tryParseWealthRegisterPdf } = await import("./wealth-register-pdf-parser");
  const missingCash = dbsCashEquivalentsPages();
  missingCash[3].lines = missingCash[3].lines.filter(row => !row.line.includes("700000002"));
  const review = await tryParseWealthRegisterPdf(dbsPdf(missingCash, 6));
  assert.ok(review?.reportWarnings?.some(warning => warning.includes("printed closing")));
  const uncovered = dbsCashEquivalentsPages();
  for (const row of uncovered[0].lines) {
    row.items = row.items.map(item => ({ ...item, text: item.text
      .replace("Alternatives 0.00", "Alternatives 20.00")
      .replace("Total Assets 8,005.00", "Total Assets 8,025.00") }));
    row.line = row.items.map(item => item.text).join(" ");
  }
  await assert.rejects(() => tryParseWealthRegisterPdf(dbsPdf(uncovered, 6)), /nonzero printed.*no parsed holdings/i);
});

const deterministicDbsStatement = `
DBS Bank Ltd
Investment Statement SGD equivalent
Cash and Cash Investments 120.00
Equity 200.00
Total Asset 320.00
Total Investment 320.00
Customer Name: Example Investor
Portfolio Number: PORT-001
Statement as of: 31-MAY-2026
Portfolio Details
Your Total Asset
Your Total Cash and Cash Investments
Currency | Amount | Market Value
USD | 120.00 | 120.00
Total Cash and Cash Investments 120.00
Your Total Equity
Security Name | Security Code | Currency | Quantity | Cost Price | Market Price | Cost Value | Market Value | Unrealized P/L
Example Semiconductor Corp | EXM US | USD | 2 | 80.00 | 100.00 | 160.00 | 200.00 | 40.00
Total Equity 200.00
Your Transactional Details
Cash Transaction
Account No. MCSA S-123-0-USD-1
30-APR-2026 Balance carried forward 100.00
Transaction Date | Value Date | Ref. No. | Description | Currency | Debit | Credit
01-MAY-2026 | 03-MAY-2026 | BUY-1 | Purchase Example Semiconductor Corp | USD | 20.00 |
31-MAY-2026 Balance in your favour 80.00
Equity Transaction
Transaction Date | Value Date | Ref. No. | Action | Security Name | Security Code | Currency | Quantity | Price | Amount
01-MAY-2026 | 03-MAY-2026 | BUY-1 | Buy | Example Semiconductor Corp | EXM US | USD | 2 | 10.00 | 20.00
Additional Information
`;

test("deterministically extracts DBS Portfolio Details holdings", () => {
  const sections = extractDbsInvestmentSections(deterministicDbsStatement);
  assert.ok(sections);
  const parsed = parseDbsPortfolioDetailsDeterministically(sections.portfolioDetails, deterministicDbsStatement);
  assert.ok(parsed);
  const groups = parsed.groups as any[];
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[1].holdings[0], {
    companyName: "Example Semiconductor Corp",
    entityName: "Example Investor",
    accountId: "PORT-001",
    currency: "USD",
    quantity: 2,
    avgCost: 80,
    marketPrice: 100,
    purchaseValue: 160,
    currentValue: 200,
    gainValue: 40,
    valuationDate: "2026-05-31",
    securityCode: "EXM US",
    isin: null,
    issuer: null,
    couponRate: null,
    maturityDate: null,
    creditRating: null,
  });
});

test("deterministically extracts stable DBS transaction fields and cash reconciliation", () => {
  const sections = extractDbsInvestmentSections(deterministicDbsStatement);
  assert.ok(sections?.transactionalDetails);
  const rows = parseDbsTransactionalDetailsDeterministically(sections.transactionalDetails);
  assert.ok(rows);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => ({
    reference: row.reference, action: row.action, securityCode: row.securityCode,
    quantity: row.quantity, currency: row.currency, cashAccount: row.cashAccount,
    legKind: row.legKind, classification: row.classification,
  })), [
    {
      reference: "BUY-1", action: "BUY", securityCode: "", quantity: 0,
      currency: "USD", cashAccount: "MCSA S-123-0-USD-1", legKind: "CASH",
      classification: "Cash",
    },
    {
      reference: "BUY-1", action: "BUY", securityCode: "EXM US", quantity: 2,
      currency: "USD", cashAccount: null, legKind: "SECURITY",
      classification: "Equity",
    },
  ]);
  assert.ok(parseDbsStatementDeterministically(deterministicDbsStatement));
});

test("preserves blank DBS table cells without shifting credit into debit", () => {
  const rows = parseDbsTransactionalDetailsDeterministically(`
Cash Transaction
Account No. MCSA S-123-0-USD-1
Transaction Date | Value Date | Ref. No. | Description | Currency | Debit | Credit
01-MAY-2026 | 03-MAY-2026 | CASH-1 | Transfer in credit | USD | | 20.00
`);
  assert.ok(rows);
  assert.equal(rows[0].debit, null);
  assert.equal(rows[0].credit, 20);
});

test("rejects ambiguous space-only DBS tables instead of shifting blank columns", () => {
  assert.equal(parseDbsTransactionalDetailsDeterministically(`
Cash Transaction
Account No. MCSA S-123-0-USD-1
Transaction Date  Value Date  Ref. No.  Description  Currency  Debit  Credit
01-MAY-2026  03-MAY-2026  CASH-1  Transfer in credit  USD    20.00
`), null);
});

test("requires readable DBS opening and closing cash evidence", () => {
  const withoutBalances = deterministicDbsStatement
    .replace("30-APR-2026 | 30-APR-2026 | OPEN | Balance carried forward | USD | | 100.00\n", "")
    .replace("31-MAY-2026 | 31-MAY-2026 | CLOSE | Balance in your favour | USD | | 80.00\n", "")
    .replace("30-APR-2026 Balance carried forward 100.00\n", "")
    .replace("31-MAY-2026 Balance in your favour 80.00\n", "");
  assert.equal(parseDbsStatementDeterministically(withoutBalances), null);
});

test("accepts a recognized no-activity period when printed cash is unchanged", () => {
  const noActivity = deterministicDbsStatement
    .replace("Cash and Cash Investments 120.00", "Cash and Cash Investments 100.00")
    .replace("Total Asset 320.00", "Total Asset 300.00")
    .replace("Total Investment 320.00", "Total Investment 300.00")
    .replace("USD | 120.00 | 120.00", "USD | 100.00 | 100.00")
    .replace("Total Cash and Cash Investments 120.00", "Total Cash and Cash Investments 100.00")
    .replace("01-MAY-2026 | 03-MAY-2026 | BUY-1 | Purchase Example Semiconductor Corp | USD | 20.00 |\n", "")
    .replace("31-MAY-2026 Balance in your favour 80.00", "31-MAY-2026 Balance in your favour 100.00")
    .replace("01-MAY-2026 | 03-MAY-2026 | BUY-1 | Buy | Example Semiconductor Corp | EXM US | USD | 2 | 10.00 | 20.00\n", "");
  const parsed = parseDbsStatementDeterministically(noActivity);
  assert.ok(parsed);
  assert.deepEqual(parsed.transactions, []);
});

test("keeps sold-to-zero transaction positions even when absent from closing holdings", () => {
  const transactionText = `
Transactional Details
Equity Transaction
Transaction Date | Value Date | Ref. No. | Action | Security Name | Security Code | Currency | Quantity | Price | Amount
15-MAY-2026 | 17-MAY-2026 | SOLD-1 | Sell | Exited Company | EXIT US | USD | 5 | 20.00 | 100.00
Additional Information`;
  const rows = parseDbsTransactionalDetailsDeterministically(transactionText);
  assert.ok(rows);
  assert.equal(rows[0].action, "SELL");
  assert.equal(rows[0].securityCode, "EXIT US");
  assert.equal(rows[0].quantity, 5);
  const normalized = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    reportDate: "2026-05-31",
    groups: [{
      section: "Cash", classification: "Cash", subcategory: "Cash",
      holdings: [{ companyName: "USD cash", currency: "USD", currentValue: 100 }],
    }],
    transactions: rows,
  }, "dbs-investment-statement");
  assert.ok(normalized);
  const soldGroup = normalized.groups.find(group => group.classification === "Equity");
  assert.ok(soldGroup);
  assert.deepEqual(soldGroup.holdings, []);
  assert.equal(normalized.transactionEvents?.[0].classification, "Equity");
});

const boundedStatementTransactions = `
  Account No. MCSA S-123-0-USD-1
  30-APR-2026 Balance carried forward 100.00
  31-MAY-2026 Balance in your favour 120.00
`;

const cashTransaction = {
  reference: "REF-1",
  transactionDate: "2026-05-01",
  action: "CASH_TRANSFER_IN",
  currency: "USD",
  credit: 20,
  cashAccount: "MCSA S-123-0-USD-1",
  legKind: "CASH",
  tableSource: "Cash Transaction",
};

function completion(value: unknown) {
  return { choices: [{ message: { content: JSON.stringify(value) } }] };
}

test("DBS orchestration makes one parallel holdings and mini transaction request", async () => {
  const calls: Array<{ model: string; timeout: number }> = [];
  const result = await extractDbsStatementJson("holdings", boundedStatementTransactions, {
    clock: { now: () => 1_000 },
    deadline: 106_000,
    complete: async (request, options) => {
      calls.push({ model: request.model, timeout: options.timeout });
      return request.model === OPENAI_FAST_MODEL
        ? completion({ transactions: [cashTransaction] })
        : completion({ reportTitle: "DBS Investment Statement", groups: [] });
    },
  });
  assert.ok(result);
  assert.deepEqual(calls, [
    { model: OPENAI_DEFAULT_MODEL, timeout: 105_000 },
    { model: OPENAI_FAST_MODEL, timeout: 105_000 },
  ]);
  assert.deepEqual(result.transactions, [cashTransaction]);
});

test("DBS transaction fallback uses only the shared deadline's remaining budget", async () => {
  let now = 1_000;
  const calls: Array<{ model: string; tokens: number; timeout: number }> = [];
  const result = await extractDbsStatementJson("holdings", boundedStatementTransactions, {
    clock: { now: () => now },
    deadline: 106_000,
    complete: async (request, options) => {
      calls.push({
        model: request.model,
        tokens: request.max_completion_tokens,
        timeout: options.timeout,
      });
      if (request.model === OPENAI_FAST_MODEL) {
        now = 41_000;
        return completion({ transactions: [{ ...cashTransaction, credit: 10 }] });
      }
      return request.max_completion_tokens === 12_288
        ? completion({ transactions: [cashTransaction] })
        : completion({ reportTitle: "DBS Investment Statement", groups: [] });
    },
  });
  assert.ok(result);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2], { model: OPENAI_DEFAULT_MODEL, tokens: 12_288, timeout: 65_000 });
});

test("DBS orchestration stops at an exhausted deadline without a duplicate request", async () => {
  let now = 1_000;
  let calls = 0;
  await assert.rejects(
    extractDbsStatementJson("holdings", boundedStatementTransactions, {
      clock: { now: () => now },
      deadline: 106_000,
      complete: async (request) => {
        calls++;
        if (request.model === OPENAI_FAST_MODEL) {
          now = 106_000;
          return completion({ transactions: [{ ...cashTransaction, credit: 10 }] });
        }
        return completion({ groups: [] });
      },
    }),
    (error: any) => error?.code === DBS_PDF_PROCESSING_LIMIT_CODE,
  );
  assert.equal(calls, 2);
});

test("DBS SDK timeout becomes the explicit no-staging processing-limit error", async () => {
  let calls = 0;
  await assert.rejects(
    extractDbsStatementJson("holdings", null, {
      clock: { now: () => 1_000 },
      deadline: 106_000,
      complete: async () => {
        calls++;
        const error = new Error("Request timed out");
        error.name = "APIConnectionTimeoutError";
        throw error;
      },
    }),
    (error: any) =>
      error?.code === DBS_PDF_PROCESSING_LIMIT_CODE &&
      error?.message === DBS_PDF_PROCESSING_LIMIT_MESSAGE,
  );
  assert.equal(calls, 1);
});

test("uses printed SGD section totals instead of summing mixed native currencies", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    reportDate: "2026-07-31",
    groups: [
      { section: "Cash", classification: "Cash", subcategory: "Cash", currency: "SGD", holdings: [{ companyName: "Cash", currency: "USD", currentValue: 10446.18 }] },
      { section: "Equity", classification: "Equity", subcategory: "Equity", currency: "SGD", holdings: [{ companyName: "Apple", currency: "USD", currentValue: 92673 }] },
      { section: "Fixed Income", classification: "Fixed Income", subcategory: "Fixed Income", currency: "SGD", holdings: [{ companyName: "Bond", currency: "USD", currentValue: 201514 }] },
      { section: "Fund", classification: "Mutual Fund", subcategory: "Mutual Fund", currency: "SGD", holdings: [{ companyName: "Technology Fund", currency: "USD", currentValue: 18064.67 }] },
      { section: "Fund", classification: "Alternatives Fund", subcategory: "Alternatives Fund", currency: "SGD", holdings: [{ companyName: "Gold Fund", currency: "USD", currentValue: 52935.03 }] },
    ],
  }, "dbs-investment-statement");
  assert.ok(parsed);
  const withTotals = applyDbsStatementReportingTotals(parsed, [
    "Investment Statement SGD equivalent",
    "Cash and Cash Investments 18,251.67",
    "Equity 1,358,851.63",
    "Fixed Income 258,962.43",
    "Fund 171,674.02",
    "Total Asset 1,807,739.75",
    "Total Investment 1,807,739.75",
  ].join("\n"), [
    "Total Cash and Cash Investments 18,251.67 1.01",
    "Total Fund 171,674.02 9.50",
    "Mutual Fund 73,279.87 4.05",
    "Alternatives Fund 98,394.15 5.44",
  ].join("\n"));
  assert.equal(withTotals.reportingCurrency, "SGD");
  assert.equal(withTotals.reportingTotal, 1807739.75);
  assert.deepEqual(withTotals.groups.map(group => group.reportingTotal), [
    18251.67, 1358851.63, 258962.43, 73279.87, 98394.15,
  ]);
});

test("blocks staging when printed DBS section subtotals do not cover Total Asset", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    groups: [{
      section: "Equity", classification: "Equity", subcategory: "Equity",
      holdings: [{ companyName: "Apple", currency: "USD", currentValue: 100 }],
    }],
  }, "dbs-investment-statement");
  assert.ok(parsed);
  const review = applyDbsStatementReportingTotals(
    parsed,
    "Investment Statement SGD equivalent\nEquity 100.00\nTotal Asset 120.00\nTotal Investment 120.00",
    "Your Total Equity",
  );
  assert.ok(review.reportWarnings?.some(warning => warning.includes("difference SGD 20.00")));
});

test("normalizes detailed LRS PDF extraction into the existing preview shape", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "Wealth Register Report",
    reportDate: "2026-08-26",
    groups: [{
      section: "LRS",
      subcategory: "Stocks DBS Singapore",
      currency: "USD",
      holdings: [{
        companyName: "Apple Inc",
        entityName: "Varun",
        accountId: "123",
        currency: "USD",
        quantity: 10,
        purchaseValue: 1000,
        currentValue: 1250,
        valuationDate: "2026-08-26",
      }],
    }],
  });
  assert.ok(parsed);
  assert.equal(parsed.groups[0].assetType, "FOREIGN_STOCKS");
  assert.equal(parsed.groups[0].holdings[0].companyName, "Apple Inc");
  assert.equal(parsed.groups[0].holdings[0].needsReview, false);
});

test("keeps a collapsed LRS PDF summary visibly reviewable", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportDate: "2026-08-26",
    groups: [{
      section: "lrs",
      subcategory: "LRS",
      currency: "INR",
      holdings: [{
        companyName: "LRS Summary",
        quantity: 1,
        purchaseValue: "168,245,536.40",
        currentValue: "274,662,141.80",
      }],
    }],
  });
  assert.ok(parsed);
  assert.equal(parsed.groups[0].holdings[0].currentValue, 274662141.8);
  assert.equal(parsed.groups[0].holdings[0].needsReview, true);
  assert.match(parsed.errors[0], /collapsed/i);
});

test("rejects PDF extraction without supported Wealth Register groups", () => {
  assert.equal(normalizeWealthRegisterPdfExtraction({
    groups: [{ section: "real estate", subcategory: "Property", holdings: [{ companyName: "House", currentValue: 1 }] }],
  }), null);
});

test("excludes known non-equity sections and all total rows from PDF extraction", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    groups: [{
      section: "equity",
      subcategory: "Direct Stocks",
      holdings: [
        { companyName: "Grand Total", quantity: 1, currentValue: 100 },
        { companyName: "Subtotal – Direct Stocks", quantity: 1, currentValue: 100 },
        { companyName: "Microsoft", quantity: 2, currentValue: 200 },
      ],
    }, {
      section: "private equity",
      subcategory: "Private Equity",
      holdings: [{ companyName: "Excluded Fund", quantity: 1, currentValue: 100 }],
    }],
  });
  assert.ok(parsed);
  assert.equal(parsed.groups.length, 1);
  assert.deepEqual(parsed.groups[0].holdings.map((holding) => holding.companyName), ["Microsoft"]);
});

test("recognizes DBS Investment Statements with detailed equity holdings", () => {
  const statement = `
    DBS Bank Ltd
    Your Consolidated Statement Overview
    Investment Statement
    Portfolio Details
    Your Total Equity
    Statement as of: 31-MAR-2026
  `;
  assert.equal(supportedWealthRegisterPdfKind(statement), "dbs-investment-statement");
  assert.equal(supportedWealthRegisterPdfKind("DBS Bank Ltd Deposit Statement"), null);
});

test("normalizes a DBS Investment Statement equity group as LRS", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    reportDate: "2026-03-31",
    groups: [{
      section: "lrs",
      subcategory: "DBS Singapore Equity",
      currency: "USD",
      holdings: [{
        companyName: "Example Semiconductor Corp",
        entityName: "Example Investor",
        accountId: "PORTFOLIO-001",
        currency: "USD",
        quantity: 317,
        avgCost: 154.2095,
        marketPrice: 203.43,
        purchaseValue: 48884.4,
        currentValue: 64487.31,
        gainValue: 15602.91,
        valuationDate: "2026-03-31",
      }],
    }],
  });
  assert.ok(parsed);
  assert.equal(parsed.groups[0].assetType, "FOREIGN_STOCKS");
  assert.equal(parsed.groups[0].holdings[0].currentValue, 64487.31);
  assert.equal(parsed.groups[0].holdings[0].accountId, "PORTFOLIO-001");
});

test("keeps every DBS Portfolio Details classification as a separate LRS group", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    reportDate: "2026-03-31",
    groups: [
      {
        section: "Cash",
        classification: "Cash",
        subcategory: "Cash and Cash Investments",
        holdings: [
          { companyName: "Investment cash", entityName: "Example Investor", currency: "USD", quantity: 1, currentValue: 1200 },
          { companyName: "Zero-balance currency", entityName: "Example Investor", currency: "JPY", quantity: 1, currentValue: 0 },
        ],
      },
      {
        section: "Fixed Income",
        classification: "Fixed Income",
        subcategory: "Bonds",
        holdings: [{
          companyName: "Example 5.5% Bond",
          entityName: "Example Investor",
          currency: "USD",
          quantity: 200000,
          currentValue: 205160,
          isin: "US0000000001",
          couponRate: "5.5%",
          maturityDate: "2033-01-18",
          issuer: "Example Issuer",
          creditRating: "BBB",
        }],
      },
      {
        section: "Fund",
        classification: "Alternatives Fund",
        subcategory: "Alternatives Fund",
        holdings: [{ companyName: "Example Precious Metals Fund", entityName: "Example Investor", currency: "USD", quantity: 10, currentValue: 500 }],
      },
    ],
  }, "dbs-investment-statement");
  assert.ok(parsed);
  assert.deepEqual(parsed.groups.map((group) => group.assetType), [
    "FOREIGN_STOCKS", "FOREIGN_STOCKS", "FOREIGN_STOCKS",
  ]);
  assert.deepEqual(parsed.groups.map((group) => group.classification), [
    "Cash", "Fixed Income", "Alternatives Fund",
  ]);
  assert.deepEqual(parsed.groups[0].holdings.map((holding) => holding.companyName), ["Investment cash"]);
  assert.equal(parsed.groups[1].holdings[0].isin, "US0000000001");
  assert.deepEqual(parsed.groups[2].nativeTotals, { USD: 500 });
  assert.equal(parsed.groups[2].destinationModule, "LRS");
});

test("canonicalizes DBS total headers without collapsing real fund classifications", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    groups: [
      {
        section: "Cash",
        classification: "Total Cash and Cash Investments",
        subcategory: "Total Cash and Cash Investments",
        holdings: [{ companyName: "USD cash", currency: "USD", quantity: 1, currentValue: 10 }],
      },
      {
        section: "Equity",
        classification: "Your Total Equity",
        subcategory: "Equity",
        holdings: [{ companyName: "Example Co", currency: "USD", quantity: 1, currentValue: 10 }],
      },
      {
        section: "Fund",
        classification: "Your Total Fund",
        subcategory: "Alternatives Fund",
        holdings: [{ companyName: "Example Alternatives Fund", currency: "USD", quantity: 1, currentValue: 10 }],
      },
    ],
  }, "dbs-investment-statement");
  assert.ok(parsed);
  assert.deepEqual(parsed.groups.map(group => group.classification), ["Cash", "Equity", "Alternatives Fund"]);
});

test("does not broaden ordinary Wealth Register imports to cash or fixed income", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "Wealth Register Report",
    groups: [
      { section: "cash", subcategory: "Cash", holdings: [{ companyName: "Cash", currentValue: 10 }] },
      { section: "fixed income", subcategory: "Bonds", holdings: [{ companyName: "Bond", currentValue: 20 }] },
      { section: "lrs", subcategory: "Overseas Stocks", holdings: [{ companyName: "Example Co", currentValue: 30 }] },
    ],
  }, "wealth-register");
  assert.ok(parsed);
  assert.equal(parsed.groups.length, 1);
  assert.equal(parsed.groups[0].subcategory, "Overseas Stocks");
});

test("sends only the DBS investment Portfolio Details holding area for extraction", () => {
  const slice = extractDbsPortfolioDetailsText([
    "DBS Bank Ltd",
    "Banking Account Summary",
    "Early banking balance 999",
    "Portfolio Details",
    "Your Total Asset",
    "Total Cash and Cash Investments",
    "Investment cash 100",
    "Your Total Equity",
    "Example Equity 200",
    "Transactional Details",
    "A later transaction 300",
  ].join("\n"));
  assert.ok(slice);
  assert.match(slice, /Investment cash/);
  assert.match(slice, /Example Equity/);
  assert.doesNotMatch(slice, /Early banking balance|later transaction/i);
});

test("separately slices investment transactions and never includes earlier banking activity", () => {
  const sections = extractDbsInvestmentSections(`
    Banking Transactional Details
    2025-01-01 Grocery debit 20
    Portfolio Details
    Your Total Asset
    Transactional Details 13
    Additional Information 14
    Portfolio Details
    Your Total Asset
    Your Total Equity
    Example Security 10 USD
    Your Transactional Details
    Fund Transactions
    REF-1 2025-01-03 Subscription Example Security 2 USD 40
    Additional Information
    legal text
  `);
  assert.ok(sections);
  assert.doesNotMatch(sections.portfolioDetails, /Grocery/);
  assert.doesNotMatch(sections.portfolioDetails, /REF-1/);
  assert.match(sections.transactionalDetails || "", /REF-1/);
  assert.doesNotMatch(sections.transactionalDetails || "", /legal text/);
});

test("checks extracted cash legs against printed DBS opening and closing balances", () => {
  const statement = `
    Account No. MCSA S-123-0-USD-1
    30-APR-2026 Balance carried forward 100.00
    31-MAY-2026 Balance in your favour 120.00
  `;
  const base = {
    reference: "REF-1",
    transactionDate: "2026-05-01",
    action: "CASH_TRANSFER_IN",
    currency: "USD",
    cashAccount: "MCSA S-123-0-USD-1",
    legKind: "CASH",
    tableSource: "Cash Transaction",
  };
  assert.equal(dbsExtractedCashBalancesMatch(statement, [{ ...base, credit: 20 }]), true);
  assert.equal(dbsExtractedCashBalancesMatch(statement, [{ ...base, action: "FX_OUT", amount: 20 }]), false);
});

test("normalizes DBS transaction rows into server-authoritative preview events", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    reportDate: "2025-01-31",
    groups: [{
      section: "Equity", classification: "Equity", subcategory: "Equity",
      currency: "USD", holdings: [{
        companyName: "Example Security", entityName: "Account Owner",
        accountId: "PORTFOLIO-A", currency: "USD", quantity: 2, currentValue: 40,
      }],
    }],
    transactions: [{
      reference: "REF-1", transactionDate: "2025-01-03", valueDate: "2025-01-05",
      action: "BUY", securityCode: "SEC-X", securityName: "Example Security",
      quantity: 2, price: 20, currency: "USD", debit: 40,
      cashAccount: "CASH-A", rowOrdinal: 1, legKind: "SECURITY",
      tableSource: "Equity Transactions", classification: "Equity",
    }],
  }, "dbs-investment-statement");
  assert.ok(parsed);
  assert.equal(parsed.transactionEvents?.length, 1);
  assert.equal(parsed.transactionEvents?.[0].signedCashAmount, -40);
  assert.equal(parsed.transactionEvents?.[0].classification, "Equity");
});

test("derives DBS transaction classification from holdings and shared references", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    reportDate: "2026-05-31",
    groups: [
      {
        section: "Cash",
        classification: "Total Cash and Cash Investments",
        subcategory: "Cash",
        holdings: [{ companyName: "USD cash", entityName: "Account Owner", accountId: "PORT-1", currency: "USD", quantity: 1, currentValue: 100 }],
      },
      {
        section: "Equity",
        classification: "Equity",
        subcategory: "Equity",
        holdings: [{ companyName: "Meta Platforms Inc", securityCode: "META UW", entityName: "Account Owner", accountId: "PORT-1", currency: "USD", quantity: 10, currentValue: 5000 }],
      },
      {
        section: "Fixed Income",
        classification: "Fixed Income",
        subcategory: "Fixed Income",
        holdings: [{
          companyName: "Example 5.5% Bond",
          issuer: "Example Issuer",
          couponRate: "5.5%",
          maturityDate: "2033-01-18",
          entityName: "Account Owner",
          accountId: "PORT-1",
          currency: "USD",
          quantity: 100,
          currentValue: 100,
        }],
      },
    ],
    transactions: [
      { reference: "BUY-1", transactionDate: "2026-05-01", action: "BUY", securityName: "Ordinary Share, Issuer: Meta Platforms Inc", currency: "USD", debit: 1000, cashAccount: "MCSA-USD", legKind: "CASH", tableSource: "Cash Transaction" },
      { reference: "BUY-1", transactionDate: "2026-05-01", action: "BUY", securityCode: "META UW", securityName: "Meta Platforms Inc", quantity: 2, price: 500, currency: "USD", amount: 1000, legKind: "SECURITY", tableSource: "Equity Transaction" },
      { reference: "DIV-1", transactionDate: "2026-05-15", action: "DIVIDEND", securityName: "Ordinary Share, Issuer: Meta Platforms Inc", currency: "USD", credit: 5, cashAccount: "MCSA-USD", legKind: "CASH", tableSource: "Cash Transaction" },
      { reference: "INT-1", transactionDate: "2026-05-31", action: "INTEREST", securityName: "Interest payment", currency: "USD", credit: 1, cashAccount: "MCSA-USD", legKind: "CASH", tableSource: "Cash Transaction" },
      { reference: "CPN-1", transactionDate: "2026-05-20", action: "INTEREST", securityName: "Interest Bond, Issuer: Example Issuer, Coupon: 5.5%, Maturity Date: 18-JAN-2033", currency: "USD", credit: 5, cashAccount: "MCSA-USD", legKind: "CASH", tableSource: "Cash Transaction" },
    ],
  }, "dbs-investment-statement");
  assert.ok(parsed);
  const rows = parsed.transactionEvents || [];
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map(row => row.classification), [
    "Equity", "Equity", "Equity", "Cash", "Fixed Income",
  ]);
  assert.equal(rows[0].securityCode, "META UW");
  assert.equal(rows[0].securityName, "Meta Platforms Inc");
  assert.equal(rows[2].securityName, "Meta Platforms Inc");
  assert.deepEqual(rows.flatMap(row => row.warnings), []);
});

test("assigns an income row by exact printed issuer when the ticker is absent", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    groups: [{
      section: "Equity",
      classification: "Equity",
      subcategory: "Equity",
      holdings: [{
        companyName: "Exchange Traded Fund",
        issuer: "Invesco QQQ Trust Series 1",
        securityCode: "QQQ UQ",
        currency: "USD",
        quantity: 10,
        currentValue: 100,
      }],
    }],
    transactions: [{
      reference: "DIV-QQQ",
      transactionDate: "2026-07-09",
      action: "DIVIDEND",
      securityName: "Exchange Traded Fund, Issuer: Invesco QQQ Trust Series 1",
      currency: "USD",
      credit: 5,
      cashAccount: "MCSA-USD",
      legKind: "CASH",
      tableSource: "Cash Transaction",
    }],
  }, "dbs-investment-statement");
  assert.ok(parsed);
  assert.equal(parsed.transactionEvents?.[0].classification, "Equity");
  assert.equal(parsed.transactionEvents?.[0].securityCode, "QQQ UQ");
});

test("preserves unfamiliar DBS statement headings rather than defaulting them to Equity", () => {
  const parsed = normalizeWealthRegisterPdfExtraction({
    reportTitle: "DBS Investment Statement",
    groups: [{
      section: "Structured Products",
      classification: "Capital Protected Notes",
      subcategory: "Capital Protected Notes",
      holdings: [{ companyName: "Example Note", quantity: 1, currentValue: 10 }],
    }],
  }, "dbs-investment-statement");
  assert.ok(parsed);
  assert.equal(parsed.groups[0].classification, "Capital Protected Notes");
});

test("deterministically parses positioned DBS holding blocks and physical transaction legs", () => {
  const line = (page: number, y: number, items: Array<[number, string]>) => ({
    page, y, items: items.map(([x, text]) => ({ x, text })), line: items.map(([, text]) => text).join(" "),
  });
  const positionedPages = [{
    page: 1,
    lines: [
      line(1, 900, [[40, "DBS Bank Ltd"], [200, "Portfolio Details"]]),
      line(1, 890, [[40, "Portfolio Number: S-TEST-0"], [400, "Statement as of: 31-AUG-2026"]]),
      line(1, 880, [[40, "Your Total Asset"]]),
      line(1, 860, [[40, "Your Total Equity"]]),
      line(1, 840, [[40, "USD"], [90, "1"], [140, "Synthetic Current Security"], [340, "LIVE US"], [410, "10"], [435, "10"], [470, "11"], [540, "11"], [580, "1"], [735, "11"], [790, "1"]]),
    ],
  }, {
    page: 2,
    lines: [
      line(2, 900, [[200, "Portfolio Details"]]),
      line(2, 880, [[40, "Your Total Fund"]]),
      line(2, 860, [[40, "Mutual Fund"], [735, "50"]]),
      line(2, 840, [[40, "USD"], [90, "1"], [140, "Synthetic Current Fund"], [322, "OMGSAAU ID(USD)"], [410, "40"], [435, "40"], [580, "50"], [665, "50"], [735, "50"], [790, "1"]]),
      line(2, 830, [[323, "IE00BYVJR809USD"]]),
    ],
  }, {
    page: 3,
    lines: [
      line(3, 900, [[40, "Your Transactional Details"]]),
      line(3, 880, [[40, "Cash Transaction"]]),
      line(3, 860, [[40, "Account No. MCSA S-TEST-USD-1"]]),
      line(3, 840, [[40, "01-JAN-2026"], [112, "02-JAN-2026"], [177, "652000001"], [221, "Sell"], [336, "Synthetic Sold Security"], [690, "100"], [760, "100"]]),
      line(3, 820, [[40, "03-JAN-2026"], [112, "04-JAN-2026"], [177, "652000002"], [221, "Redemption"], [336, "Synthetic Sold Fund"], [690, "200"], [760, "300"]]),
      line(3, 800, [[40, "Equity Transaction"]]),
      line(3, 780, [[40, "01-JAN-2026"], [144, "02-JAN-2026"], [246, "SOLD US"], [349, "Synthetic Sold Security"], [642, "10"], [770, "USD"]]),
      line(3, 760, [[40, "652000001"], [144, "Sell"], [680, "10"], [770, "100"]]),
      line(3, 740, [[40, "Mutual Fund Transaction"]]),
      line(3, 720, [[40, "03-JAN-2026"], [144, "04-JAN-2026"], [246, "SOLD LX"], [349, "Synthetic Sold Fund"], [642, "2"], [770, "USD"]]),
      line(3, 700, [[40, "652000002"], [144, "Redemption"], [680, "100"], [770, "200"]]),
      line(3, 680, [[40, "Additional Information"]]),
      line(3, 660, [[40, "Cash Transaction"]]),
      line(3, 640, [[40, "05-JAN-2026"], [177, "652999999"], [221, "Credit"], [690, "999"]]),
    ],
  }];
  const parsed = parseDbsConsolidatedPositionedPages(positionedPages);
  assert.equal(parsed.recognized, true);
  if (!parsed.recognized) return;
  const extraction = parsed.extraction as { groups: Array<{ holdings: unknown[] }>; transactions: Array<{ legKind: string; quantity: number }> };
  assert.equal(extraction.groups[0].holdings.length, 1);
  const parsedFund = extraction.groups[1].holdings[0] as { securityCode: string; isin: string };
  assert.equal(parsedFund.securityCode, "OMGSAAU ID(USD)");
  assert.equal(parsedFund.isin, "IE00BYVJR809USD");
  assert.deepEqual(
    extraction.transactions.map(row => row.legKind),
    ["CASH", "CASH", "SECURITY", "SECURITY"],
  );
  assert.equal(extraction.transactions[2].quantity, 10);
  const normalized = normalizeWealthRegisterPdfExtraction(parsed.extraction, "dbs-investment-statement");
  assert.ok(normalized);
  assert.deepEqual(
    normalized.transactionEvents?.map(row => row.classification),
    ["Equity", "Mutual Fund", "Equity", "Mutual Fund"],
  );
  const splitPages = structuredClone(positionedPages);
  splitPages[2].lines.splice(8, 0,
    line(3, 730, [[40, "18-JUL-2022"], [144, "18-JUL-2022"], [246, "SPLT UW"], [349, "Synthetic Split Security"], [642, "285"], [770, "USD"]]),
    line(3, 725, [[40, "652000003"], [144, "Split"]]));
  const splitParsed = parseDbsConsolidatedPositionedPages(splitPages);
  assert.equal(splitParsed.recognized, true);
  if (splitParsed.recognized) {
    const split = (splitParsed.extraction as { transactions: Array<{ action: string; amount: number | null }> })
      .transactions.find(row => row.action === "SPLIT");
    assert.equal(split?.amount, null);
  }
  const printedTypePages = structuredClone(positionedPages);
  const cashRows = printedTypePages[2].lines;
  cashRows.find(row => row.y === 840)!.items.find(item => item.x === 221)!.text = "Forex (Board Rate)";
  cashRows.find(row => row.y === 820)!.items.find(item => item.x === 221)!.text = "Client Money Transfer";
  cashRows.find(row => row.y === 820)!.items.find(item => item.x === 690)!.x = 610;
  cashRows.splice(3, 0, line(3, 850, [[40, "31-DEC-2025"], [336, "Balance"]]));
  cashRows.find(row => row.y === 740)!.items[0].text = "Fund Transaction";
  cashRows.find(row => row.y === 720)!.items.find(item => item.x === 246)!.text = "OMGSAAU ID(USD)";
  const printedTypeResult = parseDbsConsolidatedPositionedPages(printedTypePages);
  assert.equal(printedTypeResult.recognized, true);
  if (printedTypeResult.recognized) {
    const rows = (printedTypeResult.extraction as { transactions: Array<{ action: string; classification: string | null }> }).transactions;
    assert.deepEqual(rows.map(row => row.action), ["FX_IN", "CASH_TRANSFER_OUT", "SELL", "REDEMPTION"]);
    assert.equal(rows[3].classification, "Mutual Fund");
  }
  const pairedRedemptionPages = structuredClone(positionedPages);
  pairedRedemptionPages[2].lines.find(row => row.y === 700)!.items =
    pairedRedemptionPages[2].lines.find(row => row.y === 700)!.items.filter(item => item.x !== 770);
  const pairedRedemption = parseDbsConsolidatedPositionedPages(pairedRedemptionPages);
  assert.equal(pairedRedemption.recognized, true);
  if (pairedRedemption.recognized) {
    const rows = pairedRedemption.extraction.transactions as Array<{ legKind: string; action: string; amount: number | null; settlementStatus: string }>;
    const security = rows.find(row => row.legKind === "SECURITY" && row.action === "REDEMPTION");
    assert.equal(security?.settlementStatus, "SETTLED");
    assert.equal(security?.amount, 200);
    const normalized = normalizeWealthRegisterPdfExtraction(pairedRedemption.extraction, "dbs-investment-statement");
    assert.ok(normalized?.transactionEvents?.find(row => row.legKind === "SECURITY" && row.action === "REDEMPTION")
      ?.warnings.some(warning => /same-reference printed DBS cash credit/.test(warning)));
  }
  pairedRedemptionPages[2].lines.splice(5, 0,
    line(3, 810, [[40, "03-JAN-2026"], [112, "04-JAN-2026"], [177, "652000002"], [221, "Redemption"], [336, "Different cash receipt"], [690, "25"], [760, "325"]]));
  const ambiguousPair = parseDbsConsolidatedPositionedPages(pairedRedemptionPages);
  assert.equal(ambiguousPair.recognized, true);
  if (ambiguousPair.recognized) {
    const security = (ambiguousPair.extraction.transactions as Array<{ legKind: string; action: string; settlementStatus: string }>)
      .find(row => row.legKind === "SECURITY" && row.action === "REDEMPTION");
    assert.equal(security?.settlementStatus, "UNPRICED");
  }
  const unsupportedPages = structuredClone(positionedPages);
  unsupportedPages[2].lines.find(row => row.y === 840)!.items.find(item => item.x === 221)!.text = "Unknown Movement";
  const needsReview = parseDbsConsolidatedPositionedPages(unsupportedPages);
  assert.equal(needsReview.recognized, true);
  if (needsReview.recognized) {
    const row = (needsReview.extraction.transactions as Array<{ action: string; settlementStatus: string }>)[0];
    assert.equal(row.action, "REVIEW");
    assert.equal(row.settlementStatus, "NEEDS_ACTION");
  }
  const incompletePages = structuredClone(positionedPages);
  incompletePages[0].lines[4].items = incompletePages[0].lines[4].items.filter(item => item.x !== 735);
  assert.throws(
    () => parseDbsConsolidatedPositionedPages(incompletePages),
    /Nothing was staged/,
  );
  const shiftedDatePages = structuredClone(positionedPages);
  const shiftedDate = shiftedDatePages[2].lines[6].items.find(item => item.x === 40);
  assert.ok(shiftedDate);
  shiftedDate.x = 100;
  assert.throws(
    () => parseDbsConsolidatedPositionedPages(shiftedDatePages),
    /Nothing was staged/,
  );
  const orphanedReferencePages = structuredClone(positionedPages);
  orphanedReferencePages[2].lines.splice(6, 1);
  assert.throws(
    () => parseDbsConsolidatedPositionedPages(orphanedReferencePages),
    /Nothing was staged/,
  );
});

test("pending cash and unpriced redemptions remain distinct from settled flows in actual PDFs", async () => {
  const { dbsSettlementPages, dbsPdf } = await import("./test-fixtures/dbs-investment");
  const { extractDbsPositionedPages } = await import("./dbs-consolidated-statement-parser");
  for (const kind of ["pending", "unpriced", "unclear"] as const) {
    const pages = await extractDbsPositionedPages(new Uint8Array(dbsPdf(dbsSettlementPages(kind))));
    const parsed = parseDbsConsolidatedPositionedPages(pages);
    assert.equal(parsed.recognized, true);
    if (!parsed.recognized) continue;
    const transactions = parsed.extraction.transactions as Array<{ settlementStatus: string; amount: number | null; credit: number | null }>;
    assert.equal(transactions.length, 1);
    assert.equal(transactions[0].settlementStatus, kind === "pending" ? "PENDING" : kind === "unclear" ? "NEEDS_ACTION" : "UNPRICED");
    const normalized = normalizeWealthRegisterPdfExtraction(parsed.extraction, "dbs-investment-statement");
    assert.ok(normalized);
    const event = normalized.transactionEvents?.[0];
    assert.equal(event?.settlementStatus, transactions[0].settlementStatus);
    assert.equal(event?.signedCashAmount, null);
    if (kind === "pending") {
      assert.equal(dbsExtractedCashBalancesMatch(parsed.transactionalText!, transactions), true);
      const wrong = structuredClone(transactions);
      wrong[0].settlementStatus = "SETTLED";
      (wrong[0] as any).pendingAfterClose = false;
      assert.equal(dbsExtractedCashBalancesMatch(parsed.transactionalText!, wrong), false);
    } else if (kind === "unpriced") {
      assert.equal(transactions[0].amount, null);
      assert.equal(event?.warnings.some(warning => /unavailable/.test(warning)), true);
    } else {
      assert.equal(event?.action, "REVIEW");
      assert.equal(event?.printedAmount, 75);
    }
  }
});

test("DBS pending cash continues across a repeated page header and a bare closing Balance", async () => {
  const { dbsSettlementPages, dbsPdf } = await import("./test-fixtures/dbs-investment");
  const { extractDbsPositionedPages } = await import("./dbs-consolidated-statement-parser");
  const { tryParseWealthRegisterPdf } = await import("./wealth-register-pdf-parser");
  const pages = dbsSettlementPages("pending-continuation");
  const closing = pages[0].lines.find(row => row.line.includes("Balance in your favour"))!;
  closing.line = "31-AUG-2026 Balance 10.00";
  closing.items = [{ x: 40, text: "31-AUG-2026" }, { x: 336, text: "Balance" }, { x: 775, text: "10.00" }];
  const pdf = dbsPdf(pages);
  const positioned = parseDbsConsolidatedPositionedPages(await extractDbsPositionedPages(new Uint8Array(pdf)));
  assert.equal(positioned.recognized, true);
  if (!positioned.recognized) return;
  const transactions = positioned.extraction.transactions as Array<{ settlementStatus: string; pendingAfterClose: boolean }>;
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0].settlementStatus, "PENDING");
  assert.equal(transactions[0].pendingAfterClose, true);
  assert.equal(dbsExtractedCashBalancesMatch(positioned.transactionalText!, transactions), true);
  const full = await tryParseWealthRegisterPdf(pdf);
  assert.equal(full?.transactionEvents?.[0]?.settlementStatus, "PENDING");
});

test("security redemption printed under Pending settlement is preserved but excluded from the closing quantity", async () => {
  const { dbsSettlementPages, dbsPdf } = await import("./test-fixtures/dbs-investment");
  const { extractDbsPositionedPages } = await import("./dbs-consolidated-statement-parser");
  const { normalizeDbsLrsTransactions, reconcileLrsHoldings } = await import("./dbs-lrs-transactions");
  const pages = dbsSettlementPages("unpriced");
  const lines = pages[0].lines;
  lines.find(row => row.line === "Equity Transaction")!.y = 780;
  const settledPurchase = [
    { page: 1, y: 760, items: [{ x: 40, text: "01-AUG-2026" }, { x: 144, text: "02-AUG-2026" }, { x: 246, text: "US0000000001" }, { x: 349, text: "Synthetic Security" }, { x: 642, text: "1" }, { x: 770, text: "SGD" }], line: "" },
    { page: 1, y: 740, items: [{ x: 40, text: "652008889" }, { x: 144, text: "Buy" }, { x: 770, text: "50.00" }], line: "" },
  ];
  settledPurchase.forEach(row => { row.line = row.items.map(item => item.text).join(" "); lines.push(row); });
  const activity = lines.find(row => row.y === 730)!;
  activity.y = 690;
  activity.items[0].text = "02-SEP-2026";
  activity.line = activity.items.map(item => item.text).join(" ");
  lines.find(row => row.y === 710)!.y = 670;
  lines.push({ page: 1, y: 720, line: "Pending settlement transactions:", items: [{ x: 40, text: "Pending settlement transactions:" }] });
  lines.sort((a, b) => b.y - a.y);
  const parsed = parseDbsConsolidatedPositionedPages(await extractDbsPositionedPages(new Uint8Array(dbsPdf(pages))));
  assert.equal(parsed.recognized, true);
  if (!parsed.recognized) return;
  const normalized = normalizeDbsLrsTransactions(parsed.extraction.transactions as any[]);
  assert.deepEqual(normalized.errors, []);
  assert.deepEqual(normalized.rows.map(row => row.settlementStatus), ["SETTLED", "PENDING"]);
  const holding = { securityCode: "US0000000001", securityName: "Synthetic Security", quantity: 1 };
  assert.equal(reconcileLrsHoldings([{ ...holding, quantity: 0 }], [holding], normalized.rows).reconciled, true);
});

test("a later printed cash settlement reconciles from the last settled close without counting earlier pending activity", async () => {
  const { normalizeDbsLrsTransactions, reconcileLrsCash, economicLrsCashFlows } = await import("./dbs-lrs-transactions");
  const base = { reference: "R-1", transactionDate: "2026-08-20", action: "REDEMPTION",
    currency: "SGD", cashAccount: "MCSA TEST-SGD-1", legKind: "CASH", rowOrdinal: 1, credit: 50 };
  const pending = normalizeDbsLrsTransactions([{ ...base, settlementStatus: "PENDING" }]).rows;
  const later = normalizeDbsLrsTransactions([{ ...base, transactionDate: "2026-09-02", rowOrdinal: 2, settlementStatus: "SETTLED" }]).rows;
  assert.equal(reconcileLrsCash({ "MCSA TEST-SGD-1:SGD": 10 }, { "MCSA TEST-SGD-1:SGD": 10 }, pending).reconciled, true);
  assert.equal(reconcileLrsCash({ "MCSA TEST-SGD-1:SGD": 10 }, { "MCSA TEST-SGD-1:SGD": 60 }, later).reconciled, true);
  assert.equal(reconcileLrsCash({ "MCSA TEST-SGD-1:SGD": 10 }, { "MCSA TEST-SGD-1:SGD": 10 }, later).reconciled, false);
  assert.deepEqual(economicLrsCashFlows(pending), []);
  assert.deepEqual(economicLrsCashFlows(later).map(row => row.amount), [50]);
});

test("an unfamiliar pending cash description remains reviewable and outside closing cash", async () => {
  const { dbsSettlementPages, dbsPdf } = await import("./test-fixtures/dbs-investment");
  const { extractDbsPositionedPages } = await import("./dbs-consolidated-statement-parser");
  const pages = dbsSettlementPages("pending");
  const activity = pages[0].lines.find(row => row.y === 650)!;
  activity.items.find(item => item.x === 270)!.text = "Mystery Event";
  const positioned = await extractDbsPositionedPages(new Uint8Array(dbsPdf(pages)));
  const parsed = parseDbsConsolidatedPositionedPages(positioned);
  assert.equal(parsed.recognized, true);
  if (!parsed.recognized) return;
  const transactions = parsed.extraction.transactions as Array<{ action: string; settlementStatus: string; pendingAfterClose: boolean }>;
  assert.equal(transactions[0].action, "REVIEW");
  assert.equal(transactions[0].settlementStatus, "NEEDS_ACTION");
  assert.equal(transactions[0].pendingAfterClose, true);
  assert.equal(dbsExtractedCashBalancesMatch(parsed.transactionalText!, transactions), true);
});