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

for (const conflict of [false, true]) {
  test(`PE fund edit uses an audited correction and ${conflict ? "keeps the draft on conflict" : "refreshes the saved balances"}`, async ({ page }) => {
    const unexpected = await prepare(page);
    let current = { ...fund };
    const posted: any[] = [];
    await page.route("**/api/private-equity", route => route.fulfill({ json: [current] }));
    await page.route("**/api/holding-corrections/private_equity/fund", async route => {
      if (route.request().method() === "GET") return route.fulfill({ json: {
        sourceKind: "IMPORTED", version: 4, editableFields: Object.keys(current), effectiveValues: current,
      } });
      const body = route.request().postDataJSON();
      posted.push(body);
      if (conflict) return route.fulfill({ status: 409, json: { message: "Another user changed this fund. Review the latest values." } });
      current = { ...current, ...body.changes };
      return route.fulfill({ json: { effectiveValues: current, version: 5 } });
    });
    await page.getByTestId("fixture-asset").selectOption("privateEquity");
    await page.getByTestId("button-pe-view-flat").click();
    await page.getByTestId("button-actions-pe-fund").click();
    await page.getByRole("menuitem", { name: "Edit fund" }).click();
    await page.getByTestId("input-pe-called").fill("10000000");
    await page.getByTestId("input-pe-nav").fill("3745000");
    await page.getByTestId("button-pe-submit").click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].expectedVersion).toBe(4);
    expect(posted[0].changes).toEqual({ calledCapital: 10000000, nav: 3745000 });
    if (conflict) {
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(page.getByTestId("input-pe-nav")).toHaveValue("3745000");
      await expect(page.getByText("Another user changed this fund. Review the latest values.", { exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByText("Fund updated", { exact: true })).toBeVisible();
      expect(current.nav).toBe(3745000);
    }
    expect(unexpected).toEqual([]);
  });
}

test("PE reuses Alternatives distribution controls, saves without a bank link and refreshes capital columns", async ({ page }) => {
  const unexpected = await prepare(page);
  const records: any[] = [{
    id: "opening", portfolioId: "fund", entityId: "owner", actorUserId: "actor", createdAt: "2026-01-01",
    kind: "SETUP", entryKind: "ORIGINAL", supersedesId: null,
    data: { baselineDate: "2026-01-01", commitment: 200000, capitalPaid: 120000,
      capitalReturned: 0, units: 100, accountingPolicy: "PERSONAL", policyNotes: "Reviewed", category: "II" },
  }];
  const writes: any[] = [];
  await page.route("**/api/pe-aif/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/options")) return route.fulfill({ json: {
      writeReady: true, entities: [{ id: "owner", name: "First owner" }],
      portfolios: [{ id: "fund", entityId: "owner", name: fund.fundName, currency: "INR" }], bankAccounts: [],
    } });
    if (path.endsWith("/statements")) return route.fulfill({ json: records.length > 1 ? {
      fund: { asOfDate: "2026-02-01", commitment: 200000, called: 120000, outstanding: 80000,
        returned: 600, netInvested: 119400, distributions: 960 },
    } : {} });
    if (path.endsWith("/records")) {
      const body = route.request().postDataJSON();
      writes.push(body);
      const saved = { ...body, id: "receipt", portfolioId: "fund", actorUserId: "actor", createdAt: "2026-02-01" };
      records.push(saved);
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ json: { records, summary: {
      capitalPaid: 120000, capitalReturned: records.length > 1 ? 600 : 0,
      unreturnedCapital: records.length > 1 ? 119400 : 120000, unitsHeld: 100,
      incomePaid: records.length > 1 ? 400 : 0, incomeAllocated: 0, allocations: [], unclassified: [],
    }, cashFlows: [] } });
  });
  await page.getByTestId("fixture-asset").selectOption("privateEquity");
  await page.getByText("Add / update", { exact: true }).click();
  await page.getByTestId("button-open-manual-cash-flow-entry").click();
  await page.getByTestId("select-inline-cash-flow-type").click();
  await expect(page.getByRole("option", { name: "Principal + interest payment", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Capital setup / annual tax allocations", exact: true })).toBeVisible();
  await page.getByRole("option", { name: "Distribution", exact: true }).click();
  await expect(page.getByText("Private equity ledger", { exact: true })).toBeVisible();
  await page.getByLabel("Statement reference", { exact: true }).fill("PE source receipt");
  await page.getByLabel("Distribution date", { exact: true }).fill("2026-02-01");
  await page.getByLabel("Receipt date", { exact: true }).fill("2026-02-01");
  await page.getByRole("combobox", { name: "Classification status", exact: true }).selectOption("FINAL");
  await page.getByRole("button", { name: "Add component", exact: true }).click();
  await page.getByLabel("Component 1 category", { exact: true }).selectOption("INTEREST");
  await page.getByLabel("Component 1 amount", { exact: true }).fill("400");
  await page.getByRole("button", { name: "Add component", exact: true }).click();
  await page.getByLabel("Component 2 category", { exact: true }).selectOption("RETURN_OF_CAPITAL");
  await page.getByLabel("Component 2 amount", { exact: true }).fill("600");
  await page.getByLabel("TDS / withholding", { exact: true }).fill("40");
  await page.getByLabel("Net bank receipt", { exact: true }).fill("960");
  await page.getByRole("button", { name: "Save distribution", exact: true }).click();
  await expect(page.getByText("Distribution saved to the ledger. Bank Cash was not changed.", { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0].data).toMatchObject({ bankTreatment: "NO_BANK_LINK", bankAccountId: "", withholding: 40, netReceipt: 960 });
  await expect(page.getByText("Capital through 2026-02-01", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/private-equity-entry-parity.png" });
  expect(unexpected).toHaveLength(0);
});

test("PE saves a single transaction with units through its existing ledger", async ({ page }) => {
  const writes = await prepare(page);
  await page.getByTestId("fixture-asset").selectOption("privateEquity");
  await page.getByText("Add / update", { exact: true }).click();
  await page.getByTestId("button-open-manual-cash-flow-entry").click();
  await page.getByTestId("input-inline-cash-flow-date").fill("01-09-26");
  await page.getByTestId("input-inline-cash-flow-amount").fill("700");
  await page.getByTestId("input-pe-cash-flow-units").fill("2.5");
  await page.getByTestId("button-save-pe-transaction").click();
  await expect(page.getByText("Cash-flow history saved", { exact: true }).first()).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0].path).toBe("/api/manual-assets/PRIVATE_EQUITY/fund/cash-flows/batch");
  expect(writes[0].body.entries[0]).toMatchObject({ date: "2026-09-01", amount: 700, units: 2.5, type: "INVESTMENT" });
});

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
