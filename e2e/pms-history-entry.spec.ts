import { test, expect } from "@playwright/test";

for (const scenario of [
  { name: "first fund", before: 120000000, later: 40000000, total: "₹16.00 Cr", beforeText: "₹12.00 Cr", laterText: "₹4.00 Cr", value: 157700000, gain: "₹3.77 Cr" },
  { name: "Wallfort", before: 146769000, later: 20000000, total: "₹16.68 Cr", beforeText: "₹14.68 Cr", laterText: "₹2.00 Cr", value: 205700000, gain: "₹5.89 Cr" },
]) {
  test(`${scenario.name}: full ledger inflows and valuation-date performance are distinct`, async ({ page }) => {
    const flows = [
      { id: "opening", date: "2025-01-01", amount: scenario.before, type: "INVESTMENT" },
      { id: "later", date: "2026-09-16", amount: scenario.later, type: "INVESTMENT" },
    ];
    await page.route("**/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ json: path.endsWith("/real-irr") ? {
        recordedTotalInvested: scenario.before + scenario.later, recordedTotalReturned: 0,
        totalInvested: scenario.before, totalReturned: 0, afterValuationInvested: scenario.later, afterValuationReturned: 0,
        currentValue: scenario.value, absoluteGain: scenario.value - scenario.before, asOfDate: "2026-08-31",
        afterValuationFlowCount: 1, includedFlowCount: 1, calculatedXirr: 0.21, calculatedPostTaxXirr: 0.21,
        calculationStatus: "ok", rateUnit: "fraction",
      } : path.endsWith("/cash-flows") ? flows : [] });
    });
    await page.goto("/pms-history-entry-test.html?performance");
    await expect(page.getByTestId("text-metric-total-inflows")).toHaveText(scenario.total);
    await expect(page.getByTestId("text-metric-total-outflows")).toHaveText("₹0");
    await expect(page.getByTestId("text-metric-gain-(pre-tax)")).toHaveText(scenario.gain);
    const explanation = page.getByTestId("pms-valuation-cutoff");
    await expect(explanation).toContainText(`invested ${scenario.beforeText}`);
    await expect(explanation).toContainText(`${scenario.laterText} invested`);
    await expect(explanation).toContainText("not in the statement value, gain or XIRR");
    await expect(page.getByText(`Investment: ${scenario.total}`, { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(explanation).toBeVisible();
    await expect(page.getByTestId("text-metric-total-inflows")).toHaveText(scenario.total);
    await page.screenshot({ path: `/tmp/pms-totals-${scenario.name.replace(/\s+/g, "-")}.png`, fullPage: true });
  });
}

test("one-time entry reconciles full amounts, retains failed saves and sends dated events", async ({ page }) => {
  let attempts = 0;
  let body: any;
  await page.route("**/api/portfolios/fixture/cash-flows/history", route => {
    attempts++; body = route.request().postDataJSON();
    return route.fulfill({ status: attempts === 1 ? 400 : 200,
      json: attempts === 1 ? { message: "Review dates against the statement" } : { saved: 3, skipped: 0 } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pms-history-entry-test.html");
  await page.getByRole("button", { name: "Complete / review history" }).click();
  await page.getByLabel("Statement subsequent contributions (INR)").fill("50.11");
  await page.getByLabel("Statement withdrawals (INR)").fill("20.77");
  await expect(page.getByText(/remaining 50.11/)).toBeVisible();
  await page.getByRole("button", { name: "Add historical event" }).click();
  await page.getByLabel("Event 2 date").fill("2022-04-01");
  await page.getByLabel("Event 2 amount (INR)").fill("50.11");
  await page.getByRole("button", { name: "Add historical event" }).click();
  await page.getByLabel("Event 3 date").fill("2024-08-01");
  await page.getByLabel("Event 3 type").selectOption("WITHDRAWAL");
  await page.getByLabel("Event 3 amount (INR)").fill("20.77");
  await expect(page.getByText(/Amounts tally/)).toBeVisible();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Save history once" }).click();
  await expect(page.getByRole("status")).toContainText("Your entries are retained");
  await expect(page.getByLabel("Event 2 amount (INR)")).toHaveValue("50.11");
  await page.screenshot({ path: "/tmp/pms-history-entry-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Save history once" }).click();
  await expect(page.getByRole("status")).toContainText("Saved 3 events");
  expect(body.entries).toEqual([
    { date: "2020-10-07", amount: 100, type: "INVESTMENT", description: "Initial investment" },
    { date: "2022-04-01", amount: 50.11, type: "INVESTMENT", description: "" },
    { date: "2024-08-01", amount: 20.77, type: "WITHDRAWAL", description: "" },
  ]);
});