import { expect, test, type Page } from "@playwright/test";

async function openSections(page: Page) {
  await page.getByRole("button", { name: "Sections", exact: true }).click();
}

test("Fund Statement follows the spreadsheet and existing filters without filling gaps with zero", async ({ page }) => {
  const rows = ["First owner", "Second owner"].map((entityName, i) => ({
    id: `statement-${i}`, name: `Statement fund ${i + 1}`, entityName, category: "AIF", currency: "INR",
    latestValue: 1020, asOfDate: "2026-10-31", purchaseDate: "2025-09-30", statedIrr: 99,
    performance: { calculationStatus: i === 0 ? "ok" : "incomplete", calculatedPostTaxXirr: i === 0 ? 0.125 : null },
    statement: {
      asOfDate: "2026-10-31", commitment: i === 0 ? 2000 : null, called: null, outstanding: null,
      returned: 0, netInvested: null, unitsHeld: 10.125, navPerUnit: 100.5,
      value: 1020, distributions: 45, unrealized: 20,
    },
  }));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route(/\/api\/portfolios\/alternatives-list(?:\?view=fund-statement)?$/, route => route.fulfill({ json: rows }));
  await page.goto("/alternatives-performance-test.html");
  await expect(page.getByRole("button", { name: "Fund Statement", exact: true })).toHaveAttribute("aria-pressed", "true");
  const table = page.getByRole("table", { name: "Fund Statement", exact: true });
  await expect(table.getByRole("columnheader")).toHaveText([
    "S.No.", /Fund \/ Scheme Name/, "Category", "Investment Date", "Capital Committed", "Capital Called",
    "Outstanding Commitment", "Capital Returned", "Net Capital Invested", "Total Units Allotted",
    "Current Units Held", "Latest NAV / Unit", "Current Value", "Cumulative Distributions", "Realized G/L",
    "Unrealized G/L", "Total G/L", "XIRR %", "Fund Maturity Date",
  ]);
  const first = table.getByTestId("row-fund-statement-statement-0");
  const second = table.getByTestId("row-fund-statement-statement-1");
  await expect(first.getByRole("link")).toHaveAttribute("href", "/alternatives/statement-0");
  await expect(first.getByRole("rowheader")).toContainText("As of 31-10-26");
  await expect(first.locator("td, th").nth(7)).toHaveText("₹0.00");
  await expect(first.locator("td, th").nth(10)).toHaveText("10.125");
  await expect(first.locator("td, th").nth(14)).toHaveText("—");
  await expect(first.locator("td, th").nth(17)).toHaveText("12.50%");
  await expect(second.locator("td, th").nth(17)).toHaveText("—");
  await page.getByRole("button", { name: "First owner", exact: true }).click();
  await expect(second).toHaveCount(0);
  await expect(first).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const scrollRegion = page.getByRole("region", { name: /Fund Statement — scroll horizontally/ });
  expect(await scrollRegion.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Scroll right", exact: true }).click();
  await expect.poll(() => scrollRegion.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Scroll left", exact: true }).click();
  await expect.poll(() => scrollRegion.evaluate(el => el.scrollLeft)).toBe(0);
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  const detailScroll = page.getByRole("region", { name: /Detailed holdings — scroll horizontally/ });
  await detailScroll.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => detailScroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await openSections(page);
  await expect(table).toHaveCount(0);
  await expect(page.getByTestId("row-alt-holding-statement-0")).toBeVisible();
});

test("Sections remains accessible when Fund Statement cannot load on entry", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route(/\/api\/portfolios\/alternatives-list\?view=fund-statement$/, route => route.fulfill({ status: 503 }));
  await page.route("**/api/portfolios/alternatives-list", route => route.fulfill({ json: [{
    id: "still-available", name: "Existing holding", category: "Other", currency: "INR", latestValue: 100,
  }] }));
  await page.goto("/alternatives-performance-test.html");
  await expect(page.getByText("Could not load the Fund Statement.", { exact: true })).toBeVisible();
  await openSections(page);
  await expect(page.getByTestId("row-alt-holding-still-available")).toBeVisible();
});

test("each alternative clearly identifies its holder before return notes, including unassigned entries", async ({ page }) => {
  const owners = ["Example Family Holdings Pvt Ltd", "Second Investor", null];
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/alternatives-list", route => route.fulfill({ json: owners.map((entityName, index) => ({
    id: `holder-${index}`, name: "Same InvIT Fund", entityName, category: "Invits", currency: "INR",
    latestValue: 100, purchaseValue: 90, statedIrr: 8, asOfDate: "2026-08-31",
    performance: { calculationStatus: "incomplete", calculatedPostTaxXirr: null, reportedXirr: 0.08,
      rateUnit: "fraction", historyReviewNote: "Recorded history only." },
  })) }));
  await page.goto("/alternatives-performance-test.html");
  await openSections(page);
  for (const [index, owner] of owners.entries()) {
    const row = page.getByTestId(`row-alt-holding-holder-${index}`);
    const holder = row.getByTestId(`text-alt-holder-holder-${index}`);
    await expect(holder).toHaveText(`Holder: ${owner || "Unassigned"}`);
    await expect(holder).toBeVisible();
    const holderBox = await holder.boundingBox();
    const noteBox = await row.getByText(/Statement-reported XIRR:/).boundingBox();
    expect(holderBox!.y + holderBox!.height).toBeLessThanOrEqual(noteBox!.y);
  }
  await page.getByTestId("row-alt-holding-holder-0").click();
  await expect(page.getByTestId("dialog-holding-detail").getByText(`Holder: ${owners[0]}`, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("text-alt-holder-holder-0")).toBeVisible();
  await page.screenshot({ path: "/tmp/alternative-holder-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Holder" })).toBeVisible();
  await expect(page.getByTestId("row-alternative-holder-0").getByText(owners[0]!, { exact: true })).toBeVisible();
});

test("only calculated net XIRRs appear; combined/category rates are not averages", async ({ page }) => {
  let missing = false;
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/alternatives-list", route => route.fulfill({ json: [200, 100].map((value, index) => ({
    id: `alt-${index}`, name: `Test investment ${index}`, category: "Invits", currency: "INR",
    entityName: "Test Owner", latestValue: value, irr: 99, statedIrr: 99,
    asOfDate: "2026-01-01", performance: {
      calculationStatus: missing && index === 0 ? "incomplete" : "ok",
      calculatedPostTaxXirr: missing && index === 0 ? null : value / 100 - 1,
      calculatedXirr: missing && index === 0 ? null : value / 100 - 1,
      reportedXirr: 0.99, rateUnit: "fraction", asOfDate: "2026-01-01",
      xirrCashFlows: [{ date: "2025-01-01", amount: -100 }, { date: "2026-01-01", amount: value }],
    },
  })) }));
  await page.goto("/alternatives-performance-test.html");
  await openSections(page);
  await expect(page.getByTestId("text-alternatives-blended-xirr")).toHaveText("50.00%");
  await expect(page.getByTestId("row-alt-group-Invits")).toContainText("50.00%");
  await expect(page.getByTestId("row-alt-holding-alt-0").getByRole("cell").nth(1)).toHaveText("100.00%");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByTestId("text-alternative-irr-alt-0")).toHaveText("100.0%");
  missing = true;
  await page.reload();
  await openSections(page);
  await expect(page.getByTestId("text-alternatives-blended-xirr")).toHaveText("Unavailable");
  await expect(page.getByText(/1 of 2 investments have usable/)).toBeVisible();
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await expect(page.getByTestId("row-alt-holding-alt-0").getByRole("cell").nth(1)).toHaveText("—");
  await expect(page.getByTestId("row-alt-group-Invits").getByRole("cell").nth(1)).toHaveText("—");
  await expect(page.getByTestId("alternative-xirr-basis")).toContainText("Missing payouts are not inferred");
});

test("saved purchases and reported XIRR remain visible without an opening cash-flow ledger", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/alternatives-list", route => route.fulfill({ json: [{
    id: "saved-alt", name: "Saved investment", category: "Invits", currency: "INR",
    latestValue: 125, purchaseValue: 100, gainValue: 25, gainPct: 25,
    quantity: 2, avgCost: 50, purchaseDate: null, statedIrr: 8.75, irr: null,
    asOfDate: "2026-01-01", performance: {
      calculationStatus: "incomplete", calculatedPostTaxXirr: null, calculatedXirr: null,
      reportedXirr: 0.0875, rateUnit: "fraction", asOfDate: "2026-01-01",
      unavailableReason: "Opening investment date is missing.",
    },
  }] }));
  await page.goto("/alternatives-performance-test.html");
  await openSections(page);
  const row = page.getByTestId("row-alt-holding-saved-alt");
  await expect(row).toContainText("Statement-reported XIRR: 8.75%");
  await expect(row.getByRole("cell").nth(1)).toHaveText("—");
  await expect(row.getByRole("cell").nth(6)).toContainText("100");
  await expect(row.getByRole("cell").nth(8)).toContainText("25");
  await expect(page.getByTestId("button-alt-purchase-date-saved-alt")).toContainText("Add date");
  await expect(page.getByTestId("text-alternatives-blended-xirr")).toHaveText("Unavailable");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByTestId("text-alternative-purchase-value-saved-alt")).toContainText("100");
  await expect(page.getByTestId("text-alternative-gain-saved-alt")).toContainText("25");
  await expect(page.getByTestId("text-alternative-reported-xirr-saved-alt")).toContainText("8.75%");
  await expect(page.getByTestId("text-alternative-purchase-date-saved-alt")).toHaveText("—");
});

test("annualized yield is labelled separately and entered payment dates are accepted", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/alternatives-list", route => route.fulfill({ json: [{
    id: "review-alt", name: "Review fund", category: "Invits", currency: "INR",
    latestValue: 21101718, purchaseValue: 19999000, purchaseDate: "2026-06-16", statedIrr: 34,
    asOfDate: "2026-08-31", performance: {
      calculationStatus: "ok", calculatedPostTaxXirr: 0.3889, calculatedXirr: 0.3889,
      reportedXirr: 0.34, rateUnit: "fraction", asOfDate: "2026-08-31",
      reportedReturnLabel: "Statement-reported annualized yield", reportedReturnComparable: false,
      historyReviewNote: "Calculated from recorded cash flows and entered dates.",
    },
  }] }));
  await page.goto("/alternatives-performance-test.html");
  await openSections(page);
  const row = page.getByTestId("row-alt-holding-review-alt");
  await expect(row).toContainText("Statement-reported annualized yield: 34.00%");
  await expect(row).toContainText("Calculated XIRR: based on recorded cash flows and entered dates.");
  await row.click();
  const comparison = page.getByTestId("asset-performance-comparison");
  await expect(comparison).toContainText("Statement-reported annualized yield");
  await expect(comparison).toContainText("Different return methods; not directly comparable");
  await expect(page.getByTestId("performance-history-review")).toBeVisible();
  await expect(comparison).not.toContainText("Complete dated history was used");
});