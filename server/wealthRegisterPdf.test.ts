import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeWealthRegisterPdfExtraction,
  extractDbsPortfolioDetailsText,
  supportedWealthRegisterPdfKind,
} from "./wealth-register-pdf-parser";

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