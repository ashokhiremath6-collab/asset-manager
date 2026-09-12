import { expect, test } from "@playwright/test";

test("successful saves refresh holdings and leave the next row clickable without reloading", async ({ page }) => {
  let version = 0;
  let reads = 0;
  let isin: string | null = null;
  await page.route("**/api/identity-fixture", route => {
    reads++;
    return route.fulfill({ json: [{ id: "equity_holding", quantity: 100, currentValue: 10000, isin }] });
  });
  await page.route("**/api/holding-corrections/**", route => {
    if (route.request().method() === "POST") {
      isin = route.request().postDataJSON().changes.isin;
      version++;
    }
    return route.fulfill({ json: { version, sourceKind: "IMPORTED" } });
  });
  await page.goto("/holding-identity-test.html");
  for (const value of ["INE009A01021", "INE752E01010"]) {
    await page.getByTestId("button-equity_holding-row-menu-equity_holding").click();
    await page.getByTestId("menuitem-equity_holding-edit-equity_holding").click();
    await page.getByTestId("input-edit-isin").fill(value);
    await page.getByTestId("input-correction-reason").fill("Verified");
    await page.getByTestId("button-save-edit").click();
    await expect(page.getByTestId("dialog-edit-holding")).toBeHidden();
    await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
    await expect.poll(() => reads).toBeGreaterThan(version);
  }
  await page.getByTestId("row-equity_holding-holding-equity_holding").click();
  await expect(page.getByTestId("dialog-holding-detail")).toBeVisible();
});

test("holding action dialogs release mouse input after closing repeatedly", async ({ page }) => {
  await page.route("**/api/identity-fixture", route => route.fulfill({ json: [
    { id: "equity_holding", quantity: 100, currentValue: 10000, isin: null },
  ] }));
  await page.route("**/api/holding-corrections/**", route => route.fulfill({ json: {
    version: 0, sourceKind: "IMPORTED",
  } }));
  await page.goto("/holding-identity-test.html");
  for (let i = 0; i < 3; i++) {
    await page.getByTestId("button-equity_holding-row-menu-equity_holding").click();
    await page.getByTestId("menuitem-equity_holding-edit-equity_holding").click();
    const dialog = page.getByTestId("dialog-edit-holding");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
  }
  await page.getByTestId("button-equity_holding-row-menu-equity_holding").click();
  await expect(page.getByTestId("menuitem-equity_holding-edit-equity_holding")).toBeVisible();
});

test("the transaction-derived warning releases mouse input after metadata replaces the editor", async ({ page }) => {
  await page.route("**/api/identity-fixture", route => route.fulfill({ json: [
    { id: "equity_holding", quantity: 100, currentValue: 10000 },
  ] }));
  await page.route("**/api/holding-corrections/**", async route => {
    await new Promise(resolve => setTimeout(resolve, 700));
    await route.fulfill({ json: { version: 0, sourceKind: "TRANSACTION_DERIVED", canDirectEdit: false } });
  });
  await page.goto("/holding-identity-test.html");
  await page.getByTestId("row-equity_holding-holding-equity_holding").click();
  await page.getByTestId("button-detail-edit").click();
  const dialog = page.getByTestId("dialog-edit-transaction-derived-holding");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
  await page.getByTestId("button-equity_holding-row-menu-equity_holding").click();
  await expect(page.getByTestId("menuitem-equity_holding-edit-equity_holding")).toBeVisible();
});