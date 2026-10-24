import { expect, test } from "@playwright/test";

test("Direct Stocks follows the sidebar entity for holdings, total and history scope", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("masterEntityFilter", "entity:astec"));
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([
    { id: "astec", name: "Astec Crop Care Pvt Ltd" }, { id: "other", name: "Other Owner" },
  ])));
  await page.route("**/api/family-groups", route => route.fulfill(json({
    groups: [{ id: "family", name: "Hiremath Family", displayOrder: 0, isConsolidated: false }],
    members: [{ groupId: "family", entityName: "Astec Crop Care Pvt Ltd" }, { groupId: "family", entityName: "Other Owner" }],
  })));
  await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "direct", type: "DIRECT_EQUITY", name: "Direct Equity" }])));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{
    id: "snapshot", asOfDate: "2026-08-20", totalValue: 3000, sourceName: "Mixed statement",
    entityNames: ["Astec Crop Care Pvt Ltd", "Other Owner"],
  }])));
  await page.route("**/api/direct-stocks/snapshot-index", route => route.fulfill(json([{
    snapshotId: "snapshot", snapshotDate: "2026-08-20",
    portfolioId: "direct", portfolioName: "Direct Equity",
    holdings: [
      { id: "a", companyName: "Astec owned stock", entityId: "astec", entityName: "Astec Crop Care Pvt Ltd", quantity: 10, currency: "INR" },
      { id: "b", companyName: "Other owned stock", entityId: "other", entityName: "Other Owner", quantity: 20, currency: "INR" },
    ],
  }])));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json([
    { id: "a", snapshotId: "snapshot", companyName: "Astec owned stock", entityId: "astec", entityName: "Astec Crop Care Pvt Ltd", quantity: 10, currentValue: 1000, purchaseValue: 900, currency: "INR" },
    { id: "b", snapshotId: "snapshot", companyName: "Other owned stock", entityId: "other", entityName: "Other Owner", quantity: 20, currentValue: 2000, purchaseValue: 1800, currency: "INR" },
  ])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history?*", route => route.fulfill(json({
    currencies: [{ currency: "INR", consolidated: { xirrPct: null }, securities: [
      { entityId: "astec", entityName: "Astec Crop Care Pvt Ltd", name: "Astec owned stock", securityKey: "holding:a",
        xirrPct: 17, currentHoldingsXirrPct: -8, currentCycleStartDate: "2026-01-01",
        terminalValue: 1000, quantityReconciliation: { ledgerQuantity: 10, currentQuantity: 10, status: "MATCHED" },
        flows: [{ date: "2020-01-01", amount: -100, sourceTransactionIds: ["old"] }, { date: "2026-09-16", amount: 1000, sourceTransactionIds: ["value"] }],
        currentCycleFlows: [{ date: "2026-01-01", amount: -1050, sourceTransactionIds: ["new"] }, { date: "2026-09-16", amount: 1000, sourceTransactionIds: ["value"] }],
        reconciliation: { warnings: [] } },
      { entityName: "Astec Crop Care Pvt Ltd", name: "Valuation missing example", securityKey: "example", xirrPct: null,
        terminalValue: 0, quantityReconciliation: { ledgerQuantity: 10, currentQuantity: 10, status: "MATCHED" },
        reconciliation: { warnings: [] } },
    ] }],
  })));
  const historyScopes: string[] = [];
  const datedRequests: string[] = [];
  let releaseBridge: (() => void) | undefined;
  let failNextBridge = false;
  await page.route("**/api/direct-stocks/dated-history?*", async route => {
    const url = new URL(route.request().url());
    datedRequests.push(url.toString());
    const from = url.searchParams.get("from"), to = url.searchParams.get("to");
    const single = from === to;
    if (!single) await new Promise<void>(resolve => { releaseBridge = resolve; });
    if (!single && failNextBridge) {
      failNextBridge = false;
      return route.fulfill({ status: 503, ...json({ message: "Test refresh failed" }) });
    }
    return route.fulfill(json({ from, to, complete: !single,
      totals: [{ currency: "INR", startValue: single ? 0 : 500, endValue: single ? 0 : 840, complete: !single, investmentCount: single ? 0 : 1, estimatedCount: single ? 0 : 1, excludedCount: single ? 1 : 0 }],
      investments: [{ key: "dated", name: "Prior dated stock", entityName: url.searchParams.get("entityIds"),
        currency: "INR", openingQuantity: single ? 7 : 5, closingQuantity: 7, quantityStatus: "verified",
        startValue: single ? null : 500, endValue: single ? null : 840,
        startValuationDate: single ? null : "2026-07-20", endValuationDate: single ? null : to, valuationEstimated: !single,
        purchases: 200, sales: 0, income: 12, fees: 1, marketMovement: 140,
        reasons: single ? ["Historical price unavailable for this date."] : [],
        events: single ? [] : [{ id: "event", date: "2026-08-15", action: "BUY", quantity: 2, amount: 200 }],
      }], warnings: ["Only retained transactions are included."] }));
  });
  page.on("request", request => {
    if (request.url().includes("complete-history")) historyScopes.push(request.url());
  });
  await page.goto("/direct-stocks-scope-test.html");
  await expect(page.getByTestId("select-direct-stocks-scope")).toContainText("Astec Crop Care Pvt Ltd");
  await expect(page.getByText("Astec owned stock", { exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Lifetime XIRR (Overall)", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Current Holdings XIRR", exact: true })).toBeVisible();
  const guide = page.getByTestId("direct-stocks-return-guide");
  await expect(guide).toContainText("Lifetime XIRR (Overall)");
  await expect(guide).toContainText("Earlier profitable sales can make this positive while the current holding is down.");
  await expect(guide).toContainText("Current Holdings XIRR");
  await expect(guide).toContainText("since the last full exit");
  await expect(guide).toContainText("Unrealised gain/loss %");
  await expect(guide).toContainText("It is not annualised");
  await expect(guide).toContainText("Both XIRR measures are annualised");
  await expect(page.getByTestId("text-de-xirr-a")).toHaveText("17.00%");
  await expect(page.getByTestId("text-de-current-xirr-a")).toHaveText("-8.00%");
  await expect(page.getByText("Other owned stock", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("direct-stocks-snapshot-total")).toContainText("1,000");
  await expect.poll(() => historyScopes.some(url => url.includes("entityIds=astec"))).toBe(true);
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).not.toContainText("need complete reconciled trade history");
  await expect(page.getByTestId("direct-stock-history-issues")).toHaveCount(0);
  await expect(page.getByTestId("card-direct-stocks-portfolio-xirr")).toContainText("Direct Stocks Portfolio XIRR");
  await page.getByRole("button", { name: "Import review", exact: true }).click();
  await expect(page.getByText("No holdings are flagged for import review.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Import review", exact: true }).click();

  const datedPanel = page.getByTestId("dated-stock-history");
  await datedPanel.locator("summary").first().click();
  await expect(page.getByTestId("stock-history-scope")).toContainText("History scope: All stocks · Astec Crop Care Pvt Ltd");
  await expect(page.getByTestId("stock-history-scope")).toContainText("Current all-stock value (1 holdings): INR 1,000");
  // A table filter cannot silently change the historical report's scope.
  await page.getByPlaceholder("Search company...").fill("not a holding");
  await expect(page.getByTestId("stock-history-scope")).toContainText("filtered subset");
  await expect(page.getByTestId("stock-history-scope")).toContainText("Current all-stock value (1 holdings): INR 1,000");
  await page.getByRole("button", { name: "Show all stocks in table", exact: true }).click();
  await expect(page.getByPlaceholder("Search company...")).toHaveValue("");
  await page.getByRole("button", { name: "Compare with current holdings", exact: true }).click();
  await expect(page.getByTestId("stock-current-comparison")).toContainText("differences require attention");
  await datedPanel.getByLabel("Stock history to date").fill("2026-08-20");
  await datedPanel.getByRole("button", { name: "Show history", exact: true }).click();
  await expect(datedPanel).toContainText("Position at close on 2026-08-20");
  await expect(datedPanel).toContainText("Valuation unavailable — 1 unresolved");
  await expect(datedPanel).not.toContainText("Opening INR 0");
  await expect(page.getByTestId("dated-stock-unresolved")).toContainText("Prior dated stock");
  await expect(page.getByTestId("dated-stock-unresolved")).toContainText("Historical price unavailable for this date.");
  await datedPanel.getByText("Why unavailable", { exact: true }).click();
  await expect(datedPanel).toContainText("Historical price unavailable for this date.");
  expect(datedRequests.at(-1)).toContain("entityIds=astec");
  expect(datedRequests.at(-1)).toContain("from=2026-08-20");
  const requestsBeforeBridge = datedRequests.length;
  await datedPanel.getByRole("button", { name: "Movement bridge", exact: true }).click();
  await expect(datedPanel.getByLabel("Stock history from date")).toHaveValue("2026-08-20");
  await expect(datedPanel.getByRole("button", { name: "Calculate bridge", exact: true })).toBeEnabled();
  expect(datedRequests).toHaveLength(requestsBeforeBridge);
  await expect(datedPanel).not.toContainText("Closing positions:");
  await expect(datedPanel).not.toContainText("Position at close on");
  await datedPanel.getByLabel("Stock history from date").fill("2026-08-01");
  await datedPanel.getByLabel("Stock history to date").fill("2026-08-20");
  expect(datedRequests).toHaveLength(requestsBeforeBridge);
  await datedPanel.getByRole("button", { name: "Calculate bridge", exact: true }).click();
  const calculating = datedPanel.getByRole("button", { name: "Calculating bridge…", exact: true });
  await expect(calculating).toBeDisabled();
  await expect(calculating).toHaveAttribute("aria-busy", "true");
  await expect(calculating.locator(".animate-spin")).toBeVisible();
  await expect.poll(() => !!releaseBridge).toBe(true);
  releaseBridge!();
  await expect(datedPanel).toContainText("Closing positions: 2026-08-01 → 2026-08-20");
  await expect(datedPanel).toContainText("Value movement");
  await expect(datedPanel).toContainText("INR 340");
  await expect(page.getByTestId("start-stock-value-INR")).toContainText("2026-08-01");
  await expect(page.getByTestId("start-stock-value-INR")).toContainText("INR 500");
  await expect(page.getByTestId("end-stock-value-INR")).toContainText("2026-08-20");
  await expect(page.getByTestId("end-stock-value-INR")).toContainText("INR 840");
  await expect(datedPanel).toContainText("Estimated recorded-position total");
  await expect(datedPanel).toContainText("Estimated using latest available earlier close.");
  await expect(datedPanel).toContainText("Prices: 2026-07-20 / 2026-08-20");
  await datedPanel.getByText("1 period entries", { exact: true }).click();
  // A repeated calculation must not remove totals, dates or expanded evidence
  // while loading, or after a background/manual refresh failure.
  releaseBridge = undefined;
  failNextBridge = true;
  await datedPanel.getByRole("button", { name: "Calculate bridge", exact: true }).click();
  await expect(calculating).toBeDisabled();
  await expect(page.getByTestId("end-stock-value-INR")).toContainText("INR 840");
  await expect(datedPanel).toContainText("2026-08-15 · BUY");
  await expect.poll(() => !!releaseBridge).toBe(true);
  releaseBridge!();
  await expect(datedPanel.getByRole("alert")).toContainText("last calculated result remains below");
  await expect(page.getByTestId("end-stock-value-INR")).toContainText("INR 840");
  await expect(datedPanel.getByLabel("Stock history from date")).toHaveValue("2026-08-01");
  await expect(datedPanel.getByLabel("Stock history to date")).toHaveValue("2026-08-20");
  await expect(datedPanel).toContainText("2026-08-15 · BUY · 2 · INR 200");
  await page.screenshot({ path: "/tmp/direct-stock-dated-history-ui.png", fullPage: true });
  await datedPanel.getByLabel("Stock history to date").fill("2026-07-31");
  await expect(datedPanel.getByRole("alert")).toContainText("start date must be on or before");
  await expect(datedPanel.getByRole("button", { name: "Calculate bridge", exact: true })).toBeDisabled();
  await expect(page.getByTestId("start-stock-value-INR")).toHaveCount(0);
  await datedPanel.getByLabel("Stock history to date").fill("2026-08-20");

  // An explicit page selection still works, but a later sidebar change wins.
  await page.getByTestId("select-direct-stocks-scope").click();
  await page.getByRole("option", { name: "Hiremath Family", exact: true }).click();
  await expect(page.getByText("Other owned stock", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sidebar: Other", exact: true }).click();
  await expect(page.getByTestId("select-direct-stocks-scope")).toContainText("Other Owner");
  await expect(page.getByText("Other owned stock", { exact: true })).toBeVisible();
  await expect(page.getByText("Astec owned stock", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("direct-stocks-snapshot-total")).toContainText("2,000");
  await expect.poll(() => historyScopes.some(url => url.includes("entityIds=other"))).toBe(true);
  await page.getByText("Other owned stock", { exact: true }).click();
  const historyButton = page.getByTestId("button-stock-reconstruct-history");
  await expect(historyButton).toBeInViewport();
  await historyButton.click();
  await expect(page).toHaveURL(/\/portfolio\/stock\/direct\/snapshot\/b$/);
});