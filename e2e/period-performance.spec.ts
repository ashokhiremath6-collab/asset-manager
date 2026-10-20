import { expect, test } from "@playwright/test";

test("partial XIRR is separate from portfolio value; empty currencies and preliminary warnings do not masquerade as results", async ({ page }) => {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/period-performance/coverage*", route => route.fulfill(json({
    classes: [{ assetClass: "MUTUAL_FUND", firstData: "2026-08-02", fullFrom: null, lastData: "2026-09-30" }],
  })));
  let calls = 0;
  let release: () => void = () => {};
  await page.route("**/api/period-performance?*", async route => {
    calls++;
    await new Promise<void>(resolve => { release = resolve; });
    const investment = { key: "fund", name: "Fund with reconciled history", assetClass: "MUTUAL_FUND",
      currency: "INR", entityId: "owner", entityName: "Owner", accountId: "account", accountName: "Account",
      status: "ok", reasons: [], startValue: 100, endValue: 110, startValuationDate: "2026-08-31",
      endValuationDate: "2026-10-20", invested: 0, withdrawn: 0, gain: 10, irrPct: 98, flows: [] };
    const total = { assetClass: "ALL", currency: "INR", startValue: 100, endValue: 110, invested: 0,
      withdrawn: 0, gain: 10, irrPct: 98, investmentCount: 1, excludedCount: 1, complete: false };
    await route.fulfill(json({ startDate: "2026-09-01", openingDate: "2026-08-31", endDate: "2026-10-20",
      investments: [investment, { ...investment, key: "missing", name: "Pending dated fund",
        status: "unavailable", startValue: null, endValue: null, irrPct: null, reasons: ["Missing exact dated NAV"] }],
      totals: [total, { ...total, currency: "USD", investmentCount: 0, excludedCount: 2, irrPct: null }],
      assetClasses: [{ ...total, assetClass: "MUTUAL_FUND" },
        { ...total, assetClass: "IIFL", investmentCount: 0, irrPct: null }],
      excludedAssetClasses: [], warnings: ["Recorded monthly statement dates are retained."],
      valuationSummary: { closingBasis: "dashboard", total: { startValue: 3400000000, endValue: 3700000000 } },
    }));
  });
  const writes: string[] = [];
  page.on("request", request => { if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url()); });
  await page.goto("/period-performance-test.html");
  await expect(page.getByText("No software can reconstruct", { exact: false })).toHaveCount(0);
  await page.getByTestId("button-generate").click();
  await expect(page.getByTestId("button-generate")).toBeDisabled();
  await expect(page.getByTestId("button-generate").locator(".animate-spin")).toBeVisible();
  await expect.poll(() => calls).toBe(1);
  release();
  await expect(page.getByTestId("period-portfolio-closing")).toContainText("370.00 Cr");
  await expect(page.getByTestId("card-total-INR")).toContainText("Covered-investment XIRR");
  await expect(page.getByTestId("card-total-INR")).toContainText("not the whole portfolio");
  await expect(page.getByTestId("card-total-USD")).toHaveCount(0);
  await expect(page.getByTestId("alert-coverage")).not.toHaveAttribute("open");
  await expect(page.getByTestId("period-result-dates")).toContainText("01-09-26");
  await page.getByTestId("button-generate").click();
  await expect.poll(() => calls).toBe(2);
  release();
  await expect(page.getByTestId("period-portfolio-closing")).toBeVisible();
  await page.setViewportSize({ width: 402, height: 874 });
  await expect(page.getByTestId("period-portfolio-closing")).toBeVisible();
  expect(writes).toEqual([]);
  await page.screenshot({ path: "/tmp/period-performance-coverage.png", fullPage: true });
});
