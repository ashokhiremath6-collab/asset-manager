import { test, expect } from "@playwright/test";

// Presentation fixtures, not a substitute for the real investor isolation suite.
for (const width of [390, 1200]) {
  test(`restricted dashboard totals only the supplied owner view at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const requests: string[] = [];
    const position = (id: string, category: string, currency: string, purchaseValue: number | null, currentValue: number | null) => ({
      id, name: `Assigned ${id}`, category, section: category, currency, purchaseValue, currentValue,
      quantity: null, purchaseDate: null, valuationDate: null, reportedXirr: null, valuationBasis: "Recorded value",
    });
    await page.route("**/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      requests.push(`${route.request().method()} ${path}`);
      if (path === "/api/user") return route.fulfill({ json: { id: "owner-preview", username: "owner-preview", investorOnly: false } });
      if (path.startsWith("/api/investor-view")) return route.fulfill({ json: {
        label: "Synthetic investor", preview: true, status: "draft",
        categories: ["Direct Stocks", "Real Estate"],
        positions: [
          position("stock", "Direct Stocks", "INR", 100, 200),
          position("property", "Real Estate", "INR", 300, 400),
          position("unknown", "Real Estate", "INR", 50, null),
          position("foreign", "Direct Stocks", "USD", 10, 20),
        ],
        notice: "Assigned investments only.",
      } });
      return route.fulfill({ status: 403, json: { message: "Forbidden" } });
    });
    await page.goto("/investor/00000000-0000-4000-8000-000000000001");
    await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Dashboard", exact: true })).toHaveAttribute("aria-current", "page");
    const summaries = page.getByTestId("investor-dashboard").locator("article");
    await expect(summaries).toHaveCount(2);
    await expect(summaries.nth(0)).toContainText("₹600");
    await expect(summaries.nth(0)).toContainText("₹200");
    await expect(summaries.nth(0)).toContainText("3 holdings");
    await expect(summaries.nth(1)).toContainText("USD");
    await expect(summaries.nth(1)).toContainText("20");
    await expect(page.locator("main")).toContainText(/partial/i);
    await page.getByRole("navigation").getByRole("button", { name: "Real Estate", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Real Estate", exact: true, level: 2 })).toBeVisible();
    await expect(page.getByText("Assigned property", { exact: true })).toBeVisible();
    await expect(page.getByText("Assigned stock", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Dashboard", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "View Direct Stocks investments" }).click();
    await expect(page.getByRole("heading", { name: "Direct Stocks", exact: true, level: 2 })).toBeVisible();
    expect(requests.every(request => request.startsWith("GET "))).toBe(true);
    expect(requests.some(request => request.includes("/api/dashboard"))).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
