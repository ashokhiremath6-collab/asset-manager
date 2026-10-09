import { expect, test } from "@playwright/test";

test("a calculated PMS and missing ledgers do not hide other statement returns", async ({ page }) => {
  const base = { entityId: "owner", entityName: "Owner", currency: "INR", latestValue: 100,
    investedValue: 80, holdingsCount: 1, asOfDate: "2026-08-31", irr: null,
    calculationStatus: "incomplete", calculationCurrency: "INR" };
  const rows = [
    { ...base, id: "reported", name: "Reported fund", latestReported: { valuePct: 21.39, date: "2026-08-31", label: "Statement XIRR" } },
    { ...base, id: "calculated", name: "Calculated fund", calculationStatus: "ok", calculatedXirrPct: 19.25,
      calculationAsOfDate: "2026-08-31", latestReported: { valuePct: 18.68, date: "2026-07-31", label: "Statement since-inception return" } },
    { ...base, id: "zero", name: "Zero return fund", latestReported: { valuePct: 0, date: "2026-08-31", label: "Statement XIRR" } },
    { ...base, id: "missing", name: "Missing return fund" },
  ];
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === "/api/portfolios/pms-list" ? rows
      : path === "/api/entities" ? [{ id: "owner", name: "Owner" }] : [] });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("pms");
  await expect(page.getByTestId("text-pms-xirr-reported:owner")).toHaveText("21.39%");
  await expect(page.getByTestId("text-pms-xirr-calculated:owner")).toHaveText("19.25%");
  await expect(page.getByTestId("text-pms-xirr-zero:owner")).toHaveText("0.00%");
  await expect(page.getByTestId("pms-xirr-summary")).toBeVisible();
  await expect(page.getByRole("heading", { name: "PMS Portfolio XIRR" })).toBeVisible();
  await expect(page.getByTestId("text-pms-blended-xirr")).toHaveText("Unavailable");
  await expect(page.getByTestId("pms-xirr-coverage")).toContainText("0 of 4 portfolios");
  await expect(page.getByText("Combined calculated XIRR", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Complete cash-flow history is required for every portfolio in this view.").first()).toBeVisible();
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByTestId("text-pms-irr-reported")).toHaveText("21.39%");
  await expect(page.getByTestId("text-pms-irr-calculated")).toHaveText("19.25%");
  await expect(page.getByTestId("text-pms-irr-zero")).toHaveText("0.00%");
});

test("PMS summary combines dated cash flows and remains visible when empty", async ({ page }) => {
  let rows: Record<string, unknown>[] = ["Fund A", "Fund B"].map((name, i) => ({
    id: `fund-${i}`, name, entityId: "owner", entityName: "Owner", currency: "INR",
    latestValue: 110, investedValue: 100, holdingsCount: 1, irr: null,
    calculationStatus: "ok", calculationCurrency: "INR", calculationAsOfDate: i === 0 ? "2026-01-31" : "2026-02-28",
    calculatedXirrPct: 10, asOfDate: i === 0 ? "2026-01-31" : "2026-02-28",
    xirrCashFlows: [{ date: i === 0 ? "2025-01-31" : "2025-02-28", amount: -100 },
      { date: i === 0 ? "2026-01-31" : "2026-02-28", amount: 110 }],
  }));
  rows = rows.map(row => ({ ...row, xirrReview: [{
    date: row.calculationAsOfDate, calculationAsOfDate: row.calculationAsOfDate,
    calculationStatus: "ok", calculationCurrency: "INR", unavailableReason: null,
    currentValue: row.latestValue, xirrCashFlows: row.xirrCashFlows,
    includedFlowCount: 1, afterValuationFlowCount: 0, missingExtractedFlows: 0,
    unreadableFlowRows: 0, invalidFlowCount: 0, missingOpeningInvestment: false,
  }] }));
  const writes: string[] = [];
  await page.route("**/api/**", route => {
    if (route.request().method() !== "GET") writes.push(route.request().url());
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === "/api/portfolios/pms-list" ? rows
      : path === "/api/entities" ? [{ id: "owner", name: "Owner" }] : [] });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("pms");
  await expect(page.getByTestId("text-pms-blended-xirr")).toHaveText("10.00%");
  await expect(page.getByTestId("pms-xirr-coverage")).toContainText("2 of 2 portfolios");
  await expect(page.getByTestId("pms-xirr-summary")).toContainText("not an average of returns");
  await expect(page.getByTestId("pms-xirr-summary")).toContainText("2026-01-31 to 2026-02-28");
  const working = page.getByTestId("pms-xirr-review");
  await working.locator("summary").first().click();
  await expect(working.getByText("Combined calculated XIRR: 10.00%", { exact: true })).toBeVisible();
  await expect(working).toContainText("2 of 2 portfolios have calculable");
  rows = [];
  await page.reload();
  await page.getByTestId("fixture-asset").selectOption("pms");
  await expect(page.getByTestId("pms-xirr-summary")).toBeVisible();
  await expect(page.getByTestId("text-pms-blended-xirr")).toHaveText("Unavailable");
  await expect(page.getByTestId("pms-xirr-summary")).toContainText("No portfolios in this view.");
  expect(writes).toEqual([]);
});