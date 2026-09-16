import { test, expect } from "@playwright/test";
const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test("Short Term Funds exposes confirmed removal in the row menu and refreshes totals", async ({ page }) => {
  let removed = false;
  await page.route("**/api/short-term-funds", route => route.fulfill(json(removed ? [] : [
    { id: "test-fund", name: "Test Overnight Fund", entityName: "Test owner", quantity: 9035.45, currentValue: 36200000 },
  ])));
  await page.route("**/api/entities", route => route.fulfill(json([])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/short-term-funds/test-fund", route => {
    expect(route.request().method()).toBe("DELETE");
    removed = true;
    return route.fulfill(json({ success: true }));
  });
  await page.goto("/short-term-funds-test.html");
  await page.getByTestId("button-eh-row-menu-test-fund").click();
  await page.getByRole("menuitem", { name: "Delete entry" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("not a sale");
  await dialog.getByRole("button", { name: /delete/i }).click();
  await expect(page.getByText("No holdings yet.", { exact: true })).toBeVisible();
  expect(removed).toBe(true);
});