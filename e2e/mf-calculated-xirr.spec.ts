import { expect, test } from "@playwright/test";

test("MF performance shows app-calculated XIRR and NAV date, never imported return comparisons", async ({ page }) => {
  const performance = {
    presentation: "calculated-only",
    rateUnit: "percentage-points", calculatedXirr: -1.45, reportedXirr: 8.2,
    reportedAsOfDate: "2026-08-02", asOfDate: "2026-09-10", calculationStatus: "ok",
    reportedReturnLabel: "Imported return (unverified)", reportedReturnComparable: false,
    reportedSourceDetail: "Source: MF Excel Import · Original column: IRR %. Source row valuation: 31-07-26. Import snapshot: 02-08-26 (not a document date). Not a verified personal XIRR. This figure does not establish that an original document is stored in the vault.",
    includedFlowCount: 2,
    calculationBasis: "Calculated from the saved purchase date and purchase value, plus the dated NAV valuation. Updates when you add or change transactions.",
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
  await expect(page.getByRole("dialog")).toContainText("Updates when you add or change transactions");
  await expect(page.getByRole("dialog")).not.toContainText("8.20%");
  await expect(page.getByRole("dialog")).toContainText("-1.45%");
  await expect(page.getByRole("dialog")).toContainText("Investment XIRR");
  await expect(page.getByRole("dialog")).toContainText("NAV valuation 10-09-26");
  await expect(page.getByRole("dialog")).not.toContainText("Imported return (unverified)");
  await expect(page.getByRole("dialog")).not.toContainText("Variance");
  await expect(page.getByRole("dialog")).not.toContainText("Statement 02-08-26");
  await expect(page.getByRole("dialog")).not.toContainText("percentage points below");
});