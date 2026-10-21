import { test, expect } from "@playwright/test";

test("saved dashboard changes disclose exact readings, holding differences and unexplained evidence", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/dashboard-valuation-reading-test.html");
  await expect(page.getByTestId("dashboard-valuation-reading")).toContainText("21 Oct 2026");
  await page.getByTestId("dashboard-what-changed").locator("summary").first().click();
  await expect(page.getByText("Exact saved readings", { exact: false })).toBeVisible();
  await page.locator("summary").filter({ hasText: "Direct Equity" }).click();
  await expect(page.getByText("Example stock · Example owner")).toBeVisible();
  await expect(page.getByText("Unexplained valuation change — requires review")).toBeVisible();
  await expect(page.getByText("Valuation dates: 2026-10-20 → 2026-10-21")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
