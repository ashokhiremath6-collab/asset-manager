import { test, expect, type Page } from "@playwright/test";

const fund = {
  id: "fund", fundName: "Test Growth Fund", entityId: "owner", fundManager: "Test manager",
  strategy: "Growth Equity", vintageYear: 2021, status: "Active", currency: "INR",
  committedCapital: 200000, calledCapital: 120000, nav: 125000, distributions: 10000,
  irr: 17.3, investmentDate: "2021-07-07", maturityDate: "2031-07-07",
  lastStatementDate: "2026-09-30", latestEntryDate: "2026-11-26", notes: "Reviewed register notes",
};

async function prepare(page: Page, options: { empty?: boolean; failHistory?: boolean; failFunds?: boolean } = {}) {
  const writes: { path: string; body: any }[] = [];
  const history: any[] = [
    { id: "old", kind: "FLOW", type: "DISTRIBUTION", date: "2026-08-01", amount: 500, description: "Original receipt" },
    { id: "replacement", kind: "FLOW", type: "DISTRIBUTION", date: "2026-08-01", amount: 600,
      entryKind: "CORRECTION", supersedesId: "old", description: "Corrected receipt" },
    { id: "reversed", kind: "FLOW", type: "INVESTMENT", date: "2026-07-01", amount: 1000, description: "Old contribution" },
    { id: "reversal", kind: "FLOW", type: "INVESTMENT", date: "2026-07-01", amount: 1000,
      entryKind: "REVERSAL", supersedesId: "reversed", description: "Reversed contribution" },
  ];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") {
      const body = request.postDataJSON();
      writes.push({ path, body });
      if (path.endsWith("/cash-flows/batch")) {
        history.push(...body.entries.map((row: any, i: number) => ({ ...row, id: `new-${i}` })));
        return route.fulfill({ json: { saved: body.entries.length } });
      }
      return route.fulfill({ status: 400, json: { message: "Unexpected write" } });
    }
    if (path === "/api/private-equity") {
      return route.fulfill(options.failFunds ? { status: 503, json: { message: "Temporary register failure" } }
        : { json: options.empty ? [] : [fund, { ...fund, id: "other", entityId: "other-owner", currency: "USD", nav: 250 }] });
    }
    if (path.endsWith("/cash-flows")) {
      return route.fulfill(options.failHistory ? { status: 503, json: { message: "Temporary history failure" } } : { json: { history } });
    }
    if (path.endsWith("/performance")) return route.fulfill({ json: {
      rateUnit: "fraction", calculatedXirr: 0.09, reportedXirr: 0.173, includedFlowCount: 3,
      asOfDate: "2026-09-30", calculationStatus: "ok", calculationBasis: "Recorded flows",
    } });
    return route.fulfill({ json: path === "/api/entities"
      ? [{ id: "owner", name: "First owner" }, { id: "other-owner", name: "Second owner" }]
      : path === "/api/private-equity/summary" ? {} : [] });
  });
  await page.goto("/asset-entry-menu-test.html");
  return writes;
}

test("default statement keeps owners separate and opens full fund information and history without writes", async ({ page }) => {
  const writes = await prepare(page);
  await page.getByTestId("fixture-asset").selectOption("privateEquity");
  await expect(page.getByTestId("button-pe-view-fund-statement")).toHaveAttribute("aria-pressed", "true");
  const table = page.getByRole("region", { name: "Fund Statement — scroll horizontally for more columns" });
  await expect(table.locator("thead th")).toHaveCount(19);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(page.getByTestId("row-fund-statement-fund")).toContainText("First owner");
  await expect(page.getByTestId("row-fund-statement-other")).toContainText("Second owner");
  await page.getByTestId("row-fund-statement-fund").getByRole("link", { name: fund.fundName }).click();
  const detail = page.getByTestId("page-private-equity-detail");
  await expect(detail.getByRole("heading", { name: fund.fundName })).toBeVisible();
  await expect(detail.getByText("Test manager", { exact: true })).toBeVisible();
  await expect(detail.getByText("Reviewed register notes")).toBeVisible();
  await expect(detail.getByText("Fund-reported XIRR · not independently verified")).toBeVisible();
  await expect(detail.getByText("+17.30%", { exact: true }).first()).toBeVisible();
  const statement = detail.getByTestId("row-fund-statement-fund");
  await expect(statement).toContainText("Latest statement 30-09-26");
  await expect(statement).not.toContainText("26-11-26");
  await expect(statement.locator("td").nth(6)).toHaveText("—"); // returned capital
  await expect(statement.locator("td").nth(7)).toHaveText("—"); // net invested capital
  const history = detail.getByRole("table").last();
  await expect(history.getByRole("row")).toHaveCount(5);
  await expect(history.getByText("Superseded", { exact: true })).toHaveCount(2);
  await expect(history.getByText("Reversal", { exact: true })).toBeVisible();
  await expect(history.getByText("Original receipt")).toBeVisible();
  expect(writes).toEqual([]);
  await page.screenshot({ path: "test-results/private-equity-fund-detail.png", fullPage: true });
  await detail.getByRole("link", { name: "Back to Private Equity" }).click();
  await expect(page.getByTestId("page-private-equity")).toBeVisible();
});

test("Sections also opens the fund page, while existing date edits remain available", async ({ page }) => {
  await prepare(page);
  await page.getByTestId("fixture-asset").selectOption("privateEquity");
  await page.getByTestId("button-pe-view-chevron").click();
  await expect(page.getByTestId("input-pe-entry-date-fund")).toBeVisible();
  await page.getByText(fund.fundName, { exact: true }).first().click();
  await expect(page.getByTestId("page-private-equity-detail")).toBeVisible();
});

test("the existing cash-flow editor saves once and refreshes history on the fund page", async ({ page }) => {
  const writes = await prepare(page);
  await page.getByTestId("fixture-asset").selectOption("privateEquityDetail");
  await page.getByRole("button", { name: "Record / correct cash flows" }).click();
  await page.getByTestId("input-cash-flow-date").fill("01-09-26");
  await page.getByTestId("input-cash-flow-amount").fill("700");
  await page.getByTestId("input-cash-flow-description").fill("Added from fund page");
  await page.getByTestId("button-stage-cash-flow").click();
  await page.getByTestId("button-save-cash-flow-batch").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Added from fund page", { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0].path).toBe("/api/manual-assets/PRIVATE_EQUITY/fund/cash-flows/batch");
  expect(writes[0].body.entries[0]).toMatchObject({ date: "2026-09-01", amount: 700, type: "INVESTMENT" });
});

test("mobile statement scrolls inside its region without widening the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await page.getByTestId("fixture-asset").selectOption("privateEquity");
  const region = page.getByRole("region", { name: "Fund Statement — scroll horizontally for more columns" });
  await expect(page.getByRole("button", { name: "Scroll right", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Scroll right", exact: true }).click();
  await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("missing funds and failed history show clear states without clearing the fund information", async ({ page }) => {
  await prepare(page, { failHistory: true });
  await page.getByTestId("fixture-asset").selectOption("privateEquityDetail");
  await expect(page.getByRole("heading", { name: fund.fundName })).toBeVisible();
  await expect(page.getByText("Transaction history could not be loaded.")).toBeVisible();
  await page.route("**/api/private-equity", route => route.fulfill({ json: [] }));
  await page.reload();
  await page.getByTestId("fixture-asset").selectOption("privateEquityDetail");
  await expect(page.getByRole("heading", { name: "Fund not found" })).toBeVisible();
});
