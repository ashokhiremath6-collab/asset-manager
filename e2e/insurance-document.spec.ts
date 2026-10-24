import { test, expect } from "@playwright/test";

for (const width of [1100, 390]) {
  test(`saved policy attachments are accessible next to their policy at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route("**/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/user") return route.fulfill({ json: { id: "test", username: "tester" } });
      if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "test", revision: "0" } });
      if (path === "/api/insurance-policies") return route.fulfill({ json: [{
        id: "saved-policy", policyName: "Saved protection policy", policyNumber: "TEST-1",
        purpose: "PROTECTION", category: "TRAVEL", premiumAmount: 1000, sumAssured: 500000,
        documentMetadata: { id: "document", fileName: "retained-policy.pdf", mimeType: "application/pdf", fileSize: 1000 },
      }] });
      return route.fulfill({ json: [] });
    });
    await page.goto("/insurance-policies");
    const policy = page.getByTestId(width >= 1024 ? "row-policy-saved-policy" : "card-policy-saved-policy");
    const attachment = width >= 1024 ? policy.locator("td").first() : policy;
    await expect(attachment.getByText("retained-policy.pdf")).toBeVisible();
    const view = attachment.getByRole("link", { name: "View", exact: true });
    await view.evaluate(element => element.scrollIntoView({ block: "center", inline: "nearest" }));
    await expect(view).toBeInViewport();
    if (width >= 1024) {
      expect(await policy.locator("xpath=ancestor::table/parent::*").evaluate(element => element.scrollLeft)).toBe(0);
    }
    await expect(view).toHaveAttribute("href", "/api/insurance-policies/saved-policy/document");
    await expect(attachment.getByRole("link", { name: "Download", exact: true }))
      .toHaveAttribute("href", "/api/insurance-policies/saved-policy/document?download=true");
  });
}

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