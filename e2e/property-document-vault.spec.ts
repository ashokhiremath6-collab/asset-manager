import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";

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
  await expect(page.getByRole("button", { name: "Actions for Original Owner" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete seller" })).toHaveCount(0);
  await page.getByRole("button", { name: "Actions for Original Owner" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete seller" })).toBeVisible();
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
    buffer: Buffer.from("%PDF-1.7 test"),
  });
  await page.getByTestId("button-document-upload").click();

  await expect.poll(() => submittedBody).toContain("TITLE_PAPERS");
  await expect.poll(() => submittedBody).toContain("Title search");
  await expect(page.getByTestId("document-step-type")).toBeVisible();
});

test("rejects a property document larger than 50 MB before upload", async ({ page }, testInfo) => {
  let uploadRequested = false;
  await page.route("**/api/real-estate/property-1/documents", async (route) => {
    uploadRequested = true;
    await route.abort();
  });

  await page.getByTestId("button-property-documents-property-1").click();
  await page.getByTestId("button-document-type-title_papers").click();
  await page.getByTestId("button-document-next").click();
  await page.getByTestId("button-document-next").click();
  await page.getByTestId("button-document-next").click();
  await expect(page.getByTestId("document-step-file")).toContainText("maximum 50 MB");

  const oversizedFile = testInfo.outputPath("oversized-deed.pdf");
  await writeFile(oversizedFile, Buffer.alloc(50 * 1024 * 1024 + 1));
  await page.getByTestId("input-document-file").setInputFiles(oversizedFile);

  await expect(page.getByText("Property documents can be up to 50 MB.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("input-document-file")).toHaveValue("");
  await expect(page.getByTestId("button-document-upload")).toBeDisabled();
  expect(uploadRequested).toBe(false);
});