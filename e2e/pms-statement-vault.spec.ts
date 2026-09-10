import { expect, test, type Page } from "@playwright/test";

const statements = [
  { attachmentId: 1, portfolioName: "Alpha PMS", entityId: "a", entityName: "Owner A", statementDate: "2026-08-31" },
  { attachmentId: 2, portfolioName: "Alpha PMS", entityId: "a", entityName: "Owner A", statementDate: "2026-07-31" },
  { attachmentId: 3, portfolioName: "Alpha PMS", entityId: "b", entityName: "Owner B", statementDate: "2025-03-31" },
  { attachmentId: 4, portfolioName: "Beta PMS", entityId: "b", entityName: "Owner B", statementDate: "2026-09-01" },
  { attachmentId: 5, portfolioName: "Beta PMS", entityId: "c", entityName: "Owner C", statementDate: "2024-03-31" },
].map((row) => ({
  ...row,
  portfolioId: `portfolio-${row.attachmentId}`,
  snapshotId: `snapshot-${row.attachmentId}`,
  fileName: `statement-${row.attachmentId}.pdf`,
  mimeType: "application/pdf",
  fileSize: 1024,
  uploadedAt: null,
}));

async function openVault(page: Page, data = statements) {
  await page.route("**/api/pms/statements/vault", (route) => route.fulfill({ json: data }));
  await page.goto("/pms-statement-vault-test.html");
  await page.getByTestId("button-pms-statement-vault").click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test("fund filtering includes reimports and all owners, updates folders and counts, and clears", async ({ page }) => {
  await openVault(page);
  const dialog = page.getByRole("dialog");
  const filter = dialog.getByLabel("Filter by fund");
  await expect(filter.locator("option")).toHaveText(["All funds", "Alpha PMS", "Beta PMS"]);
  await expect(dialog.getByRole("status")).toHaveText("Showing 5 of 5 statements");
  await filter.selectOption("Alpha PMS");
  await expect(dialog.getByRole("status")).toHaveText("Showing 3 of 5 statements");
  await expect(dialog.getByText("Beta PMS", { exact: true }).filter({ visible: true })).toHaveCount(0);
  const folders = dialog.getByTestId("pms-statement-vault-folders");
  await expect(folders.getByText("FY 2023-24")).toHaveCount(0);
  await expect(folders.getByText("Owner C")).toHaveCount(0);
  await expect(folders.getByText("September 2026")).toHaveCount(0);
  await expect(folders.getByText("2 statements", { exact: true })).toBeVisible();
  await folders.getByText("Owner A", { exact: true }).click();
  await expect(folders.getByText("Alpha PMS", { exact: true }).filter({ visible: true })).toHaveCount(2);
  await expect(folders.locator('a[href="/api/snapshots/snapshot-1/attachment?inline=1"]')).toBeVisible();
  await expect(folders.locator('a[href="/api/snapshots/snapshot-2/attachment"]')).toBeVisible();
  await folders.getByText("FY 2024-25", { exact: true }).click();
  await folders.getByText("Owner B", { exact: true }).click();
  await expect(folders.getByText("March 2025")).toBeVisible();
  await dialog.getByRole("button", { name: "Clear filter" }).click();
  await expect(filter).toHaveValue("");
  await expect(dialog.getByRole("status")).toHaveText("Showing 5 of 5 statements");
  await expect(folders.getByText("FY 2023-24")).toBeVisible();
});

test("fund filter fits mobile and resets when the vault is reopened", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openVault(page);
  await page.getByLabel("Filter by fund").selectOption("Beta PMS");
  await expect(page.getByRole("status")).toHaveText("Showing 2 of 5 statements");
  const dialog = page.getByRole("dialog");
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: "test-results/pms-vault-filter-mobile.png" });
  await page.keyboard.press("Escape");
  await page.getByTestId("button-pms-statement-vault").click();
  await expect(page.getByLabel("Filter by fund")).toHaveValue("");
});

test("empty vault retains its empty state", async ({ page }) => {
  await openVault(page, []);
  await expect(page.getByText("No stored PMS statements yet")).toBeVisible();
  await expect(page.getByLabel("Filter by fund")).toHaveCount(0);
});