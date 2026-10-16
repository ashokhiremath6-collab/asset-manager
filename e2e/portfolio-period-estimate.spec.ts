import { expect, test } from "@playwright/test";

const result = {
  startDate: "2026-04-01", endDate: "2026-10-01", openingDate: "2026-03-31", closingDate: "2026-09-30",
  monthlyWithdrawal: 3_000_000, withdrawals: [
    { date: "2026-04-30", amount: 3_000_000 }, { date: "2026-05-31", amount: 3_000_000 },
    { date: "2026-06-30", amount: 3_000_000 }, { date: "2026-07-31", amount: 3_000_000 },
    { date: "2026-08-31", amount: 3_000_000 }, { date: "2026-09-30", amount: 3_000_000 },
  ], withdrawalTotal: 18_000_000, openingValue: 100_000_000, closingValue: 92_000_000,
  knownOpeningSubtotal: 100_000_000, knownClosingSubtotal: 92_000_000,
  gain: 10_000_000, irrPct: 23.12, complete: true, issues: [], classes: [], valuationRows: [], openingSource: null,
};

test("Calculate spins during a request, refreshes unchanged dates, and accepts a mid-month close", async ({ page }) => {
  let calls = 0;
  let release: (() => void) | undefined;
  await page.route("**/api/dashboard/portfolio-estimate?*", async route => {
    calls++;
    await new Promise<void>(resolve => { release = resolve; });
    const endDate = new URL(route.request().url()).searchParams.get("endDate")!;
    await route.fulfill({ json: { ...result, endDate,
      closingDate: endDate === "2026-10-01" ? "2026-09-30" : endDate } });
  });
  await page.goto("/portfolio-period-estimate-test.html");
  await page.getByTestId("portfolio-period-estimate").locator("summary").first().click();
  const button = page.getByRole("button", { name: "Calculate", exact: true });
  await button.click();
  await expect(page.getByTestId("portfolio-calculation-spinner")).toBeVisible();
  await expect(page.getByRole("button", { name: "Calculating…" })).toBeDisabled();
  await expect(page.getByRole("status")).toContainText("Calculating portfolio values");
  await expect.poll(() => calls).toBe(1);
  release!();
  await expect(button).toBeEnabled();
  await expect(page.getByTestId("portfolio-calculation-spinner")).toHaveCount(0);
  await button.click();
  await expect.poll(() => calls).toBe(2);
  await expect(page.getByTestId("portfolio-calculation-spinner")).toBeVisible();
  release!();
  await expect(button).toBeEnabled();
  await page.getByLabel("Requested closing boundary date").fill("2026-10-15");
  await button.click();
  await expect.poll(() => calls).toBe(3);
  release!();
  await expect(button).toBeEnabled();
  await expect(page.getByRole("table").first()).toContainText("15-10-26");
});

test("calculation is explicit, dates are validated, and six expense receipts are visible", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/dashboard/portfolio-estimate?*", route => {
    requests.push(route.request().url());
    return route.fulfill({ json: result });
  });
  await page.goto("/portfolio-period-estimate-test.html");
  const panel = page.getByTestId("portfolio-period-estimate");
  await expect(panel).toBeVisible();
  expect(requests).toHaveLength(0);
  await panel.locator("summary").first().click();
  await expect(page.getByRole("button", { name: "Calculate", exact: true })).toBeVisible();
  expect(requests).toHaveLength(0);
  await page.getByLabel("Requested opening boundary date").fill("2026-04-02");
  await expect(page.getByRole("button", { name: "Calculate", exact: true })).toBeDisabled();
  await page.getByLabel("Requested opening boundary date").fill("2026-04-01");
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.getByText("23.12%")).toBeVisible();
  const reference = page.getByTestId("portfolio-current-value-reference");
  await expect(reference).toContainText("₹12.00 Cr");
  await expect(reference).toContainText("₹2.80 Cr");
  await expect(reference).toContainText("not substituted into historical XIRR");
  expect(new URL(requests[0]).searchParams.get("endDate")).toBe("2026-10-01");
  await page.getByText("Audit monthly expense receipts (6)", { exact: true }).click();
  await expect(page.getByText("Audit monthly expense receipts (6)", { exact: true })
    .locator("..").locator("tbody tr")).toHaveCount(6);
  await page.getByRole("button", { name: "Change scope", exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(new URL(requests[1]).searchParams.get("entityIds")).toBe("fixture-owner");
});

test("partial coverage displays an explicitly partial estimate and errors can retry", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/dashboard/portfolio-estimate?*", route => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 500, json: { message: "Temporary read failure" } });
    return route.fulfill({ json: { ...result, complete: false, includedCount: 1, excludedCount: 1,
      issues: ["Fixture bank: missing supported closing value."],
      valuationRows: [
        { key: "included", name: "Included fixture", assetClass: "PMS",
          startValue: 100, endValue: 110, startValuationDate: "2026-03-31",
          endValuationDate: "2026-09-30", reasons: [] },
        { key: "excluded", name: "Fixture bank", entityName: "Fixture owner", assetClass: "BANK_CASH",
          startValue: 100, endValue: null, startValuationDate: "2026-03-31",
          endValuationDate: null, reasons: ["Closing balance has not been supplied."] },
      ] } });
  });
  await page.goto("/portfolio-period-estimate-test.html");
  const panel = page.getByTestId("portfolio-period-estimate");
  await panel.locator("summary").first().click();
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.getByText("Temporary read failure")).toBeVisible();
  expect(calls).toBe(1);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Partial estimated annualised XIRR", { exact: true })).toBeVisible();
  await expect(page.getByText("23.12%")).toBeVisible();
  await expect(page.getByText(/Not the whole portfolio/)).toBeVisible();
  const exclusions = page.getByTestId("portfolio-excluded-investments");
  await expect(exclusions).toBeVisible();
  await expect(exclusions).toContainText("Investments excluded from XIRR (1)");
  await expect(exclusions).toContainText("Fixture bank · Fixture owner");
  await expect(exclusions).toContainText("Missing: closing value.");
  await expect(exclusions).toContainText("Closing balance has not been supplied.");
  await expect(exclusions).not.toContainText("Included fixture");
  await page.getByText("Review gaps, asset classes & valuation source dates", { exact: true }).click();
  await expect(page.getByText("Fixture bank: missing supported closing value.")).toBeVisible();
});

test("expanded report stays visible during background refresh and a failed refresh", async ({ page }) => {
  let calls = 0;
  let release: (() => void) | undefined;
  await page.route("**/api/dashboard/portfolio-estimate?*", async route => {
    calls++;
    if (calls === 2) {
      await new Promise<void>(resolve => { release = resolve; });
      return route.fulfill({ status: 503, json: { message: "Synthetic refresh failure" } });
    }
    return route.fulfill({ json: { ...result,
      classes: [{ assetClass: "PMS", startValue: 100_000_000, endValue: 92_000_000,
        startComplete: true, endComplete: true }],
      issues: ["Synthetic source-date disclosure."],
    } });
  });
  await page.goto("/portfolio-period-estimate-test.html");
  const panel = page.getByTestId("portfolio-period-estimate");
  await panel.locator("summary").first().click();
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.getByText("23.12%")).toBeVisible();
  const disclosure = page.getByText("Review gaps, asset classes & valuation source dates", { exact: true });
  await disclosure.click();
  const classTable = panel.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Asset class", exact: true }) });
  await expect(classTable).toContainText("PMS");
  await page.getByRole("button", { name: "Refresh estimate data", exact: true }).click();
  await expect.poll(() => calls).toBe(2);
  await expect(page.getByTestId("portfolio-calculation-spinner")).toBeVisible();
  await expect(page.getByText("23.12%")).toBeVisible();
  await expect(classTable).toBeVisible();
  await expect(page.getByText("Synthetic source-date disclosure.", { exact: true })).toBeVisible();
  release!();
  await expect(page.getByText("Synthetic refresh failure")).toBeVisible();
  await expect(page.getByText("23.12%")).toBeVisible();
  await expect(classTable).toBeVisible();
  await expect(panel.getByText(/last successful result is still displayed/)).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => calls).toBe(3);
  await expect(page.getByText("Synthetic refresh failure")).toHaveCount(0);
  await expect(classTable).toBeVisible();
});
