import { expect, test } from "@playwright/test";

for (const mobile of [false, true]) {
  test(`initial contribution can be entered with the first PMS registration${mobile ? " on mobile" : ""}`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const requests: any[] = [];
    let rows: any[] = [];
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/portfolios" && route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        requests.push(body);
        rows = [{ id: "new-pms", ...body, entityName: "Test investor", latestValue: 500000,
          investedValue: 500000, gainValue: null, gainPct: null, holdingsCount: 1,
          asOfDate: "2026-10-01", purchaseDate: "2026-10-01", irr: null,
          calculationStatus: "incomplete", contributionOnly: true,
          unavailableReason: "An independent statement valuation is required." }];
        return route.fulfill({ json: { id: "new-pms", ...body } });
      }
      return route.fulfill({ json: path === "/api/portfolios/pms-list" ? rows
        : path === "/api/entities" ? [{ id: "owner", name: "Test investor" }] : [] });
    });
    await page.goto("/asset-entry-menu-test.html");
    await page.getByTestId("fixture-asset").selectOption("pms");
    await page.getByTestId("button-asset-entry-menu").click();
    await page.getByTestId("button-add-pms").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("No statement is needed");
    await page.getByTestId("input-pms-name").fill("New test PMS");
    await page.getByTestId("select-pms-entity").click();
    await page.getByRole("option", { name: "Test investor", exact: true }).click();
    await page.getByTestId("input-pms-opening-amount").fill("500000");
    await page.getByTestId("input-pms-opening-date").fill("2026-10-01");
    await page.getByTestId("button-create-pms").click();
    await expect(dialog).toBeHidden();
    expect(requests).toHaveLength(1);
    expect(requests[0].initialContribution).toEqual({ amount: 500000, date: "2026-10-01" });
    expect(requests[0].entityId).toBe("owner");
    await expect(page.getByText("Recorded contribution · awaiting first statement", { exact: false }).first()).toBeVisible();
    await expect(page.getByTestId("text-pms-total-value")).toContainText("5.00");
    await expect(page.getByTestId("row-pms-holding-new-pms:owner").getByRole("cell").nth(1)).toHaveText("—");
  });
}

test("an existing unvalued registration is visible and links to its own setup", async ({ page }) => {
  const row = { id: "empty-pms", name: "Saved empty PMS", entityId: "owner", entityName: "Test investor",
    currency: "INR", latestValue: null, investedValue: null, gainValue: null, gainPct: null,
    holdingsCount: 0, asOfDate: null, irr: null, calculationStatus: "incomplete", setupRequired: true };
  await page.route("**/api/**", route => {
    expect(route.request().method()).toBe("GET");
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === "/api/portfolios/pms-list" ? [row]
      : path === "/api/entities" ? [{ id: "owner", name: "Test investor" }] : [] });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("pms");
  const setup = page.getByTestId("pms-setup-empty-pms");
  await expect(setup).toContainText("Setup required");
  await expect(setup).toContainText("A statement is not required");
  await expect(setup.getByRole("link", { name: "Complete setup" })).toHaveAttribute("href", "/pms/empty-pms");
  await expect(page.getByTestId("text-pms-value-empty-pms:owner")).toContainText("—");
});
