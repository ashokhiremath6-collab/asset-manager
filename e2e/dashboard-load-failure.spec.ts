import { test, expect } from "@playwright/test";

test("a rejected Dashboard request shows a retry instead of a blank screen", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "test", username: "tester" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "test", revision: "0" } });
    if (path === "/api/dashboard") return route.fulfill({ status: 409, json: {
      message: "A valuation reverted to older evidence. The new dashboard total has not been accepted.",
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dashboard could not load current values" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry dashboard" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a rejected read retains only its clearly dated verified aggregate and retry recovers", async ({ page }) => {
  let rejected = true;
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "test", username: "tester" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "test", revision: "0" } });
    if (path === "/api/dashboard") return route.fulfill(rejected ? {
      status: 409, json: { message: "A valuation reverted to older evidence.", lastVerifiedDashboard: {
        calculatedAt: "2026-10-23T11:00:00Z", totalValue: 10000000,
        classes: { "Direct Equity": 7000000, "Debt Funds": 3000000 },
      }, evidenceRegressions: [{
        name: "Fixture investment", assetClass: "Direct Equity",
        previousPriceDate: "2026-10-23", receivedPriceDate: "2026-09-30",
        previousFxDate: null, receivedFxDate: null,
      }] },
    } : { json: { hasSnapshot: true, totalValue: 11000000, typeBreakdown: {}, portfolioBreakdown: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  const saved = page.getByTestId("dashboard-last-verified");
  await expect(saved).toContainText("not current values");
  await expect(saved).toContainText("23/10/2026");
  await expect(saved).toContainText("Direct Equity");
  await expect(saved).toContainText("Debt Funds");
  const evidence = page.getByTestId("dashboard-evidence-regressions");
  await expect(evidence).toContainText("Fixture investment");
  await expect(evidence).toContainText("2026-10-23 → 2026-09-30");
  await expect(evidence).toContainText("not a request to re-enter");
  await expect(page.getByTestId("text-total-value")).toHaveCount(0);
  rejected = false;
  await page.getByRole("button", { name: "Retry dashboard" }).click();
  await expect(page.getByTestId("text-dashboard-title")).toBeVisible();
  await expect(saved).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a Dashboard render exception is contained without removing the sidebar", async ({ page }) => {
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "test", username: "tester" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "test", revision: "0" } });
    if (path === "/api/dashboard") return route.fulfill({ json: {
      hasSnapshot: true, totalValue: 1000, portfolioBreakdown: [null],
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("display error");
  await expect(page.getByRole("button", { name: "Retry dashboard" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Family Summary", exact: true })).toBeVisible();
});
