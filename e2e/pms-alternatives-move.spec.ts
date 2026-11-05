import { test, expect } from "@playwright/test";

for (const width of [1100, 390]) {
  test(`review and explicitly save a PMS move at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let writes = 0;
    await page.route("**/api/pms/fixture-aif/move-to-alternatives/preview", route => route.fulfill({
      json: { reviewVersion: "a".repeat(64), name: "Example AIF", entityName: "Example Owner", currency: "USD",
        portfolioCount: 2, snapshotCount: 3, cashFlowCount: 4, documentCount: 2,
        latestValue: 125000, latestDate: "2026-10-31" },
    }));
    await page.route("**/api/pms/fixture-aif/move-to-alternatives", route => {
      writes++;
      expect(route.request().postDataJSON()).toEqual({ reviewVersion: "a".repeat(64) });
      return route.fulfill({ json: { destination: "/alternatives/fixture-aif" } });
    });
    await page.goto("/contract-note-review-test.html?pms-move");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText("$1,25,000", { exact: true })).toBeVisible();
    await expect(page.getByText("Documents retained")).toBeVisible();
    expect(writes).toBe(0);
    await page.getByRole("button", { name: "Confirm move", exact: true }).click();
    await expect(page.locator("output")).toHaveText("Move completed");
    expect(writes).toBe(1);
  });
}
test("cancelling does not write and stale review cannot be silently retried", async ({ page }) => {
  let writes = 0;
  await page.route("**/api/pms/fixture-aif/move-to-alternatives/preview", route => route.fulfill({
    json: { reviewVersion: "a".repeat(64), name: "Example AIF", entityName: "Example Owner", currency: "USD",
      portfolioCount: 1, snapshotCount: 1, cashFlowCount: 1, documentCount: 1, latestValue: 0, latestDate: "2026-10-31" },
  }));
  await page.route("**/api/pms/fixture-aif/move-to-alternatives", route => {
    writes++;
    return route.fulfill({ status: 409, json: { message: "This investment changed after the review. Reload the review." } });
  });
  await page.goto("/contract-note-review-test.html?pms-move");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toBe(0);
  await page.reload();
  await page.getByRole("button", { name: "Confirm move", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("changed after the review");
  await expect(page.getByRole("button", { name: "Confirm move", exact: true })).toBeDisabled();
  expect(writes).toBe(1);
});
