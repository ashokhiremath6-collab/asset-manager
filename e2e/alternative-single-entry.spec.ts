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

test("fund audit view cannot create distributions, setup or tax allocations", async ({ page }) => {
  await page.route("**/api/aif/options", route => route.fulfill({ json: {
    writeReady: true, entities: [{ id: "test-owner", name: "Test owner" }],
    portfolios: [{ id: "test-fund", name: "Test fund", entityId: "test-owner" }], bankAccounts: [],
  } }));
  await page.route("**/api/aif/test-fund?*", route => route.fulfill({ json: {
    records: [{ id: "reviewed-setup", kind: "SETUP", entryKind: "ORIGINAL", portfolioId: "test-fund", entityId: "test-owner",
      data: { baselineDate: "2026-01-01", commitment: 1000, capitalPaid: 1000, capitalReturned: 0, units: 10, category: "II", accountingPolicy: "PERSONAL", policyNotes: "Reviewed fixture" },
      createdAt: "2026-01-01", actorUserId: "test-actor" }],
    cashFlows: [], nav: null,
  } }));
  await page.goto("/aif-distribution-test.html?auditOnly");
  await expect(page.getByRole("tab", { name: "Record distribution", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save distribution", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save annual tax allocation", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record / update setup", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByText("Audit & activity", { exact: true })).toBeVisible();
  await page.locator("details").filter({ has: page.getByLabel("Actions for reviewed-setup", { exact: true }) }).first().locator(":scope > summary").click();
  await page.getByLabel("Actions for reviewed-setup", { exact: true }).click();
  await page.getByRole("button", { name: "Append correction", exact: true }).click();
  await expect(page.getByText("Correcting setup record reviewed-setup.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record / update setup", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel correction", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cancel correction", exact: true })).toHaveCount(0);
});

test("Alternatives has one menu entry and no Payment or holding-detail shortcut", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/alternatives-list", route => route.fulfill({ json: [{
    id: "single-route-fund", name: "Synthetic Credit Fund", entityName: "Synthetic Owner",
    entityId: "synthetic-owner", category: "Invits", currency: "INR",
    latestValue: 100, purchaseValue: 90, asOfDate: "2026-09-30",
    performance: { calculationStatus: "incomplete", calculatedPostTaxXirr: null },
  }] }));
  await page.goto("/alternatives-performance-test.html");
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await page.getByTestId("row-alt-holding-single-route-fund").click();
  await expect(page.getByTestId("dialog-holding-detail").getByRole("button", { name: "Enter transaction history", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByRole("button", { name: "Payment", exact: true })).toHaveCount(0);
  await page.getByTestId("button-asset-entry-menu").click();
  await expect(page.getByRole("button", { name: "Enter transaction history", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Enter transaction history", exact: true }).click();
  await expect(page.getByTestId("alternative-cash-flow-entry-panel")).toBeVisible();
});
