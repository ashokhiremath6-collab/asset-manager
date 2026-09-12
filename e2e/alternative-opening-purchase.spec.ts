import { expect, test } from "@playwright/test";

test("saved opening purchase is visible, counted once, and not presented as a new ledger entry", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/test-alt", route => route.fulfill({ json: {
    id: "test-alt", name: "Test Yield Fund", type: "ALTERNATIVES", currency: "INR",
  } }));
  await page.route("**/api/portfolios/test-alt/cash-flows", route => route.fulfill({ json: [
    { id: "distribution", date: "2026-08-01", amount: 156007.5, type: "DISTRIBUTION" },
  ] }));
  await page.route("**/api/portfolios/test-alt/real-irr", route => route.fulfill({ json: {
    totalInvested: 6195338, totalReturned: 156007.5, currentValue: 6473544,
    absoluteGain: 434213.5, calculatedXirr: .41, calculatedPostTaxXirr: .41,
    reportedXirr: .2533, calculationStatus: "ok", includedFlowCount: 2,
    asOfDate: "2026-08-04", openingPurchaseUsed: { date: "2026-05-25", amount: 6195338 },
    calculationBasis: "Saved holding purchase value plus recorded flows. Assumes one opening investment and no unrecorded intervening flows.",
  } }));
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("alternativeDetail");
  await expect(page.getByTestId("saved-opening-purchase")).toContainText("61.95");
  await expect(page.getByTestId("saved-opening-purchase")).toContainText("not another investment");
  await expect(page.getByText(/Assumes one opening investment/)).toBeVisible();
  await expect(page.getByText("Complete dated history was used", { exact: false })).toHaveCount(0);
  await expect(page.getByTestId("button-edit-flow-distribution")).toBeVisible();
  await expect(page.locator('[data-testid^="button-edit-flow-"]')).toHaveCount(1);
});