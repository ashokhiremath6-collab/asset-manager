import { expect, test } from "@playwright/test";
for (const width of [390, 1280]) test(`private investment evidence bridge at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.clock.setFixedTime(new Date("2026-09-22T12:00:00Z"));
  const row = { key: "pi", name: "Example Co", assetClass: "PRIVATE_INVESTMENT", currency: "USD",
    entityId: "owner", entityName: "Owner", status: "ok", reasons: [], currentValue: 1100,
    startValue: 1000, endValue: 1100, startValuationDate: "2026-08-31", endValuationDate: "2026-09-21",
    invested: 105, withdrawn: 140, gain: 135, irrPct: null, flows: [], contributions: 100,
    capitalReturned: 50, netIncome: 90, grossIncome: 100, withholdingTax: 10, taxPayments: 5 };
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "fixture", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Owner" }] });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/private-investments/history") return route.fulfill({ json: {
      from: url.searchParams.get("from"), to: url.searchParams.get("to"), investments: [row,
        { ...row, key: "gap", name: "Missing mark", status: "unavailable", startValue: null,
          endValue: null, gain: null, reasons: ["Recorded valuation unavailable."] }] } });
    if (path === "/api/private-investments/summary") return route.fulfill({ json: {} });
    return route.fulfill({ json: [] });
  });
  await page.goto("/private-investments");
  const panel = page.getByTestId("private-investment-history");
  await panel.locator("summary").click();
  await expect(panel).toContainText("units, prices, stake, status, exit fields, MOIC and reported XIRR are not period evidence");
  await panel.getByRole("button", { name: "Movement bridge", exact: true }).click();
  await panel.getByLabel("Private investment from date").fill("2026-08-31");
  await panel.getByLabel("Private investment to date").fill("2026-09-21");
  await panel.getByRole("button", { name: "Show private-investment history", exact: true }).click();
  await expect(panel).toContainText("Known subtotal — 1 unresolved");
  await expect(panel).toContainText("Gain after recorded movements: USD 135");
  await expect(panel).toContainText("Unresolved — excluded from subtotal");
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const bounds = await panel.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
});