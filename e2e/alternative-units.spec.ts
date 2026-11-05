import { test, expect } from "@playwright/test";

for (const width of [1100, 390]) {
  test(`units correction preserves totals at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const writes: unknown[] = [];
    await page.route("**/api/holding-corrections/equity_holding/fixture-aif", route => {
      if (route.request().method() === "POST") {
        writes.push(route.request().postDataJSON());
        return route.fulfill({ json: { effectiveValues: { quantity: 10000 } } });
      }
      return route.fulfill({ json: { version: 2, canDirectEdit: true,
        effectiveValues: { quantity: 1, purchaseValue: 10000000, currentValue: 10000000 } } });
    });
    await page.goto("/contract-note-review-test.html?alternative-units");
    await page.getByLabel("Correct units", { exact: true }).fill("10000");
    await expect(page.getByRole("dialog")).toContainText("1,000.00");
    await page.getByRole("button", { name: "Save corrected units" }).click();
    await expect(page.locator("output")).toHaveText("Dialog closed");
    expect(writes).toEqual([{ expectedVersion: 2,
      reason: "Correct fund units; retain investment totals and history",
      unitsOnly: true, changes: { quantity: 10000 } }]);
  });
}

test("stale corrections require explicit reload and cancellation never writes", async ({ page }) => {
  let writes = 0;
  await page.route("**/api/holding-corrections/equity_holding/fixture-aif", route => {
    if (route.request().method() === "POST") {
      writes++;
      return route.fulfill({ status: 409, json: { message: "Holding was corrected by another user" } });
    }
    return route.fulfill({ json: { version: 0, canDirectEdit: true,
      effectiveValues: { quantity: 1, purchaseValue: 10000000, currentValue: 10000000 } } });
  });
  await page.goto("/contract-note-review-test.html?alternative-units");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toBe(0);
  await page.reload();
  await page.getByLabel("Correct units", { exact: true }).fill("10000");
  await page.getByRole("button", { name: "Save corrected units" }).click();
  await expect(page.getByRole("button", { name: "Reload latest preview" })).toBeVisible();
  await page.getByLabel("Correct units", { exact: true }).fill("20000");
  await expect(page.getByRole("button", { name: "Save corrected units" })).toBeDisabled();
  expect(writes).toBe(1);
});
