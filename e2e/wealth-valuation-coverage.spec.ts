import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test("Dashboard bridge displays fund and ETF contributions, assumptions and excluded fund evidence", async ({ page }) => {
  await commonRoutes(page);
  await page.route("**/api/dashboard*", route => route.fulfill(json({
    hasSnapshot: true, totalValue: 2000, knownValueInr: 2000, valuationComplete: true,
    portfolioCount: 1, holdingsCount: 2, privateInvestmentsCount: 0,
    typeBreakdown: {}, entityBreakdown: {}, portfolioBreakdown: [],
  })));
  await page.route("**/api/dashboard/activity*", route => route.fulfill(json({ items: [] })));
  await page.route("**/api/dashboard/classification*", route => route.fulfill(json({})));
  const totals = { currency: "INR", startValue: 1000, endValue: 2000, invested: 0,
    withdrawn: 0, gain: 1000, totalDelta: 1000, investmentCount: 1, excludedCount: 1, complete: false };
  await page.route("**/api/dashboard/bridge*", route => route.fulfill(json({
    startDate: "2025-09-22", openingDate: "2025-09-22", endDate: "2026-09-02",
    totals: { ...totals, startValue: 1100, endValue: 2120, gain: 1020, totalDelta: 1020, investmentCount: 2 },
    currencyTotals: [{ ...totals, startValue: 1100, endValue: 2120, gain: 1020, totalDelta: 1020, investmentCount: 2 }], excludedAssetClasses: [],
    warnings: ["Equity Mutual Funds: 2 positions use saved units, purchase dates and values. This is the same basis as the fund section; no transactions were created."],
    assetClasses: [{ ...totals, assetClass: "Mutual Funds", details: [
      { key: "fund", name: "Verified Test Fund", status: "ok", entityName: "Owner A",
        startValue: 1000, endValue: 2000, gain: 1000, reasons: [] },
      { key: "gap", name: "UTI MEPUS", status: "unavailable", entityName: "Owner A",
        startValue: null, endValue: null, gain: null, reasons: ["Verified NAV unavailable on or within seven days before the requested date."] },
    ] }, { ...totals, assetClass: "Equity ETFs", startValue: 100, endValue: 120, gain: 20, totalDelta: 20,
      complete: true, excludedCount: 0, details: [
        { key: "etf", name: "Nifty ETF", status: "ok", entityName: "Owner A",
          startValue: 100, endValue: 120, gain: 20, reasons: [] },
      ] }, { ...totals, assetClass: "Fixed Income", startValue: 100, endValue: 120, gain: 20, totalDelta: 20,
        details: [
          { key: "fixed", name: "Verified Government Bond", status: "ok", entityName: "Owner A",
            startValue: 100, endValue: 120, gain: 20, reasons: [] },
          { key: "fixed-gap", name: "Unresolved Deposit", status: "unavailable", entityName: "Owner A",
            startValue: null, endValue: null, gain: null, reasons: ["Recorded fixed-income valuation unavailable."] },
        ] }, { ...totals, assetClass: "Short-Term Funds", startValue: 100, endValue: 120, gain: 20, totalDelta: 20,
        details: [
          { key: "stf", name: "Verified Liquid Fund", status: "ok", entityName: "Owner A",
            startValue: 100, endValue: 120, gain: 20, reasons: [] },
          { key: "stf-gap", name: "Unresolved Short-Term Fund", status: "unavailable", entityName: "Owner A",
            startValue: null, endValue: null, gain: null, reasons: ["This entry was removed, not sold."] },
        ] }, { ...totals, assetClass: "Debt Funds", startValue: 100, endValue: 120, gain: 20, totalDelta: 20,
        details: [
          { key: "debt", name: "Verified Bond Fund", status: "ok", entityName: "Owner A",
            startValue: 100, endValue: 120, gain: 20, reasons: [] },
          { key: "debt-gap", name: "Unresolved Debt Fund", status: "unavailable", entityName: "Owner A",
            startValue: null, endValue: null, gain: null, reasons: ["Recorded debt cash flows lack verified unit movements."] },
        ] }],
  })));
  await page.goto("/wealth-coverage-test.html?view=dashboard");
  await page.getByRole("button", { name: "Bridge", exact: true }).click();
  await expect(page.getByText(/Equity Mutual Funds: 2 positions use saved units/)).toBeVisible();
  await page.getByRole("button", { name: /Mutual Funds.*needs review/ }).click();
  await expect(page.getByText("Verified Test Fund", { exact: true })).toBeVisible();
  await expect(page.getByText("UTI MEPUS", { exact: true })).toBeVisible();
  await expect(page.getByText(/Verified NAV unavailable on or within seven days/)).toBeVisible();
  await page.getByRole("button", { name: /Equity ETFs/ }).click();
  await expect(page.getByText("Nifty ETF", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Debt Funds/ }).click();
  await expect(page.getByText("Verified Bond Fund", { exact: true })).toBeVisible();
  await expect(page.getByText("Recorded debt cash flows lack verified unit movements.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Short-Term Funds/ }).click();
  await expect(page.getByText("Verified Liquid Fund", { exact: true })).toBeVisible();
  await expect(page.getByText("This entry was removed, not sold.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Fixed Income/ }).click();
  await expect(page.getByText("Verified Government Bond", { exact: true })).toBeVisible();
  await expect(page.getByText("Recorded fixed-income valuation unavailable.", { exact: true })).toBeVisible();
  await page.screenshot({ path: "/tmp/mf-total-bridge.png", fullPage: true });
});

async function commonRoutes(page: Page) {
  await page.route("**/api/**", route => route.fulfill(json({})));
  await page.route("**/api/entities", route => route.fulfill(json([])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
}

const group = {
  id: "family-a",
  name: "Family A",
  color: "#6366f1",
  displayOrder: 1,
  isConsolidated: false,
  totalInvested: 70000,
  totalCurrent: 85000,
  gain: 15000,
  gainPct: 21.43,
  assets: [{ type: "DIRECT_EQUITY", label: "Direct Equity", value: 85000 }],
  portfolios: [],
};

test("Dashboard labels incomplete wealth as a known INR subtotal", async ({ page }) => {
  await commonRoutes(page);
  await page.route("**/api/dashboard/classification*", route => route.fulfill(json({})));
  await page.route("**/api/dashboard/bridge*", route => route.fulfill(json({ assetClasses: [], warnings: [] })));
  await page.route("**/api/dashboard/activity*", route => route.fulfill(json({ items: [] })));
  await page.route("**/api/dashboard*", route => route.fulfill(json({
    hasSnapshot: true,
    totalValue: 85000,
    knownValueInr: 85000,
    valuationComplete: false,
    valuationWarnings: ["Meta Platforms is missing a USD/INR close."],
    portfolioCount: 1,
    holdingsCount: 1,
    privateInvestmentsCount: 0,
    typeBreakdown: {},
    entityBreakdown: {},
    portfolioBreakdown: [],
  })));
  await page.goto("/wealth-coverage-test.html?view=dashboard");
  await expect(page.getByTestId("dashboard-valuation-incomplete")).toContainText("Complete INR valuation unavailable");
  await expect(page.getByTestId("dashboard-valuation-incomplete")).toContainText("Meta Platforms is missing a USD/INR close");
  await expect(page.getByTestId("card-total-value")).toContainText("Known INR subtotal");
  await expect(page.getByTestId("text-total-value")).toContainText("₹85,000");
  await expect(page.getByTestId("card-total-value")).not.toContainText("Total Investments");
  await expect(page.getByTestId("text-total-value")).not.toContainText("₹0");
});

test("Family Summary labels global incomplete coverage without per-group claims", async ({ page }) => {
  await commonRoutes(page);
  await page.route("**/api/family-groups/summary", route => route.fulfill(json({
    groups: [group],
    consolidated: { ...group, id: "consolidated", name: "All Family", isConsolidated: true },
    unassigned: [],
    knownValueInr: 85000,
    valuationComplete: false,
    valuationWarnings: ["One SGD holding has no dated INR rate."],
  })));
  await page.goto("/wealth-coverage-test.html?view=family");
  await expect(page.getByTestId("family-valuation-incomplete")).toContainText("Complete INR valuation unavailable");
  await expect(page.getByTestId("family-valuation-incomplete")).toContainText("₹85,000");
  await expect(page.getByTestId("family-valuation-incomplete")).toContainText("One SGD holding has no dated INR rate");
  await expect(page.getByText("Known INR subtotal", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Total Family Wealth", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("family-valuation-incomplete")).not.toContainText("₹0");
});

test("legacy complete payloads keep their original total labels", async ({ page }) => {
  await commonRoutes(page);
  await page.route("**/api/dashboard/classification*", route => route.fulfill(json({})));
  await page.route("**/api/dashboard/bridge*", route => route.fulfill(json({ assetClasses: [], warnings: [] })));
  await page.route("**/api/dashboard/activity*", route => route.fulfill(json({ items: [] })));
  await page.route("**/api/dashboard*", route => route.fulfill(json({
    hasSnapshot: true,
    totalValue: 85000,
    portfolioCount: 1,
    holdingsCount: 1,
    typeBreakdown: {},
    entityBreakdown: {},
    portfolioBreakdown: [],
  })));
  await page.route("**/api/family-groups/summary", route => route.fulfill(json({
    groups: [group],
    consolidated: { ...group, id: "consolidated", name: "All Family", isConsolidated: true },
    unassigned: [],
  })));
  await page.goto("/wealth-coverage-test.html?view=dashboard");
  await expect(page.getByTestId("dashboard-valuation-incomplete")).toHaveCount(0);
  await expect(page.getByTestId("card-total-value")).toContainText("Total Investments");
  await expect(page.getByTestId("text-total-value")).toContainText("₹85,000");
  await page.goto("/wealth-coverage-test.html?view=family");
  await expect(page.getByTestId("family-valuation-incomplete")).toHaveCount(0);
  await expect(page.getByText("Total Family Wealth", { exact: true })).toBeVisible();
});

test("array-backed visible rows still render valuation coverage", async ({ page }) => {
  await commonRoutes(page);
  await page.route("**/api/dashboard/classification*", route => route.fulfill(json({})));
  await page.route("**/api/dashboard/bridge*", route => route.fulfill(json({ assetClasses: [], warnings: [] })));
  await page.route("**/api/dashboard/activity*", route => route.fulfill(json({ items: [] })));
  await page.route("**/api/dashboard*", route => route.fulfill(json({
    hasSnapshot: true,
    totalValue: 150,
    portfolioCount: 1,
    holdingsCount: 2,
    privateInvestmentsCount: 0,
    typeBreakdown: {},
    entityBreakdown: {},
    portfolioBreakdown: [],
    topPositions: [
      {
        id: "dated",
        name: "Dated stock",
        currentValue: 100,
        valuation: {
          value: 100,
          currency: "INR",
          asOfDate: "2026-09-15",
          source: "market-close",
          status: "current",
          expectedDate: "2026-09-15",
          reason: null,
        },
      },
      { id: "unknown", name: "Unknown valuation", currentValue: 50 },
    ],
  })));
  await page.goto("/wealth-coverage-test.html?view=dashboard");
  const notice = page.getByTestId("valuation-coverage-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute("data-valuation-current-live", "1");
  await expect(notice).toContainText("1/1 market/NAV values up to date");
  await expect(notice).toContainText("1 valuations need dates");
});