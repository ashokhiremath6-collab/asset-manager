import { expect, test, type Page } from "@playwright/test";
import { calculateMfPortfolioXirr, type MfPortfolioPosition } from "../shared/mf-portfolio-xirr";

const now = new Date("2026-10-08T12:00:00Z");
const valid: MfPortfolioPosition = {
  id: "valid", companyName: "Verified Equity Fund", entityId: "a", entityName: "Owner A",
  portfolioId: "p", currency: "INR", valuationDate: "2026-10-07", ledgerIds: ["purchase"], reason: null,
  flows: [{ date: "2025-10-07", amount: -1000 }, { date: "2026-10-07", amount: 1200 }],
};
const orphan: MfPortfolioPosition = {
  ...valid, id: "orphan", companyName: "Unlinked Equity Fund", closed: true, flows: null,
  ledgerIds: [], reason: "The original holding record is unavailable; its transaction cannot be linked.",
};
const closed: MfPortfolioPosition = {
  ...valid, id: "closed", companyName: "Exited Equity Fund", entityId: "b", entityName: "Owner B",
  closed: true, ledgerIds: ["exit-purchase", "exit-sale"],
};

async function openFunds(page: Page, positions: MfPortfolioPosition[]) {
  await page.clock.setFixedTime(now);
  const writes: string[] = [];
  await page.route("**/api/**", route => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ json: [] });
  });
  await page.route("**/api/entities", route => route.fulfill({ json: [
    { id: "a", name: "Owner A" }, { id: "b", name: "Owner B" },
  ] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios", route => route.fulfill({ json: [
    { id: "p", name: "Funds", type: "MUTUAL_FUND", currency: "INR" },
  ] }));
  await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: { runs: [], openExceptions: [], entityCoverage: [] } }));
  await page.route("**/api/portfolios/mf-consolidated", route => route.fulfill({ json: {
    holdings: positions.filter(p => !p.closed).map(p => ({
      ...p, quantity: 10, purchaseValue: 1000, currentValue: 1200, irr: null,
      asOfDate: p.valuationDate, performance: { calculatedXirr: null, unavailableReason: p.reason },
    })),
    performancePositions: positions, totalValue: 1200, entityBreakdown: {}, portfolioCount: 1,
  } }));
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("funds");
  return writes;
}

test("unlinked history is flagged without hiding eligible portfolio or owner XIRR; scope and values stay intact", async ({ page }) => {
  const writes = await openFunds(page, [valid, orphan, closed]);
  const expected = calculateMfPortfolioXirr([valid, closed], now).value!.toFixed(2);
  await expect(page.getByTestId("text-mf-portfolio-xirr")).toHaveText(`${expected}%`);
  await expect(page.getByTestId("text-mf-current-holdings-xirr")).toHaveText(`${calculateMfPortfolioXirr([valid], now).value!.toFixed(2)}%`);
  await expect(page.getByTestId("text-mf-xirr-coverage")).toContainText("1 of 3 positions excluded");
  await expect(page.getByTestId("row-mf-group-Owner A")).toContainText("Partial · 1/2");
  await expect(page.getByTestId("row-mf-group-Owner A")).toContainText(`${calculateMfPortfolioXirr([valid], now).value!.toFixed(2)}%`);
  const details = page.getByTestId("mf-position-xirr-details");
  await expect(details).not.toHaveAttribute("open", "");
  await details.locator("summary").click();
  await expect(page.getByTestId("row-mf-position-xirr-orphan")).toContainText("Excluded");
  await expect(page.getByTestId("row-mf-position-xirr-orphan")).toContainText("original holding record is unavailable");
  await expect(page.getByTestId("row-mf-position-xirr-valid")).toContainText("Included");
  await expect(page.getByTestId("row-mf-position-xirr-closed")).toContainText("Exited");
  await expect(details).toContainText("Excluded positions remain in holdings and value totals");
  await page.getByTestId("select-mf-scope").click();
  await page.getByRole("option", { name: "Owner B", exact: true }).click();
  await expect(page.getByTestId("text-mf-xirr-coverage")).toContainText("1 of 1 positions eligible");
  await expect(page.getByTestId("row-mf-position-xirr-orphan")).toHaveCount(0);
  assertNoWrites(writes);
});

function assertNoWrites(writes: string[]) {
  expect(writes).toEqual([]);
}

test("no eligible positions means unavailable, with exact reasons rather than a made-up zero", async ({ page }) => {
  const writes = await openFunds(page, [orphan]);
  await expect(page.getByTestId("text-mf-portfolio-xirr")).toHaveText("Unavailable");
  await expect(page.getByTestId("text-mf-xirr-coverage")).toContainText("1 of 1 positions excluded");
  await page.getByTestId("mf-position-xirr-details").locator("summary").click();
  await expect(page.getByTestId("row-mf-position-xirr-orphan")).toContainText("Unavailable");
  await expect(page.getByTestId("row-mf-position-xirr-orphan")).toContainText("Excluded");
  assertNoWrites(writes);
});
