import { test, expect } from "@playwright/test";
const endpoint = "**/api/portfolio-integrity/hdfc-overnight-repair";
const fixture = "/approved-fund-restoration-test.html?fund=hdfc-overnight";
test("approved Overnight repair requires one explicit click and hides its button after applying", async ({ page }) => {
  let applied = false, writes = 0;
  await page.route(endpoint, async route => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual({});
      writes++; applied = true;
    }
    await route.fulfill({ contentType: "application/json",
      body: JSON.stringify({ applicable: true, applied, canApply: true }) });
  });
  await page.goto(fixture);
  await expect(page.getByTestId("approved-fund-restoration")).toContainText("38.759");
  expect(writes).toBe(0);
  await page.getByTestId("apply-approved-fund-repair").click();
  await expect(page.getByTestId("approved-fund-restoration")).toContainText("Applied:");
  await expect(page.getByTestId("apply-approved-fund-repair")).toHaveCount(0);
  await expect(page.getByTestId("approved-fund-restoration")).toContainText("not verified");
  expect(writes).toBe(1);
});
test("Overnight conflict stays visible without an automatic write retry", async ({ page }) => {
  let writes = 0;
  await page.route(endpoint, async route => {
    if (route.request().method() === "POST") {
      writes++;
      await route.fulfill({ status: 409, contentType: "application/json",
        body: JSON.stringify({ message: "Evidence changed. Nothing was changed." }) });
    } else await route.fulfill({ contentType: "application/json",
      body: JSON.stringify({ applicable: true, applied: false, canApply: true }) });
  });
  await page.goto(fixture);
  await page.getByTestId("apply-approved-fund-repair").click();
  await expect(page.getByRole("alert")).toContainText("Nothing was changed");
  expect(writes).toBe(1);
});
test("Overnight viewers and other workspaces cannot execute the repair", async ({ page }) => {
  await page.route(endpoint, route => route.fulfill({ contentType: "application/json",
    body: JSON.stringify({ applicable: false, canApply: false }) }));
  await page.goto(fixture);
  await expect(page.getByTestId("approved-fund-restoration")).toHaveCount(0);
  await page.route(endpoint, route => route.fulfill({ contentType: "application/json",
    body: JSON.stringify({ applicable: true, applied: false, canApply: false }) }));
  await page.reload();
  await expect(page.getByTestId("approved-fund-restoration")).toBeVisible();
  await expect(page.getByTestId("apply-approved-fund-repair")).toHaveCount(0);
});
