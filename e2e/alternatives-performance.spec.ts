import { expect, test } from "@playwright/test";

test("only calculated net XIRRs appear; combined/category rates are not averages", async ({ page }) => {
  let missing = false;
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/alternatives-list", route => route.fulfill({ json: [200, 100].map((value, index) => ({
    id: `alt-${index}`, name: `Test investment ${index}`, category: "Invits", currency: "INR",
    entityName: "Test Owner", latestValue: value, irr: 99, statedIrr: 99,
    asOfDate: "2026-01-01", performance: {
      calculationStatus: missing && index === 0 ? "incomplete" : "ok",
      calculatedPostTaxXirr: missing && index === 0 ? null : value / 100 - 1,
      calculatedXirr: missing && index === 0 ? null : value / 100 - 1,
      reportedXirr: 0.99, rateUnit: "fraction", asOfDate: "2026-01-01",
      xirrCashFlows: [{ date: "2025-01-01", amount: -100 }, { date: "2026-01-01", amount: value }],
    },
  })) }));
  await page.goto("/alternatives-performance-test.html");
  await expect(page.getByTestId("text-alternatives-blended-xirr")).toHaveText("50.00%");
  await expect(page.getByTestId("row-alt-group-Invits")).toContainText("50.00%");
  await expect(page.getByTestId("row-alt-holding-alt-0").getByRole("cell").nth(1)).toHaveText("100.00%");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByTestId("text-alternative-irr-alt-0")).toHaveText("100.0%");
  missing = true;
  await page.reload();
  await expect(page.getByTestId("text-alternatives-blended-xirr")).toHaveText("Unavailable");
  await expect(page.getByText(/1 of 2 investments have usable/)).toBeVisible();
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await expect(page.getByTestId("row-alt-holding-alt-0").getByRole("cell").nth(1)).toHaveText("—");
  await expect(page.getByTestId("row-alt-group-Invits").getByRole("cell").nth(1)).toHaveText("—");
  await expect(page.getByTestId("alternative-xirr-basis")).toContainText("Missing payouts are not inferred");
});