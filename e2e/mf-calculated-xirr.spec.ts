import { expect, test } from "@playwright/test";

test("MF table displays calculated return and keeps reported return separate in details", async ({ page }) => {
  const performance = {
    rateUnit: "percentage-points", calculatedXirr: -1.45, reportedXirr: 8.2,
    reportedAsOfDate: "2026-08-02", asOfDate: "2026-09-10", calculationStatus: "ok",
    includedFlowCount: 2,
    calculationBasis: "Dated purchase value and latest valuation; assumes no intervening cash flows because none are recorded.",
  };
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios", route => route.fulfill({ json: [
    { id: "portfolio-test", name: "Equity MFs", type: "MUTUAL_FUND", currency: "INR" },
  ] }));
  await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: { runs: [], openExceptions: [], entityCoverage: [] } }));
  await page.route("**/api/portfolios/mf-consolidated", route => route.fulfill({ json: {
    holdings: [{
      id: "nippon-test", companyName: "Nippon India Large Cap Fund-Direct Growth", entityName: "Test Owner",
      portfolioName: "Equity MFs", portfolioId: "portfolio-test", currency: "INR",
      purchaseDate: "30-Sept-2024", purchaseValue: 21798836, quantity: 214878,
      currentValue: 21186970.8, marketPrice: 98.6, asOfDate: "10-Sep-2026",
      livePriced: true, irr: -1.45, reportedXirr: 8.2, performance,
      gainValue: -611865.2, gainPct: -2.806871,
    }], totalValue: 21186970.8, entityBreakdown: {}, portfolioCount: 1,
  } }));
  await page.route("**/api/holdings/nippon-test/performance", route => route.fulfill({ json: performance }));
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("funds");
  const row = page.locator("tr").filter({ hasText: "Nippon India Large Cap Fund-Direct Growth" });
  await expect(row).toContainText("-1.45%");
  await expect(row).toContainText("-2.81%");
  await expect(row).toContainText("30-09-24");
  await expect(row).not.toContainText("8.20%");
  await row.getByText("Nippon India Large Cap Fund-Direct Growth", { exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("assumes no intervening cash flows");
  await expect(page.getByRole("dialog")).toContainText("8.20%");
  await expect(page.getByRole("dialog")).toContainText("-1.45%");
});