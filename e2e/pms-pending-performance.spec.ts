import { expect, test } from "@playwright/test";

for (const mobile of [false, true]) {
  test(`pre-statement mandates do not suppress other PMS gains or XIRR${mobile ? " on mobile" : ""}`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const established = { id: "established", name: "Established PMS", entityId: "owner", entityName: "Owner",
      currency: "INR", latestValue: 110000, investedValue: 100000, gainValue: 10000, gainPct: 10,
      irr: 10, calculationStatus: "ok", calculationCurrency: "INR", calculationAsOfDate: "2026-01-01",
      asOfDate: "2026-01-01", holdingsCount: 1,
      xirrCashFlows: [{ date: "2025-01-01", amount: -100000 }, { date: "2026-01-01", amount: 110000 }] };
    const contribution = { ...established, id: "new", name: "New PMS", latestValue: 500000,
      investedValue: 500000, gainValue: null, gainPct: null, irr: null, contributionOnly: true,
      calculationStatus: "incomplete", xirrCashFlows: [] };
    const empty = { ...contribution, id: "empty", name: "Empty PMS", latestValue: null,
      investedValue: null, contributionOnly: false, setupRequired: true };
    await page.route("**/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ json: path === "/api/portfolios/pms-list" ? [established, contribution, empty]
        : path === "/api/entities" ? [{ id: "owner", name: "Owner" }] : [] });
    });
    await page.goto("/asset-entry-menu-test.html");
    await page.getByTestId("fixture-asset").selectOption("pms");
    const note = page.getByTestId("pms-performance-exclusions");
    await expect(note).toContainText("New PMS (Owner)");
    await expect(note).toContainText("Empty PMS (Owner)");
    await expect(note).toContainText("Gains and combined XIRR exclude");
    await expect(page.getByTestId("text-pms-blended-xirr")).toHaveText("10.00%");
    await expect(page.getByTestId("pms-xirr-summary")).toContainText("Partial combined calculated XIRR");
    await expect(page.getByTestId("text-pms-total-value")).toContainText("6.10");
    const group = page.getByTestId("row-pms-group-Owner");
    await expect(group).toContainText("10.00%");
    await expect(group).toContainText("10,000");
    await expect(group).not.toContainText("Unavailable");
    const footer = page.locator("tfoot").last();
    await expect(footer).toContainText("10,000");
    await expect(footer).toContainText("10.00%");
    await expect(footer).not.toContainText("1.67%");
    for (const id of ["new", "empty"]) {
      const row = page.getByTestId(`row-pms-holding-${id}:owner`);
      await expect(row.getByRole("cell").nth(1)).toHaveText("—");
    }
    // The same disclosure is retained in the alternative table presentation.
    await page.getByRole("button", { name: "Detailed", exact: true }).click();
    await expect(note).toBeVisible();
    await expect(page.getByTestId("text-pms-irr-established")).toHaveText("10.00%");
  });
}
