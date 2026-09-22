import { expect, test } from "@playwright/test";

for (const asset of ["funds", "etfs"]) for (const width of [390, 1280]) test(`dated ${asset} report at ${width}px keeps scoped totals, readable evidence and complete bridge details`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.clock.setFixedTime(new Date("2026-09-21T12:00:00Z"));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/entities", route => route.fulfill({ json: [{ id: "a", name: "Owner A" }, { id: "b", name: "Owner B" }] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios", route => route.fulfill({ json: [{ id: "p", name: "Funds", type: "MUTUAL_FUND", currency: "INR" }] }));
  await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: { runs: [], openExceptions: [], entityCoverage: [] } }));
  const row = { key: "r", name: "Recorded Equity Fund", entityId: "a", entityName: "Owner A", currency: "INR",
    currentHoldingId: "r", currentUnits: 80, currentValue: 1600, currentDate: "2026-09-18",
    openingUnits: 100, closingUnits: 80, startValue: 1200, endValue: 1600,
    startValuationDate: "2026-09-01", endValuationDate: "2026-09-18", status: "ok", reasons: [],
    invested: 0, withdrawn: 300, gain: 700, flows: [], purchases: 0, redemptions: 300,
    switchIn: 0, switchOut: 0, distributions: 0, fees: 0, marketMovement: 700, folio: "123",
    historyBasis: "saved_entries", basisNote: "Based on current entries: saved units and purchase date; not a verified ledger." };
  const base = { holdings: [], performancePositions: [], totalValue: 0, entityBreakdown: {}, portfolioCount: 1 };
  let historyRequests = 0;
  await page.route("**/api/portfolios/mf-consolidated*", route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has("historyFrom")) historyRequests++;
    return route.fulfill({ json: { ...base, ...(params.has("historyFrom") ? { [asset === "etfs" ? "datedEtfHistory" : "datedHistory"]: {
      from: params.get("historyFrom"), to: params.get("historyTo"), investments: [row,
        { ...row, key: "exited", name: "Redeemed Equity Fund", closingUnits: 0, endValue: 0, currentHoldingId: null },
        { ...row, key: "gap", name: "Pending NAV Fund", currentHoldingId: null,
          status: historyRequests === 1 ? "unavailable" : "ok", closingUnits: historyRequests === 1 ? null : 80,
          retryable: historyRequests === 1, reasons: historyRequests === 1 ? ["NAV lookup temporarily failed. Retry pending NAV lookups."] : [] },
        { ...row, key: "other", entityId: "b", entityName: "Owner B", name: "Other Owner Fund", endValue: 99999 }],
    } } : {}) } });
  });
  await page.goto("/asset-entry-menu-test.html");
   await page.getByTestId("fixture-asset").selectOption(asset);
  await page.getByTestId("select-mf-scope").click();
  await page.getByRole("option", { name: "Owner A", exact: true }).click();
  const panel = page.getByTestId("dated-mf-history");
  await panel.locator("summary").click();
  await expect(panel.locator("summary")).toContainText(asset === "etfs" ? "Equity ETFs bridge" : "Equity Mutual Funds bridge");
  if (asset === "etfs") await expect(panel).toContainText("not exchange execution prices");
  await panel.getByLabel("Fund history to date").fill("2026-09-01");
  await panel.getByRole("button", { name: "Show fund history", exact: true }).click();
  await expect(panel).toContainText("Known subtotal — 1 unresolved");
  await expect(panel).toContainText("NAV lookup temporarily failed.");
  await expect(panel).not.toContainText("Other Owner Fund");
  await expect(panel.getByTestId("mf-saved-entry-basis")).toContainText("3 positions use saved entries");
  await expect(panel).toContainText("Saved entries");
  const attention = panel.getByTestId("mf-unresolved-summary");
  await expect(attention).toContainText("Pending NAV Fund");
  await expect(attention).toContainText("NAV lookup temporarily failed.");
  await expect(attention).toContainText("not confirmed missing prices");
  await expect(attention).not.toContainText("Other Owner Fund");
  const mobile = panel.getByTestId("mf-history-mobile");
  const desktop = panel.getByTestId("mf-history-desktop");
  if (width < 768) {
    await expect(mobile).toBeVisible();
    await expect(desktop).toBeHidden();
    await expect(mobile.locator("article").first()).toContainText("INR 1,600");
    await expect(mobile).not.toContainText("not a verified ledger");
    const fits = await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1);
    expect(fits).toBe(true);
    const dateBox = await panel.getByLabel("Fund history to date").boundingBox();
    const buttonBox = await panel.getByRole("button", { name: "Show fund history", exact: true }).boundingBox();
    expect(buttonBox!.y).toBeGreaterThanOrEqual(dateBox!.y + dateBox!.height);
    await panel.screenshot({ path: "/tmp/mf-dated-history-mobile.png" });
  } else {
    await expect(desktop).toBeVisible();
    await expect(mobile).toBeHidden();
  }
  await panel.getByRole("button", { name: "Retry pending NAV lookups", exact: true }).click();
  await expect(panel).toContainText("Current-entry report total");
  await expect(attention).toHaveCount(0);
  await expect(panel).not.toContainText("Other Owner Fund");
  await panel.getByRole("button", { name: "Movement bridge", exact: true }).click();
  await panel.getByRole("button", { name: "Show fund history", exact: true }).click();
  await expect(panel).toContainText("Redeemed Equity Fund");
  await expect(panel).toContainText("Switch in / out");
  if (width < 768) {
    for (const label of ["Opening units", "Closing units", "Opening value", "Closing value",
      "Purchases (incl. reinvestments)", "Redemptions", "Switch in / out", "Distributions / fees", "Market / other movement"]) {
      await expect(mobile.locator("article").first()).toContainText(label);
    }
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await expect(panel.getByTestId("mf-current-comparison")).toContainText("1 current positions reconcile");
  await page.screenshot({ path: "/tmp/mf-dated-history-ui.png", fullPage: true });
  await panel.getByLabel("Fund history to date").fill("2026-08-01");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Show fund history", exact: true })).toBeDisabled();
});