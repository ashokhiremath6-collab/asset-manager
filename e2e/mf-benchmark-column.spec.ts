import { expect, test } from "@playwright/test";

for (const [fund, benchmark, colour] of [
  [12, 15, "text-red-600"], [18, 15, "text-emerald-600"],
  [15, 15, "text-foreground"], [-5, -10, "text-emerald-600"],
  [12, null, "text-foreground"],
] as const) {
  test(`fund ${fund} vs benchmark ${benchmark} shows ${colour}`, async ({ page }) => {
    await page.route("**/api/**", route => route.fulfill({ json: [] }));
    await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
    await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: { runs: [], openExceptions: [], entityCoverage: [] } }));
    await page.route("**/api/portfolios", route => route.fulfill({ json: [{ id: "p", name: "MF", type: "MUTUAL_FUND" }] }));
    await page.route("**/api/portfolios/mf-consolidated", route => route.fulfill({ json: {
      holdings: [{
        id: "fund", companyName: "Test Fund", portfolioId: "p", entityName: "Owner",
        currency: "INR", currentValue: 110, purchaseValue: 100, irr: fund,
        performance: { asOfDate: "2026-09-10", benchmark: {
          name: "Test TRI", xirr: benchmark, asOfDate: "2026-09-10", matchedCashFlows: benchmark != null,
        } },
      }], totalValue: 110, portfolioCount: 1, entityBreakdown: {},
    } }));
    await page.goto("/asset-entry-menu-test.html");
    await page.getByTestId("fixture-asset").selectOption("funds");
    await expect(page.getByRole("columnheader", { name: "Benchmark XIRR %" })).toBeVisible();
    await expect(page.getByTestId("text-mf-xirr-fund")).toHaveClass(new RegExp(colour));
    await expect(page.getByTestId("text-mf-benchmark-fund")).toContainText(benchmark == null ? "Unavailable" : `${benchmark.toFixed(2)}%`);
    const widths = await page.locator("table").evaluateAll(tables => tables.map(table =>
      [...table.querySelectorAll("tr")].map(row => row.children.length)));
    for (const table of widths) expect(new Set(table).size).toBe(1);
  });
}