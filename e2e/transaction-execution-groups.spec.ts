import { expect, test } from "@playwright/test";

test("89 executions become one transaction with correct totals, searchable detail and individual actions", async ({ page }) => {
  const rows = Array.from({ length: 89 }, (_, index) => ({
    id: `execution-${index}`, contractNoteImportId: "note", tradeDate: "2026-09-17",
    entityId: "owner", entityName: "Test Owner", portfolioId: "book", portfolioName: "Direct Equity",
    currency: "INR", action: "SELL", assetType: "equity", isin: "INE123456789",
    name: "Example Listed Fund", brokerTradeId: `REF-${index}`,
    quantity: index === 88 ? 12 : 1, price: index === 88 ? 20 : 10, amount: index === 88 ? 240 : 10,
  }));
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Test Owner" }] });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/trade-transactions") return route.fulfill({ json: rows });
    return route.fulfill({ json: [] });
  });
  await page.goto("/transactions");
  const summary = page.getByTestId("row-txn-group-execution-0");
  await expect(summary).toContainText("89 executions");
  await expect(summary).toContainText("₹1,120.00");
  await expect(summary).toContainText("₹11.20");
  await expect(summary.getByRole("cell", { name: "100", exact: true })).toBeVisible();
  await expect(page.getByTestId("row-txn-execution-0")).toHaveCount(0);
  await expect(page.getByText("Ledger actions", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("transaction-search-count")).toContainText("1 matching transactions (89 underlying records)");
  // An execution-level match must not make the group's total appear smaller.
  await page.getByTestId("input-transaction-quick-search").fill("REF-88");
  await expect(summary).toContainText("₹1,120.00");
  const toggle = summary.getByRole("button", { name: "Expand 89 executions for Example Listed Fund" });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-testid^="row-txn-execution-"]')).toHaveCount(89);
  await expect(page.getByTestId("row-txn-execution-88")).toContainText("REF-88");
  await page.getByTestId("button-edit-txn-current-execution-88").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await summary.getByRole("button", { name: "Collapse 89 executions for Example Listed Fund" }).click();
  await expect(page.locator('[data-testid^="row-txn-execution-"]')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await summary.scrollIntoViewIfNeeded();
  await summary.getByRole("button", { name: "Expand 89 executions for Example Listed Fund" }).click();
  await expect(page.getByTestId("row-txn-execution-0")).toBeVisible();
  await summary.getByRole("button", { name: "Collapse 89 executions for Example Listed Fund" }).click();
  await page.screenshot({ path: "/tmp/transaction-execution-groups-mobile.png" });
});