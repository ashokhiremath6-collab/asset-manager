import { expect, test } from "@playwright/test";

test("Debt Funds replaces six summary cards with individual annualised returns", async ({ page }) => {
  const funds = [
    { id: "positive", fundName: "Positive fund", entityId: "owner", sourceFolio: "123",
      category: "Debt", investedAmount: 100, currentValue: 110, return1y: 5,
      performance: { calculatedXirr: 0.0764, rateUnit: "fraction", asOfDate: "2026-09-30" } },
    { id: "zero", fundName: "Zero fund", entityId: "owner", category: "Debt",
      investedAmount: 100, currentValue: 100, return1y: 0,
      performance: { calculatedXirr: 0, rateUnit: "fraction", asOfDate: "2026-09-30" } },
    { id: "negative", fundName: "Negative fund", entityId: "owner", category: "Debt",
      investedAmount: 100, currentValue: 95, return1y: -5,
      performance: { calculatedXirr: -5.5, rateUnit: "percentage-points", asOfDate: "2026-09-30" } },
    { id: "missing", fundName: "Missing history", entityId: "owner", category: "Debt",
      investedAmount: 100, currentValue: 100, return1y: 5,
      performance: { calculatedXirr: null, unavailableReason: "Missing purchase date." } },
    { id: "closed", fundName: "Exited fund", entityId: "owner", category: "Debt",
      investedAmount: 0, currentValue: 0, units: 0, return1y: 5 },
  ];
  const writes: string[] = [];
  await page.route("**/api/**", route => {
    if (route.request().method() !== "GET") writes.push(route.request().url());
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === "/api/debt-funds" ? funds
      : path === "/api/entities" ? [{ id: "owner", name: "Owner" }] : [] });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("debt");
  const card = page.getByTestId("card-fund-yields");
  await expect(card).toBeVisible();
  await expect(card).toContainText("not a fixed coupon");
  await expect(page.getByTestId("text-fund-yield-positive")).toHaveText("7.64%");
  await expect(page.getByTestId("text-fund-yield-zero")).toHaveText("0.00%");
  await expect(page.getByTestId("text-fund-yield-negative")).toHaveText("-5.50%");
  await expect(page.getByTestId("text-fund-yield-missing")).toHaveText("Unavailable");
  await expect(page.getByTestId("fund-yield-positive")).toContainText("Owner · Folio: 123");
  await expect(page.getByTestId("fund-yield-positive")).toContainText("30-09-26");
  await expect(page.getByTestId("fund-yield-missing")).toContainText("Missing purchase date.");
  await expect(page.getByTestId("fund-yield-closed")).toHaveCount(0);
  for (const id of ["total-invested", "current-value", "total-returns", "avg-ytm", "avg-duration", "avg-maturity"]) {
    await expect(page.getByTestId(`card-${id}`)).toHaveCount(0);
  }
  expect(writes).toEqual([]);
});
