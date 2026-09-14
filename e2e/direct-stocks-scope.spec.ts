import { expect, test } from "@playwright/test";

test("Direct Stocks follows the sidebar entity for holdings, total and history scope", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("masterEntityFilter", "entity:astec"));
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([
    { id: "astec", name: "Astec Crop Care Pvt Ltd" }, { id: "other", name: "Other Owner" },
  ])));
  await page.route("**/api/family-groups", route => route.fulfill(json({
    groups: [{ id: "family", name: "Hiremath Family", displayOrder: 0, isConsolidated: false }],
    members: [{ groupId: "family", entityName: "Astec Crop Care Pvt Ltd" }, { groupId: "family", entityName: "Other Owner" }],
  })));
  await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "direct", type: "DIRECT_EQUITY", name: "Direct Equity" }])));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{
    id: "snapshot", asOfDate: "2026-08-20", totalValue: 3000, sourceName: "Mixed statement",
    entityNames: ["Astec Crop Care Pvt Ltd", "Other Owner"],
  }])));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json([
    { id: "a", snapshotId: "snapshot", companyName: "Astec owned stock", entityId: "astec", entityName: "Astec Crop Care Pvt Ltd", quantity: 10, currentValue: 1000, purchaseValue: 900, currency: "INR" },
    { id: "b", snapshotId: "snapshot", companyName: "Other owned stock", entityId: "other", entityName: "Other Owner", quantity: 20, currentValue: 2000, purchaseValue: 1800, currency: "INR" },
  ])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history?*", route => route.fulfill(json({
    currencies: [{ currency: "INR", consolidated: { xirrPct: null }, securities: [
      { entityName: "Astec Crop Care Pvt Ltd", name: "Valuation missing example", securityKey: "example", xirrPct: null,
        terminalValue: 0, quantityReconciliation: { ledgerQuantity: 10, currentQuantity: 10, status: "MATCHED" },
        reconciliation: { warnings: [] } },
    ] }],
  })));
  const historyScopes: string[] = [];
  page.on("request", request => {
    if (request.url().includes("complete-history")) historyScopes.push(request.url());
  });
  await page.goto("/direct-stocks-scope-test.html");
  await expect(page.getByTestId("select-direct-stocks-scope")).toContainText("Astec Crop Care Pvt Ltd");
  await expect(page.getByText("Astec owned stock", { exact: true })).toBeVisible();
  await expect(page.getByText("Other owned stock", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("direct-stocks-snapshot-total")).toContainText("1,000");
  await expect.poll(() => historyScopes.some(url => url.includes("entityIds=astec"))).toBe(true);
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).not.toContainText("need complete reconciled trade history");
  await page.getByText("Review 1 XIRR calculation issues", { exact: true }).click();
  await expect(page.getByTestId("direct-stock-history-issues")).toContainText("Quantities reconcile, but the report has no positive ending valuation");
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toContainText("Direct Stocks Portfolio XIRR");
  await page.getByRole("button", { name: "Import review", exact: true }).click();
  await expect(page.getByText("No holdings are flagged for import review. XIRR calculation issues are listed separately above.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Import review", exact: true }).click();

  // An explicit page selection still works, but a later sidebar change wins.
  await page.getByTestId("select-direct-stocks-scope").click();
  await page.getByRole("option", { name: "Hiremath Family", exact: true }).click();
  await expect(page.getByText("Other owned stock", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sidebar: Other", exact: true }).click();
  await expect(page.getByTestId("select-direct-stocks-scope")).toContainText("Other Owner");
  await expect(page.getByText("Other owned stock", { exact: true })).toBeVisible();
  await expect(page.getByText("Astec owned stock", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("direct-stocks-snapshot-total")).toContainText("2,000");
  await expect.poll(() => historyScopes.some(url => url.includes("entityIds=other"))).toBe(true);
  await page.getByText("Other owned stock", { exact: true }).click();
  const historyButton = page.getByTestId("button-stock-reconstruct-history");
  await expect(historyButton).toBeInViewport();
  await historyButton.click();
  await expect(page).toHaveURL(/\/portfolio\/stock\/direct\/snapshot\/b$/);
});