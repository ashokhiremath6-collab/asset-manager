import { expect, test } from "@playwright/test";

for (const width of [390, 1280]) {
  test(`real-estate history shows exact evidence and gaps at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-09-22T12:00:00Z"));
    const row = {
      key: "home", name: "Example Property", assetClass: "REAL_ESTATE", currency: "INR",
      entityId: "owner", entityName: "Owner", status: "ok", reasons: [], currentValue: 1100,
      startValue: 1000, endValue: 1100, startValuationDate: "2026-08-31", endValuationDate: "2026-09-21",
      invested: 130, withdrawn: 140, gain: 110, irrPct: null, flows: [],
      acquisitions: 100, capitalImprovements: 25, capitalReturned: 50,
      netIncome: 90, grossIncome: 100, withholdingTax: 10, taxPayments: 5,
    };
    let fail = true;
    await page.route("**/api/**", route => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path === "/api/user") return route.fulfill({ json: { id: "fixture", username: "fixture" } });
      if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
      if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Owner" }] });
      if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
      if (path === "/api/real-estate/history") {
        if (fail) {
          fail = false;
          return route.fulfill({ status: 500, json: { message: "History temporarily unavailable. Retry." } });
        }
        return route.fulfill({ json: {
          from: url.searchParams.get("from"), to: url.searchParams.get("to"), investments: [
            row,
            { ...row, key: "gap", name: "Property requiring valuation", status: "unavailable",
              startValue: null, endValue: null, gain: null,
              reasons: ["Recorded property valuation unavailable. Add an exact dated valuation."] },
          ],
        } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto("/real-estate");
    const panel = page.getByTestId("real-estate-history");
    await panel.locator("summary").click();
    await expect(panel).toContainText("monthly rent, loan outstanding, status and edit timestamps are not period evidence");
    await panel.getByRole("button", { name: "Movement bridge", exact: true }).click();
    await panel.getByLabel("Real estate from date").fill("2026-08-31");
    await panel.getByLabel("Real estate to date").fill("2026-09-21");
    await panel.getByRole("button", { name: "Show real-estate history", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("History temporarily unavailable");
    await panel.getByRole("button", { name: "Show real-estate history", exact: true }).click();
    await expect(panel).toContainText("Known subtotal — 1 unresolved");
    await expect(panel).toContainText("Gain after recorded property movements: INR 110");
    const first = panel.getByTestId("real-estate-history-row").first();
    for (const label of [
      "Acquisitions / contributions", "Capital improvements", "Capital / sale proceeds recorded",
      "Net property income", "Gross income recorded", "Tax withheld", "Separate tax payments",
    ]) await expect(first).toContainText(label);
    await expect(panel).toContainText("Property requiring valuation");
    await expect(panel).toContainText("Unresolved — excluded from subtotal");
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await panel.getByLabel("Real estate to date").fill("2026-08-01");
    await expect(panel.getByRole("button", { name: "Show real-estate history", exact: true })).toBeDisabled();
    await expect(panel.getByRole("alert")).toContainText("Choose valid dates");
  });
}