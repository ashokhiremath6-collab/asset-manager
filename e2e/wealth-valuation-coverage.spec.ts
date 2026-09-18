import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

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