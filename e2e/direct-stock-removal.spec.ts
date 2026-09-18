import { expect, test } from "@playwright/test";

test("Direct Stocks deletion requires confirmation, cancels safely, sends exact owner/quantity and refreshes", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("masterEntityFilter", "entity:astec"));
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  let holdings = [
    { id: "remove-me", snapshotId: "snapshot", companyName: "Example stock", entityId: "astec", entityName: "Owner A", quantity: 1800, currentValue: 1800, purchaseValue: 1700, currency: "INR" },
    { id: "keep-me", snapshotId: "snapshot", companyName: "Retained stock", entityId: "astec", entityName: "Owner A", quantity: 540, currentValue: 540, purchaseValue: 500, currency: "INR" },
  ];
  const requests: unknown[] = [];
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({ currencies: [] })));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "astec", name: "Owner A" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "direct", name: "Direct Equity", type: "DIRECT_EQUITY" }])));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{
    id: "snapshot", asOfDate: "2026-09-15", totalValue: holdings.reduce((sum, h) => sum + h.currentValue, 0), entityNames: ["Owner A"],
  }])));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json(holdings)));
  await page.route("**/api/holdings/remove-me", async route => {
    expect(route.request().method()).toBe("DELETE");
    requests.push(route.request().postDataJSON());
    holdings = holdings.filter(h => h.id !== "remove-me");
    await route.fulfill(json({ id: "remove-me", archivedTransactionCount: 1 }));
  });
  await page.goto("/direct-stocks-scope-test.html");
  await expect(page.getByText("Example stock", { exact: true })).toBeVisible();
  await page.getByTestId("button-de-row-menu-remove-me").click();
  await page.getByTestId("menuitem-de-delete-remove-me").click();
  await expect(page.getByRole("dialog")).toContainText("1,800 shares");
  await expect(page.getByRole("dialog")).toContainText("Owner A");
  await expect(page.getByRole("dialog")).toContainText("linked working transaction history");
  await page.getByTestId("button-confirm-cancel").click();
  expect(requests).toHaveLength(0);
  await page.getByTestId("button-de-row-menu-remove-me").click();
  await page.getByTestId("menuitem-de-delete-remove-me").click();
  await page.getByTestId("button-confirm-action").click();
  await expect(page.getByText("Example stock", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Retained stock", { exact: true })).toBeVisible();
  expect(requests).toEqual([{ expectedVersion: 0, expectedQuantity: 1800, expectedEntityId: "astec", expectedName: "Example stock" }]);
});