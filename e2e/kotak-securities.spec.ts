import { test, expect } from "@playwright/test";
import { brokerOpeningSchema, brokerTransferSchema } from "../shared/broker-cash";

test("broker cash setup retains codes, signed balances and submits one same-entity transfer", async ({ page }) => {
  const owner = "10000000-0000-4000-8000-000000000001";
  const accountId = "10000000-0000-4000-8000-000000000002";
  const bankId = "10000000-0000-4000-8000-000000000003";
  const balanceId = "10000000-0000-4000-8000-000000000004";
  const data: any = { accounts: [], banks: [{ id: bankId, entityId: owner, bankName: "Synthetic Bank",
    accountNumber: "1234", currency: "INR", balance: "10000.00", balanceId, balanceDate: "2026-11-01" }] };
  const writes: any[] = [];
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/entities") return route.fulfill({ json: [{ id: owner, name: "Synthetic Owner" }] });
    if (path === "/api/workspace/members") return route.fulfill({ json: { myRole: "owner" } });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/kotak-securities/opening") {
      const body = route.request().postDataJSON();
      expect(brokerOpeningSchema.safeParse(body).success).toBe(true);
      writes.push(body);
      data.accounts = [{ ...body.accounts[0], id: accountId, entityName: "Synthetic Owner", balance: "50000.55",
        movements: [], issues: [] }];
      return route.fulfill({ json: data });
    }
    if (path === "/api/kotak-securities/transfers") {
      const body = route.request().postDataJSON();
      expect(brokerTransferSchema.safeParse(body).success).toBe(true);
      writes.push(body);
      data.accounts[0].balance = "49000.00";
      data.banks[0].balance = "11000.55";
      return route.fulfill({ json: data });
    }
    if (path === "/api/kotak-securities") return route.fulfill({ json: data });
    return route.fulfill({ json: [] });
  });
  page.on("dialog", dialog => dialog.accept());
  await page.goto("/kotak-securities-test.html");
  await page.getByRole("button", { name: "Set up accounts", exact: true }).first().click();
  await page.getByLabel("Paste broker rows").fill("TEST1\tSynthetic Owner\t50000.55CR");
  await page.getByRole("button", { name: "Add rows for review" }).click();
  await expect(page.locator("#code-0")).toHaveValue("TEST1");
  await expect(page.locator("#balance-0")).toHaveValue("50000.55");
  await page.locator("#opening-0").fill("2026-11-01");
  await page.getByRole("button", { name: /Save.*opening/i }).click();
  await expect(page.getByTestId(`kotak-account-${accountId}`)).toBeVisible();
  await page.getByRole("button", { name: "Transfer", exact: true }).click();
  await page.locator("#kotak-transfer-bank").selectOption(bankId);
  await page.locator("#kotak-transfer-date").fill("2026-11-10");
  await page.locator("#kotak-transfer-amount").fill("1000.55");
  await page.locator("#kotak-transfer-reference").fill("SYNTHETIC-UTR");
  await page.getByRole("button", { name: "Review and save" }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toMatchObject({ accountId, bankAccountId: bankId, amount: "1000.55", direction: "TO_BANK",
    bankAlreadyIncluded: false, expectedBankBalanceId: balanceId });
});
