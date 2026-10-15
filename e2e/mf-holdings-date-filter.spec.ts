import { test, expect, type Page } from "@playwright/test";
import { calculateXIRR } from "../shared/xirr";

async function prepare(page: Page) {
  await page.clock.setFixedTime(new Date("2026-10-12T04:00:00Z"));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/entities", route => route.fulfill({ json: [
    { id: "a", name: "Owner A" }, { id: "b", name: "Owner B" },
  ] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios", route => route.fulfill({ json: [
    { id: "p", name: "Equity funds", type: "MUTUAL_FUND", currency: "INR" },
  ] }));
  await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: {
    runs: [], openExceptions: [], entityCoverage: [],
  } }));
  const live = { holdings: [{
    id: "live", companyName: "Live Equity Fund", entityId: "a", entityName: "Owner A",
    portfolioId: "p", currency: "INR", quantity: 20, currentValue: 2200, purchaseValue: 1000,
    purchaseDate: "2025-01-01",
  }], performancePositions: [], totalValue: 2200, entityBreakdown: {}, portfolioCount: 1 };
  const requests: string[] = [];
  const ranges: string[] = [];
  const writes: string[] = [];
  let failNext = false;
  let release: (() => void) | undefined;
  page.on("request", request => {
    if (request.url().includes("/api/") && !["GET", "OPTIONS"].includes(request.method()))
      writes.push(request.method());
  });
  await page.route("**/api/portfolios/mf-consolidated*", async route => {
    const params = new URL(route.request().url()).searchParams;
    const date = params.get("historyTo");
    if (!date) return route.fulfill({ json: live });
    requests.push(date);
    ranges.push(`${params.get("historyFrom")}/${date}`);
    if (failNext) {
      failNext = false;
      return route.fulfill({ status: 503, json: { message: "Temporary NAV lookup failure" } });
    }
    if (date === "2026-08-01") await new Promise<void>(resolve => { release = resolve; });
    const row = { key: "past", name: `Historical Equity Fund ${date}`, accountId: "p",
      entityId: "a", entityName: "Owner A", folio: "123", currency: "INR",
      closingUnits: 100, endValue: 1500, endValuationDate: date,
      status: "ok", startValue: 1000, startValuationDate: params.get("historyFrom"),
      invested: 0, withdrawn: 0, gain: 500, flows: [],
      irrPct: params.get("historyFrom") === "2026-07-01" ? 20 : 12.5,
      purchaseDate: "2025-01-01", purchaseValue: 1000, avgCost: 10, gainValue: 500, gainPct: 50,
      historyBasis: "saved_entries", basisNote: "Based on saved purchase entries", reasons: [] };
    await route.fulfill({ json: { ...live, datedHistory: {
      from: params.get("historyFrom"), to: date, investments: [
        row,
        { ...row, key: "missing", name: "Fund with missing NAV", endValue: null,
          status: "unavailable", gainValue: null, gainPct: null, irrPct: null, reasons: ["Verified NAV unavailable"] },
        { ...row, key: "foreign", name: "Owner B Foreign Fund", entityId: "b",
          entityName: "Owner B", currency: "USD", endValue: 50 },
        { ...row, key: "exited", name: "Already Exited Fund", closingUnits: 0, endValue: 0,
          withdrawn: 1200, flows: [{ date: "2026-07-15", amount: 1200 }] },
      ],
    } } }).catch(() => {});
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("funds");
  await expect(page.getByText("Live Equity Fund", { exact: true })).toBeVisible();
  await page.getByTestId("dated-mf-history").locator("summary").first().click();
  await page.getByRole("button", { name: "Period XIRR", exact: true }).click();
  return { requests, ranges, writes, fail: () => { failNext = true; }, release: () => release?.() };
}

test("fund holdings date switches to scoped dated units and NAVs, retains gaps, and resets without writes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await prepare(page);
  const date = page.getByTestId("input-mf-holdings-date");
  await expect(date).toHaveValue("2026-10-12");
  await expect(date).toHaveAttribute("min", "2026-04-01");
  await expect(date).toHaveAttribute("max", "2026-10-12");
  await date.fill("2026-09-01");
  expect(fixture.requests).toEqual([]);
  await page.getByTestId("button-mf-calculate-xirr").click();
  const panel = page.getByTestId("mf-dated-holdings");
  await expect(panel.getByText("Historical Equity Fund 2026-09-01", { exact: true })).toBeVisible();
  await expect(page.getByText("Live Equity Fund", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("card-mf-summary")).toHaveCount(0);
  await expect(panel).toContainText("12.50%");
  await expect(panel).toContainText("100");
  await expect(panel).toContainText("01-01-25");
  await expect(panel).toContainText("50.00%");
  await expect(page.getByTestId("mf-dated-total-INR")).toContainText("Unavailable");
  await expect(page.getByTestId("mf-dated-total-USD")).toContainText("50.00");
  await expect(panel.getByText("Already Exited Fund", { exact: true })).toHaveCount(0);
  const expected = calculateXIRR([
    { date: new Date("2026-04-01"), amount: -2000 },
    { date: new Date("2026-07-15"), amount: 1200 },
    { date: new Date("2026-09-01"), amount: 1500 },
  ])! * 100;
  await expect(page.getByTestId("mf-combined-xirr-INR")).toContainText(`${expected.toFixed(2)}%`);
  await expect(page.getByTestId("mf-combined-xirr-INR")).toContainText("Partial estimated");
  await expect(page.getByTestId("mf-combined-xirr-INR")).toContainText("2 supported · 1 excluded");
  await expect(panel.getByRole("button", { name: /correct|delete/i })).toHaveCount(0);
  await page.getByTestId("select-mf-scope").click();
  await page.getByRole("option", { name: "Owner B", exact: true }).click();
  await expect(page.getByTestId("mf-dated-total-INR")).toHaveCount(0);
  await expect(page.getByTestId("mf-combined-xirr-INR")).toHaveCount(0);
  await expect(page.getByTestId("mf-combined-xirr-USD")).toBeVisible();
  await expect(panel.getByText("Historical Equity Fund 2026-09-01", { exact: true })).toHaveCount(0);
  await page.getByTestId("button-mf-view-cards").click();
  await expect(panel).toContainText("Owner B · 1 funds");
  await page.getByTestId("select-mf-scope").click();
  await page.getByRole("option", { name: "Whole family — everything", exact: true }).click();
  await page.getByTestId("button-mf-current-holdings").click();
  await page.getByTestId("button-mf-view-list").click();
  await expect(page.getByText("Live Equity Fund", { exact: true })).toBeVisible();
  await expect(panel).toHaveCount(0);
  expect(fixture.requests).toEqual(["2026-09-01"]);
  expect(fixture.writes).toEqual([]);
});

test("fund date loading, late responses, invalid dates and retry never show current holdings", async ({ page }) => {
  const fixture = await prepare(page);
  const date = page.getByTestId("input-mf-holdings-date");
  await date.fill("2026-08-01");
  await page.getByTestId("button-mf-calculate-xirr").click();
  await expect(page.getByTestId("mf-dated-loading")).toBeVisible();
  await expect.poll(() => fixture.requests.includes("2026-08-01")).toBe(true);
  await expect(page.getByText("Live Equity Fund", { exact: true })).toHaveCount(0);
  await date.fill("2026-09-01");
  await page.getByTestId("button-mf-calculate-xirr").click();
  await expect(page.getByText("Historical Equity Fund 2026-09-01", { exact: true })).toBeVisible();
  fixture.release();
  await expect(page.getByText("Historical Equity Fund 2026-08-01", { exact: true })).toHaveCount(0);
  await date.fill("2027-01-01");
  await expect(page.getByRole("alert")).toContainText("Choose valid start and end dates");
  expect(fixture.requests).not.toContain("2027-01-01");
  fixture.fail();
  await date.fill("2026-09-02");
  await page.getByTestId("button-mf-calculate-xirr").click();
  await expect(page.getByRole("alert")).toContainText("Temporary NAV lookup failure");
  await expect(page.getByText("Live Equity Fund", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Retry dated funds" }).click();
  await expect(page.getByText("Historical Equity Fund 2026-09-02", { exact: true })).toBeVisible();
  expect(fixture.writes).toEqual([]);
});

test("both selected dates own the period request and XIRR, including dates before April and invalid ranges", async ({ page }) => {
  const fixture = await prepare(page);
  const start = page.getByTestId("input-mf-xirr-start-date");
  const end = page.getByTestId("input-mf-holdings-date");
  await expect(start).toHaveValue("2026-04-01");
  await end.fill("2026-09-01");
  await page.getByTestId("button-mf-calculate-xirr").click();
  await expect(page.getByTestId("mf-xirr-period")).toContainText("01-04-26 to 01-09-26");
  await expect(page.getByTestId("mf-dated-holdings")).toContainText("12.50%");
  await start.fill("2026-07-01");
  await expect(page.getByTestId("mf-dated-holdings")).toHaveCount(0);
  expect(fixture.ranges).toHaveLength(1);
  await page.getByTestId("button-mf-calculate-xirr").click();
  await expect(page.getByTestId("mf-xirr-period")).toContainText("01-07-26 to 01-09-26");
  await expect(page.getByTestId("mf-dated-holdings")).toContainText("20.00%");
  await expect(page.getByTestId("mf-dated-holdings")).not.toContainText("12.50%");
  expect(fixture.ranges).toEqual(["2026-04-01/2026-09-01", "2026-07-01/2026-09-01"]);
  await start.fill("2026-09-02");
  await expect(page.getByRole("alert")).toContainText("end date must be after the start date");
  await expect(page.getByTestId("mf-dated-holdings")).toHaveCount(0);
  expect(fixture.ranges).toHaveLength(2);
  await start.fill("");
  await expect(page.getByRole("alert")).toBeVisible();
  expect(fixture.ranges).toHaveLength(2);
  await page.getByTestId("button-mf-current-holdings").click();
  await expect(page.getByText("Live Equity Fund", { exact: true })).toBeVisible();
  await start.fill("2025-04-01");
  await page.getByTestId("button-mf-calculate-xirr").click();
  await expect(page.getByTestId("mf-xirr-period")).toContainText("01-04-25 to 12-10-26");
  expect(fixture.ranges.at(-1)).toBe("2025-04-01/2026-10-12");
  expect(fixture.writes).toEqual([]);
});

test("an unmatched switch does not hide supported historical units, purchase basis or NAV value", async ({ page }) => {
  const fixture = await prepare(page);
  await page.route("**/api/portfolios/mf-consolidated?*", route => route.fulfill({ json: {
    datedHistory: { from: "2026-04-01", to: "2026-07-10", investments: [{
      key: "balanced", name: "HDFC Balanced Advantage Fund", accountId: "p",
      entityId: "a", entityName: "Owner A", folio: "42021379", currency: "INR",
      closingUnits: 64360.13, endValue: 35600000, endValuationDate: "2026-07-10",
      purchaseDate: "2026-04-20", purchaseValue: 35746889.39,
      avgCost: 555.42, gainValue: -146889.39, gainPct: -0.41,
      irrPct: null, status: "unavailable", historyBasis: "ledger",
      reasons: ["A switch is missing its matching, value-conserving leg."],
    }] },
  } }));
  await page.getByTestId("input-mf-holdings-date").fill("2026-07-10");
  await page.getByTestId("button-mf-calculate-xirr").click();
  const panel = page.getByTestId("mf-dated-holdings");
  await expect(panel).toContainText("HDFC Balanced Advantage Fund");
  await expect(panel).toContainText("64,360");
  await expect(panel).toContainText("20-04-26");
  await expect(panel).toContainText("3.57 Cr");
  await expect(panel).toContainText("3.56 Cr");
  await expect(panel).toContainText("-0.41%");
  await expect(panel).not.toContainText("12.50%");
  expect(fixture.writes).toEqual([]);
});
