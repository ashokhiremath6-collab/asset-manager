import { expect, test } from "@playwright/test";

test("Real Estate omits unit pricing columns and preserves financial totals", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") writes.push(path);
    return route.fulfill({ json: path === "/api/user" ? { id: "fixture", username: "fixture" }
      : path === "/api/real-estate" ? [{
        id: "property", propertyName: "Example Property", propertyType: "Direct Property",
        purchaseDate: "2020-01-01", purchasePrice: 1000000, currentValue: 1500000,
      }]
      : path === "/api/real-estate/document-counts" ? { property: 3 }
      : path === "/api/family-groups" ? { groups: [], members: [] } : [] });
  });
  await page.goto("/real-estate");
  await expect(page.getByText("Example Property", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Documents (3)", exact: true })).toBeVisible();
  for (const name of ["Quantity / Units", "Average Cost", "Current Market Price"]) {
    await expect(page.getByRole("columnheader", { name, exact: true })).toHaveCount(0);
  }
  for (const name of ["Purchase Date", "Purchase Value", "Current Value"]) {
    await expect(page.getByRole("columnheader", { name, exact: true })).toBeVisible();
  }
  const table = page.getByRole("table");
  const columns = await table.locator("thead th").count();
  await expect(table.locator("tbody tr").filter({ hasText: "Example Property" }).locator("td")).toHaveCount(columns);
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByRole("button", { name: "Documents (3)", exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});
