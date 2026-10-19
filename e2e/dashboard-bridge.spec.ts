import { expect, test } from "@playwright/test";

for (const categorizedAlternatives of [false, true, "partial"]) {
test(`streamed bridge shows asset-class values without duplicate Alternatives or holding detail (categories=${categorizedAlternatives})`, async ({ page }) => {
  const partial = categorizedAlternatives === "partial";
  const closingTotal = (categorizedAlternatives ? 140 : 110) + (partial ? 20 : 0);
  const expectedChange = partial ? "+₹30" : "+₹10";
  const alternativeClass = { assetClass: "Alternatives — Debentures", currency: "INR",
    startValue: 30, endValue: 30, change: 0, complete: true, details: [], rows: [] };
  const typeBreakdown = { "Direct Equity": 110, ...(categorizedAlternatives ? { "Alternatives — Debentures": 30 } : {}) };
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const activityRequests: string[] = [];
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/dashboard/activity")) activityRequests.push(request.url());
    if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url());
  });
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/dashboard?*", route => route.fulfill(json({
    hasSnapshot: true, totalValue: closingTotal + 5, grandTotal: closingTotal + 5, valuationComplete: false,
    holdingsCount: 1, portfolioCount: 1, privateInvestmentsCount: 0, watchlistCount: 0, themesCount: 0,
    typeBreakdown, portfolioBreakdown: [], entityBreakdown: [],
    topPositions: [], biggestMovers: [],
  })));
  await page.route("**/api/dashboard", route => route.fulfill(json({
    hasSnapshot: true, totalValue: closingTotal + 5, grandTotal: closingTotal + 5, valuationComplete: false,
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
  await expect(page.getByRole("status")).toContainText("Calculating bridge");
  await expect.poll(() => !!release).toBe(true);
  release!();
  const dialog = page.getByRole("dialog");
  const table = page.getByTestId("bridge-sheet-INR");
  await expect(table).toBeVisible();
  const equity = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Direct Equity", exact: true }) });
  await expect(equity).toContainText("₹100");
  await expect(equity).toContainText("₹110");
  await expect(equity).toContainText("+₹10");
  await expect(page.getByTestId("bridge-sheet-total-INR")).toBeVisible();
  // Independent class marks remain usable even if the live dashboard differs;
  // its extra value must not become a synthetic asset or suppress the change.
  await expect(page.getByTestId("bridge-sheet-total-INR")).toContainText(`₹${closingTotal}`);
  await expect(page.getByTestId("bridge-sheet-total-INR")).toContainText(expectedChange);
  await expect(page.getByTestId("bridge-sheet-asset-total-INR")).toContainText(expectedChange);
  if (partial) {
    const shortTerm = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: /^Short-Term Funds/ }) });
    await expect(shortTerm).toContainText("+₹20");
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
