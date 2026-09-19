import { expect, test } from "@playwright/test";

test("prominent search finds old redemptions by owner, folio, date and reference without changing the gain period", async ({ page }) => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const rows = [
    { id: "old", name: "Example Redeemed Fund", entityId: "owner", entityName: "Test Owner",
      action: "SELL", assetType: "debt_fund", quantity: 100, amount: 1000, price: 10,
      accountId: "123456", sourceReference: "REF-901", tradeDate: "2020-09-16", currency: "INR",
      evidenceJson: { FOLIO_NUMBER: "123456/66" } },
    { id: "new", name: "Recent Purchase Fund", entityId: "owner", entityName: "Test Owner",
      action: "BUY", assetType: "debt_fund", quantity: 10, amount: 100, price: 10,
      tradeDate: today, currency: "INR" },
  ];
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
  const search = page.getByTestId("input-transaction-quick-search");
  const count = page.getByTestId("transaction-search-count");
  await expect(count).toContainText("2 matching transactions");
  for (const query of ["example OWNER redemption", "123456/66", "16/09/20", "REF-901", "1,000"]) {
    await search.fill(query);
    await expect(count).toContainText("1 matching transactions");
    await expect(page.getByTestId("row-txn-old")).toBeVisible();
    await expect(page.getByTestId("row-txn-new")).toHaveCount(0);
  }
  await page.getByRole("checkbox", { name: "Search all dates" }).uncheck();
  await expect(count).toContainText("0 matching transactions");
  await page.getByRole("button", { name: "Clear search & filters" }).click();
  await expect(count).toContainText("2 matching transactions");
  await page.getByRole("button", { name: "Redemptions only", exact: true }).click();
  await expect(count).toContainText("1 matching transactions");
  await search.fill("nonexistent");
  await expect(count).toContainText("0 matching transactions");
  await expect(page.getByText("No transactions match this view.", { exact: false })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Clear search & filters" }).click();
  await search.fill("123456/66");
  await expect(count).toContainText("1 matching transactions");
  await search.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/transaction-search-mobile.png" });
  await page.getByRole("button", { name: "View matching transactions" }).click();
  await expect(page.getByTestId("input-txn-search")).toBeInViewport();
});