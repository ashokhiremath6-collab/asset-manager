import { test, expect } from "@playwright/test";

test("selecting a PDF uploads and displays the attached document", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/insurance-policies/test-policy/document", async route => {
    requests++;
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataBuffer()?.toString()).toContain("%PDF-1.7");
    await route.fulfill({ status: 201, json: { fileName: "policy.pdf" } });
  });
  await page.goto("/insurance-document-test.html");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await page.getByLabel("Policy PDF or image").setInputFiles({ name: "policy.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nfixture") });
  await expect(page.getByText("Selected: policy.pdf", { exact: false })).toBeVisible();
  expect(requests).toBe(0);
  await page.getByRole("button", { name: "Attach document", exact: true }).click();
  await expect(page.getByRole("link", { name: "View", exact: true })).toBeVisible();
  expect(requests).toBe(1);
});

test("a failed PDF upload keeps the file selected and supports retry and replacement", async ({ page }) => {
  let fail = true;
  let requests = 0;
  await page.route("**/api/insurance-policies/test-policy/document", route => {
    requests++;
    return route.fulfill(fail ? { status: 400, json: { message: "Could not save the document" } }
      : { status: 201, json: { fileName: "policy.pdf" } });
  });
  await page.goto("/insurance-document-test.html");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const pdf = { name: "policy.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nfixture") };
  await page.getByLabel("Policy PDF or image").setInputFiles(pdf);
  await page.getByRole("button", { name: "Attach document", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Could not save the document");
  await expect(page.getByText("Selected: policy.pdf", { exact: false })).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Retry upload" }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await page.getByLabel("Policy PDF or image").setInputFiles(pdf);
  await page.getByRole("button", { name: "Replace document", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(requests).toBe(3);
});