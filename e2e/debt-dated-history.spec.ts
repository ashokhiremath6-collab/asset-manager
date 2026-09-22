import { expect, test } from "@playwright/test";

for (const asset of ["debt", "short-term"]) for (const width of [390, 1280]) test(`${asset} dated positions and movement report at ${width}px`, async ({ page }) => {
  const title = asset === "debt" ? "Debt Funds" : "Short-Term Funds";
  await page.setViewportSize({ width, height: 844 });
  await page.clock.setFixedTime(new Date("2026-09-22T12:00:00Z"));
  const row = { key: "debt", name: "Example Bond Fund", assetClass: "DEBT_FUND", entityId: "owner", entityName: "Owner",
    currency: "INR", status: "ok", reasons: [], historyBasis: "saved_entries",
    currentHoldingId: "debt", currentUnits: 80.125, currentValue: 1602.5, currentDate: "2026-09-18",
    openingUnits: 100.125, closingUnits: 80.125, startValue: 1001.25, endValue: 1602.5,
    startValuationDate: "2026-09-01", endValuationDate: "2026-09-18",
    invested: 0, withdrawn: 300, gain: 901.25, purchases: 0, redemptions: 300,
    switchIn: 0, switchOut: 0, distributions: 0, fees: 0, marketMovement: 901.25, flows: [] };
  const requests: string[] = [];
  await page.route("**/api/**", route => {
    const u = new URL(route.request().url()), path = u.pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "fixture", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Owner" }] });
    if (path === "/api/portfolios/mf-consolidated") return route.fulfill({ json: { holdings: [] } });
    if (path === `/api/${asset}-funds/history`) {
      requests.push(u.search);
      return route.fulfill({ json: { from: u.searchParams.get("from"), to: u.searchParams.get("to"), investments: [
        row, { ...row, key: "missing", name: "Debt history needing review", status: "unavailable",
          startValue: null, endValue: null, historyBasis: "ledger",
          reasons: ["Recorded debt cash flows lack verified unit movements."] },
      ] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto(`/${asset}-funds`);
  const panel = page.getByTestId("dated-mf-history");
  await panel.locator("summary").click();
  await expect(panel.locator("summary")).toHaveText(`Historical positions & ${title} bridge`);
  await expect(panel).toContainText(asset === "debt" ? "cash-flow-only entries cannot establish units" : "Removing an entry is not a sale");
  await panel.getByLabel("Fund history to date").fill("2026-09-18");
  await panel.getByRole("button", { name: "Show fund history", exact: true }).click();
  await expect(panel).toContainText("Known subtotal — 1 unresolved");
  await expect(panel).toContainText("Recorded debt cash flows lack verified unit movements.");
  await expect(panel).toContainText("1 positions use saved entries");
  await panel.getByRole("button", { name: "Movement bridge", exact: true }).click();
  await panel.getByLabel("Fund history from date").fill("2026-09-01");
  await panel.getByLabel("Fund history to date").fill("2026-09-18");
  await panel.getByRole("button", { name: "Show fund history", exact: true }).click();
  await expect(panel).toContainText("2026-09-01 → 2026-09-18");
  expect(requests.some(q => q.includes("from=2026-09-01") && q.includes("to=2026-09-18"))).toBe(true);
  if (width < 768) {
    await expect(panel.getByTestId("mf-history-mobile")).toBeVisible();
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const bounds = await panel.boundingBox();
    expect(bounds!.width).toBeLessThanOrEqual(width);
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  } else await expect(panel.getByTestId("mf-history-desktop")).toBeVisible();
  await panel.locator("summary").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `/tmp/${asset}-history-${width}.png` });
});