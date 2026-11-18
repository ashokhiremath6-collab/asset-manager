import { test, expect, type Page } from "@playwright/test";

// UI fixtures only; the real HTTP/Passport/database tests live separately in
// server/investor-isolation.integration.test.ts. These mocks are not isolation evidence.
async function portal(page: Page, options: { preview?: boolean; leakedDashboard?: boolean } = {}) {
  let ownReads = 0;
  const writes: string[] = [];
  const view = {
    label: "Synthetic investor", preview: options.preview || false, status: "active",
    categories: ["Private Investments"],
    positions: [{ id: "own", name: "Synthetic holding", category: "Private Investments", section: "Other",
      currency: "INR", quantity: 1, purchaseValue: 100, currentValue: 200, purchaseDate: "2026-01-01",
      valuationDate: "2026-11-01", reportedXirr: null, valuationBasis: "Recorded value" }],
    notice: "Synthetic UI fixture",
  };
  await page.route("**/api/**", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== "GET") writes.push(request.method());
    if (url.pathname === "/api/user") return route.fulfill({ json: { id: "test", username: "test", investorOnly: !options.preview } });
    if (url.pathname.startsWith("/api/investor-view")) {
      if (url.pathname === "/api/investor-view" && !url.search) {
        ownReads++;
        // First recipient default read is in the runner; page reads /:id.
        if (ownReads === 2) return route.fulfill({ status: 401, json: { message: "Sign in" } });
      }
      return route.fulfill({ json: view, headers: { "Cache-Control": "private, no-store" } });
    }
    if (url.pathname === "/api/dashboard" && options.leakedDashboard) return route.fulfill({ json: { doNotDisplay: "OTHER_OWNER_SECRET" } });
    return route.fulfill({ status: 403, json: { message: "Restricted" } });
  });
  await page.goto("/investor/00000000-0000-4000-8000-000000000001");
  return writes;
}

for (const width of [390, 1200]) {
  test(`recipient can run read-only checks and see untested steps at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const writes = await portal(page);
    await page.getByRole("button", { name: "Run access checks", exact: true }).click();
    await expect(page.getByRole("status", { name: "Access check results" })).toContainText("0 failed");
    await expect(page.getByTestId("access-check-result-manual-review")).toContainText("Not tested");
    await expect(page.getByTestId("access-check-result-scope-override")).toContainText("Passed");
    await expect(page.getByTestId("access-check-result-signed-out")).toContainText("Passed");
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
test("a successful forbidden request displays Failed without rendering leaked data", async ({ page }) => {
  await portal(page, { leakedDashboard: true });
  await page.getByRole("button", { name: "Run access checks", exact: true }).click();
  await expect(page.getByTestId("access-check-result-dashboard")).toContainText("Failed");
  await expect(page.getByRole("status", { name: "Access check results" })).toContainText("1 failed");
  await expect(page.getByText("OTHER_OWNER_SECRET")).toHaveCount(0);
});
test("administrator preview cannot run a recipient isolation check", async ({ page }) => {
  await portal(page, { preview: true });
  await expect(page.getByTestId("investor-preview-banner")).toBeVisible();
  await expect(page.getByRole("button", { name: "Run access checks", exact: true })).toHaveCount(0);
});
