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

test("daily bridge displays every class including unchanged values and fits mobile", async ({ page }) => {
  await page.goto("/dashboard-valuation-reading-test.html");
  const bridge = page.getByTestId("dashboard-daily-bridge");
  await expect(bridge).toContainText("Yesterday to today");
  await expect(bridge.getByRole("columnheader")).toHaveText(["Asset class", "Yesterday", "Today", "Change"]);
  await expect(bridge.getByTestId("daily-bridge-total")).toContainText("2,100");
  await expect(bridge.getByTestId("daily-bridge-class")).toHaveCount(2);
  await expect(bridge.getByTestId("daily-bridge-class").filter({ hasText: "Real Estate" })).toContainText("₹0");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("daily bridge explicitly discloses missing yesterday evidence instead of a fabricated change", async ({ page }) => {
  await page.goto("/dashboard-valuation-reading-test.html?missingDaily=1");
  const bridge = page.getByTestId("dashboard-daily-bridge");
  await expect(bridge.getByRole("status")).toContainText("Yesterday’s total and daily change are unavailable—not zero");
  await expect(bridge.getByTestId("daily-bridge-total")).toHaveCount(0);
});
