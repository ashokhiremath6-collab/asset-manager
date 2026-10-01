import { test, expect } from "@playwright/test";

test("stalled edit history is recoverable without losing the draft or restarting", async ({ page }) => {
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = ms => timeout(ms === 15_000 ? 100 : ms);
  });
  let stalled = true;
  let rejectSave = true;
  let writes = 0;
  await page.route("**/api/identity-fixture", route => route.fulfill({ json: [{
    id: "equity_holding", quantity: 100, avgCost: 75, currentValue: 10000, isin: null,
  }] }));
  await page.route("**/api/holding-corrections/equity_holding/equity_holding", route => {
    if (route.request().method() === "GET") {
      if (stalled) return;
      return route.fulfill({ json: { version: 0, sourceKind: "IMPORTED" } });
    }
    writes++;
    return route.fulfill({ status: rejectSave ? 503 : 201, json: rejectSave
      ? { message: "The holding is busy. This correction was rolled back; your changes were not saved. Please retry shortly." }
      : { version: 1 } });
  });
  await page.goto("/holding-identity-test.html");
  await page.getByTestId("button-equity_holding-row-menu-equity_holding").click();
  await page.getByTestId("menuitem-equity_holding-edit-equity_holding").click();
  await page.getByTestId("input-edit-isin").fill("INE009A01021");
  await page.getByTestId("input-correction-reason").fill("Verified against statement");
  await expect(page.getByTestId("button-retry-edit-history")).toBeVisible();
  await expect(page.getByTestId("button-save-edit")).toBeDisabled();
  stalled = false;
  await page.getByTestId("button-retry-edit-history").click();
  await expect(page.getByTestId("button-save-edit")).toBeEnabled();
  await expect(page.getByTestId("input-edit-isin")).toHaveValue("INE009A01021");
  await page.getByTestId("button-save-edit").click();
  await expect(page.getByLabel("Notifications (F8)").getByText(/This correction was rolled back/)).toBeVisible();
  await expect(page.getByTestId("input-edit-isin")).toHaveValue("INE009A01021");
  await expect(page.getByTestId("button-save-edit")).toBeEnabled();
  expect(writes).toBe(1);
  rejectSave = false;
  await page.getByTestId("button-save-edit").click();
  await expect(page.getByTestId("dialog-edit-holding")).toBeHidden();
  expect(writes).toBe(2);
});

test("a missing save response releases the form and warns against duplicate retries", async ({ page }) => {
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = ms => timeout(ms === 45_000 ? 100 : ms);
  });
  let writes = 0;
  await page.route("**/api/identity-fixture", route => route.fulfill({ json: [{ id: "equity_holding", isin: null }] }));
  await page.route("**/api/holding-corrections/equity_holding/equity_holding", route => {
    if (route.request().method() === "POST") { writes++; return; }
    return route.fulfill({ json: { version: 0, sourceKind: "IMPORTED" } });
  });
  await page.goto("/holding-identity-test.html");
  await page.getByTestId("button-equity_holding-row-menu-equity_holding").click();
  await page.getByTestId("menuitem-equity_holding-edit-equity_holding").click();
  await page.getByTestId("input-edit-isin").fill("INE009A01021");
  await page.getByTestId("input-correction-reason").fill("Verified");
  await page.getByTestId("button-save-edit").click();
  await expect(page.getByLabel("Notifications (F8)").getByText(/Check the holding history before retrying/)).toBeVisible();
  await expect(page.getByTestId("button-save-edit")).toBeEnabled();
  await expect(page.getByTestId("input-edit-isin")).toHaveValue("INE009A01021");
  expect(writes).toBe(1);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByTestId("dialog-edit-holding")).toBeHidden();
  await page.getByTestId("button-equity_holding-row-menu-equity_holding").click();
  await expect(page.getByTestId("menuitem-equity_holding-edit-equity_holding")).toBeVisible();
});

for (const family of ["equity_holding", "equity_line"]) {
  test(`${family} ledger holding allows only audited identity edits and survives reload`, async ({ page }) => {
    const source = { id: family, quantity: 100, avgCost: 75, currentValue: 10000, purchaseDate: "2023-01-01", isin: null, accountId: null };
    let saved: any = {};
    let version = 0;
    await page.route("**/api/identity-fixture", route => route.fulfill({ json: [{ ...source, ...saved }] }));
    await page.route(`**/api/holding-corrections/${family}/${family}`, route => {
      if (route.request().method() === "GET") return route.fulfill({ json: {
        version, sourceKind: "TRANSACTION_DERIVED", canDirectEdit: false,
        editableIdentityFields: family === "equity_holding" ? ["isin", "accountId", "description"] : ["isin", "accountId"],
      } });
      const body = route.request().postDataJSON();
      expect(body.expectedVersion).toBe(version++);
      expect(body.changes).toEqual(family === "equity_holding"
        ? version === 1 ? { isin: "INE009A01021", description: "Long-term growth allocation.\nReviewed annually." } : { description: null }
        : { isin: "INF200K01SH3", accountId: "001234/90" });
      expect(body.reason).toBe("Verified against statement");
      saved = { ...saved, ...body.changes };
      return route.fulfill({ json: { version, effectiveValues: { ...source, ...saved } } });
    });
    const open = async () => {
      await page.getByTestId(`button-${family}-row-menu-${family}`).click();
      await page.getByTestId(`menuitem-${family}-edit-${family}`).click();
      await expect(page.getByText(/These changes do not rewrite transactions/)).toBeVisible();
    };
    await page.goto("/holding-identity-test.html");
    await open();
    for (const [key, value] of Object.entries({ quantity: "100", purchaseDate: "01-01-23", avgCost: "75", currentValue: "10000" })) {
      await expect(page.getByTestId(`input-edit-${key}`)).toBeVisible();
      await expect(page.getByTestId(`input-edit-${key}`)).toHaveValue(value);
      await expect(page.getByTestId(`input-edit-${key}`)).toHaveAttribute("readonly", "");
    }
    await expect(page.getByTestId("input-edit-isin")).toBeEditable();
    await expect(page.getByTestId("input-edit-folio")).toBeEditable();
    await page.getByTestId("input-edit-isin").fill(family === "equity_holding" ? "INE009A01021" : "INF200K01SH3");
    if (family === "equity_holding") {
      await expect(page.getByLabel("Additional description")).toBeEditable();
      await page.getByLabel("Additional description").fill("Long-term growth allocation.\nReviewed annually.");
    }
    if (family === "equity_line") await page.getByTestId("input-edit-folio").fill("001234/90");
    await page.getByTestId("input-correction-reason").fill("Verified against statement");
    await page.getByTestId("button-save-edit").click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.reload();
    await open();
    await expect(page.getByTestId("input-edit-isin")).toHaveValue(family === "equity_holding" ? "INE009A01021" : "INF200K01SH3");
    await expect(page.getByTestId("input-edit-folio")).toHaveValue(family === "equity_holding" ? "" : "001234/90");
    if (family === "equity_holding") await expect(page.getByLabel("Additional description")).toHaveValue("Long-term growth allocation.\nReviewed annually.");
    if (family === "equity_holding") {
      await page.getByLabel("Additional description").fill("");
      await page.getByTestId("input-correction-reason").fill("Verified against statement");
      await page.getByTestId("button-save-edit").click();
      await expect(page.getByRole("dialog")).toBeHidden();
      await page.reload();
      await open();
      await expect(page.getByLabel("Additional description")).toHaveValue("");
      await expect(page.getByTestId("input-edit-isin")).toHaveValue("INE009A01021");
    }
    expect(source.quantity).toBe(100);
    expect(source.purchaseDate).toBe("2023-01-01");
  });
}