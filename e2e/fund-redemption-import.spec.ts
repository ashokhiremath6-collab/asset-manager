import { expect, test } from "@playwright/test";

for (const path of ["/mutual-funds", "/debt-funds"]) {
  test(`redemption review, failure retention and successful save from ${path}`, async ({ page }) => {
    let confirms = 0;
    await page.route("**/api/**", route => {
      const url = new URL(route.request().url()).pathname;
      if (url === "/api/user") return route.fulfill({ json: { id: "user", username: "fixture" } });
      if (url === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
      if (url === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Test Owner" }] });
      if (url === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
      if (url === "/api/fund-redemptions/preview") return route.fulfill({ json: { rows: [{
        fingerprint: "synthetic-row", owner: "Test Owner", pan: "AAAAA1234A", folio: "123456/66",
        scheme: "Test Debt Fund", date: "2026-09-16", units: 10, amount: 100, price: 10,
        duplicate: false, suggestedId: "", candidates: [{
          id: "fund", name: "Test Debt Fund", owner: "Test Owner", folio: "123456",
          units: 100, version: "test-version", folioAlias: true,
        }],
      }] } });
      if (url === "/api/fund-redemptions/confirm") {
        confirms++;
        expect(route.request().postData()).toContain("test-version");
        return confirms === 1
          ? route.fulfill({ status: 400, json: { message: "Synthetic rejected save; nothing changed." } })
          : route.fulfill({ json: { saved: 1, duplicates: 0 } });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto(path);
    await page.getByTestId("button-asset-entry-menu").first().click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import redemption statement", exact: true }).click();
    await (await chooser).setFiles({ name: "redemptions.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("synthetic-browser-file") });
    const dialog = page.getByTestId("redemption-import");
    await expect(dialog).toContainText("₹100.00");
    const confirm = dialog.getByRole("button", { name: "Confirm redemptions" });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("combobox").selectOption("fund");
    await expect(dialog).toContainText("Folio format differs");
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("checkbox").check();
    await confirm.click();
    await expect(dialog.getByRole("alert")).toContainText("nothing changed");
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(confirm).toBeVisible();
    await confirm.click();
    await expect(dialog).not.toBeVisible();
    expect(confirms).toBe(2);
  });
}