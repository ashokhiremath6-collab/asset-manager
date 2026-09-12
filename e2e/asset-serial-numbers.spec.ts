import { expect, test } from "@playwright/test";

test("private investment serials follow Sections ordering and reset after filtering in both views", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/private-investments", route => route.fulfill({ json: [
    { id: "small", companyName: "Small holding", amountInvested: 100, currentValuation: 200, status: "Active", currency: "INR" },
    { id: "large", companyName: "Large holding", amountInvested: 200, currentValuation: 400, status: "Active", currency: "INR" },
    { id: "exited", companyName: "Exited holding", amountInvested: 10, currentValuation: 0, exitAmount: 20, status: "Exited", currency: "INR" },
  ] }));
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("privateInvestments");
  await expect(page.getByTestId("asset-serial-number")).toHaveText(["1.", "2.", "3."]);
  await expect(page.getByTestId("row-pi-holding-large").getByTestId("asset-serial-number")).toHaveText("1.");
  await expect(page.locator('tr[data-testid^="row-pi-group-"]').getByTestId("asset-serial-number")).toHaveCount(0);
  await page.getByTestId("button-filter-active").click();
  await expect(page.getByTestId("asset-serial-number")).toHaveText(["1.", "2."]);
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByTestId("asset-serial-number")).toHaveText(["1.", "2."]);
  await page.getByTestId("button-filter-exited").click();
  await expect(page.getByTestId("asset-serial-number")).toHaveText(["1."]);
  await expect(page.getByTestId("row-pi-exited").getByTestId("asset-serial-number")).toHaveText("1.");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await expect(page.getByTestId("asset-serial-number")).toBeVisible();
});

test("the shared table numbers other asset classes without adding numbers to totals", async ({ page }) => {
  await page.route("**/api/identity-fixture", route => route.fulfill({ json: [
    { id: "equity_holding", quantity: 100, currentValue: 10000 },
    { id: "equity_line", quantity: 50, currentValue: 5000 },
  ] }));
  await page.goto("/holding-identity-test.html");
  await expect(page.getByTestId("row-equity_holding-holding-equity_holding").getByTestId("asset-serial-number")).toHaveText("1.");
  await expect(page.getByTestId("row-equity_line-holding-equity_line").getByTestId("asset-serial-number")).toHaveText("1.");
  await expect(page.locator("tfoot").getByTestId("asset-serial-number")).toHaveCount(0);
});