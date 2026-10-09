import { expect, test } from "@playwright/test";

test("PMS review shows common-date working and missing opening without changing the headline", async ({ page }) => {
  const evidence = {
    date: "2026-01-01", calculationStatus: "ok", calculationCurrency: "INR",
    calculationAsOfDate: "2026-01-01", unavailableReason: null, currentValue: 110,
    xirrCashFlows: [{ date: "2025-01-01", amount: -100 }, { date: "2026-01-01", amount: 110 }],
    includedFlowCount: 1, afterValuationFlowCount: 0, missingExtractedFlows: 0,
    unreadableFlowRows: 0, invalidFlowCount: 0, missingOpeningInvestment: false,
  };
  const base = { entityId: "owner", entityName: "Owner", currency: "INR", latestValue: 110,
    holdingsCount: 1, asOfDate: "2026-01-01", irr: 10, investedValue: 100 };
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === "/api/portfolios/pms-list" ? [
      { ...base, id: "a", name: "Ready fund", xirrReview: [evidence] },
      { ...base, id: "b", name: "Missing fund", xirrReview: [{ ...evidence,
        calculationStatus: "incomplete", missingOpeningInvestment: true, xirrCashFlows: [] }] },
    ] : path === "/api/entities" ? [{ id: "owner", name: "Owner" }] : [] });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("pms");
  const panel = page.getByTestId("pms-xirr-review");
  await panel.locator("summary").first().click();
  await expect(panel.getByText("Dated opening investment is missing.")).toBeVisible();
  await expect(panel.getByText(/1 of 2 portfolios have calculable/)).toBeVisible();
  await panel.getByText("Show dated calculation inputs").click();
  await expect(panel.getByRole("cell", { name: "-100", exact: true })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Review portfolio" })).toHaveCount(2);
  await expect(page.getByTestId("text-pms-blended-xirr")).toHaveText("Unavailable");
  await expect(page.getByText("Complete cash-flow history is required for every portfolio in this view.").first()).toBeVisible();
  await page.screenshot({ path: "/tmp/pms-xirr-review-mobile.png", fullPage: true });
});