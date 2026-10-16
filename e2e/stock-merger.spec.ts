import { expect, test } from "@playwright/test";

for (const mode of ["EXISTING", "RECEIVED", "DEMERGER", "HISTORICAL_DEMERGER"]) {
  test(`merger entry ${mode} reviews non-cash cost, preserves a failed draft and supports undo`, async ({ page }) => {
    const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
    const historical = mode === "HISTORICAL_DEMERGER";
    const holding = { id: "old", snapshotId: "snapshot", companyName: "Old Company", ticker: "OLDCO",
      entityId: "owner", quantity: historical ? 200 : 100, currentValue: 1000,
      purchaseValue: historical ? 2000 : 1000, purchaseDate: "2025-06-01", currency: "INR", version: 0 };
    let events: any[] = [];
    let attempts = 0;
    const bodies: any[] = [];
    await page.route("**/api/**", route => route.fulfill(json([])));
    await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({ currencies: [] })));
    await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner", name: "Owner A" }])));
    await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
    await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "direct", name: "Direct Stocks", type: "DIRECT_EQUITY" }])));
    await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{ id: "snapshot", asOfDate: "2026-07-31", totalValue: 1000 }])));
    await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json([holding])));
    await page.route("**/api/portfolios/direct/stock-mergers", async route => {
      if (route.request().method() === "GET") return route.fulfill(json({ holdings: [holding], events, portfolioOwnerId: null }));
      const body = route.request().postDataJSON();
      bodies.push(body);
      attempts++;
      if (attempts === 1) return route.fulfill({ ...json({ message: "Temporary save failure; retry your reviewed entry." }), status: 409 });
      events = [{ id: body.requestId, input: body, status: "APPLIED" }];
      return route.fulfill(json({ eventId: body.requestId }));
    });
    await page.route("**/api/portfolios/direct/stock-mergers/*", route => {
      expect(route.request().method()).toBe("DELETE");
      events = events.map(e => ({ ...e, status: "UNDONE" }));
      return route.fulfill(json({ ok: true }));
    });
    await page.route("**/api/portfolios/direct/stock-mergers/demerger-preview?*", route =>
      route.fulfill(json({ eligibleQuantity: 100, eligibleCost: 1000, purchaseDate: "2025-06-01",
        currentQuantity: historical ? 200 : 100, sourceCurrentCost: historical ? 1700 : 700,
        receivingCurrentQuantity: 200, receivingCurrentCost: 300,
        eligibilityVersion: "fixture-review", targetEligibilityVersion: "NONE",
        verifiedHistory: true, latestTradeDate: "2026-08-01" })));
    await page.goto("/direct-stocks-scope-test.html");
    await page.locator("summary").filter({ hasText: "Add / update" }).click();
    await page.getByTestId("button-merger-shares").click();
    const demerger = mode === "DEMERGER" || historical;
    if (demerger) {
      await page.getByRole("combobox", { name: "Corporate action" }).click();
      await page.getByRole("option", { name: "Demerger — retain original shares" }).click();
      await expect(page.getByRole("combobox", { name: "Merger entry type" })).toHaveCount(0);
    }
    if (mode === "EXISTING" || demerger) {
      await page.getByRole("combobox", { name: "Original holding", exact: true }).selectOption("old");
      await expect(page.getByLabel(demerger ? "Current original shares (eligibility reconstructed at review)" : "Old shares surrendered", { exact: true })).toBeDisabled();
    } else {
      await page.getByRole("combobox", { name: "Merger entry type" }).click();
      await page.getByRole("option", { name: "Old holding is not in the app" }).click();
      await page.getByRole("combobox", { name: "Merger owner" }).click();
      await page.getByRole("option", { name: "Owner A", exact: true }).click();
      await page.getByLabel("Original company", { exact: true }).fill("Predecessor not recorded");
      await page.getByLabel("Old shares surrendered", { exact: true }).fill("100");
      await page.getByLabel("Original total acquisition cost", { exact: true }).fill("1000");
      await page.getByLabel("Original purchase date", { exact: true }).fill("2025-06-01");
    }
    await page.getByLabel("Receiving company", { exact: true }).fill("Receiving Company");
    await page.getByLabel("Receiving ticker", { exact: true }).fill("RECEIVE");
    await page.getByLabel("Ratio: receive new shares", { exact: true }).fill("2");
    await page.getByLabel("Actual new shares allotted", { exact: true }).fill("200");
    await page.getByLabel(demerger ? "Demerger / allotment date" : "Merger / allotment date", { exact: true }).fill("2026-08-01");
    await page.getByLabel("Valuation date", { exact: true }).fill("2026-08-02");
    await page.getByLabel("Receiving share price at valuation date", { exact: true }).fill("20");
    if (demerger) {
      await page.getByRole("button", { name: "Review demerger", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("eligibility / record date");
      expect(bodies).toHaveLength(0);
      await page.getByLabel("Eligibility / record date", { exact: true }).fill("2026-07-22");
      await page.getByRole("button", { name: "Review demerger", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("published acquisition-cost percentage");
      expect(bodies).toHaveLength(0);
      await page.getByLabel("Published cost allocation to new company (%)", { exact: true }).fill("30");
      await page.getByLabel("Original share price at valuation date", { exact: true }).fill("8");
      await page.getByLabel("Reference / notes", { exact: true }).fill("Published company allocation notice");
    }
    await page.getByRole("button", { name: demerger ? "Review demerger" : "Review merger", exact: true }).click();
    await expect(page.getByText(demerger ? /Cost carried forward: INR 300/ : /Cost carried forward: INR 1,000/)).toBeVisible();
    if (demerger) {
      await expect(page.getByText(/Cost retained in original company: INR 700/)).toBeVisible();
      await expect(page.getByText(/100 shares eligible on the record date; plus/)).toBeVisible();
      await expect(page.getByTestId("demerger-eligibility-review")).toContainText("2026-07-22");
      await expect(page.getByTestId("demerger-eligibility-review")).toContainText("2026-08-01");
      await expect(page.getByTestId("demerger-eligibility-review")).toContainText("Sales after that date do not reduce");
      await expect(page.getByText(historical ? /Current original shares retained: 200/ : /Current original shares retained: 100/)).toBeVisible();
      if (historical) await expect(page.getByText(/Original basis after replaying later trades: INR 1,700/)).toBeVisible();
    }
    await expect(page.getByText(demerger ? /Allocation-attributed XIRR uses evidenced original payments/ : /Per-security XIRR is shown as unavailable/)).toBeVisible();
    await page.getByTestId("button-confirm-merger").click();
    await expect(page.getByRole("alert")).toContainText("Temporary save failure");
    await page.getByTestId("button-confirm-merger").click();
    await expect(page.getByText("Recorded mergers / demergers", { exact: true })).toBeVisible();
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[0].mode).toBe(demerger ? "EXISTING" : mode);
    expect(bodies[0].sourceHoldingId).toBe(mode === "EXISTING" || demerger ? "old" : null);
    expect(bodies[0].actionType).toBe(demerger ? "DEMERGER" : "MERGER");
    if (demerger) {
      expect(bodies[0].costAllocationPercent).toBe(30);
      expect(bodies[0].originalMarketPrice).toBe(8);
      expect(bodies[0].eligibilityVersion).toBe("fixture-review");
      expect(bodies[0].eligibilityDate).toBe("2026-07-22");
      expect(bodies[0].oldQuantity).toBe(100);
      expect(bodies[0].originalCost).toBe(1000);
    }
    await page.getByRole("button", { name: "Merger actions", exact: true }).click();
    await page.getByRole("menuitem", { name: demerger ? "Undo demerger" : "Undo merger", exact: true }).click();
    await page.getByRole("button", { name: demerger ? "Undo demerger" : "Undo merger", exact: true }).click();
    await expect(page.getByText(/Receiving Company.*Undone/)).toBeVisible();
  });
}

test("demerger original-company search reaches Triveni after a long holding list", async ({ page }) => {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const holdings = Array.from({ length: 100 }, (_, i) => ({
    id: `holding-${i}`, companyName: `Company ${i}`, entityId: "owner", quantity: 100,
    purchaseValue: 1000, purchaseDate: "2025-06-01", currency: "INR", version: 0,
  }));
  holdings.push({ ...holdings[0], id: "triveni", companyName: "Triveni Engineering", quantity: 750 });
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({ currencies: [] })));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner", name: "Owner A" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([{ id: "direct", name: "Direct Stocks", type: "DIRECT_EQUITY" }])));
  await page.route("**/api/portfolios/direct/snapshots", route => route.fulfill(json([{ id: "snapshot", asOfDate: "2026-07-31", totalValue: 1000 }])));
  await page.route("**/api/snapshots/snapshot/holdings", route => route.fulfill(json(holdings)));
  await page.route("**/api/portfolios/direct/stock-mergers", route =>
    route.fulfill(json({ holdings, events: [], portfolioOwnerId: null })));
  await page.goto("/direct-stocks-scope-test.html");
  await page.locator("summary").filter({ hasText: "Add / update" }).click();
  await page.getByTestId("button-merger-shares").click();
  await page.getByRole("combobox", { name: "Corporate action" }).click();
  await page.getByRole("option", { name: "Demerger — retain original shares" }).click();
  const picker = page.getByRole("combobox", { name: "Original holding", exact: true });
  await expect(picker.locator("option")).toHaveCount(102);
  const search = page.getByRole("textbox", { name: "Search original holdings" });
  await search.fill("TRIVENI");
  await expect(picker.locator("option")).toHaveCount(2);
  await picker.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await expect(picker).toHaveValue("triveni");
  await expect(page.getByLabel("Original company", { exact: true })).toHaveValue("Triveni Engineering");
  await expect(page.getByLabel("Current original shares (eligibility reconstructed at review)", { exact: true })).toHaveValue("750");
  await search.fill("not a holding");
  await expect(page.getByRole("status")).toContainText("No matching holding");
  await expect(picker).toHaveValue("triveni");
  await search.fill("owner a");
  await expect(picker.locator("option")).toHaveCount(102);
});