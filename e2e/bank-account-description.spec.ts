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

test("bank accounts switch between holder and bank order without losing accounts", async ({ page }) => {
  const account = (id: string, holder: string | null, bankName: string) => ({
    id, bankName, entityName: holder, entityId: holder,
    accountType: "SAVINGS", accountNumber: id, crn: null,
    currency: "INR", latestBalance: "100.00", balanceDate: "2026-08-28", legacy: false,
  });
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "test-user", username: "example" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "test", revision: "0" } });
    if (path === "/api/bank-cash") return route.fulfill({ json: [
      account("z1", "Zoe Holder", "Zenith Bank"), account("a1", "Alice Holder", "Alpha Bank"),
      account("missing", null, "Central Bank"), account("z2", "Zoe Holder", "Alpha Bank"),
      account("a2", "Alice Holder", "Zenith Bank"),
    ] });
    return route.fulfill({ json: [] });
  });
  await page.goto("/bank-cash");
  const sort = page.getByRole("combobox", { name: "Sort by" });
  await expect(sort).toHaveValue("holder");
  const groups = page.getByTestId("bank-account-groups").locator("section");
  await expect(groups.locator(":scope > div:first-child > h2")).toHaveText(["Alice Holder", "Zoe Holder", "Unassigned"]);
  await expect(groups.nth(0).getByTestId("bank-account-a1")).toBeVisible();
  await expect(groups.nth(0).getByTestId("bank-account-a2")).toBeVisible();
  await expect(groups.nth(1).getByTestId("bank-account-z1")).toBeVisible();
  await expect(groups.nth(1).getByTestId("bank-account-z2")).toBeVisible();
  await expect(groups.nth(2).getByTestId("bank-account-missing")).toBeVisible();
  await expect(page.getByText("5 visible accounts")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await sort.selectOption("bank");
  await expect(groups.locator(":scope > div:first-child > h2")).toHaveText(["Alpha Bank", "Central Bank", "Zenith Bank"]);
  await expect(groups.nth(0).getByTestId("bank-account-a1")).toBeVisible();
  await expect(groups.nth(0).getByTestId("bank-account-z2")).toBeVisible();
  await expect(groups.nth(1).getByTestId("bank-account-missing")).toBeVisible();
  await expect(groups.nth(2).getByTestId("bank-account-z1")).toBeVisible();
  await expect(groups.nth(2).getByTestId("bank-account-a2")).toBeVisible();
  await expect(page.getByText("5 visible accounts")).toBeVisible();
  await sort.selectOption("holder");
  await expect(groups.locator(":scope > div:first-child > h2")).toHaveText(["Alice Holder", "Zoe Holder", "Unassigned"]);
});