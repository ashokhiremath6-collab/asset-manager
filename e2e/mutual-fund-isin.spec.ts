import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

async function setup(page: Page) {
  const state = { isin: null as string | null, version: 0, writes: [] as any[], reject: false };
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner-a", name: "Fixture Owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/mf-reconciliations", route => route.fulfill(json({ runs: [], openExceptions: [], entityCoverage: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([
    { id: "portfolio-a", name: "ETF holdings", type: "MUTUAL_FUND", entityId: "owner-a" },
  ])));
  await page.route("**/api/portfolios/mf-consolidated", route => route.fulfill(json({
    holdings: [{
      id: "fund-a", companyName: "Liquid BeES (fixture)", isin: state.isin,
      portfolioId: "portfolio-a", portfolioName: "ETF holdings", entityId: "owner-a", entityName: "Fixture Owner",
      quantity: 100, avgCost: 1000, marketPrice: 1000, purchaseValue: 100000, currentValue: 100000,
      gainValue: 0, gainPct: 0, currency: "INR", accountId: "TEST-FOLIO",
    }],
    totalValue: 100000, totalSchemes: 1, entityBreakdown: {}, portfolioCount: 1,
  })));
  await page.route("**/api/holding-corrections/equity_holding/fund-a", async route => {
    if (route.request().method() === "GET") return route.fulfill(json({ version: state.version, sourceKind: "IMPORTED" }));
    state.writes.push(route.request().postDataJSON());
    if (state.reject) return route.fulfill(json({ message: "Holding changed; reload before correcting." }, 409));
    state.isin = route.request().postDataJSON().changes.isin;
    state.version++;
    return route.fulfill(json({ version: state.version }));
  });
  await page.goto("/mutual-funds-cas-import-test.html");
  await expect(page.getByTestId("row-mf-holding-fund-a")).toBeVisible();
  await expect(page.getByTestId("text-mf-folio-fund-a")).toHaveText("Folio: TEST-FOLIO");
  return state;
}

async function openIsin(page: Page) {
  await page.getByTestId("row-mf-holding-fund-a").getByRole("button", { name: /actions/i }).click();
  await page.getByTestId("menuitem-mf-isin-fund-a").click();
  await expect(page.getByRole("button", { name: "Save ISIN", exact: true })).toBeEnabled();
}

test("MF and ETF ISIN entry validates, saves only identity, persists, edits and cancels", async ({ page }, testInfo) => {
  const state = await setup(page);
  await openIsin(page);
  await expect(page.getByRole("heading", { name: /Add ISIN for/ })).toBeVisible();
  await expect(page.getByTestId("input-edit-quantity")).toHaveCount(0);
  await page.getByLabel("ISIN", { exact: true }).fill("INVALID");
  await page.getByRole("button", { name: "Save ISIN", exact: true }).click();
  await expect(page.getByText("Enter a valid ISIN", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
  // Synthetic test identity, not a claimed Liquid BeES identifier.
  await page.getByLabel("ISIN", { exact: true }).fill("inf000a01023");
  await expect(page.getByLabel("ISIN", { exact: true })).toHaveValue("INF000A01023");
  await page.getByTestId("input-correction-reason").fill("ISIN confirmed from statement");
  await page.screenshot({ path: testInfo.outputPath("isin-entry.png") });
  await page.getByRole("button", { name: "Save ISIN", exact: true }).click();
  await expect(page.getByText("ISIN: INF000A01023", { exact: true })).toBeVisible();
  expect(state.writes).toEqual([{ expectedVersion: 0, reason: "ISIN confirmed from statement", changes: { isin: "INF000A01023" } }]);
  await page.reload();
  await expect(page.getByText("ISIN: INF000A01023", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await openIsin(page);
  await expect(page.getByRole("heading", { name: /Edit ISIN for/ })).toBeVisible();
  await expect(page.getByLabel("ISIN", { exact: true })).toHaveValue("INF000A01023");
  await page.getByLabel("ISIN", { exact: true }).fill("INF000A01024");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(state.writes).toHaveLength(1);
  await openIsin(page);
  await page.getByLabel("ISIN", { exact: true }).fill("INF000A01024");
  await page.getByTestId("input-correction-reason").fill("Correct plan from statement");
  await page.getByRole("button", { name: "Save ISIN", exact: true }).click();
  await expect(page.getByText("ISIN: INF000A01024", { exact: true })).toBeVisible();
  expect(state.writes[1]).toEqual({ expectedVersion: 1, reason: "Correct plan from statement", changes: { isin: "INF000A01024" } });
});

test("ISIN save failures keep the input open and preserve the saved identifier", async ({ page }) => {
  const state = await setup(page);
  state.reject = true;
  await openIsin(page);
  await page.getByLabel("ISIN", { exact: true }).fill("INF000A01023");
  await page.getByTestId("input-correction-reason").fill("From statement");
  await page.getByRole("button", { name: "Save ISIN", exact: true }).click();
  await expect(page.getByText("Could not save changes", { exact: true })).toBeVisible();
  await expect(page.getByLabel("ISIN", { exact: true })).toHaveValue("INF000A01023");
  expect(state.isin).toBeNull();
});