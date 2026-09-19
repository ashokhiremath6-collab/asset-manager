import { expect, test } from "@playwright/test";

test("bank descriptions identify same-name accounts, flag missing numbers and respect privacy", async ({ page }) => {
  const common = {
    bankName: "Example Bank", entityName: "Example Owner", entityId: "owner",
    accountType: "SAVINGS", currency: "INR", latestBalance: "12500.00",
    balanceDate: "2026-08-28", source: "manual", legacy: false,
  };
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "test-user", username: "example" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "test", revision: "0" } });
    if (path === "/api/bank-cash") return route.fulfill({ json: [
      { ...common, id: "first", accountNumber: "001234567890", accountNumberMasked: "••••••••7890" },
      { ...common, id: "second", accountNumber: "001234561234", accountNumberMasked: "••••••••1234" },
      { ...common, id: "legacy", legacy: true, accountNumber: null },
    ] });
    return route.fulfill({ json: [] });
  });
  await page.goto("/bank-cash");
  await expect(page.getByTestId("bank-account-first").getByTestId("bank-account-number")).toHaveText("Account no. 001234567890");
  await expect(page.getByTestId("bank-account-second").getByTestId("bank-account-number")).toHaveText("Account no. 001234561234");
  await expect(page.getByTestId("bank-account-legacy")).toContainText("Account number not recorded");
  await expect(page.getByTestId("bank-account-legacy")).toContainText("Needs account identity review");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("bank-account-first").getByTestId("bank-account-number")).toBeVisible();
  await page.evaluate(() => localStorage.setItem("privacyMode", "true"));
  await page.reload();
  await expect(page.getByTestId("bank-account-first").getByTestId("bank-account-number")).toHaveText("Account no. ••••••••7890");
  await expect(page.getByTestId("bank-account-second").getByTestId("bank-account-number")).toHaveText("Account no. ••••••••1234");
  await expect(page.getByText("001234567890", { exact: false })).toHaveCount(0);
});