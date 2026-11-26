import { expect, test } from "@playwright/test";
import { alternativesFundStatement, reviewedAlternativeCapitalScopes } from "../server/alternatives-fund-statement";

test("approved capital history fills the statement without overlapping openings or inventing unavailable figures", async ({ page }) => {
  let writes = 0;
  const investments = reviewedAlternativeCapitalScopes.map((review, index) => {
    const returned = index === 0 ? 14228238.49 : 6072777;
    const statement = alternativesFundStatement({
      tenantId: review.tenantId,
      scope: { entityId: review.entityId, currency: "INR", portfolioIds: [review.portfolioId] },
      valuationDate: "2026-09-30", value: 3000000,
      purchase: { quantity: 10, marketPrice: 300000, gainValue: -1000000 },
      records: [{
        id: "opening", entityId: review.entityId, portfolioId: review.portfolioId,
        kind: "SETUP", entryKind: "ORIGINAL", supersedesId: null, cashFlowId: null,
        actorUserId: "test-actor", createdAt: "2026-11-26",
        data: { commitment: 20000000, capitalPaid: 20000000, capitalReturned: review.capitalReturned,
          baselineDate: review.baselineDate, units: 200000, category: "II",
          accountingPolicy: "PERSONAL", policyNotes: "Retained opening evidence" },
      }],
      flows: [
        { id: "first", date: review.baselineDate, amount: 4000000, type: "INVESTMENT" },
        { id: "later", date: "2022-07-07", amount: 16000000, type: "CONTRIBUTION" },
        { id: "repaid", date: "2026-07-07", amount: returned, type: "PRINCIPAL_REPAYMENT" },
      ].map(flow => ({ ...flow, tenantId: review.tenantId, entityId: review.entityId,
        portfolioId: review.portfolioId, currency: "INR" })),
    });
    return { id: review.portfolioId, name: index === 0 ? "Alteria test fund" : "Kotak test fund",
      entityName: "Test owner", category: "AIF", currency: "INR", purchaseDate: review.baselineDate,
      latestValue: 3000000, asOfDate: "2026-09-30", statement };
  });
  await page.route("**/api/**", route => {
    if (route.request().method() !== "GET") writes++;
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === "/api/portfolios/alternatives-list" ? investments
      : path === "/api/family-groups" ? { groups: [], members: [] } : [] });
  });
  await page.goto("/alternatives-performance-test.html");
  for (const [index, investment] of investments.entries()) {
    const row = page.getByTestId(`row-fund-statement-${investment.id}`);
    const cells = row.locator("td, th");
    await expect(cells.nth(5)).toHaveText("₹2,00,00,000.00");
    await expect(cells.nth(6)).toHaveText("₹0.00");
    await expect(cells.nth(7)).toHaveText(index === 0 ? "₹1,42,28,238.49" : "₹60,72,777.00");
    await expect(cells.nth(8)).toHaveText(index === 0 ? "₹57,71,761.51" : "₹1,39,27,223.00");
    await expect(row).toContainText("Capital: complete dated history (confirmed)");
    await expect(cells.nth(9).locator("span")).toHaveAttribute("title", /Lifetime units allotted are not recorded/);
    await expect(cells.nth(14).locator("span")).toHaveAttribute("title", /complete realized gain\/loss breakdown/);
    await expect(row).not.toContainText("₹3,60,00,000");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const region = page.getByRole("region", { name: /Fund Statement — scroll horizontally/ });
  await page.getByRole("button", { name: "Scroll right", exact: true }).click();
  await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(writes).toBe(0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Scroll left", exact: true }).click();
  await page.screenshot({ path: "test-results/alternative-reviewed-capital.png", fullPage: true });
});
