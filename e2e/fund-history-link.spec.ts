import { expect, test } from "@playwright/test";

test("manual fund history links from saved positions without an Excel file, with explicit confirmation", async ({ page }) => {
  let writes = 0;
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Test Owner" }] });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/fund-history/link/preview") return route.fulfill({ json: { targets: [{
      id: "cas", name: "Test Fund", owner: "Test Owner", entityId: "owner", isin: "INF000TEST01",
      accountId: "F-123", quantity: 8, snapshotDate: "2024-03-01",
      candidates: [{
        id: "manual", name: "Test Fund", owner: "Test Owner", entityId: "owner", isin: "INF000TEST01",
        accountId: "F-123", quantity: 10, snapshotDate: "2023-01-01",
        receipt: "review-receipt",
      }],
    }] } });
    if (path === "/api/fund-history/link") {
      writes++;
      expect(route.request().postDataJSON()).toEqual({
        sourceHoldingId: "manual", targetHoldingId: "cas",
        receipt: "review-receipt", verified: true,
      });
      return writes === 1
        ? route.fulfill({ status: 400, json: { message: "The units changed. Review again." } })
        : route.fulfill({ json: { linked: true } });
    }
    if (path === "/api/portfolios/mf-consolidated") return route.fulfill({ json: {
      holdings: [], totalValue: 0, totalSchemes: 0, entityBreakdown: {}, portfolioCount: 0,
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/mutual-funds");
  await page.getByTestId("button-asset-entry-menu").first().click();
  await page.getByRole("button", { name: "Link earlier manual history" }).click();
  const dialog = page.getByRole("dialog", { name: "Link earlier manual fund history" });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Confirm history link" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Current CAS holding" }).selectOption("cas");
  await dialog.getByRole("combobox", { name: "Earlier manual-history holding" }).selectOption("manual");
  await expect(dialog).toContainText("F-123");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("Review again");
  await expect(dialog.getByRole("checkbox")).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(confirm).toBeVisible();
  await confirm.click();
  await expect(dialog).not.toBeVisible();
  expect(writes).toBe(2);
});