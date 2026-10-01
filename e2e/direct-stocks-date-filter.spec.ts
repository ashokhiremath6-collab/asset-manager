import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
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
  options: { holdFirstDatedResponse?: boolean; failFirstDatedResponse?: boolean } = {},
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
  let datedRouteCount = 0;
  let releaseHeldResponse: (() => void) | null = null;
  let signalHeldRequestStarted = () => {};
  let signalHeldResponseFinished = () => {};
  const heldRequestStarted = new Promise<void>(resolve => { signalHeldRequestStarted = resolve; });
  const heldResponseFinished = new Promise<void>(resolve => { signalHeldResponseFinished = resolve; });
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/direct-stocks/dated-history") datedRequests.push(url.toString());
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
    const investments = otherOwner
      ? [{
        key: `cedar-${date}`,
        name: "Cedar Historical Position",
        entityName: "Cedar Test Owner",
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
            currency: "INR", openingQuantity: null, closingQuantity: 4, quantityStatus: "verified",
            startValue: null, endValue: 420.5, startValuationDate: null, endValuationDate: "2026-03-31",
            valuationEstimated: false, reasons: [], events: [],
          },
          {
            key: "april-eur", name: "April Euro Stock", entityName: "Juniper Test Owner",
            currency: "EUR", openingQuantity: null, closingQuantity: 2, quantityStatus: "verified",
            startValue: null, endValue: 50.25, startValuationDate: null, endValuationDate: "2026-03-30",
            valuationEstimated: false, reasons: [], events: [],
          },
          {
            key: "april-price-gap", name: "April Missing Price Stock", entityName: "Juniper Test Owner",
            currency: "INR", openingQuantity: null, closingQuantity: 2, quantityStatus: "verified",
            status: "unavailable", startValue: null, endValue: null, startValuationDate: null,
            endValuationDate: null, valuationEstimated: false,
            reasons: ["Historical closing price unavailable for the selected date."], events: [],
          },
          {
            key: "april-quantity-gap", name: "April Quantity Gap", entityName: "Juniper Test Owner",
            currency: "INR", openingQuantity: null, closingQuantity: null, quantityStatus: "unresolved",
            status: "unavailable", startValue: null, endValue: null, startValuationDate: null,
            endValuationDate: null, valuationEstimated: false,
            reasons: ["Quantity history could not be reconciled."], events: [],
          },
          {
            key: "april-zero", name: "April Genuine Zero Holding", entityName: "Juniper Test Owner",
            currency: "INR", openingQuantity: null, closingQuantity: 0, quantityStatus: "verified",
            startValue: null, endValue: 0, startValuationDate: null, endValuationDate: date,
            valuationEstimated: false, reasons: [], events: [],
          },
        ]
        : [{
          key: `may-${date}`,
          name: "May Verified Stock",
          entityName: "Juniper Test Owner",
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
      complete: true,
      totals,
      investments,
      warnings: [],
    }));
    if (options.holdFirstDatedResponse && requestNumber === 1) signalHeldResponseFinished();
  });

  await page.goto("/direct-stocks-scope-test.html");
  return {
    datedRequests,
    writes,
    heldRequestStarted,
    heldResponseFinished,
    releaseHeldResponse: () => releaseHeldResponse?.(),
  };
}

function latestDatedRequest(requests: string[]) {
  return new URL(requests[requests.length - 1]);
}

test("Direct Stocks date filter reconstructs selected positions without replacing them with current values", async ({ page }) => {
  const { datedRequests, writes } = await prepareDirectStocksPage(page);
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
  await expect(datedHoldings).toContainText("April Verified Stock");
  await expect(datedHoldings).toContainText("Juniper Test Owner");
  await expect(datedHoldings).toContainText("4");
  await expect(datedHoldings).toContainText("INR 420.5");
  await expect(datedHoldings).toContainText("EUR 50.25");
  await expect(datedHoldings).toContainText("Known subtotal — 2 unresolved (INR)");
  await expect(datedHoldings).toContainText("Recorded-position total (EUR)");
  await expect(datedHoldings).toContainText("Price date: 2026-03-31");
  const missingPriceRow = datedHoldings.getByRole("row").filter({ hasText: "April Missing Price Stock" });
  await expect(missingPriceRow).toContainText("Unavailable");
  await expect(missingPriceRow).not.toContainText("INR 0");
  await expect(datedHoldings).toContainText("Historical closing price unavailable for the selected date.");
  await expect(datedHoldings.getByTestId("dated-stock-unresolved")).toContainText("April Quantity Gap");
  await expect(datedHoldings.getByTestId("dated-stock-unresolved")).toContainText("Quantity history could not be reconciled.");
  await expect(datedHoldings).not.toContainText("April Genuine Zero Holding");
  await expect(page.getByText("Current Juniper Stock", { exact: true })).not.toBeVisible();
  await expect(page.getByTestId("direct-stocks-snapshot-total")).not.toBeVisible();
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).not.toBeVisible();
  await expect(legacyHistory).not.toHaveJSProperty("open", true);
  expect(latestDatedRequest(datedRequests).searchParams.get("from")).toBe("2026-04-01");
  expect(latestDatedRequest(datedRequests).searchParams.get("to")).toBe("2026-04-01");
  expect(latestDatedRequest(datedRequests).searchParams.get("entityIds")).toBe("astec");
  expect(latestDatedRequest(datedRequests).searchParams.get("includeUnassigned")).toBeNull();

  await dateFilter.fill("2026-05-15");
  await expect.poll(() => datedRequests.length).toBe(2);
  await expect(datedHoldings).toContainText("May Verified Stock");
  await expect(datedHoldings).toContainText("INR 612.75");
  await expect(datedHoldings).not.toContainText("April Verified Stock");
  expect(latestDatedRequest(datedRequests).searchParams.get("from")).toBe("2026-05-15");
  expect(latestDatedRequest(datedRequests).searchParams.get("to")).toBe("2026-05-15");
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
  await expect(datedHoldings.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(datedHoldings).not.toContainText("Current Juniper Stock");
  await expect(datedHoldings).not.toContainText("April Verified Stock");
  await expect(page.getByText("Current Juniper Stock", { exact: true })).not.toBeVisible();
  await expect(page.getByText("April Verified Stock", { exact: true })).not.toBeVisible();
  await expect(page.getByTestId("direct-stocks-snapshot-total")).not.toBeVisible();
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).not.toBeVisible();

  await datedHoldings.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => datedRequests.length).toBe(2);
  await expect(datedHoldings).toContainText("April Verified Stock");
  await expect(datedHoldings).not.toContainText("Current Juniper Stock");
  expect(writes).toEqual([]);
});