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
      issues: ["Fixture bank: missing supported closing value."] } });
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
  await page.getByText("Review gaps, asset classes & valuation source dates", { exact: true }).click();
  await expect(page.getByText("Fixture bank: missing supported closing value.")).toBeVisible();
});
