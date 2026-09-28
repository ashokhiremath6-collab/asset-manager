import { expect, test } from "@playwright/test";
for (const width of [390, 1280]) test(`promoter evidence bridge at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.clock.setFixedTime(new Date("2026-09-22T12:00:00Z"));
  const row = { key: "promoter", name: "Example Ltd", assetClass: "PROMOTER", currency: "INR",
    entityId: "owner", entityName: "Owner", status: "ok", reasons: [], currentValue: 1100,
    startValue: 1000, endValue: 1100, startValuationDate: "2026-08-31", endValuationDate: "2026-09-21",
    invested: 105, withdrawn: 140, gain: 135, irrPct: null, flows: [], contributions: 100,
    salesAndCapitalReturned: 50, netIncome: 90, grossIncome: 100, withholdingTax: 10, taxPayments: 5 };
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "fixture", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Owner" }] });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/promoter-investments/history") return route.fulfill({ json: {
      from: url.searchParams.get("from"), to: url.searchParams.get("to"), investments: [row,
        { ...row, key: "gap", name: "Missing mark", status: "unavailable",
          startValue: null, endValue: null, gain: null, reasons: ["Recorded value unavailable."] }] } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/promoter-investments");
  const panel = page.getByTestId("promoter-history");
  await panel.locator("summary").click();
  await expect(panel).toContainText("Units, prices, purchase value, current value, reported XIRR and edit dates are not period evidence");
  await panel.getByRole("button", { name: "Movement bridge", exact: true }).click();
  await panel.getByLabel("Promoter Investments from date").fill("2026-08-31");
  await panel.getByLabel("Promoter Investments to date").fill("2026-09-21");
  await panel.getByRole("button", { name: "Show Promoter Investments history", exact: true }).click();
  await expect(panel).toContainText("Known subtotal — 1 unresolved");
  await expect(panel).toContainText("Gain after recorded movements: INR 135");
  await expect(panel).toContainText("Unresolved — excluded from subtotal");
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});