import { expect, test } from "@playwright/test";

test("Private Equity replaces empty pricing columns with the saved statement date", async ({ page }) => {
  const funds = [
    { id: "dated", fundName: "Dated fund", entityId: "owner", strategy: "Growth", currency: "INR",
      status: "Active", investmentDate: "2020-01-01", lastStatementDate: "2026-09-30",
      calledCapital: 100, nav: 120, irr: 10 },
    { id: "undated", fundName: "Undated fund", entityId: "owner", strategy: "Growth", currency: "INR",
      status: "Active", investmentDate: "2021-01-01", lastStatementDate: null,
      calledCapital: 100, nav: 110, irr: 5, updatedAt: "2026-10-09" },
  ];
  const writes: string[] = [];
  await page.route("**/api/**", route => {
    if (route.request().method() !== "GET") writes.push(route.request().url());
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === "/api/private-equity" ? funds
      : path === "/api/private-equity/summary" ? { totalFunds: 2, activeFunds: 2,
        totalCommitted: 200, totalCalled: 200, totalDistributed: 0, totalNav: 230, blendedIRR: 7.5 }
      : path === "/api/entities" ? [{ id: "owner", name: "Owner" }] : [] });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("privateEquity");
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Latest Entry Date", exact: true })).toBeVisible();
  for (const name of ["Quantity / Units", "Average Cost", "Current Market Price"]) {
    await expect(page.getByRole("columnheader", { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByTestId("input-pe-entry-date-dated")).toHaveValue("2026-09-30");
  await expect(page.getByTestId("input-pe-entry-date-undated")).toHaveValue("");
  const table = page.getByTestId("text-pe-statement-date-dated").locator("xpath=ancestor::table");
  const columns = await table.locator("thead th").count();
  for (const row of await table.locator("tbody tr, tfoot tr").all()) {
    await expect(row.locator("td")).toHaveCount(columns);
  }
  expect(writes).toEqual([]);
});
