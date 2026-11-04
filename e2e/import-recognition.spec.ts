import { test, expect } from "@playwright/test";

for (const width of [1100, 390]) {
  test(`in-app investor and field recognition confirms exactly once at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let writes = 0, requests = 0;
    await page.route("**/api/debt-funds/import-confirm", route => {
      requests++;
      const body = route.request().postDataJSON();
      expect(body.funds[0].units).toBe(12.34);
      expect(body.funds[0].currentValue).toBe(9876.54);
      if (!body._importOwnerReview) return route.fulfill({ status: 409, json: {
        code: "IMPORT_OWNER_REVIEW_REQUIRED", issues: [{ name: "Expanded Investor", candidates: [{ id: "owner", name: "Existing Investor" }] }],
      } });
      expect(body._importOwnerReview).toEqual({ "Expanded Investor": "owner" });
      if (!body._importRecognitionReview) return route.fulfill({ status: 409, json: {
        code: "IMPORT_RECOGNITION_REVIEW_REQUIRED", reviewId: "bound-review",
        issues: [{ key: "funds[0].fundName", field: "Investment heading", source: "Example Growth Fnd",
          context: "Existing Investor · INF000A01010", message: "Choose where this investment belongs.", allowKeep: true,
          choices: [{ id: "choice-0", label: "Example Growth Fund", detail: "Matching source identifier" }] }],
      } });
      expect(body._importRecognitionReview).toEqual({ reviewId: "bound-review", decisions: { "funds[0].fundName": "choice-0" } });
      writes++;
      return route.fulfill({ json: { saved: true } });
    });
    page.on("dialog", () => { throw new Error("Native browser prompts must not be used."); });
    await page.goto("/contract-note-review-test.html?recognition-review");
    await page.getByRole("button", { name: "Submit sample import" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const confirm = page.getByRole("button", { name: "Confirm selections and continue" });
    await expect(confirm).toBeDisabled();
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: "Existing Investor", exact: true }).click();
    await confirm.click();
    await expect(page.getByRole("dialog")).toContainText("Example Growth Fnd");
    expect(writes).toBe(0);
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: /Example Growth Fund/ }).click();
    await page.getByRole("button", { name: "Confirm selections and continue" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("output")).toContainText('"saved":true');
    expect(writes).toBe(1);
    expect(requests).toBe(3);
  });
}

test("cancelling recognition preserves the upload request without saving or replaying", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/debt-funds/import-confirm", route => {
    calls++;
    return route.fulfill({ status: 409, json: {
      code: "IMPORT_OWNER_REVIEW_REQUIRED", issues: [{ name: "Expanded Investor", candidates: [{ id: "owner", name: "Existing Investor" }] }],
    } });
  });
  await page.goto("/contract-note-review-test.html?recognition-review");
  await page.getByRole("button", { name: "Submit sample import" }).click();
  await page.getByRole("button", { name: "Go back without saving" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls).toBe(1);
});

test("unfamiliar spreadsheet columns are mapped into a preview without a financial save", async ({ page }) => {
  let previews = 0;
  await page.route("**/api/debt-funds/import-excel", route => route.fulfill({ status: 422, json: { message: "Unrecognised headings" } }));
  await page.route("**/api/imports/workbook-review", route => {
    previews++;
    if (previews === 1) return route.fulfill({ json: { issues: [{
      key: "fundName", field: "Fund name", source: "Unfamiliar workbook columns", context: "Source worksheet",
      message: "Which column contains the investment name?", allowKeep: false,
      choices: [{ id: "0", label: "Odd title (A)", detail: "Sample: Example" }],
    }] } });
    return route.fulfill({ json: { funds: [{ fundName: "Example", currentValue: 123.45 }], sourceReview: { automaticVerification: false } } });
  });
  await page.goto("/contract-note-review-test.html?recognition-review");
  await page.getByRole("button", { name: "Read sample workbook" }).click();
  await expect(page.getByRole("dialog")).toContainText("Unfamiliar workbook columns");
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: /Odd title/ }).click();
  await page.getByRole("button", { name: "Confirm selections and continue" }).click();
  await expect(page.locator("output")).toContainText('"fundName":"Example"');
  await expect(page.locator("output")).toContainText('"automaticVerification":false');
  expect(previews).toBe(2);
});
