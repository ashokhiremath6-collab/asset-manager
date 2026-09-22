import { expect, test } from "@playwright/test";

for (const width of [390, 1280]) {
  test(`investment insurance history excludes protection and shows evidence gaps at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-09-22T12:00:00Z"));
    const row = {
      key: "policy", name: "Investment Plan", assetClass: "INSURANCE_INVESTMENT", currency: "INR",
      entityId: "owner", entityName: "Owner", status: "ok", reasons: [], currentValue: 1100,
      archived: false, startValue: 1000, endValue: 1100,
      startValuationDate: "2026-08-31", endValuationDate: "2026-09-21",
      invested: 105, withdrawn: 140, gain: 135, irrPct: null, flows: [],
      contributions: 100, capitalReturned: 50, netIncome: 90,
      grossIncome: 100, withholdingTax: 10, taxPayments: 5,
    };
    let fail = true;
    await page.route("**/api/**", route => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path === "/api/user") return route.fulfill({ json: { id: "fixture", username: "fixture" } });
      if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
      if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Owner" }] });
      if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
      if (path === "/api/insurance-policies/investment-history") {
        if (fail) {
          fail = false;
          return route.fulfill({ status: 500, json: { message: "History temporarily unavailable. Retry." } });
        }
        return route.fulfill({ json: {
          from: url.searchParams.get("from"), to: url.searchParams.get("to"), investments: [
            row,
            { ...row, key: "gap", name: "Policy requiring valuation", status: "unavailable",
              startValue: null, endValue: null, gain: null,
              reasons: ["Recorded investment-policy valuation unavailable. Add an exact dated valuation."] },
          ],
        } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto("/insurance-policies");
    const panel = page.getByTestId("insurance-investment-history");
    await panel.locator("summary").click();
    await expect(panel).toContainText("Protection cover is excluded");
    await expect(panel).toContainText("Premium amount/frequency, cover, policy dates, units, NAV, maturity, status and document dates are not period evidence");
    await panel.getByRole("button", { name: "Movement bridge", exact: true }).click();
    await panel.getByLabel("Investment insurance from date").fill("2026-08-31");
    await panel.getByLabel("Investment insurance to date").fill("2026-09-21");
    await panel.getByRole("button", { name: "Show investment-policy history", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("History temporarily unavailable");
    await panel.getByRole("button", { name: "Show investment-policy history", exact: true }).click();
    await expect(panel).toContainText("Known subtotal — 1 unresolved");
    await expect(panel).toContainText("Gain after recorded policy movements: INR 135");
    const first = panel.getByTestId("insurance-investment-history-row").first();
    for (const label of [
      "Recorded premiums / contributions", "Withdrawals / surrender / benefits recorded",
      "Net policy income", "Gross income recorded", "Tax withheld", "Separate tax payments",
    ]) await expect(first).toContainText(label);
    await expect(panel).toContainText("Policy requiring valuation");
    await expect(panel).toContainText("Unresolved — excluded from subtotal");
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await panel.getByLabel("Investment insurance to date").fill("2026-08-01");
    await expect(panel.getByRole("button", { name: "Show investment-policy history", exact: true })).toBeDisabled();
    await expect(panel.getByRole("alert")).toContainText("Choose valid dates");
  });
}