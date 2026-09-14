import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
const fixtureUrl = "/mutual-funds-cas-import-test.html";
const entities = [{ id: "a", name: "Owner Alpha" }, { id: "b", name: "Owner Beta" }];
const fixtureHolding = (id: string, companyName: string, currentValue: number, entityId = "a") => ({
  id, companyName, currentValue, purchaseValue: currentValue, gainValue: 0, gainPct: 0,
  quantity: 100, avgCost: currentValue / 100, marketPrice: currentValue / 100, currency: "INR",
  portfolioId: "mixed", portfolioName: "Mixed source portfolio", entityId,
  entityName: entities.find(e => e.id === entityId)!.name, asOfDate: "2026-09-09",
});

async function setup(page: Page) {
  const state = {
    holdings: [
      { ...fixtureHolding("nifty", "Nippon India ETF Nifty BEES", 60000), isin: "INF000A01023" },
      fixtureHolding("sensex", "SBI ETF Sensex", 40000, "b"),
      fixtureHolding("fund", "HDFC Flexi Cap Fund Direct Growth", 200000),
      fixtureHolding("liquid", "Nippon India ETF Liquid BeES", 10000),
    ] as any[],
    writes: [] as any[],
  };
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json(entities)));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/mf-reconciliations", route => route.fulfill(json({ runs: [], openExceptions: [], entityCoverage: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([
    { id: "mixed", name: "Mixed source portfolio", type: "MUTUAL_FUND", entityId: "a" },
  ])));
  await page.route("**/api/portfolios/mf-consolidated", route => route.fulfill(json({
    holdings: state.holdings, totalValue: 310000, totalSchemes: state.holdings.length,
    entityBreakdown: {}, portfolioCount: 1,
  })));
  await page.route("**/api/holding-corrections/equity_holding/nifty", async route => {
    if (route.request().method() === "GET") return route.fulfill(json({ version: 0, sourceKind: "IMPORTED" }));
    state.writes.push(route.request().postDataJSON());
    state.holdings[0].isin = route.request().postDataJSON().changes.isin;
    return route.fulfill(json({ version: 1 }));
  });
  return state;
}

test("equity ETFs have an exclusive section with matching list and portfolio totals", async ({ page }, testInfo) => {
  const state = await setup(page);
  await page.goto(`${fixtureUrl}?view=equity-etfs`);
  await expect(page.getByTestId("text-mf-title")).toHaveText("Equity ETFs");
  await expect(page.getByTestId("row-mf-holding-nifty")).toBeVisible();
  await expect(page.getByTestId("row-mf-holding-sensex")).toBeVisible();
  await expect(page.getByTestId("row-mf-holding-fund")).toHaveCount(0);
  await expect(page.getByTestId("row-mf-holding-liquid")).toHaveCount(0);
  await expect(page.getByTestId("text-mf-family-total")).toHaveText("₹1.00 L");
  await expect(page.getByTestId("text-mf-list-total")).toHaveText("₹1.00 L");
  await expect(page.getByText("ISIN: INF000A01023", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("equity-etfs-desktop.png") });
  await page.getByTestId("button-mf-view-cards").click();
  await expect(page.getByTestId("text-mf-value-mixed")).toHaveText("₹1.00 L");
  await expect(page.getByTestId("text-mf-schemes-mixed")).toHaveText("2");

  await page.goto(fixtureUrl);
  await expect(page.getByTestId("row-mf-holding-nifty")).toHaveCount(0);
  await expect(page.getByTestId("row-mf-holding-sensex")).toHaveCount(0);
  await expect(page.getByTestId("row-mf-holding-fund")).toBeVisible();
  await expect(page.getByTestId("text-mf-family-total")).toHaveText("₹2.10 L");
  await expect(page.getByRole("link", { name: "View Equity ETFs", exact: true })).toHaveAttribute("href", "/equity-etfs");
  await page.getByTestId("button-mf-view-cards").click();
  await expect(page.getByTestId("text-mf-value-mixed")).toHaveText("₹2.10 L");
  expect(state.writes).toHaveLength(0);
});

test("ETF owner scope, mobile ISIN editing, and empty state preserve the source holding", async ({ page }, testInfo) => {
  const state = await setup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${fixtureUrl}?view=equity-etfs`);
  await page.getByTestId("select-mf-scope").click();
  await page.getByRole("option", { name: "Owner Alpha", exact: true }).click();
  await expect(page.getByTestId("row-mf-holding-sensex")).toHaveCount(0);
  await expect(page.getByTestId("text-mf-family-total")).toHaveText("₹60,000");
  await page.getByTestId("row-mf-holding-nifty").getByRole("button", { name: /actions/i }).click();
  await page.getByTestId("menuitem-mf-isin-nifty").click();
  await page.getByLabel("ISIN", { exact: true }).fill("INF000A01024");
  await page.getByTestId("input-correction-reason").fill("Correct fixture identifier");
  await expect.poll(async () => {
    const box = await page.getByTestId("dialog-edit-holding").boundingBox();
    return !!box && box.x >= 0 && box.x + box.width <= 390;
  }).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("equity-etfs-mobile-edit.png") });
  await page.getByRole("button", { name: "Save ISIN", exact: true }).click();
  await expect(page.getByText("ISIN: INF000A01024", { exact: true })).toBeVisible();
  expect(state.writes).toEqual([{ expectedVersion: 0, reason: "Correct fixture identifier", changes: { isin: "INF000A01024" } }]);
  await expect(page.getByTestId("text-mf-family-total")).toHaveText("₹60,000");
  state.holdings = state.holdings.filter(h => h.id === "fund" || h.id === "liquid");
  await page.reload();
  await expect(page.getByTestId("fund-section-empty")).toContainText("No equity etfs match this filter");
  await expect(page.getByTestId("text-mf-family-total")).toHaveCount(0);
});

test("ETF details use saved-history XIRR without imported return or statement comparison", async ({ page }) => {
  const state = await setup(page);
  const performance = {
    presentation: "calculated-only", rateUnit: "percentage-points",
    calculatedXirr: -10.8, reportedXirr: -6.25, variancePercentagePoints: -4.55,
    reportedAsOfDate: "2026-08-02", asOfDate: "2026-09-11",
    calculationStatus: "ok", includedFlowCount: 2,
    calculationBasis: "Calculated from the saved purchase date and purchase value, plus the dated NAV valuation. Updates when you add or change transactions.",
  };
  state.holdings[0].performance = performance;
  state.holdings[0].irr = -10.8;
  await page.route("**/api/holdings/nifty/performance", route => route.fulfill(json(performance)));
  await page.goto(`${fixtureUrl}?view=equity-etfs`);
  await page.getByTestId("row-mf-holding-nifty").getByText("Nippon India ETF Nifty BEES", { exact: true }).click();
  const comparison = page.getByRole("dialog").getByTestId("asset-performance-comparison");
  await expect(comparison).toContainText("Investment XIRR");
  await expect(comparison).toContainText("-10.80%");
  await expect(comparison).toContainText("NAV valuation 11-09-26");
  await expect(comparison).toContainText("Updates when you add or change transactions");
  await expect(comparison).not.toContainText("Reported XIRR");
  await expect(comparison).not.toContainText("Statement 02-08-26");
  await expect(comparison).not.toContainText("-6.25%");
  await expect(comparison).not.toContainText("Variance");
  await expect(comparison).not.toContainText("assumes no intervening");
});