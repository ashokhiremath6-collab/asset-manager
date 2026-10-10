import { expect, test } from "@playwright/test";

test("distribution uses the one transaction workflow, not the simple ledger writer", async ({ page }) => {
  let ownerlessReads = 0;
  await page.route("**/api/portfolios/*/cash-flows**", route => route.fulfill({ json: [] }));
  await page.route("**/api/aif/options", route => route.fulfill({ json: {
    writeReady: true, entities: [{ id: "reviewed-owner", name: "Reviewed owner" }],
    portfolios: [{ id: "alt-credit-1", name: "Orchard Private Credit Fund", currency: "INR" }], bankAccounts: [],
  } }));
  await page.route("**/api/aif/alt-credit-1*", route => {
    if (!route.request().url().includes("entityId=")) ownerlessReads++;
    return route.fulfill({ json: { records: [], cashFlows: [], nav: null } });
  });
  await page.goto("/alternative-cash-flow-test.html");
  await page.getByTestId("button-open-alternative-cash-flow-entry").click();
  await page.getByTestId("select-alternative-cash-flow-type").click();
  await page.getByRole("option", { name: "Distribution", exact: true }).click();
  await expect(page.getByTestId("button-save-alternative-transaction")).toHaveCount(0);
  await expect(page.getByTestId("button-stage-alternative-cash-flow")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save distribution", exact: true })).toBeVisible();
  await expect(page.locator("#aif-fund")).toBeDisabled();
  expect(ownerlessReads).toBe(0);
  await page.getByTestId("select-alternative-cash-flow-type").click();
  await page.getByRole("option", { name: "Investment", exact: true }).click();
  await expect(page.getByTestId("button-save-alternative-transaction")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save distribution", exact: true })).toHaveCount(0);
});

test("fund audit view retains tax entry but cannot add another distribution", async ({ page }) => {
  await page.route("**/api/aif/options", route => route.fulfill({ json: {
    writeReady: true, entities: [{ id: "test-owner", name: "Test owner" }],
    portfolios: [{ id: "test-fund", name: "Test fund", entityId: "test-owner" }], bankAccounts: [],
  } }));
  await page.route("**/api/aif/test-fund?*", route => route.fulfill({ json: { records: [], cashFlows: [], nav: null } }));
  await page.goto("/aif-distribution-test.html?auditOnly");
  await expect(page.getByRole("tab", { name: "Record distribution", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save distribution", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save annual tax allocation", exact: true })).toBeVisible();
});
