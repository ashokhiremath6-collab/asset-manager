import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/real-estate/property-1/vault", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        sellers: [{
          id: "seller-1",
          propertyId: "property-1",
          sellerName: "Original Owner",
          acquisitionDate: "2020-01-01",
          consideration: null,
          shareOrArea: null,
          notes: null,
        }],
        documents: [],
      }),
    });
  });
  await page.goto("/property-document-vault-test.html");
});

test("both property views open the vault for that property", async ({ page }) => {
  await expect(page.getByTestId("button-property-documents-property-1")).toBeVisible();
  await expect(page.getByTestId("button-re-row-action-documents-property-1")).toBeVisible();

  await page.getByTestId("button-re-row-action-documents-property-1").click();
  await expect(page.getByRole("dialog")).toContainText("Test Residency");
  await expect(page.getByTestId("document-step-type")).toBeVisible();
});

test("seller deletion stays behind the three-dot menu and requires confirmation", async ({ page }) => {
  let deleteRequests = 0;
  await page.route("**/api/real-estate/property-1/sellers/seller-1", async (route) => {
    expect(route.request().method()).toBe("DELETE");
    deleteRequests++;
    await route.fulfill({ status: 204 });
  });
  await page.getByTestId("button-property-documents-property-1").click();
  await expect(page.getByTestId("delete-seller-seller-1")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /delete seller/i })).toHaveCount(0);
  await expect(page.locator("button:has(svg.lucide-trash-2)")).toHaveCount(0);

  const actions = page.getByRole("button", { name: "Actions for Original Owner", exact: true });
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Delete seller" })).toBeVisible();
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByTestId("delete-seller-seller-1").click();
  expect(deleteRequests).toBe(0);

  await actions.click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByTestId("delete-seller-seller-1").click();
  await expect.poll(() => deleteRequests).toBe(1);
});

test("the wizard gates steps, keeps values when going back, and resets after closing", async ({ page }) => {
  await page.getByTestId("button-property-documents-property-1").click();
  const next = page.getByTestId("button-document-next");
  await expect(next).toBeDisabled();
  await expect(page.getByTestId("input-document-file")).toHaveCount(0);

  await page.getByTestId("button-document-type-purchase_deed").click();
  await next.click();
  await expect(page.getByTestId("document-step-applies-to")).toBeVisible();
  await page.getByTestId("button-document-seller-seller-1").click();
  await next.click();
  await page.getByTestId("input-document-description").fill("Registered deed");
  await next.click();

  await expect(page.getByTestId("document-step-file")).toContainText("Original Owner");
  await expect(page.getByTestId("document-step-file")).toContainText("Registered deed");
  await expect(page.getByTestId("input-document-file")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByTestId("input-document-description")).toHaveValue("Registered deed");

  await page.keyboard.press("Escape");
  await page.getByTestId("button-property-documents-property-1").click();
  await expect(page.getByTestId("document-step-type")).toBeVisible();
  await expect(page.getByTestId("button-document-next")).toBeDisabled();
});

test("upload is submitted only from the final file step", async ({ page }) => {
  let submittedBody = "";
  await page.route("**/api/real-estate/property-1/documents", async (route) => {
    submittedBody = route.request().postData() || "";
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ id: "document-1" }),
    });
  });

  await page.getByTestId("button-property-documents-property-1").click();
  await page.getByTestId("button-document-type-title_papers").click();
  await page.getByTestId("button-document-next").click();
  await page.getByTestId("button-document-next").click();
  await page.getByTestId("input-document-description").fill("Title search");
  await page.getByTestId("button-document-next").click();
  await page.getByTestId("input-document-file").setInputFiles({
    name: "title.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.concat([Buffer.from("%PDF-1.7 test"), Buffer.alloc(20 * 1024 * 1024)]),
  });
  await page.getByTestId("button-document-upload").click();

  await expect.poll(() => submittedBody).toContain("TITLE_PAPERS");
  await expect.poll(() => submittedBody).toContain("Title search");
  await expect(page.getByTestId("document-step-type")).toBeVisible();
});

test("oversized property files are blocked before upload with cloud-link guidance", async ({ page }) => {
  await page.getByTestId("button-property-documents-property-1").click();
  await page.getByTestId("button-document-type-title_papers").click();
  await page.getByTestId("button-document-next").click();
  await page.getByTestId("button-document-next").click();
  await page.getByTestId("button-document-next").click();
  const input = page.getByTestId("input-document-file");
  await input.evaluate(element => {
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array(100 * 1024 * 1024 + 1)], "oversized.pdf", { type: "application/pdf" }));
    (element as HTMLInputElement).files = files.files;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.getByRole("alert")).toContainText("100 MB or smaller");
  await expect(page.getByRole("alert")).toContainText("Add cloud link");
  await expect(page.getByTestId("button-document-upload")).toBeDisabled();
  await input.setInputFiles({ name: "valid.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByTestId("button-document-upload")).toBeEnabled();
});