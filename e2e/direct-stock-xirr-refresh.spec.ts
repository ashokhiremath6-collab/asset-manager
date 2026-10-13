import { expect, test, type Page } from "@playwright/test";

test("demerged shares display the allotment date separately without editing their original investment date", async ({ page }) => {
  const state = await setup(page);
  await page.route("**/api/portfolios", route => route.fulfill({ json: [
    { id: "direct", type: "DIRECT_EQUITY", name: "Direct Equity" },
  ] }));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill({ json: [
    { id: "snapshot", asOfDate: "2026-09-15", totalValue: 2000, sourceName: "Test statement",
      entityNames: ["Fixture Owner"] },
  ] }));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill({ json: [
    { id: "parent", snapshotId: "snapshot", companyName: "Original Company", entityId: "astec",
      entityName: "Fixture Owner", quantity: 3, currentValue: 1000, purchaseValue: 700,
      purchaseDate: "2024-06-13", currency: "INR" },
    { id: "child", snapshotId: "snapshot", companyName: "Receiving Company", entityId: "astec",
      entityName: "Fixture Owner", quantity: 1, currentValue: 1000, purchaseValue: 300,
      purchaseDate: "2024-06-13", demergerAllotmentDate: "2026-07-28", currency: "INR" },
  ] }));
  await page.reload();
  const allotment = page.getByTestId("text-de-demerger-allotment-date-child");
  await expect(allotment).toHaveText("28-07-26");
  await expect(allotment.locator("..")).toContainText("Demerger allotment");
  await expect(allotment.locator("..")).toContainText("Original investment: 13-06-24");
  await expect(page.getByTestId("button-de-purchase-date-child")).toHaveCount(0);
  await expect(page.getByTestId("text-de-demerger-allotment-date-parent")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Purchase / allotment date" })).toBeVisible();
  expect(state.writes).toBe(0);
});

test("partial portfolio XIRR is labelled with coverage counts and never writes financial records", async ({ page }) => {
  const state = await setup(page);
  await page.route("**/api/portfolios", route => route.fulfill({ json: [
    { id: "direct", type: "DIRECT_EQUITY", name: "Direct Equity" },
  ] }));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill({ json: [
    { id: "snapshot", asOfDate: "2026-01-01", totalValue: 1129.3, sourceName: "Test statement",
      entityNames: ["Fixture Owner"] },
  ] }));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill({ json: [
    { id: "current", snapshotId: "snapshot", companyName: "Current stock", entityId: "astec",
      entityName: "Fixture Owner", quantity: 1, currentValue: 1129.3, purchaseValue: 1000, currency: "INR" },
  ] }));
  const flow = (date: string, amount: number, id: string) => ({ date, amount, sourceTransactionIds: [id] });
  const currentFlows = [flow("2025-01-01", -1000, "buy"), flow("2026-01-01", 1129.3, "mark")];
  const current = {
    entityId: "astec", entityName: "Fixture Owner", name: "Current stock", securityKey: "holding:current",
    currency: "INR", xirrPct: 12.93, currentHoldingsXirrPct: 12.93, terminalValue: 1129.3,
    flows: currentFlows, currentCycleFlows: currentFlows,
    quantityReconciliation: { ledgerQuantity: 1, currentQuantity: 1, status: "MATCHED" },
    reconciliation: { warnings: [] },
  };
  await page.route("**/api/trade-transactions/direct-equity-complete-history?*", route => route.fulfill({ json: {
    currencies: [{
      currency: "INR",
      consolidated: { xirrPct: 17.5,
        xirrCoverage: { includedPositionCount: 2, excludedPositionCount: 1, totalPositionCount: 3 } },
      securities: [
        current,
        { ...current, name: "Closed stock", securityKey: "closed", terminalValue: 0, xirrPct: 19.0233333333,
          currentHoldingsXirrPct: null, currentCycleFlows: [],
          flows: [flow("2025-01-01", -3000, "closed-buy"), flow("2026-01-01", 3570.7, "closed-sale")],
          quantityReconciliation: { ledgerQuantity: 0, currentQuantity: 0, status: "MATCHED" } },
        { ...current, name: "Unmatched history", securityKey: "unmatched", terminalValue: 0, xirrPct: null,
          currentHoldingsXirrPct: null, flows: [], currentCycleFlows: [],
          quantityReconciliation: { ledgerQuantity: 1, currentQuantity: 0, status: "MISMATCH" } },
      ],
    }],
  } }));
  await page.reload();
  const card = page.getByTestId("card-direct-stocks-portfolio-xirr");
  await expect(card).toContainText("Covered-history XIRR");
  await expect(card).toContainText("17.50%");
  await expect(card).toContainText("2 included · 1 excluded");
  await expect(card).toContainText("not a complete lifetime return");
  await expect(page.getByTestId("direct-stock-history-issues")).toHaveCount(0);
  const total = page.getByTestId("row-de-group-all-holdings");
  await expect(total).toContainText("17.50%");
  await expect(total).toContainText("12.93%");
  await expect(total).toContainText("Partial · 2/3");
  expect(state.writes).toBe(0);
});

async function setup(page: Page) {
  await page.addInitScript(() => localStorage.setItem("masterEntityFilter", "entity:astec"));
  const state = { fixed: false, fail: false, reads: 0, writes: 0 };
  const security = (name: string, index: number) => ({
    entityId: "astec", entityName: "Fixture Owner", name, securityKey: `closed:${index}`,
    currency: "INR", xirrPct: null as number | null, terminalValue: 0, flows: [],
    quantityReconciliation: { ledgerQuantity: 0, currentQuantity: 0, status: "MATCHED" },
    reconciliation: { warnings: ["The historical source could not be associated uniquely with a current position."] },
  });
  await page.route("**/api/**", route => {
    if (route.request().method() !== "GET") state.writes++;
    return route.fulfill({ json: [] });
  });
  await page.route("**/api/entities", route => route.fulfill({ json: [{ id: "astec", name: "Fixture Owner" }] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/trade-transactions/direct-equity-complete-history?*", route => {
    if (new URL(route.request().url()).searchParams.get("entityIds") !== "astec") {
      return route.fulfill({ json: { currencies: [] } });
    }
    state.reads++;
    if (state.fail) return route.fulfill({ status: 503, json: { message: "Temporary report failure" } });
    const securities = state.fixed
      ? [security("Closed construction position", 0), security("Closed bank position", 1)]
          .map(row => ({ ...row, xirrPct: 10, reconciliation: { warnings: [] } }))
      : ["Closed construction position", "Reviewed broker evidence", "Closed bank position"].map(security);
    return route.fulfill({ json: {
      currencies: [{ currency: "INR", consolidated: { xirrPct: state.fixed ? 10 : null }, securities }],
    } });
  });
  await page.goto("/direct-stocks-scope-test.html");
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toContainText("Unavailable");
  await expect(page.getByTestId("direct-stock-history-issues")).toHaveCount(0);
  await expect(page.getByText(/need calculation review|XIRR calculation issues/)).toHaveCount(0);
  return state;
}

test("reconciliation warnings stay hidden without writes, and XIRR refresh remains retryable", async ({ page }) => {
  const state = await setup(page);
  const refresh = page.getByTestId("button-refresh-direct-stock-xirr");
  state.fail = true;
  await refresh.click();
  await expect(page.getByRole("alert")).toContainText("Could not refresh XIRR");
  await expect(page.getByTestId("direct-stock-history-issues")).toHaveCount(0);
  await expect(refresh).toBeEnabled();
  state.fail = false;
  state.fixed = true;
  await refresh.click();
  await expect(page.getByTestId("direct-stock-history-issues")).toHaveCount(0);
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toContainText("10.00%");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(state.reads).toBe(3);
  expect(state.writes).toBe(0);
});

test("returning to a stale Direct Stocks view fetches the corrected report automatically", async ({ page }) => {
  await page.clock.install();
  const state = await setup(page);
  state.fixed = true;
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    window.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(61_000);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    window.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByTestId("direct-stock-history-issues")).toHaveCount(0);
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toContainText("10.00%");
  expect(state.reads).toBe(2);
  expect(state.writes).toBe(0);
});