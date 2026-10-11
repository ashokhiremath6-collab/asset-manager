import { expect, test } from "@playwright/test";

test("property cloud links can be added, edited, opened and removed alongside uploads", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let documents: any[] = [];
  const writes: any[] = [];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    let json: any = [];
    if (path === "/api/user") json = { id: "fixture", username: "fixture" };
    if (path === "/api/real-estate") json = [{
      id: "property", propertyName: "Cloud link test property", propertyType: "Direct Property",
      purchaseDate: "2020-01-01", purchasePrice: 1000000, currentValue: 1500000,
    }];
    if (path === "/api/family-groups") json = { groups: [], members: [] };
    if (path === "/api/real-estate/property/vault") json = { sellers: [], documents };
    if (path.startsWith("/api/real-estate/property/documents") && ["POST", "PUT"].includes(method)) {
      const body = request.postDataJSON();
      writes.push(body);
      documents = [{
        ...body, id: "cloud", fileName: body.title, mimeType: "text/uri-list", fileSize: 50,
      }];
      json = documents[0];
    }
    if (path === "/api/real-estate/property/documents/cloud" && method === "DELETE") {
      documents = [];
      json = { success: true };
    }
    await route.fulfill({ json });
  });
  await page.goto("/real-estate");
  await page.getByRole("button", { name: "Documents", exact: true }).click();
  const vault = page.getByRole("dialog").filter({ hasText: "Property Document Vault" });
  await vault.getByTestId("button-add-cloud-link").click();
  await vault.getByTestId("input-cloud-document-name").fill("Large purchase deed");
  await vault.locator("#cloud-document-type").click();
  await page.getByRole("option", { name: "Purchase Deed", exact: true }).click();
  await vault.getByTestId("input-cloud-document-url").fill("https://drive.google.com/file/d/large/view");
  await expect(vault.getByText(/including files over 50 MB/)).toBeVisible();
  await vault.getByTestId("button-save-cloud-document").click();
  await expect(vault.getByText("Large purchase deed", { exact: true })).toBeVisible();
  expect(writes[0]).toMatchObject({ title: "Large purchase deed", category: "PURCHASE_DEED", sellerId: null });
  expect(writes[0]).not.toHaveProperty("fileData");
  const open = vault.getByRole("link", { name: "Open document" });
  await expect(open).toHaveAttribute("href", "/api/real-estate/property/documents/cloud");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", "noopener noreferrer");
  await expect(vault.getByTestId("input-document-file")).toHaveCount(0);
  await vault.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(vault.getByTestId("input-cloud-document-url")).toHaveValue("https://drive.google.com/file/d/large/view");
  await vault.getByTestId("input-cloud-document-url").fill("https://1drv.ms/b/updated");
  await vault.getByTestId("button-save-cloud-document").click();
  await expect(vault.getByText(/Cloud link · 1drv.ms/)).toBeVisible();
  page.once("dialog", dialog => {
    expect(dialog.message()).toContain("The cloud file will not be deleted");
    void dialog.accept();
  });
  await vault.getByRole("button", { name: "cloud link actions" }).click();
  await page.getByRole("menuitem", { name: "Delete cloud link" }).click();
  await expect(vault.getByText("No property documents added yet.")).toBeVisible();
  await expect(vault.getByTestId("button-document-type-purchase_deed")).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(errors).toEqual([]);
});
