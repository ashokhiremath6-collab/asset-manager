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
        insurer: "Northstar Mutual", description: "2022 electric hatchback · comprehensive collision and theft cover",
        purpose: "PROTECTION", category: "CARS", premiumAmount: 1000, sumAssured: 500000,
        documentMetadata: { id: "document", fileName: "retained-policy.pdf", mimeType: "application/pdf", fileSize: 1000 },
      }] });
      return route.fulfill({ json: [] });
    });
    await page.goto("/insurance-policies");
    const policy = page.getByTestId(width >= 1024 ? "row-policy-saved-policy" : "card-policy-saved-policy");
    const insurer = policy.getByTestId("text-policy-insurer-saved-policy");
    const description = policy.getByTestId("text-policy-description-saved-policy");
    await expect(insurer).toBeVisible();
    await expect(insurer).toHaveClass(/font-semibold/);
    await expect(insurer).toHaveClass(/text-foreground/);
    await expect(description).toBeVisible();
    await expect(description).toContainText("2022 electric hatchback");
    await expect(description).toHaveClass(/font-semibold/);
    await expect(description).toHaveClass(/text-foreground/);
    await expect(description).toHaveCSS("white-space", "normal");
    await expect(description).toHaveCSS("font-weight", "600");
    const attachment = width >= 1024 ? policy.locator("td").first() : policy;
    await expect(attachment.getByText("retained-policy.pdf")).toBeVisible();
    const view = attachment.getByRole("button", { name: "View policy document for Saved protection policy", exact: true });
    await view.evaluate(element => element.scrollIntoView({ block: "center", inline: "nearest" }));
    await expect(view).toBeInViewport();
    if (width >= 1024) {
      expect(await policy.locator("xpath=ancestor::table/parent::*").evaluate(element => element.scrollLeft)).toBe(0);
    }
    await expect(view).toHaveText("View policy");
    await expect(attachment.getByRole("link", { name: "Download", exact: true }))
      .toHaveAttribute("href", "/api/insurance-policies/saved-policy/document?download=true");
    await expect(attachment.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Remove attachment", exact: true })).toHaveCount(0);
    await attachment.getByRole("button", { name: "Attachment actions for Saved protection policy", exact: true }).click();
    const remove = page.getByRole("menuitem", { name: "Remove attachment", exact: true });
    await expect(remove).toBeVisible();
    const confirmation = page.waitForEvent("dialog").then(async dialog => {
      expect(dialog.message()).toBe("Remove this policy document?");
      await dialog.dismiss();
    });
    await remove.click();
    await confirmation;
    await expect(attachment.getByText("retained-policy.pdf")).toBeVisible();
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
  await expect(page.getByRole("button", { name: "View policy document for Test policy", exact: true })).toBeVisible();
  expect(requests).toBe(1);
});

test("viewing a PDF works without metadata or a new browser window and releases its URL", async ({ page }) => {
  let reads = 0;
  await page.addInitScript(() => {
    const revoke = URL.revokeObjectURL.bind(URL);
    (window as any).revokedPolicyUrls = 0;
    URL.revokeObjectURL = url => { (window as any).revokedPolicyUrls++; revoke(url); };
  });
  await page.route("**/api/insurance-policies/test-policy/document", route => {
    expect(route.request().method()).toBe("GET");
    reads++;
    return route.fulfill({
      contentType: "application/pdf",
      headers: { "Content-Disposition": "inline; filename*=UTF-8''retained-policy.pdf" },
      body: "%PDF-1.7\nsynthetic fixture",
    });
  });
  await page.goto("/insurance-document-test.html?status=unknown");
  await expect(page.getByText("Attachment status not confirmed.")).toBeVisible();
  expect(reads).toBe(0);
  await page.getByTestId("button-view-policy-test-policy").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTitle("Test policy policy PDF")).toBeVisible();
  await expect(dialog.getByText("retained-policy.pdf")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Download", exact: true })).toHaveAttribute("href", /^blob:/);
  expect(reads).toBe(1);
  expect(page.context().pages().length).toBe(1);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).revokedPolicyUrls)).toBe(1);
});

for (const [status, message] of [
  [404, "No attachment is available for this policy."],
  [401, "Your session has expired."],
  [403, "You do not have permission"],
  [503, "Unable to access the policy document"],
] as const) {
  test(`viewer distinguishes HTTP ${status} and permits an explicit read retry`, async ({ page }) => {
    let reads = 0;
    await page.route("**/api/insurance-policies/test-policy/document", route => {
      reads++;
      return route.fulfill({ status, json: { message: "Synthetic response" } });
    });
    await page.goto("/insurance-document-test.html?status=unavailable");
    await expect(page.getByText("Attachment access failed.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload", exact: true })).toHaveCount(0);
    await page.getByTestId("button-view-policy-test-policy").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("alert")).toContainText(message);
    await expect(dialog.locator("iframe")).toHaveCount(0);
    if (status !== 404) await expect(dialog).not.toContainText("No attachment");
    expect(reads).toBe(1);
    await dialog.getByRole("button", { name: "Retry access", exact: true }).click();
    await expect.poll(() => reads).toBe(2);
  });
}

test("viewer rejects JSON disguised as a successful document response", async ({ page }) => {
  await page.route("**/api/insurance-policies/test-policy/document", route =>
    route.fulfill({ contentType: "application/pdf", body: '{"message":"not a PDF"}' }));
  await page.goto("/insurance-document-test.html");
  await page.getByTestId("button-view-policy-test-policy").click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("contents do not match");
  await expect(page.getByRole("dialog").locator("iframe")).toHaveCount(0);
});

test("an archived policy retains viewing controls without upload or replace", async ({ page }) => {
  await page.goto("/insurance-document-test.html?status=missing&readonly=true");
  await expect(page.getByText("No attachment uploaded.")).toBeVisible();
  await expect(page.getByTestId("button-view-policy-test-policy")).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Upload|Replace|Remove)$/ })).toHaveCount(0);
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