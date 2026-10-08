import { expect, test } from "@playwright/test";

test("Stocks 1, 2 and 3 can be viewed separately and together with matching totals and cash-flow XIRR", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("masterEntityFilter", "entity:astec"));
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const categories = [1, 2, 3, 4].map(n => ({ id: `category-${n}`, name: n === 4 ? "Other strategy" : `Stocks ${n}` }));
  const holdings = [1, 2, 3, 4].map(n => ({
    id: `h${n}`, snapshotId: "snapshot", companyName: `Security ${n}`, entityId: "astec",
    entityName: "Owner A", quantity: 10, currentValue: n * 1000, purchaseValue: n * 1000 / 1.1,
    currency: "INR", stockCategory: categories[n - 1],
    stockCategoryAllocations: [{ ...categories[n - 1], quantity: 10 }],
  }));
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "astec", name: "Owner A" }, { id: "other", name: "Owner B" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "direct", name: "Direct Equity", type: "DIRECT_EQUITY" }])));
  await page.route("**/api/portfolios/direct/stock-categories", route => route.fulfill(json(categories)));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{
    id: "snapshot", asOfDate: "2026-01-01", totalValue: 10000, entityNames: ["Owner A"],
  }])));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json(holdings)));
  await page.route("**/api/trade-transactions/direct-equity-complete-history?*", route => route.fulfill(json({
    currencies: [{ currency: "INR", consolidated: { xirrPct: 10 }, securities: holdings.map(h => ({
      entityId: h.entityId, entityName: h.entityName, securityKey: `holding:${h.id}`, name: h.companyName,
      currency: "INR", xirrPct: 10, terminalValue: h.currentValue,
      currentHoldingsXirrPct: 10,
      currentCycleFlows: [{ date: "2025-01-01", amount: -h.purchaseValue }, { date: "2026-01-01", amount: h.currentValue }],
      quantityReconciliation: { currentQuantity: 10, ledgerQuantity: 10, status: "MATCHED" },
      reconciliation: { warnings: [] },
      flows: [{ date: "2025-01-01", amount: -h.purchaseValue }, { date: "2026-01-01", amount: h.currentValue }],
    })) }],
  })));
  await page.goto("/direct-stocks-scope-test.html");
  const select = page.getByTestId("select-stock-subcategory-filter");
  for (const n of [1, 2, 3]) {
    await select.click();
    await page.getByRole("option", { name: `Stocks ${n}`, exact: true }).click();
    await expect(page.getByText(`Security ${n}`, { exact: true })).toBeVisible();
    await expect(page.getByText("Security 4", { exact: true })).toHaveCount(0);
    await expect(page.getByTestId("direct-stocks-snapshot-total")).toContainText(`${n},000`);
    await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toContainText(`Stocks ${n} XIRR`);
    await expect(page.getByTestId("text-direct-stocks-portfolio-xirr-INR")).toContainText("10.00%");
  }
  await select.click();
  await page.getByRole("option", { name: "Stocks 1 + 2 + 3", exact: true }).click();
  for (const n of [1, 2, 3]) await expect(page.getByText(`Security ${n}`, { exact: true })).toBeVisible();
  await expect(page.getByText("Security 4", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("direct-stocks-snapshot-total")).toContainText("6,000");
  await expect(page.getByTestId("text-direct-stocks-portfolio-xirr-INR")).toContainText("10.00%");
  // A present-day partial allocation cannot borrow whole-position history,
  // but it must not suppress the other two fully linked selected positions.
  holdings[2].stockCategoryAllocations = [
    { ...categories[2], quantity: 6 }, { ...categories[3], quantity: 4 },
  ];
  await page.reload();
  await select.click();
  await page.getByRole("option", { name: "Stocks 1 + 2 + 3", exact: true }).click();
  const card = page.getByTestId("card-direct-stocks-portfolio-xirr");
  await expect(card).toContainText("Covered-history XIRR");
  await expect(card).toContainText("2 included · 1 excluded");
  await expect(page.getByTestId("text-direct-stocks-portfolio-xirr-INR")).toContainText("10.00%");
  const total = page.getByTestId("row-de-group-all-holdings");
  await expect(total).toContainText("Partial · 2/3");
  await expect(total.locator("td").nth(1)).toContainText("10.00%");
  await expect(total.locator("td").nth(2)).toContainText("10.00%");
  await page.getByRole("button", { name: "Sidebar: Other", exact: true }).click();
  await expect(page.getByText("Security 1", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toContainText("No history available");
});