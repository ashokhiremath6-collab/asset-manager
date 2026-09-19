import { expect, test } from "@playwright/test";

test("fully exited debt funds disappear from holdings but remain in the permanent ledger", async ({ page }) => {
  const base = { entityId: "owner", category: "Other", ytm: 6, return1y: 6, nav: 10 };
  const funds = [
    { ...base, id: "closed", fundName: "Redeemed Test Fund", units: 0, investedAmount: 0, currentValue: 0 },
    { ...base, id: "partial", fundName: "Remaining Test Fund", units: 90, investedAmount: 800, currentValue: 900 },
    { ...base, id: "residual", fundName: "Residual Test Fund", units: 0.02, investedAmount: 0, currentValue: 0 },
    { ...base, id: "unknown", fundName: "Unknown Units Test Fund", units: null, investedAmount: 0, currentValue: 0 },
    { ...base, id: "unreconciled", fundName: "Unreconciled Test Fund", units: 0, investedAmount: 50, currentValue: 0 },
  ];
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Test Owner" }] });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/debt-funds") return route.fulfill({ json: funds });
    if (path === "/api/trade-transactions") return route.fulfill({ json: [{
      id: "redemption", entityId: "owner", entityName: "Test Owner", name: "Redeemed Test Fund",
      assetType: "debt_fund", action: "SELL", portfolioName: "Debt Funds", portfolioType: "DEBT_FUND",
      quantity: 100, price: 10, amount: 1000, currency: "INR", tradeDate: "2026-09-16",
      appliedHoldingId: "closed", notes: "Reviewed redemption statement. Not a bank credit.",
    }] });
    return route.fulfill({ json: [] });
  });
  await page.goto("/debt-funds");
  await expect(page.getByTestId("debt-closed-positions-notice")).toContainText("1 fully exited position");
  for (const mode of ["chevron", "flat"]) {
    await page.getByTestId(`button-df-view-${mode}`).click();
    const holdings = page.getByRole("tabpanel", { name: "Holdings", exact: true });
    await expect(holdings).not.toContainText("Redeemed Test Fund");
    for (const name of ["Remaining Test Fund", "Residual Test Fund", "Unknown Units Test Fund", "Unreconciled Test Fund"]) {
      await expect(holdings).toContainText(name);
    }
  }
  await page.getByRole("link", { name: "View redemption records in Transactions & Gains" }).click();
  const record = page.getByTestId("row-txn-redemption");
  await expect(record).toContainText("Redeemed Test Fund");
  await expect(record).toContainText("1,000");
  await expect(record).toContainText("Not a bank credit");
});