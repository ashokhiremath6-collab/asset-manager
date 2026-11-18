import { test, expect } from "@playwright/test";

for (const width of [390, 1200]) {
  test(`restricted stock table shows units and per-unit prices at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const requests: string[] = [];
    const position = (id: string, quantity: number | null, purchaseValue: number | null, currentValue: number | null) => ({
      id, name: id, category: "Direct Stocks", section: "Direct Stocks", currency: "INR",
      quantity, purchaseValue, currentValue, purchaseDate: null, valuationDate: "2026-11-17",
      reportedXirr: null, valuationBasis: "Cached dated market close",
    });
    await page.route("**/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      requests.push(`${route.request().method()} ${path}`);
      if (path === "/api/user") return route.fulfill({ json: { id: "preview", username: "preview", investorOnly: false } });
      if (path.startsWith("/api/investor-view")) return route.fulfill({ json: {
        label: "Synthetic investor", preview: true, status: "draft", categories: ["Direct Stocks"],
        positions: [
          position("Priced stock", 550, 161084, 129739.5),
          position("Zero units", 0, 100, 200),
          position("Missing units", null, 100, 200),
          position("Missing values", 10, null, null),
          position("Zero cost", 10, 0, 200),
        ], notice: "Assigned investments only.",
      } });
      return route.fulfill({ status: 403, json: { message: "Forbidden" } });
    });
    await page.goto("/investor/00000000-0000-4000-8000-000000000001");
    await page.getByRole("navigation").getByRole("button", { name: "Direct Stocks", exact: true }).filter({ visible: true }).click();
    await expect(page.getByRole("columnheader", { name: "Quantity / Units", exact: true })).toBeAttached();
    await expect(page.getByRole("columnheader", { name: "Avg Cost", exact: true })).toBeAttached();
    await expect(page.getByRole("columnheader", { name: "Market Price", exact: true })).toBeAttached();
    const priced = page.getByRole("row").filter({ hasText: "Priced stock" });
    await expect(priced).toContainText("550");
    await expect(priced).toContainText("292.88");
    await expect(priced).toContainText("235.89");
    for (const name of ["Zero units", "Missing units", "Missing values"]) {
      const cells = page.getByRole("row").filter({ hasText: name }).getByRole("cell");
      await expect(cells.nth(5)).toHaveText("—");
      await expect(cells.nth(6)).toContainText("—");
    }
    await expect(page.getByRole("row").filter({ hasText: "Zero cost" }).getByRole("cell").nth(5)).toHaveText("0");
    await priced.click();
    const detail = page.getByRole("dialog");
    await expect(detail).toContainText("235.89");
    await expect(detail).toContainText("Cached dated market close");
    await expect(detail.getByRole("button", { name: /edit|delete|reconstruct|record/i })).toHaveCount(0);
    expect(requests.every(request => request.startsWith("GET "))).toBe(true);
    expect(requests.some(request => /trade-transactions|holding-corrections|cash-flows|asset-performance/.test(request))).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
