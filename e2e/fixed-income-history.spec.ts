import { expect, test } from "@playwright/test";

for (const width of [390, 1280]) test(`fixed-income report shows dated evidence, net income and gaps at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.clock.setFixedTime(new Date("2026-09-22T12:00:00Z"));
  const row = { key: "bond", name: "Example Government Bond", assetClass: "FIXED_INCOME", currency: "INR",
    entityId: "owner", entityName: "Owner", status: "ok", reasons: [], currentValue: 850,
    startValue: 1000, endValue: 850, startValuationDate: "2026-08-31", endValuationDate: "2026-09-21",
    invested: 5, withdrawn: 290, gain: 135, flows: [], contributions: 0, principalRepaid: 200,
    netIncome: 90, grossIncome: 100, withholdingTax: 10, taxPayments: 5 };
  let fail = true;
  await page.route("**/api/**", route => {
    const u = new URL(route.request().url()), path = u.pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "fixture", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Owner" }] });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/fixed-income/history") {
      if (fail) { fail = false; return route.fulfill({ status: 500, json: { message: "History temporarily unavailable. Retry." } }); }
      return route.fulfill({ json: { from: u.searchParams.get("from"), to: u.searchParams.get("to"), investments: [
        row, { ...row, key: "gap", name: "Deposit requiring valuation", status: "unavailable",
          startValue: null, endValue: null, gain: null,
          reasons: ["Recorded valuation unavailable. Add a dated valuation using Fixed-income cash-flow entry."] },
      ] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/fixed-income");
  const panel = page.getByTestId("fixed-income-history");
  await panel.locator("summary").click();
  await expect(panel).toContainText("Coupon schedule completeness is not verified");
  await panel.getByRole("button", { name: "Movement bridge", exact: true }).click();
  await panel.getByLabel("Fixed income from date").fill("2026-08-31");
  await panel.getByLabel("Fixed income to date").fill("2026-09-21");
  await panel.getByRole("button", { name: "Show fixed-income history", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("History temporarily unavailable");
  await panel.getByRole("button", { name: "Show fixed-income history", exact: true }).click();
  await expect(panel).toContainText("Known subtotal — 1 unresolved");
  await expect(panel).toContainText("Gain after recorded net income and tax payments: INR 135");
  const first = panel.getByTestId("fixed-income-history-row").first();
  for (const label of ["Principal / capital returned", "Net income received", "Gross income recorded", "Tax withheld", "Separate tax payments"])
    await expect(first).toContainText(label);
  await expect(panel).toContainText("Deposit requiring valuation");
  await expect(panel).toContainText("Unresolved — excluded from subtotal");
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const bounds = await panel.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  await panel.locator("summary").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `/tmp/fixed-income-history-${width}.png` });
  await panel.getByLabel("Fixed income to date").fill("2026-08-01");
  await expect(panel.getByRole("button", { name: "Show fixed-income history", exact: true })).toBeDisabled();
  await expect(panel.getByRole("alert")).toContainText("Choose valid dates");
});