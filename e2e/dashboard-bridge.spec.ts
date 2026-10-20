import { expect, test } from "@playwright/test";

for (const categorizedAlternatives of [false, true, "partial"]) {
test(`streamed bridge shows asset-class values without duplicate Alternatives or holding detail (categories=${categorizedAlternatives})`, async ({ page }) => {
  const partial = categorizedAlternatives === "partial";
  const closingTotal = (categorizedAlternatives ? 140 : 110) + (partial ? 20 : 0);
  const expectedChange = partial ? "+₹35" : "+₹15";
  const alternativeClass = { assetClass: "Alternatives — Debentures", currency: "INR",
    startValue: 30, endValue: 30, change: 0, complete: true, details: [], rows: [] };
  const typeBreakdown = { "Direct Equity": 115,
    ...(categorizedAlternatives ? { "Alternatives — Debentures": 30 } : {}),
    ...(partial ? { "Short Term Funds": 20 } : {}) };
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const activityRequests: string[] = [];
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/dashboard/activity")) activityRequests.push(request.url());
    if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url());
  });
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/dashboard?*", route => route.fulfill(json({
    hasSnapshot: true, totalValue: closingTotal + 5, grandTotal: closingTotal + 5, valuationComplete: true,
    holdingsCount: 1, portfolioCount: 1, privateInvestmentsCount: 0, watchlistCount: 0, themesCount: 0,
    typeBreakdown, portfolioBreakdown: [], entityBreakdown: [],
    topPositions: [], biggestMovers: [],
  })));
  await page.route("**/api/dashboard", route => route.fulfill(json({
    hasSnapshot: true, totalValue: closingTotal + 5, grandTotal: closingTotal + 5, valuationComplete: true,
    holdingsCount: 1, portfolioCount: 1, privateInvestmentsCount: 0, watchlistCount: 0, themesCount: 0,
    typeBreakdown, portfolioBreakdown: [], entityBreakdown: [],
    topPositions: [], biggestMovers: [],
  })));
  let release: (() => void) | undefined;
  await page.route("**/api/dashboard/bridge?*", async route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("stream")).toBe("1");
    await new Promise<void>(resolve => { release = resolve; });
    const start = url.searchParams.get("startDate"), end = url.searchParams.get("endDate");
    const report = {
      assetClasses: [{ assetClass: "Direct Equity", currency: "INR", startValue: 100, endValue: 110,
        complete: true, details: [{ name: "Hidden holding evidence" }] },
        ...(categorizedAlternatives ? [alternativeClass] : [])],
      excludedAssetClasses: [], warnings: [],
      inrSheet: { openingDate: start, endDate: end, note: "Test dated evidence",
        classes: [{ assetClass: "Direct Equity", startValue: 100, endValue: 110, change: 10, complete: true,
          rows: [{ key: "hidden", name: "Hidden holding evidence" }] },
          ...(categorizedAlternatives ? [alternativeClass] : [])],
        total: { startValue: closingTotal - 10, endValue: closingTotal, change: 10, complete: true } },
    };
    if (categorizedAlternatives) report.inrSheet.classes.push({
      assetClass: "Alternatives", notInScope: true, startValue: null, endValue: null,
      change: null, complete: false, rows: [], excludedCount: 0,
    } as any);
    if (partial) {
      report.inrSheet.classes.push({
        assetClass: "SHORT_TERM_FUNDS", startValue: 0, endValue: 20,
        change: null, knownChange: 20, complete: false, excludedCount: 1, rows: [],
      } as any);
      Object.assign(report.inrSheet.total, {
        startValue: closingTotal - 30, endValue: closingTotal, change: null,
        knownChange: 30, complete: false,
      });
    }
    await route.fulfill({ contentType: "application/x-ndjson",
      body: `{"type":"progress"}\n${JSON.stringify({ type: "result", report })}\n` });
  });
  await page.goto("/dashboard-bridge-test.html");
  await page.getByTestId("button-open-reconciliation").click();
  const calculate = page.getByTestId("button-apply-bridge-range");
  await expect(calculate).toHaveText("Show bridge");
  await page.getByLabel("Bridge start date", { exact: true }).fill("01-09-26");
  await page.getByTestId("button-bridge-latest-dashboard").click();
  await expect(calculate).toBeEnabled();
  expect(release).toBeUndefined();
  await calculate.click();
  await expect(page.getByRole("status")).toContainText("Calculating bridge");
  await expect(calculate).toHaveText("Calculating…");
  await expect(calculate).toBeDisabled();
  await expect(calculate.locator(".animate-spin")).toBeVisible();
  await expect.poll(() => !!release).toBe(true);
  release!();
  const dialog = page.getByRole("dialog");
  const table = page.getByTestId("bridge-sheet-INR");
  await expect(table).toBeVisible();
  await expect(calculate).toHaveText("Show bridge");
  await expect(calculate).toBeEnabled();
  release = undefined;
  await calculate.click();
  await expect(calculate).toHaveText("Calculating…");
  await expect(calculate.locator(".animate-spin")).toBeVisible();
  await expect.poll(() => !!release).toBe(true);
  release!();
  await expect(calculate).toHaveText("Show bridge");
  const equity = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Direct Equity", exact: true }) });
  await expect(equity).toContainText("₹100");
  await expect(equity).toContainText("₹115");
  await expect(equity).toContainText("+₹15");
  await expect(page.getByTestId("bridge-sheet-total-INR")).toBeVisible();
  // Both closing totals and class values use the exact displayed dashboard,
  // rather than the older marks returned in the historical report.
  await expect(page.getByTestId("bridge-sheet-total-INR")).toContainText(`₹${closingTotal + 5}`);
  await expect(page.getByTestId("bridge-sheet-asset-total-INR")).toContainText(`₹${closingTotal + 5}`);
  await expect(page.getByTestId("bridge-sheet-total-INR")).toContainText(expectedChange);
  await expect(page.getByTestId("bridge-sheet-asset-total-INR")).toContainText(expectedChange);
  if (partial) {
    const shortTerm = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Short-Term Funds/ }) });
    await expect(shortTerm).toContainText("₹20");
    await expect(shortTerm).toContainText("+₹20"); // Difference uses the displayed 0 and 20, not coverage flags.
    await expect(shortTerm).not.toContainText("Partial change");
    await expect(page.getByTestId("bridge-sheet-total-INR")).not.toContainText("Partial change");
  }
  await expect(page.getByTestId("bridge-sheet-closing-gap-INR")).toHaveCount(0);
   await expect(page.getByTestId("bridge-history-note")).toHaveText("Numbers read from the available history.");
   await expect(table).not.toContainText("Incomplete history");
   await expect(table).not.toContainText("Partial coverage");
   await expect(dialog.getByText(/The dashboard reference differs|The current dashboard has incomplete/)).toHaveCount(0);
  await expect(dialog.getByText("Hidden holding evidence")).toHaveCount(0);
  await expect(page.getByTestId("bridge-supporting-details")).toHaveCount(0);
  await expect(page.getByTestId("section-action-feed")).toHaveCount(0);
  await expect(table.getByRole("rowheader").filter({ hasText: /^Alternatives(?:\s*No recorded holdings in this view)?$/ }))
    .toHaveCount(categorizedAlternatives ? 0 : 1);
  if (categorizedAlternatives) {
    const category = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Alternatives — Debentures", exact: true }) });
    await expect(category).toHaveCount(1);
    await expect(category).toContainText("₹30");
    await expect(category).toContainText("+₹0");
  }
  expect(activityRequests).toEqual([]);
  expect(writes).toEqual([]);
});
}

test("historical dates stay historical; Latest dashboard aligns closing rows and follows a live dashboard refresh", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-20T05:00:00Z") });
  let currentValue = 115;
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route(/\/api\/dashboard(?:\?|$)/, route => route.fulfill(json({
    hasSnapshot: true, totalValue: currentValue, grandTotal: currentValue, valuationComplete: true,
    holdingsCount: 1, portfolioCount: 1, privateInvestmentsCount: 0, watchlistCount: 0, themesCount: 0,
    typeBreakdown: { "Direct Equity": currentValue }, portfolioBreakdown: [], entityBreakdown: [],
    topPositions: [], biggestMovers: [], priceFreshness: { refreshPending: true },
  })));
  await page.route("**/api/dashboard/bridge?*", route => {
    const url = new URL(route.request().url());
    const report = {
      assetClasses: [], excludedAssetClasses: [], warnings: [],
      inrSheet: {
        openingDate: url.searchParams.get("startDate"), endDate: url.searchParams.get("endDate"),
        classes: [{ assetClass: "DIRECT_EQUITY", startValue: 90, endValue: 100,
          startComplete: true, endComplete: true, complete: true, change: 10, rows: [] }],
        total: { startValue: 90, endValue: 100, startComplete: true, endComplete: true, complete: true, change: 10 },
      },
    };
    return route.fulfill({ contentType: "application/x-ndjson",
      body: `${JSON.stringify({ type: "result", report })}\n` });
  });
  await page.goto("/dashboard-bridge-test.html");
  await page.getByTestId("button-open-reconciliation").click();
  await page.getByTestId("button-apply-bridge-range").click();
  const total = page.getByTestId("bridge-sheet-total-INR");
  const bottomTotal = page.getByTestId("bridge-sheet-asset-total-INR");
  await expect(total).toContainText("₹115");
  await expect(bottomTotal).toContainText("₹115");
  await page.getByLabel("Bridge end date", { exact: true }).fill("19-10-26");
  await page.getByTestId("button-apply-bridge-range").click();
  await expect(total).toContainText("₹100");
  await expect(total).not.toContainText("₹115");
  await page.getByTestId("button-bridge-latest-dashboard").click();
  await expect(page.getByLabel("Bridge end date", { exact: true })).toHaveValue("20-10-26");
  await expect(total).toContainText("₹100");
  await page.getByTestId("button-apply-bridge-range").click();
  await expect(total).toContainText("₹115");
  currentValue = 120;
  await page.clock.runFor(3100);
  await expect(total).toContainText("₹120");
  await expect(bottomTotal).toContainText("₹120");
  const equity = page.getByTestId("bridge-sheet-INR").getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "Direct Equity", exact: true }),
  });
  await expect(equity).toContainText("₹120");
  await expect(equity).toContainText("+₹30");
  await page.screenshot({ path: "/tmp/dashboard-bridge-current-parity.png", fullPage: true });
});
