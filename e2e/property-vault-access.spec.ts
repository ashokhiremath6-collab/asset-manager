import { expect, test } from "@playwright/test";

test("vault access failure is not presented as an empty register and supports safe retry", async ({ page }) => {
  let unavailable = true;
  const writes: string[] = [];
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") writes.push(path);
    if (path === "/api/real-estate/property/vault") {
      return route.fulfill(unavailable ? {
        status: 503, json: { code: "PROPERTY_DOCUMENT_ACCESS_UNAVAILABLE",
          message: "Access protections could not be verified. Existing documents have not been removed." },
      } : { json: { sellers: [], documents: [] } });
    }
    return route.fulfill({ json: path === "/api/user" ? { id: "fixture", username: "fixture" }
      : path === "/api/real-estate" ? [{
        id: "property", propertyName: "Example Property", propertyType: "Direct Property",
        purchaseDate: "2020-01-01", purchasePrice: 1000000, currentValue: 1500000,
      }] : path === "/api/family-groups" ? { groups: [], members: [] } : [] });
  });
  await page.goto("/real-estate");
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("Existing documents have not been removed", { timeout: 15000 });
  await expect(dialog.getByRole("button", { name: "Add cloud link", exact: true })).toHaveCount(0);
  unavailable = false;
  await dialog.getByRole("button", { name: "Retry access" }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Add cloud link", exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});
