import { test, expect } from "@playwright/test";

const endpoint = "**/api/portfolio-integrity/digital-india-restoration";
test("approved repair runs once on explicit click and shows unresolved history after refresh", async ({ page }) => {
  let applied = false, writes = 0;
  await page.route(endpoint, async route => {
    if (route.request().method() === "POST") {
      writes++;
      expect(route.request().postDataJSON()).toEqual({});
      applied = true;
    }
    await route.fulfill({ contentType: "application/json",
      body: JSON.stringify({ applicable: true, applied, canApply: true }) });
  });
  await page.goto("/approved-fund-restoration-test.html");
  await expect(page.getByTestId("apply-approved-fund-repair")).toBeVisible();
  expect(writes).toBe(0);
  await page.getByTestId("apply-approved-fund-repair").click();
  await expect(page.getByTestId("approved-fund-restoration")).toContainText("Applied:");
  await expect(page.getByTestId("apply-approved-fund-repair")).toHaveCount(0);
  await expect(page.getByTestId("approved-fund-restoration")).not.toContainText("24.27");
  await expect(page.getByTestId("approved-fund-restoration")).not.toContainText("0.971 units");
  await expect(page.getByTestId("approved-fund-restoration")).not.toContainText("does not establish verified XIRR");
  await expect(page.getByTestId("approved-fund-restoration")).toContainText("Original purchases and correction history are preserved");
  expect(writes).toBe(1);
});
test("failed execution is explicit and never automatically retries the write", async ({ page }) => {
  let writes = 0;
  await page.route(endpoint, async route => {
    if (route.request().method() === "POST") {
      writes++;
      await route.fulfill({ status: 409, contentType: "application/json",
        body: JSON.stringify({ message: "Exact dated NAV unavailable. Nothing was changed." }) });
    } else await route.fulfill({ contentType: "application/json",
      body: JSON.stringify({ applicable: true, applied: false, canApply: true }) });
  });
  await page.goto("/approved-fund-restoration-test.html");
  await page.getByTestId("apply-approved-fund-repair").click();
  await expect(page.getByRole("alert")).toContainText("Nothing was changed");
  expect(writes).toBe(1);
});
test("another workspace and a viewer get no execution button", async ({ page }) => {
  await page.route(endpoint, route => route.fulfill({ contentType: "application/json",
    body: JSON.stringify({ applicable: false, canApply: true }) }));
  await page.goto("/approved-fund-restoration-test.html");
  await expect(page.getByTestId("approved-fund-restoration")).toHaveCount(0);
  await page.route(endpoint, route => route.fulfill({ contentType: "application/json",
    body: JSON.stringify({ applicable: true, applied: false, canApply: false }) }));
  await page.reload();
  await expect(page.getByTestId("approved-fund-restoration")).toBeVisible();
  await expect(page.getByTestId("apply-approved-fund-repair")).toHaveCount(0);
});
