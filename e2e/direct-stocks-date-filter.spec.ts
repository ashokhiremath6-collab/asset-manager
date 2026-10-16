import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
const displayHolding = (
  id: string,
  companyName: string,
  entityId: string,
  entityName: string,
  sector: string,
  purchaseDate: string | null = null,
) => ({
  id,
  companyName,
  entityId,
  entityName,
  sector,
  isin: `TEST${id.toUpperCase()}`,
  ticker: id.toUpperCase(),
  portfolioId: "direct",
  portfolioName: "Direct Equity",
  accountId: `account-${id}`,
  purchaseDate,
});
const todayInIndia = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
const tomorrowInIndia = () =>
  new Date(Date.parse(`${todayInIndia()}T12:00:00.000Z`) + 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);

async function prepareDirectStocksPage(
  page: Page,
  options: { holdFirstDatedResponse?: boolean; failFirstDatedResponse?: boolean; emptyDatedResponse?: boolean } = {},
) {
  await page.addInitScript(() => localStorage.setItem("masterEntityFilter", "entity:astec"));
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([
    { id: "astec", name: "Juniper Test Owner" },
    { id: "other", name: "Cedar Test Owner" },
  ])));
  await page.route("**/api/family-groups", route => route.fulfill(json({
    groups: [{ id: "family", name: "Test Owners", displayOrder: 0, isConsolidated: false }],
    members: [
      { groupId: "family", entityName: "Juniper Test Owner" },
      { groupId: "family", entityName: "Cedar Test Owner" },
    ],
  })));
  await page.route("**/api/portfolios", route => route.fulfill(json([
    { id: "direct", type: "DIRECT_EQUITY", name: "Direct Equity" },
  ])));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{
    id: "snapshot",
    asOfDate: "2026-08-20",
    totalValue: 1700,
    sourceName: "Synthetic direct-stock fixture",
    entityNames: ["Juniper Test Owner", "Cedar Test Owner"],
  }])));
  await page.route("**/api/direct-stocks/snapshot-index", route => route.fulfill(json([{
    snapshotId: "snapshot", snapshotDate: "2026-08-20",
    portfolioId: "direct", portfolioName: "Direct Equity",
    holdings: [
      { id: "current-astec", companyName: "Current Juniper Stock", entityId: "astec",
        entityName: "Juniper Test Owner", quantity: 10, currency: "INR" },
      { id: "current-other", companyName: "Current Cedar Stock", entityId: "other",
        entityName: "Cedar Test Owner", quantity: 5, currency: "EUR" },
    ],
  }])));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json([
    {
      id: "current-astec", snapshotId: "snapshot", companyName: "Current Juniper Stock",
      entityId: "astec", entityName: "Juniper Test Owner", quantity: 10,
      currentValue: 1000, purchaseValue: 900, currency: "INR",
    },
    {
      id: "current-other", snapshotId: "snapshot", companyName: "Current Cedar Stock",
      entityId: "other", entityName: "Cedar Test Owner", quantity: 5,
      currentValue: 700, purchaseValue: 650, currency: "EUR",
    },
  ])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history?*", route => {
    const otherOwner = new URL(route.request().url()).searchParams.get("entityIds") === "other";
    const ownerId = otherOwner ? "other" : "astec";
    const ownerName = otherOwner ? "Cedar Test Owner" : "Juniper Test Owner";
    const stockName = otherOwner ? "Current Cedar Stock" : "Current Juniper Stock";
    const currency = otherOwner ? "EUR" : "INR";
    const value = otherOwner ? 700 : 1000;
    return route.fulfill(json({
      currencies: [{
        currency,
        consolidated: { xirrPct: 10 },
        securities: [{
          entityId: ownerId,
          entityName: ownerName,
          name: stockName,
          securityKey: `holding:${otherOwner ? "current-other" : "current-astec"}`,
          xirrPct: 12,
          currentHoldingsXirrPct: 8,
          terminalValue: value,
          currentCycleStartDate: "2026-01-01",
          quantityReconciliation: { ledgerQuantity: otherOwner ? 5 : 10, currentQuantity: otherOwner ? 5 : 10, status: "MATCHED" },
          flows: [],
          currentCycleFlows: [],
          reconciliation: { warnings: [] },
        }],
      }],
    }));
  });

  const datedRequests: string[] = [];
  const writes: string[] = [];
  const requests: string[] = [];
  let datedRouteCount = 0;
  let releaseHeldResponse: (() => void) | null = null;
  let signalHeldRequestStarted = () => {};
  let signalHeldResponseFinished = () => {};
  const heldRequestStarted = new Promise<void>(resolve => { signalHeldRequestStarted = resolve; });
  const heldResponseFinished = new Promise<void>(resolve => { signalHeldResponseFinished = resolve; });
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/direct-stocks/dated-history") datedRequests.push(url.toString());
    if (url.pathname.startsWith("/api/")) requests.push(`${request.method()} ${url.pathname}`);
    if (url.pathname.startsWith("/api/") && !["GET", "OPTIONS"].includes(request.method())) {
      writes.push(`${request.method()} ${url.pathname}`);
    }
  });
  await page.route("**/api/direct-stocks/dated-history?*", async route => {
    const requestNumber = ++datedRouteCount;
    const url = new URL(route.request().url());
    const date = url.searchParams.get("to") || "";
    if (options.holdFirstDatedResponse && requestNumber === 1) {
      signalHeldRequestStarted();
      await new Promise<void>(resolve => { releaseHeldResponse = resolve; });
    }
    if (options.failFirstDatedResponse && requestNumber === 1) {
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Synthetic dated-history failure." }),
      });
    }
    const otherOwner = url.searchParams.get("entityIds") === "other";
    let investments: any[] = otherOwner
      ? [{
        key: `cedar-${date}`,
        name: "Cedar Historical Position",
        entityName: "Cedar Test Owner",
        displayHolding: displayHolding(
          "cedar-historical", "Cedar Historical Position", "other", "Cedar Test Owner", "Consumer",
        ),
        currency: "INR",
        openingQuantity: null,
        closingQuantity: 3,
        quantityStatus: "verified",
        startValue: null,
        endValue: 230.75,
        startValuationDate: null,
        endValuationDate: date,
        valuationEstimated: false,
        reasons: [],
        events: [],
      }]
      : date === "2026-04-01"
        ? [
          {
            key: "april-inr", name: "April Verified Stock", entityName: "Juniper Test Owner",
            displayHolding: displayHolding(
              "april-inr", "April Verified Stock", "astec", "Juniper Test Owner", "Technology",
            ),
            currency: "INR", openingQuantity: null, closingQuantity: 4, quantityStatus: "verified",
            startValue: null, endValue: 420.5, startValuationDate: null, endValuationDate: "2026-03-31",
            valuationEstimated: false, reasons: [], events: [],
          },
          {
            key: "april-eur", name: "April Euro Stock", entityName: "Juniper Test Owner",
            displayHolding: displayHolding(
              "april-eur", "April Euro Stock", "astec", "Juniper Test Owner", "Healthcare",
            ),
            currency: "EUR", openingQuantity: null, closingQuantity: 2, quantityStatus: "verified",
            startValue: null, endValue: 50.25, startValuationDate: null, endValuationDate: "2026-03-30",
            valuationEstimated: false, reasons: [], events: [],
          },
          {
            key: "april-price-gap", name: "April Missing Price Stock", entityName: "Juniper Test Owner",
            displayHolding: displayHolding(
              "april-price-gap", "April Missing Price Stock", "astec", "Juniper Test Owner", "Energy",
            ),
            currency: "INR", openingQuantity: null, closingQuantity: 2, quantityStatus: "verified",
            status: "unavailable", startValue: null, endValue: null, startValuationDate: null,
            endValuationDate: null, valuationEstimated: false,
            reasons: ["Historical closing price unavailable for the selected date."], events: [],
          },
          {
            key: "april-quantity-gap", name: "April Quantity Gap", entityName: "Juniper Test Owner",
            displayHolding: displayHolding(
              "april-quantity-gap", "April Quantity Gap", "astec", "Juniper Test Owner", "Utilities",
            ),
            currency: "INR", openingQuantity: null, closingQuantity: null, quantityStatus: "unresolved",
            status: "unavailable", startValue: null, endValue: null, startValuationDate: null,
            endValuationDate: null, valuationEstimated: false,
            reasons: ["Quantity history could not be reconciled."], events: [],
          },
          {
            key: "april-zero", name: "April Genuine Zero Holding", entityName: "Juniper Test Owner",
            displayHolding: displayHolding(
              "april-zero", "April Genuine Zero Holding", "astec", "Juniper Test Owner", "Technology",
            ),
            currency: "INR", openingQuantity: null, closingQuantity: 0, quantityStatus: "verified",
            startValue: null, endValue: 0, startValuationDate: null, endValuationDate: date,
            valuationEstimated: false, reasons: [], events: [],
          },
        ]
        : [{
          key: `may-${date}`,
          name: "May Verified Stock",
          entityName: "Juniper Test Owner",
          displayHolding: displayHolding(
            `may-${date}`, "May Verified Stock", "astec", "Juniper Test Owner", "Technology",
          ),
          currency: "INR",
          openingQuantity: null,
          closingQuantity: 6,
          quantityStatus: "verified",
          startValue: null,
          endValue: 612.75,
          startValuationDate: null,
          endValuationDate: date,
          valuationEstimated: false,
          reasons: [],
          events: [],
        }];
    if (!otherOwner && date === "2026-08-06") investments = [
      {
        key: "august-verified", name: "August Verified Stock", entityId: "astec", entityName: "Juniper Test Owner",
        displayHolding: displayHolding("august-verified", "August Verified Stock", "astec", "Juniper Test Owner", "Technology"),
        currency: "INR", closingQuantity: 15, quantityStatus: "verified", endValue: 300,
        endValuationDate: date, valuationEstimated: false, reasons: [], events: [],
        performance: {
          purchaseValue: 150, avgCost: 10, realizedGain: 75, unrealizedGain: 150, totalGain: 233,
          gainPct: 100, xirrPct: 20.5, currentHoldingsXirrPct: 55.25, currentHoldingsXirrReason: null,
          purchaseDate: "2024-01-01", costReasons: [], returnReasons: [],
          xirrFlows: [{ date: "2024-01-01", amount: -100 }, { date, amount: 300 }],
          currentCycleFlows: [{ date: "2026-01-01", amount: -200 }, { date, amount: 300 }],
        },
      },
      {
        key: "august-incomplete", name: "August Incomplete Cost Stock", entityId: "astec", entityName: "Juniper Test Owner",
        displayHolding: displayHolding("august-incomplete", "August Incomplete Cost Stock", "astec", "Juniper Test Owner", "Technology"),
        currency: "INR", closingQuantity: 7, quantityStatus: "verified", endValue: 140,
        endValuationDate: date, valuationEstimated: false, reasons: [], events: [],
        performance: {
          purchaseValue: null, avgCost: null, realizedGain: null, unrealizedGain: null, totalGain: null,
          gainPct: null, xirrPct: null, currentHoldingsXirrPct: null, purchaseDate: null,
          costReasons: ["Actual dated trades do not reconcile; missing inception purchases."],
          returnReasons: ["Missing inception purchases."], currentHoldingsXirrReason: "Missing inception purchases.",
          xirrFlows: null, currentCycleFlows: [],
        },
      },
    ];
    const totals = otherOwner
      ? [{ currency: "INR", startValue: 0, endValue: 230.75, complete: true, investmentCount: 1, estimatedCount: 0, excludedCount: 0 }]
      : date === "2026-04-01"
        ? [
          { currency: "INR", startValue: 0, endValue: 420.5, complete: false, investmentCount: 1, estimatedCount: 0, excludedCount: 2 },
          { currency: "EUR", startValue: 0, endValue: 50.25, complete: true, investmentCount: 1, estimatedCount: 0, excludedCount: 0 },
        ]
        : [{ currency: "INR", startValue: 0, endValue: 612.75, complete: true, investmentCount: 1, estimatedCount: 0, excludedCount: 0 }];
    await route.fulfill(json({
      from: url.searchParams.get("from"),
      to: date,
      quantityBasis: "current-position-backtrack",
      complete: true,
      totals: options.emptyDatedResponse ? [] : totals,
      investments: options.emptyDatedResponse ? [] : investments,
      warnings: [],
    }));
    if (options.holdFirstDatedResponse && requestNumber === 1) signalHeldResponseFinished();
  });

  await page.goto("/direct-stocks-scope-test.html");
  return {
    datedRequests,
    writes,
    requests,
    heldRequestStarted,
    heldResponseFinished,
    releaseHeldResponse: () => releaseHeldResponse?.(),
  };
}

function latestDatedRequest(requests: string[]) {
  return new URL(requests[requests.length - 1]);
}

test("Direct Stocks applies period dates only when Calculate is clicked and labels the displayed period", async ({ page }) => {
  const { datedRequests, writes } = await prepareDirectStocksPage(page);
  await expect(page.getByText("Current Juniper Stock", { exact: true })).toBeVisible();
  await page.getByText("Direct Stocks period XIRR, historical positions & bridge", { exact: true }).click();
  await page.getByRole("button", { name: "Period XIRR", exact: true }).click();
  const calculate = page.getByTestId("button-calculate-direct-stocks-period-xirr");
  await expect(calculate).toBeEnabled();
  const previousRequestCount = datedRequests.length;
  const status = page.getByTestId("direct-stocks-calculated-period");
  await page.getByTestId("input-direct-stocks-start-date").fill("2026-05-01");
  await page.getByTestId("input-direct-stocks-period-end-date").fill("2026-09-30");
  await expect(status).toContainText("Dates changed—not yet calculated");
  await expect(status).toContainText(`2026-04-01 to ${todayInIndia()}`);
  expect(datedRequests.length).toBe(previousRequestCount);
  await calculate.click();
  await expect(calculate).toBeEnabled();
  expect(latestDatedRequest(datedRequests).searchParams.get("from")).toBe("2026-05-01");
  expect(latestDatedRequest(datedRequests).searchParams.get("to")).toBe("2026-09-30");
  await expect(status).toHaveText("Results below are for 2026-05-01 to 2026-09-30 (annualised).");
  const afterCalculate = datedRequests.length;
  await calculate.click();
  await expect.poll(() => datedRequests.length).toBeGreaterThan(afterCalculate);
  await expect(calculate).toBeEnabled();
  await page.getByTestId("input-direct-stocks-start-date").fill("2026-10-01");
  await expect(calculate).toBeDisabled();
  await page.getByTestId("input-direct-stocks-start-date").fill("2026-05-01");
  await page.getByTestId("input-direct-stocks-period-end-date").fill("");
  await expect(calculate).toBeDisabled();
  await page.getByRole("button", { name: "Current holdings", exact: true }).click();
  await expect(page.getByText("Current Juniper Stock", { exact: true })).toBeVisible();
  await expect(calculate).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("Direct Stocks never flashes the legacy snapshot table while dated holdings load or are empty", async ({ page }) => {
  const fixture = await prepareDirectStocksPage(page, {
    holdFirstDatedResponse: true, emptyDatedResponse: true,
  });
  await expect(page.getByText("Current Juniper Stock", { exact: true })).toBeVisible();
  await page.getByTestId("input-direct-stocks-holdings-date").fill("2026-04-01");
  await fixture.heldRequestStarted;
  await expect(page.getByTestId("direct-stocks-loading")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Cost Basis", exact: false })).toHaveCount(0);
  fixture.releaseHeldResponse();
  await fixture.heldResponseFinished;
  await expect(page.getByTestId("direct-stocks-loading")).toHaveCount(0);
  await expect(page.getByText("Current Juniper Stock", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Cost Basis", exact: false })).toHaveCount(0);
  expect(fixture.writes).toEqual([]);
});

test("Direct Stocks date filter uses historical positions in the normal holdings table without current values", async ({ page }) => {
  const { datedRequests, writes, requests } = await prepareDirectStocksPage(page);
  const today = todayInIndia();
  const dateFilter = page.getByTestId("input-direct-stocks-holdings-date");
  const datedHoldings = page.getByTestId("direct-stock-dated-holdings");

  await expect(dateFilter).toHaveAttribute("aria-label", "Direct stocks holdings date");
  await expect(dateFilter).toHaveAttribute("min", "2026-04-01");
  await expect(dateFilter).toHaveAttribute("max", today);
  await expect(dateFilter).toHaveValue(today);
  await expect(page.getByText("Current Juniper Stock", { exact: true })).toBeVisible();
  await expect(page.getByTestId("direct-stocks-snapshot-total")).toContainText("1,000");
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toBeVisible();

  const legacyHistory = page.getByTestId("dated-stock-history");
  await expect(legacyHistory).toBeVisible();
  await expect(legacyHistory).not.toHaveJSProperty("open", true);

  await dateFilter.fill("2026-04-01");
  await expect.poll(() => datedRequests.length).toBe(1);
  await expect(datedHoldings).toBeVisible();
  await expect(page.getByTestId("input-search-holdings")).toBeVisible();
  await expect(page.getByTestId("select-sector-filter")).toBeVisible();
  await expect(page.getByTestId("select-holdings-listing")).toBeVisible();
  await expect(page.getByTestId("button-direct-stocks-view-portfolios")).toBeVisible();
  const normalHoldingsTable = datedHoldings.getByRole("table");
  await expect(normalHoldingsTable).toBeVisible();
  const allHoldingsGroup = datedHoldings.getByTestId("row-de-group-all-holdings");
  await expect(allHoldingsGroup).toBeVisible();
  await expect(normalHoldingsTable.getByRole("columnheader", { name: "Stock / owner" })).toHaveCount(0);
  await expect(normalHoldingsTable.getByRole("columnheader", { name: "Evidence" })).toHaveCount(0);

  const aprilRow = datedHoldings.getByTestId("row-de-holding-april-inr");
  await expect(aprilRow).toBeVisible();
  await allHoldingsGroup.click();
  await expect(aprilRow).not.toBeVisible();
  await allHoldingsGroup.click();
  await expect(aprilRow).toBeVisible();
  await expect(aprilRow).toContainText("April Verified Stock");
  await expect(aprilRow).toContainText(/Juniper Test Owner/i);
  await expect(datedHoldings).toContainText("blank fields do not mean zero");
  await expect(aprilRow).toContainText("4");
  await expect(aprilRow).toContainText("105.13");
  await expect(datedHoldings.getByTestId("text-de-value-april-inr")).toContainText("₹421");
  await expect(aprilRow.getByRole("cell").nth(1)).toContainText("—");
   await expect(aprilRow.getByRole("cell").nth(5)).toContainText("—");
   await expect(aprilRow.getByRole("cell").nth(7)).toContainText("—");
  await expect(datedHoldings.getByTestId("text-de-xirr-april-inr")).toHaveCount(0);
  await expect(datedHoldings.getByTestId("row-de-holding-april-zero")).toHaveCount(0);
  await expect(datedHoldings.getByTestId("row-de-holding-april-price-gap")).toContainText(
    "Historical closing price unavailable for the selected date.",
  );
  await expect(datedHoldings.getByTestId("row-de-holding-april-quantity-gap")).toContainText(
    "Quantity history could not be reconciled.",
  );

  const unresolvedDisclosure = datedHoldings.locator("details").filter({ hasText: /unresolved/i }).first();
  await expect(unresolvedDisclosure).toBeVisible();
  await expect(unresolvedDisclosure).not.toHaveJSProperty("open", true);
  await unresolvedDisclosure.locator("summary").click();
  await expect(unresolvedDisclosure).toContainText("Historical closing price unavailable for the selected date.");
  await expect(unresolvedDisclosure).toContainText("Quantity history could not be reconciled.");

  await expect(datedHoldings.getByTestId("button-de-row-menu-april-inr")).toHaveCount(0);
  await expect(datedHoldings.getByTestId("button-de-purchase-date-april-inr")).toHaveCount(0);
  await expect(datedHoldings.getByTestId("button-snapshot-menu")).toHaveCount(0);
  await expect(page.getByTestId("button-upload-snapshot")).toHaveCount(0);
  await expect(page.getByTestId("button-import-contract-note")).toHaveCount(0);
  await expect(page.getByTestId("badge-live-prices")).toHaveCount(0);
  await expect(page.getByText("Current Juniper Stock", { exact: true })).not.toBeVisible();
  await expect(page.getByTestId("direct-stocks-snapshot-total")).not.toBeVisible();
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).not.toBeVisible();
  await expect(page.getByTestId("button-refresh-direct-stock-xirr")).not.toBeVisible();
  await expect(legacyHistory).not.toHaveJSProperty("open", true);
  await aprilRow.click();
  await expect(page.getByTestId("dialog-holding-detail")).toHaveCount(0);
  expect(latestDatedRequest(datedRequests).searchParams.get("from")).toBe("2026-04-01");
  expect(latestDatedRequest(datedRequests).searchParams.get("to")).toBe("2026-04-01");
  expect(latestDatedRequest(datedRequests).searchParams.get("entityIds")).toBe("astec");
  expect(latestDatedRequest(datedRequests).searchParams.get("includeUnassigned")).toBeNull();
  expect(requests.filter(request => /\/api\/holdings\/[^/]+\/performance$/.test(request))).toEqual([]);

  await dateFilter.fill("2026-05-15");
  await expect.poll(() => datedRequests.length).toBe(2);
  const mayRow = datedHoldings.getByTestId("row-de-holding-may-2026-05-15");
  await expect(mayRow).toBeVisible();
  await expect(mayRow).toContainText("May Verified Stock");
  await expect(mayRow).toContainText("6");
  await expect(mayRow).toContainText("102.13");
  await expect(datedHoldings.getByTestId("text-de-value-may-2026-05-15")).toContainText("₹613");
  await expect(datedHoldings).not.toContainText("April Verified Stock");
  expect(latestDatedRequest(datedRequests).searchParams.get("from")).toBe("2026-05-15");
  expect(latestDatedRequest(datedRequests).searchParams.get("to")).toBe("2026-05-15");
  expect(writes).toEqual([]);
});

test("6 August shows verified cost, gains and both dated XIRRs without filling incomplete history or totals", async ({ page }) => {
  const { datedRequests, writes, requests } = await prepareDirectStocksPage(page);
  await page.getByTestId("input-direct-stocks-holdings-date").fill("2026-08-06");
  await expect.poll(() => datedRequests.length).toBe(1);
  const holdings = page.getByTestId("direct-stock-dated-holdings");
  const row = holdings.getByTestId("row-de-holding-august-verified");
  await expect(row).toBeVisible();
  await expect(holdings.getByTestId("text-de-xirr-august-verified")).toHaveText("20.50%");
  await expect(holdings.getByTestId("text-de-current-xirr-august-verified")).toHaveText("55.25%");
  await expect(row.getByRole("cell").nth(5)).toHaveText("10");
  await expect(row.getByRole("cell").nth(7)).toContainText("150");
  await expect(row.getByRole("cell").nth(9)).toContainText("150");
  await expect(row.getByRole("cell").nth(10)).toContainText("100.00%");
  await expect(holdings.getByTestId("row-de-holding-august-incomplete").getByRole("cell").nth(7)).toContainText("—");
  await expect(holdings.getByTestId("row-de-group-all-holdings")).toContainText("Unavailable");
  await expect(holdings.locator("tfoot")).toContainText("Unavailable");
  const evidence = holdings.getByTestId("direct-stock-dated-performance-evidence");
  await evidence.locator("summary").click();
  await expect(evidence).toContainText("Realized gain:");
  await expect(evidence).toContainText("233");
  await expect(evidence).toContainText("missing inception purchases");
  await expect(row.getByTestId("button-de-row-menu-august-verified")).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(requests.filter(request => /\/api\/holdings\/[^/]+\/performance$/.test(request))).toEqual([]);
});

test("historical holdings search, sector, industry grouping, and portfolios use historical metadata", async ({ page }) => {
  const { datedRequests, writes } = await prepareDirectStocksPage(page);
  const dateFilter = page.getByTestId("input-direct-stocks-holdings-date");
  const datedHoldings = page.getByTestId("direct-stock-dated-holdings");

  await dateFilter.fill("2026-04-01");
  await expect.poll(() => datedRequests.length).toBe(1);
  await expect(datedHoldings.getByTestId("row-de-holding-april-inr")).toBeVisible();
  await expect(datedHoldings.getByTestId("row-de-holding-april-eur")).toBeVisible();

  await page.getByTestId("input-search-holdings").fill("April Euro Stock");
  await expect(datedHoldings.getByTestId("row-de-holding-april-eur")).toBeVisible();
  await expect(datedHoldings.getByTestId("row-de-holding-april-inr")).toHaveCount(0);
  await page.getByTestId("input-search-holdings").fill("");

  await page.getByTestId("select-sector-filter").click();
  await page.getByRole("option", { name: "Healthcare (1)" }).click();
  await expect(datedHoldings.getByTestId("row-de-holding-april-eur")).toBeVisible();
  await expect(datedHoldings.getByTestId("row-de-holding-april-inr")).toHaveCount(0);

  await page.getByTestId("select-sector-filter").click();
  await page.getByRole("option", { name: /All Sectors/ }).click();
  await page.getByTestId("select-holdings-listing").click();
  await page.getByRole("option", { name: "Group by industry" }).click();
  await expect(datedHoldings.getByTestId("row-de-group-Technology")).toBeVisible();
  await expect(datedHoldings.getByTestId("row-de-group-Healthcare")).toBeVisible();

  await page.getByTestId("button-direct-stocks-view-portfolios").click();
  const ownerPortfolioCard = page.getByTestId("direct-stock-portfolio-juniper-test-owner");
  await expect(ownerPortfolioCard).toBeVisible();
  await expect(ownerPortfolioCard).toContainText("Direct Equity");
  await expect(ownerPortfolioCard).toContainText("4");
  await expect(ownerPortfolioCard).toContainText("₹421");
  expect(writes).toEqual([]);
});

test("historical mode follows owner scope, rejects out-of-range dates, and restores live holdings", async ({ page }) => {
  const { datedRequests, writes } = await prepareDirectStocksPage(page);
  const dateFilter = page.getByTestId("input-direct-stocks-holdings-date");
  const datedHoldings = page.getByTestId("direct-stock-dated-holdings");

  await dateFilter.fill("2026-04-01");
  await expect.poll(() => datedRequests.length).toBe(1);
  await expect(datedHoldings).toContainText("April Verified Stock");

  await page.getByRole("button", { name: "Sidebar: Other", exact: true }).click();
  await expect.poll(() => datedRequests.length).toBe(2);
  await expect(datedHoldings).toContainText("Cedar Historical Position");
  await expect(datedHoldings).not.toContainText("April Verified Stock");
  expect(latestDatedRequest(datedRequests).searchParams.get("from")).toBe("2026-04-01");
  expect(latestDatedRequest(datedRequests).searchParams.get("to")).toBe("2026-04-01");
  expect(latestDatedRequest(datedRequests).searchParams.get("entityIds")).toBe("other");
  expect(latestDatedRequest(datedRequests).searchParams.get("includeUnassigned")).toBeNull();

  const requestCountBeforeInvalidDates = datedRequests.length;
  await dateFilter.fill("2026-03-31");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(datedHoldings).not.toContainText("Cedar Historical Position");
  await expect.poll(() => datedRequests.length).toBe(requestCountBeforeInvalidDates);
  await dateFilter.fill(tomorrowInIndia());
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(datedHoldings).not.toContainText("Cedar Historical Position");
  await expect.poll(() => datedRequests.length).toBe(requestCountBeforeInvalidDates);

  await page.getByTestId("button-direct-stocks-current").click();
  await expect(page.getByText("Current Cedar Stock", { exact: true })).toBeVisible();
  await expect(page.getByTestId("direct-stocks-snapshot-total")).toBeVisible();
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toBeVisible();
  await expect(datedHoldings).not.toBeVisible();
  await expect(page.getByTestId("dated-stock-history")).not.toHaveJSProperty("open", true);
  expect(writes).toEqual([]);
});

test("a late older date response cannot replace the newer selected date", async ({ page }) => {
  const { datedRequests, writes, heldRequestStarted, heldResponseFinished, releaseHeldResponse } =
    await prepareDirectStocksPage(page, { holdFirstDatedResponse: true });
  const dateFilter = page.getByTestId("input-direct-stocks-holdings-date");
  const datedHoldings = page.getByTestId("direct-stock-dated-holdings");

  await dateFilter.fill("2026-04-01");
  await heldRequestStarted;
  await expect.poll(() => datedRequests.length).toBe(1);
  await dateFilter.fill("2026-05-15");
  await expect.poll(() => datedRequests.length).toBe(2);
  await expect(datedHoldings).toContainText("May Verified Stock");
  await expect(datedHoldings).not.toContainText("April Verified Stock");

  releaseHeldResponse();
  await heldResponseFinished;
  await expect(datedHoldings).toContainText("May Verified Stock");
  await expect(datedHoldings).not.toContainText("April Verified Stock");
  expect(writes).toEqual([]);
});

test("dated-history failure offers retry without showing current or stale holdings", async ({ page }) => {
  const { datedRequests, writes } = await prepareDirectStocksPage(page, { failFirstDatedResponse: true });
  const dateFilter = page.getByTestId("input-direct-stocks-holdings-date");
  const datedHoldings = page.getByTestId("direct-stock-dated-holdings");

  await expect(page.getByText("Current Juniper Stock", { exact: true })).toBeVisible();
  await dateFilter.fill("2026-04-01");
  await expect.poll(() => datedRequests.length).toBe(1);
  await expect(datedHoldings.getByRole("alert")).toContainText("Synthetic dated-history failure.");
  const retryButton = datedHoldings.getByRole("button", { name: /Retry/ });
  await expect(retryButton).toBeVisible();
  await expect(datedHoldings).not.toContainText("Current Juniper Stock");
  await expect(datedHoldings).not.toContainText("April Verified Stock");
  await expect(page.getByText("Current Juniper Stock", { exact: true })).not.toBeVisible();
  await expect(page.getByText("April Verified Stock", { exact: true })).not.toBeVisible();
  await expect(page.getByTestId("direct-stocks-snapshot-total")).not.toBeVisible();
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).not.toBeVisible();

  await retryButton.click();
  await expect.poll(() => datedRequests.length).toBe(2);
  await expect(datedHoldings).toContainText("April Verified Stock");
  await expect(datedHoldings).not.toContainText("Current Juniper Stock");
  expect(writes).toEqual([]);
});