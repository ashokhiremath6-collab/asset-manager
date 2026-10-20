import { expect, test } from "@playwright/test";

test("AI Insights shows the canonical total and allocation basis and marks older analyses", async ({ page }) => {
  const basis = {
    source: "dashboard", asOf: "2026-10-20", scope: "Selected entities",
    totalValueInr: 370e7, valuationComplete: true,
    assetClasses: [{ name: "Real Estate", valueInr: 104e7, allocationPct: 104 / 370 * 100 },
      { name: "Other recorded investments", valueInr: 266e7, allocationPct: 266 / 370 * 100 }],
  };
  const legacy = { id: "old", type: "portfolio_health", title: "Earlier health check",
    createdAt: "2026-10-19", content: "Old total: 311.8 Cr", context: {} };
  let saved: any[] = [legacy];
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/ai-insights", route => route.fulfill({ json: saved }));
  await page.route("**/api/ai-insights/generate?*", route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ type: "portfolio_health" });
    saved = [{ ...legacy, id: "new", content: "Recorded allocation reviewed.", context: { valuationBasis: basis } }, legacy];
    return route.fulfill({ contentType: "text/event-stream", body:
      `data: ${JSON.stringify({ valuationBasis: basis })}\n\ndata: ${JSON.stringify({ content: "Recorded allocation reviewed." })}\n\ndata: ${JSON.stringify({ done: true, insightId: "new" })}\n\n` });
  });
  await page.goto("/ai-insights-test.html");
  await expect(page.getByText(/Earlier analysis used the previous valuation basis/)).toBeVisible();
  await page.getByTestId("card-insight-portfolio_health").click();
  const result = page.getByTestId("card-streaming-result");
  await expect(result).toContainText("Dashboard total used: ₹370.00 Cr");
  await result.locator("summary").click();
  await expect(result).toContainText("104.00");
  await expect(result).toContainText("28.11%");
  await expect(page.getByTestId("card-insight-history-new")).toContainText("Dashboard total used: ₹370.00 Cr");
  await page.screenshot({ path: "/tmp/ai-insights-valuation.png", fullPage: true });
});
