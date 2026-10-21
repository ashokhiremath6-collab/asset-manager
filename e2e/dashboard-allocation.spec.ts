import { test, expect } from "@playwright/test";

test("two allocation pies show exact amounts and separately rebased percentages on desktop and mobile", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/dashboard-allocation-test.html");
  const excluded = page.getByTestId("allocation-excluding-real-estate");
  const included = page.getByTestId("allocation-including-real-estate");
  await expect(excluded.getByTestId("allocation-row-Equity")).toContainText("62.50%");
  await expect(included.getByTestId("allocation-row-Equity")).toContainText("50.00%");
  await expect(excluded.getByTestId("allocation-row-Real-Estate")).toHaveCount(0);
  await expect(included.getByTestId("allocation-row-Real-Estate")).toContainText("20.00%");
  await expect(excluded.locator(".recharts-pie")).toBeVisible();
  await expect(included.locator(".recharts-pie")).toBeVisible();
  await expect(page.getByTestId("allocation-others-note")).toContainText("Others includes: LRS — ELNs.");
  await expect(page.getByTestId("allocation-others-note")).not.toContainText("Debt Funds");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(included.getByTestId("allocation-row-Others")).toContainText("4.00%");
  await expect(page.getByTestId("card-mcap-distribution")).toContainText("Equity exposure only");
  await expect(page.getByTestId("market-cap-Large-Cap")).toContainText("42.22%");
  await expect(page.getByTestId("market-cap-Mid-Cap")).toContainText("16.11%");
  await expect(page.getByTestId("market-cap-Small-Cap")).toContainText("41.67%");
  await page.getByTestId("market-cap-basis").locator("summary").click();
  await expect(page.getByTestId("market-cap-basis")).toContainText("100% large cap — user-approved fallback");
  await expect(page.getByTestId("market-cap-basis")).toContainText("100% small cap");
  expect(errors).toEqual([]);
});
