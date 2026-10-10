import { expect, test } from "@playwright/test";
test("unassigned Alteria and Investec are visible alphabetically in the investment dropdown",async({page})=>{
  await page.route("**/api/portfolios/*/cash-flows**",route=>route.fulfill({json:[]}));
  await page.goto("/alternative-cash-flow-test.html");
  await page.getByTestId("button-open-alternative-cash-flow-entry").click();
  await page.getByTestId("select-alternative-cash-flow-target").click();
  const options=page.getByRole("option");
  await expect(options).toHaveCount(4);
  await expect(options.nth(0)).toContainText("Alteria Capital");
  await expect(options.nth(1)).toContainText("Investec Emerging");
  await options.nth(1).click();
  await expect(page.getByTestId("select-alternative-cash-flow-target")).toContainText("Investec Emerging");
});
