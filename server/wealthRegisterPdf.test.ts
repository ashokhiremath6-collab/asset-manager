import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeWealthRegisterPdfExtraction,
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