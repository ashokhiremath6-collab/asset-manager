import { expect, test } from "@playwright/test";

test("allocation save closes its modal, refreshes allocations and releases mouse input without a reload", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("masterEntityFilter", "entity:astec"));
  let saved = false;
  let rejectSave = true;
  let holdRefreshes = 0;
  let unrelatedReads = 0;
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill({ json: { currencies: [] } }));
  await page.route("**/api/entities", route => {
    unrelatedReads++;
    return route.fulfill({ json: [{ id: "astec", name: "Test Owner" }] });
  });
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios", route => route.fulfill({ json: [{ id: "direct", type: "DIRECT_EQUITY", name: "Direct Equity" }] }));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill({ json: [{
    id: "snapshot", asOfDate: "2026-08-20", totalValue: 3000, entityNames: ["Test Owner"],
  }] }));
  await page.route("**/api/portfolios/direct/stock-categories", route => route.fulfill({ json: [{ id: "strategy", name: "Test Strategy" }] }));
  await page.route("**/api/snapshots/snapshot/holdings", async route => {
    if (saved) {
      holdRefreshes++;
      await new Promise(resolve => setTimeout(resolve, 700));
    }
    await route.fulfill({ json: [{
      id: "a", snapshotId: "snapshot", companyName: "Test stock", entityId: "astec", entityName: "Test Owner",
      quantity: 150, currentValue: 3000, purchaseValue: 2500, currency: "INR",
      stockCategoryAllocations: saved ? [{ id: "strategy", name: "Test Strategy", quantity: 150 }] : [],
    }] });
  });
  await page.route("**/api/portfolios/direct/stock-category-allocations", route => {
    expect(route.request().postDataJSON()).toEqual({ holdingId: "a", allocations: [{ categoryId: "strategy", quantity: 150 }] });
    if (rejectSave) return route.fulfill({ status: 503, json: { message: "Try again" } });
    saved = true;
    return route.fulfill({ json: { allocations: [{ categoryId: "strategy", categoryName: "Test Strategy", quantity: 150 }] } });
  });
  await page.goto("/direct-stocks-scope-test.html");
  await page.getByText("Test stock", { exact: true }).click();
  const dialog = page.getByTestId("dialog-assign-stock-subcategory");
  await dialog.getByTestId("input-stock-category-allocation-strategy").fill("150");
  await dialog.getByTestId("button-save-stock-category-allocations").click();
  await expect(dialog.getByTestId("button-save-stock-category-allocations")).toBeEnabled();
  await expect(dialog.getByTestId("input-stock-category-allocation-strategy")).toHaveValue("150");
  rejectSave = false;
  const before = unrelatedReads;
  await dialog.getByTestId("button-save-stock-category-allocations").click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
  await expect.poll(() => holdRefreshes).toBeGreaterThan(0);
  await expect(page.getByText("Test stock", { exact: true })).toBeVisible();
  await page.getByText("Test stock", { exact: true }).click();
  await expect(dialog.getByTestId("input-stock-category-allocation-strategy")).toHaveValue("150");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Sidebar: Other", exact: true }).click();
  await expect(page.getByTestId("select-direct-stocks-scope")).toBeEnabled();
  expect(unrelatedReads).toBe(before);
});