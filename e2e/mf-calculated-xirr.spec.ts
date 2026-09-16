import { expect, test } from "@playwright/test";
import { calculateMfPortfolioXirr, type MfPortfolioPosition } from "../shared/mf-portfolio-xirr";

test("MF headline and owner subtotals use combined flows and follow the owner filter", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2025-01-01T12:00:00Z"));
  const positions: MfPortfolioPosition[] = [
    { id: "old", companyName: "Older Equity Fund", entityId: "a", entityName: "Owner A", portfolioId: "p", currency: "INR",
      valuationDate: "2025-01-01", ledgerIds: [], reason: null,
      flows: [{ date: "2020-01-01", amount: -1000 }, { date: "2025-01-01", amount: 2000 }] },
    { id: "new", companyName: "Recent Equity Fund", entityId: "a", entityName: "Owner A", portfolioId: "p", currency: "INR",
      valuationDate: "2025-01-01", ledgerIds: [], reason: null,
      flows: [{ date: "2024-01-01", amount: -10000 }, { date: "2025-01-01", amount: 11000 }] },
    { id: "other", companyName: "Other Equity Fund", entityId: "b", entityName: "Owner B", portfolioId: "p", currency: "INR",
      valuationDate: "2025-01-01", ledgerIds: [], reason: null,
      flows: [{ date: "2024-01-01", amount: -5000 }, { date: "2025-01-01", amount: 7000 }] },
  ];
  const holdings = positions.map(p => ({ ...p, currentValue: p.flows![1].amount, purchaseValue: -p.flows![0].amount,
    quantity: 100, irr: 99, asOfDate: "2025-01-01" }));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/entities", route => route.fulfill({ json: [{ id: "a", name: "Owner A" }, { id: "b", name: "Owner B" }] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios", route => route.fulfill({ json: [{ id: "p", name: "Funds", type: "MUTUAL_FUND", currency: "INR" }] }));
  await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: { runs: [], openExceptions: [], entityCoverage: [] } }));
  await page.route("**/api/portfolios/mf-consolidated", route => route.fulfill({ json: {
    holdings, performancePositions: positions, totalValue: 20000, entityBreakdown: {}, portfolioCount: 1,
  } }));
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("funds");
  const headline = page.getByTestId("text-mf-portfolio-xirr");
  await expect(headline).toHaveText(`${calculateMfPortfolioXirr(positions, new Date("2025-01-01T12:00:00Z")).value!.toFixed(2)}%`);
  await expect(page.getByTestId("row-mf-group-Owner A")).toContainText(`${calculateMfPortfolioXirr(positions.slice(0, 2), new Date("2025-01-01T12:00:00Z")).value!.toFixed(2)}%`);
  await page.getByTestId("select-mf-scope").click();
  await page.getByRole("option", { name: "Owner A", exact: true }).click();
  await expect(headline).toHaveText(`${calculateMfPortfolioXirr(positions.slice(0, 2), new Date("2025-01-01T12:00:00Z")).value!.toFixed(2)}%`);
  await expect(page.getByTestId("row-mf-group-Owner B")).toHaveCount(0);
  positions[0].valuationDate = "2024-12-31";
  positions[0].flows![1].date = "2024-12-31";
  await page.reload();
  await page.getByTestId("fixture-asset").selectOption("funds");
  await expect(page.getByTestId("text-mf-xirr-estimate")).toContainText("available NAV and statement valuations");
  await expect(headline).not.toHaveText("Unavailable");
  positions[0].valuationDate = "2024-12-30";
  positions[0].flows![1].date = "2024-12-30";
  await page.reload();
  await page.getByTestId("fixture-asset").selectOption("funds");
  await expect(headline).toHaveText(`${calculateMfPortfolioXirr(positions, new Date("2025-01-01T12:00:00Z")).value!.toFixed(2)}%`);
  await expect(page.getByTestId("text-mf-xirr-estimate")).toContainText("2024-12-30");
  await page.clock.setFixedTime(new Date("2026-09-15T12:00:00Z"));
  positions.forEach((p, index) => {
    p.valuationDate = index === 0 ? "2026-09-04" : "2026-09-15";
    p.flows![1].date = p.valuationDate;
  });
  await page.reload();
  await page.getByTestId("fixture-asset").selectOption("funds");
  await expect(headline).not.toHaveText("Unavailable");
  await expect(page.getByTestId("text-mf-xirr-estimate")).toContainText("2026-09-04 to 2026-09-15");
  await page.screenshot({ path: "/tmp/mf-portfolio-xirr.png" });
});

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
  const valuationNote = row.getByTestId("valuation-status");
  for (const width of [1280, 1024, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(valuationNote).toBeVisible();
    const layout = await valuationNote.evaluate(element => ({
      width: element.getBoundingClientRect().width,
      textHeight: element.querySelector("span")!.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(element).lineHeight),
      overflow: element.scrollWidth > element.clientWidth,
    }));
    expect(layout.width).toBeLessThanOrEqual(160);
    expect(layout.textHeight).toBeGreaterThan(layout.lineHeight * 1.5);
    expect(layout.overflow).toBe(false);
  }
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.screenshot({ path: "/tmp/valuation-note-wrapped.png" });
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