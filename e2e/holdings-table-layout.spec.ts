import { expect, test } from "@playwright/test";

for (const width of [390, 800, 1280]) {
  test(`holdings columns scroll locally at ${width}px without widening the page`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route("**/api/date-fixture", route => route.fulfill({ json: [
      { id: "debt_fund", purchaseDate: "2026-07-27" },
    ] }));
    await page.goto("/purchase-date-test.html");
    const region = page.getByRole("region", { name: "Holdings table — scroll horizontally for more columns" });
    await expect(region).toBeVisible();
    const sizes = await region.evaluate(element => ({
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
      pageWidth: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(sizes.pageWidth).toBeLessThanOrEqual(sizes.viewport);
    expect(sizes.width).toBeLessThanOrEqual(width);
    if (width < 1100) {
      expect(sizes.scrollWidth).toBeGreaterThan(sizes.width);
      await region.evaluate(element => { element.scrollLeft = 200; });
      expect(await region.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
      expect(await page.evaluate(() => window.scrollX)).toBe(0);
    }
    await expect(region.locator("table")).toContainText("debt_fund");
  });
}
