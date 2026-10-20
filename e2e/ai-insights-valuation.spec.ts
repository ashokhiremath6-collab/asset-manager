import { expect, test } from "@playwright/test";
import { buildPortfolioHealth } from "../shared/portfolio-health";
import type { InsightValuationBasis } from "../shared/ai-insight-valuation";

test("AI Insights shows the canonical total and allocation basis and marks older analyses", async ({ page }) => {
  const basis: InsightValuationBasis = {
    source: "dashboard", asOf: "2026-10-20", scope: "Selected entities",
    totalValueInr: 370e7, valuationComplete: true,
    assetClasses: [{ name: "Real Estate", valueInr: 104e7, allocationPct: 104 / 370 * 100 },
      { name: "Direct Equity", valueInr: 26e7, allocationPct: 26 / 370 * 100 },
      { name: "Mutual Funds", valueInr: 22e7, allocationPct: 22 / 370 * 100 },
      { name: "Other recorded investments", valueInr: 218e7, allocationPct: 218 / 370 * 100 }],
  };
  const healthReport = buildPortfolioHealth(basis, [
    { id: "direct", name: "Direct account · Owner A", assetClass: "Direct Equity", valueInr: 26e7, date: basis.asOf, positions: [
      { id: "stock", name: "Example stock", identity: "isin:INE001A01010", kind: "stock", valueInr: 2e7,
        date: basis.asOf, sector: "Technology", currency: "INR" },
    ] },
    { id: "fund", name: "Fund account · Owner B", assetClass: "Mutual Funds", valueInr: 22e7, date: basis.asOf, positions: [
      { id: "units", name: "Example fund", identity: null, kind: "wrapper", valueInr: 10e7,
        date: basis.asOf, sector: null, currency: null,
        constituents: [{ identity: "isin:INE001A01010", name: "Example stock", weightPct: 20, sector: "Technology", date: "2026-09-30" }] },
    ] },
  ]);
  const legacy = { id: "old", type: "portfolio_health", title: "Earlier health check",
    createdAt: "2026-10-19", content: "Old total: 311.8 Cr", context: {} };
  let saved: any[] = [legacy];
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/ai-insights", route => route.fulfill({ json: saved }));
  await page.route("**/api/ai-insights/generate?*", route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ type: "portfolio_health" });
    saved = [{ ...legacy, id: "new", content: "Recorded allocation reviewed.", context: { valuationBasis: basis, healthReport } }, legacy];
    return route.fulfill({ contentType: "text/event-stream", body:
      `data: ${JSON.stringify({ valuationBasis: basis, healthReport })}\n\ndata: ${JSON.stringify({ content: "Recorded allocation reviewed." })}\n\ndata: ${JSON.stringify({ done: true, insightId: "new" })}\n\n` });
  });
  await page.goto("/ai-insights-test.html");
  await expect(page.getByText(/Earlier analysis used the previous valuation basis/)).toBeVisible();
  await page.getByTestId("card-insight-portfolio_health").click();
  const result = page.getByTestId("card-streaming-result");
  await expect(result).toContainText("Dashboard total used: ₹370.00 Cr");
  await result.locator("summary").first().click();
  await expect(result).toContainText("104.00");
  await expect(result).toContainText("28.11%");
  await expect(result.locator('[data-testid^="health-check-"]')).toHaveCount(6);
  await expect(result).toContainText("₹4.00 Cr");
  await expect(result).toContainText("Multiple positions");
  await result.getByText("Sources (2)", { exact: true }).first().click();
  await expect(result.getByText(/Direct account · Owner A · Example stock/).first()).toBeVisible();
  await expect(result.getByText(/Fund account · Owner B · Example fund/).first()).toBeVisible();
  await expect(result).toContainText("Holdings: 2026-09-30");
  await expect(page.getByTestId("card-insight-history-new")).toContainText("Dashboard total used: ₹370.00 Cr");
  await page.getByTestId("button-expand-insight-new").click();
  await expect(page.getByTestId("card-insight-history-new").getByTestId("portfolio-health-report")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "/tmp/ai-insights-valuation.png", fullPage: true });
});
