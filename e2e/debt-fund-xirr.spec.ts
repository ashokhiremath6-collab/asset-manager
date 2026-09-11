import { test, expect } from "@playwright/test";

test("Debt Fund sections and detailed view use the same server XIRR after reload", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/entities", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/debt-fund-consolidated", route => route.fulfill({ json: { holdings: [] } }));
  await page.route("**/api/debt-funds", route => route.fulfill({ json: [{
    id: "one-time", fundName: "One-time fund", category: "Debt", investedAmount: 100,
    currentValue: 121, purchaseDate: "2025-08-28", return1y: 1, ytm: 1,
    performance: { calculatedXirr: 0.21, rateUnit: "fraction", calculationStatus: "ok",
      basis: "One-time purchase", asOfDate: "2026-08-28", terminalValue: 121 },
  }, {
    id: "missing-date", fundName: "Missing-date fund", category: "Other", investedAmount: 100,
    currentValue: 121, purchaseDate: null, return1y: 1, ytm: 1,
    performance: { calculatedXirr: null, rateUnit: "fraction", calculationStatus: "incomplete" },
  }] }));
  await page.goto("/debt-funds-test.html");
  await expect(page.getByTestId("row-df-holding-one-time").getByRole("cell").nth(1)).toHaveText("21.00%");
  await expect(page.getByTestId("row-df-group-Debt")).toContainText("21.00%");
  await expect(page.getByTestId("row-df-holding-missing-date").getByRole("cell").nth(1)).toHaveText("—");
  await expect(page.getByTestId("debt-xirr-basis")).toContainText("one purchase");
  await page.getByTestId("button-df-view-flat").click();
  await expect(page.getByRole("row").filter({ hasText: "One-time fund" })).toContainText("21.00%");
  await page.reload();
  await page.getByTestId("button-df-view-chevron").click();
  await expect(page.getByTestId("row-df-holding-one-time")).toContainText("21.00%");
});