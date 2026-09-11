import { test, expect } from "@playwright/test";

for (const family of ["equity_holding", "equity_line"]) {
  test(`${family} ledger holding allows only audited identity edits and survives reload`, async ({ page }) => {
    const source = { id: family, quantity: 100, avgCost: 75, currentValue: 10000, purchaseDate: "2023-01-01", isin: null, accountId: null };
    let saved: any = {};
    let version = 0;
    await page.route("**/api/identity-fixture", route => route.fulfill({ json: [{ ...source, ...saved }] }));
    await page.route(`**/api/holding-corrections/${family}/${family}`, route => {
      if (route.request().method() === "GET") return route.fulfill({ json: {
        version, sourceKind: "TRANSACTION_DERIVED", canDirectEdit: false,
        editableIdentityFields: ["isin", "accountId"],
      } });
      const body = route.request().postDataJSON();
      expect(body.expectedVersion).toBe(version++);
      expect(body.changes).toEqual(family === "equity_holding"
        ? { isin: "INE009A01021" }
        : { isin: "INF200K01SH3", accountId: "001234/90" });
      expect(body.reason).toBe("Verified against statement");
      saved = body.changes;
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
    if (family === "equity_line") await page.getByTestId("input-edit-folio").fill("001234/90");
    await page.getByTestId("input-correction-reason").fill("Verified against statement");
    await page.getByTestId("button-save-edit").click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.reload();
    await open();
    await expect(page.getByTestId("input-edit-isin")).toHaveValue(family === "equity_holding" ? "INE009A01021" : "INF200K01SH3");
    await expect(page.getByTestId("input-edit-folio")).toHaveValue(family === "equity_holding" ? "" : "001234/90");
    expect(source.quantity).toBe(100);
    expect(source.purchaseDate).toBe("2023-01-01");
  });
}