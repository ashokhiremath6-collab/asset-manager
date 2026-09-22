import { expect, test } from "@playwright/test";

for (const width of [390, 1280]) {
  test(`private-equity report shows native-currency dated evidence and gaps at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-09-22T12:00:00Z"));
    const row = {
      key: "fund",
      name: "Example Growth Fund",
      assetClass: "PRIVATE_EQUITY",
      currency: "USD",
      entityId: "owner",
      entityName: "Owner",
      status: "ok",
      reasons: [],
      currentValue: 900,
      startValue: 1000,
      endValue: 900,
      startValuationDate: "2026-08-31",
      endValuationDate: "2026-09-21",
      invested: 205,
      withdrawn: 210,
      gain: -95,
      irrPct: null,
      flows: [],
      contributions: 200,
      capitalReturned: 120,
      netIncome: 90,
      grossIncome: 100,
      withholdingTax: 10,
      taxPayments: 5,
    };
    let fail = true;
    await page.route("**/api/**", route => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path === "/api/user") {
        return route.fulfill({ json: { id: "fixture", username: "fixture" } });
      }
      if (path === "/api/workspace/revision") {
        return route.fulfill({ json: { scope: "fixture", revision: "0" } });
      }
      if (path === "/api/entities") {
        return route.fulfill({ json: [{ id: "owner", name: "Owner" }] });
      }
      if (path === "/api/family-groups") {
        return route.fulfill({ json: { groups: [], members: [] } });
      }
      if (path === "/api/private-equity/history") {
        if (fail) {
          fail = false;
          return route.fulfill({
            status: 500,
            json: { message: "History temporarily unavailable. Retry." },
          });
        }
        return route.fulfill({
          json: {
            from: url.searchParams.get("from"),
            to: url.searchParams.get("to"),
            investments: [
              row,
              {
                ...row,
                key: "gap",
                name: "Fund requiring valuation",
                status: "unavailable",
                startValue: null,
                endValue: null,
                gain: null,
                reasons: ["Recorded fund valuation unavailable. Add an exact statement NAV."],
              },
            ],
          },
        });
      }
      if (path === "/api/private-equity/summary") {
        return route.fulfill({ json: { totalsByCurrency: [], totalFunds: 0 } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto("/private-equity");
    const panel = page.getByTestId("private-equity-history");
    await panel.locator("summary").click();
    await expect(panel).toContainText("cumulative distributions, TVPI and reported XIRR are not period evidence");
    await panel.getByRole("button", { name: "Movement bridge", exact: true }).click();
    await panel.getByLabel("Private equity from date").fill("2026-08-31");
    await panel.getByLabel("Private equity to date").fill("2026-09-21");
    await panel.getByRole("button", { name: "Show private-equity history", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("History temporarily unavailable");
    await panel.getByRole("button", { name: "Show private-equity history", exact: true }).click();
    await expect(panel).toContainText("Known subtotal — 1 unresolved");
    await expect(panel).toContainText("Gain after recorded distributions and tax payments: USD -95");
    const first = panel.getByTestId("private-equity-history-row").first();
    for (const label of [
      "Capital calls / contributions",
      "Capital returned",
      "Net income distributions",
      "Gross income recorded",
      "Tax withheld",
      "Separate tax payments",
    ]) {
      await expect(first).toContainText(label);
    }
    await expect(panel).toContainText("Fund requiring valuation");
    await expect(panel).toContainText("Unresolved — excluded from subtotal");
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await panel.getByLabel("Private equity to date").fill("2026-08-01");
    await expect(panel.getByRole("button", {
      name: "Show private-equity history",
      exact: true,
    })).toBeDisabled();
    await expect(panel.getByRole("alert")).toContainText("Choose valid dates");
  });
}