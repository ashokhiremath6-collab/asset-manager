import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

type FixtureOptions = {
  investmentCurrency?: string;
  holdingCurrency?: string;
  tradeCurrency?: string;
  fxAvailable?: boolean;
  holdingOverrides?: Record<string, unknown>;
  tradeOverrides?: Record<string, unknown>;
};

async function setup(page: Page, options: FixtureOptions = {}) {
  const investmentCurrency = options.investmentCurrency ?? "USD";
  const holdingCurrency = options.holdingCurrency ?? "INR";
  const tradeCurrency = options.tradeCurrency ?? investmentCurrency;
  const requests: string[] = [];
  let confirmation: any;
  let calculatedXirr: number | null = null;

  await page.route("**/api/portfolios", route => route.fulfill(json([
    { id: "portfolio-meta", type: "FOREIGN_STOCKS", name: "Overseas", currency: holdingCurrency },
  ])));
  await page.route("**/api/snapshots/snapshot-meta/holdings", route => route.fulfill(json([{
    id: "holding-meta",
    companyName: "Meta Platforms",
    ticker: "META",
    portfolioId: "portfolio-meta",
    quantity: 331,
    avgCost: 80,
    marketPrice: 100,
    purchaseValue: 2200000,
    currentValue: 2813500,
    currency: holdingCurrency,
    rawRowJson: investmentCurrency === "INR" ? {} : { nativeCurrency: investmentCurrency },
    ...options.holdingOverrides,
  }])));
  await page.route("**/api/trade-transactions?positionHoldingId=holding-meta", route => route.fulfill(json([{
    id: "trade-meta",
    appliedHoldingId: "holding-meta",
    portfolioId: "portfolio-meta",
    action: "BUY",
    tradeDate: "2025-01-10T00:00:00.000Z",
    quantity: 331,
    price: 100,
    currency: tradeCurrency,
    entryMode: "HISTORY_ONLY",
    resolvedHoldingId: "holding-meta",
    historySuperseded: false,
    ...options.tradeOverrides,
  }])));
  await page.route("**/api/holdings/holding-meta/performance", route => route.fulfill(json({
    rateUnit: "percentage-points",
    calculatedXirr,
    calculationStatus: calculatedXirr == null ? "incomplete" : "ok",
  })));
  await page.route("**/api/fx-rates/dated?*", route => {
    const url = new URL(route.request().url());
    requests.push(url.search);
    const currency = url.searchParams.get("currency")!;
    const requestedDate = url.searchParams.get("date")!;
    return route.fulfill(json(options.fxAvailable === false ? {
      status: "unavailable", currency, rateToInr: null, requestedDate,
      date: null, source: "RBI_REFERENCE", message: "No close in the prior 7 days",
    } : {
      status: "available", currency, rateToInr: 85, requestedDate,
      date: "2025-01-09", source: "RBI_REFERENCE",
    }));
  });
  await page.route("**/api/portfolios/portfolio-meta/snapshots/snapshot-meta/holdings/holding-meta/history-reconstruction/confirm", route => {
    confirmation = route.request().postDataJSON();
    calculatedXirr = 14.25;
    return route.fulfill(json({}));
  });
  await page.goto("/stock-position-test.html");
  await expect(page.getByRole("heading", { name: "Meta Platforms" })).toBeVisible();
  return { requests, confirmation: () => confirmation };
}

test("uses native USD history amounts and the dated close for INR reporting", async ({ page }) => {
  const state = await setup(page);
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("$33,100.00");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("₹28,13,500.00");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("09-01-25");
  await expect(page.getByTestId("stock-audit-inr-trade-meta")).toContainText("₹28,13,500.00");
  expect(state.requests).toEqual(["?currency=USD&date=2025-01-10"]);

  const price = page.getByRole("spinbutton", { name: "Price per unit in USD" });
  await price.fill("101");
  await price.fill("100");
  await page.getByRole("button", { name: "Confirm full history" }).click();
  await expect.poll(state.confirmation).toMatchObject({
    inputCurrency: "USD",
    transactions: [{ price: 100, quantity: 331 }],
  });
  expect(state.confirmation()).not.toHaveProperty("confirmCurrencyChange");
});

test("conflicting saved links remain visible with a review warning, without creating another transaction", async ({ page }) => {
  await setup(page, { tradeOverrides: { historyLinkIssue: "The saved history currency conflicts with this holding's currency." } });
  await expect(page.getByTestId("position-history-link-issue")).toContainText("Saved history needs review");
  await expect(page.getByRole("spinbutton", { name: "Price per unit in USD" })).toHaveValue("100");
  await expect(page.getByRole("spinbutton", { name: "Price per unit in USD" })).toHaveCount(1);
});

test("superseded records remain in audit history but cannot reappear in the editable history", async ({ page }) => {
  await setup(page, { tradeOverrides: { historySuperseded: true } });
  await expect(page.getByRole("spinbutton", { name: "Price per unit in USD" })).toHaveValue("");
  await expect(page.getByText("Superseded", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm full history" })).toBeDisabled();
});

test("position XIRR stays paired with its displayed quote, not a stale separate calculation", async ({ page }) => {
  await setup(page, { investmentCurrency: "INR", holdingCurrency: "INR", tradeCurrency: "INR",
    holdingOverrides: { irr: 0, performance: { calculatedXirr: 45.7, asOfDate: "2026-09-11",
      calculationBasis: "Calculated from the currently saved investment history and the displayed dated valuation." } } });
  await expect(page.getByTestId("text-stock-position-xirr")).toHaveText("45.70%");
  await expect(page.getByTestId("stock-xirr-basis")).toContainText("11-09-26");
});

test("an unavailable calculated stock return never falls back to an imported percentage", async ({ page }) => {
  await setup(page, { holdingOverrides: { irr: 18.5 } });
  await expect(page.getByTestId("text-stock-position-xirr")).toHaveText("—");
});

test("shows unavailable dated FX without inventing an INR amount", async ({ page }) => {
  await setup(page, { fxAvailable: false });
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("INR unavailable");
  await expect(page.getByTestId("stock-audit-inr-trade-meta")).toHaveText("INR unavailable");
  await expect(page.getByTestId("stock-audit-fx-trade-meta")).toContainText("No close in the prior 7 days");
  await expect(page.getByTestId("stock-draft-equivalent-0")).not.toContainText("₹");
});

test("requires explicit review when an active legacy row has another currency", async ({ page }) => {
  const state = await setup(page, { tradeCurrency: "INR" });
  await expect(page.getByTestId("stock-currency-review-warning")).toContainText("have not been relabelled");
  await expect(page.getByRole("spinbutton", { name: "Price per unit in INR" })).toHaveValue("100");
  await page.getByTitle("Duplicate row").click();
  await expect(page.getByTitle("Remove row")).toHaveCount(2);
  await page.getByTitle("Remove row").first().click();
  await expect(page.getByTitle("Remove row")).toHaveCount(1);
  await expect(page.getByTestId("stock-currency-review-warning")).toBeVisible();
  const price = page.getByRole("spinbutton", { name: "Price per unit in INR" });
  await price.fill("101");
  await price.fill("100");
  await expect(page.getByRole("button", { name: "Confirm full history" })).toBeDisabled();
  await page.getByTestId("stock-currency-review-checkbox").click();
  await expect(page.getByRole("spinbutton", { name: "Price per unit in USD" })).toHaveValue("100");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("$33,100.00");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("₹28,13,500.00");
  await expect(page.getByTestId("stock-audit-inr-trade-meta")).toHaveText("₹33,100.00");
  await expect(page.getByTestId("stock-audit-fx-trade-meta")).toHaveText("INR · 1");
  await page.getByTestId("stock-currency-review-checkbox").click();
  await expect(page.getByRole("spinbutton", { name: "Price per unit in INR" })).toHaveValue("100");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("₹33,100.00");
  await page.getByTestId("stock-currency-review-checkbox").click();
  await page.getByRole("button", { name: "Confirm full history" }).click();
  await expect.poll(state.confirmation).toMatchObject({
    inputCurrency: "USD",
    confirmCurrencyChange: true,
  });
  expect(state.confirmation().transactions[0].sourceId).toBeUndefined();
});

test("reviewing reconciled legacy currency rows enables confirmation without another edit", async ({ page }) => {
  const state = await setup(page, { tradeCurrency: "INR" });
  await expect(page.getByText("Net history: 331 units · Current position: 331 units · Reconciled")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm full history" })).toBeDisabled();
  await page.getByTestId("stock-currency-review-checkbox").click();
  await expect(page.getByRole("button", { name: "Confirm full history" })).toBeEnabled();
  await page.getByRole("button", { name: "Confirm full history" }).click();
  await expect.poll(state.confirmation).toMatchObject({
    inputCurrency: "USD",
    confirmCurrencyChange: true,
  });
  await expect(page.getByTestId("text-stock-position-xirr")).toHaveText("14.25%");
});

test("keeps direct INR positions unchanged and performs no FX lookup", async ({ page }) => {
  const state = await setup(page, {
    investmentCurrency: "INR",
    holdingCurrency: "INR",
    tradeCurrency: "INR",
  });
  await expect(page.getByRole("spinbutton", { name: "Price per unit in INR" })).toHaveValue("100");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("₹33,100.00");
  await expect(page.getByTestId("stock-currency-review-warning")).toHaveCount(0);
  expect(state.requests).toEqual([]);
});

test("blocks confirmation when no valid investment currency is available", async ({ page }) => {
  const state = await setup(page, {
    investmentCurrency: "INVALID",
    holdingCurrency: "INVALID",
    tradeCurrency: "INVALID",
  });
  await expect(page.getByTestId("stock-missing-currency")).toContainText("missing or invalid");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toHaveText("Currency unavailable");
  await expect(page.getByRole("button", { name: "Add transaction" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Confirm full history" })).toBeDisabled();
  expect(state.requests).toEqual([]);
});

test("requires review for an unknown source currency before recovering to native currency", async ({ page }) => {
  const state = await setup(page, { tradeCurrency: "INVALID" });
  await expect(page.getByTestId("stock-currency-review-warning")).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: "Price per unit in currency unavailable" })).toHaveValue("100");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toHaveText("Currency unavailable");
  await page.getByRole("spinbutton", { name: "Price per unit in currency unavailable" }).fill("101");
  await page.getByTestId("stock-currency-review-checkbox").click();
  await expect(page.getByRole("spinbutton", { name: "Price per unit in USD" })).toHaveValue("101");
  await expect(page.getByTestId("stock-draft-equivalent-0")).toContainText("₹28,41,635.00");
  await page.getByRole("button", { name: "Confirm full history" }).click();
  await expect.poll(state.confirmation).toMatchObject({
    inputCurrency: "USD",
    confirmCurrencyChange: true,
  });
});

test("shows SGD live pricing and FX provenance for an INR-wrapped holding", async ({ page }) => {
  await setup(page, {
    investmentCurrency: "SGD",
    holdingCurrency: "INR",
    tradeCurrency: "SGD",
    holdingOverrides: {
      investmentCurrency: "SGD",
      nativeMarketPrice: 100,
      nativeCurrentValue: 33100,
      currentValueInr: 2085300,
      fxRateToInr: 63,
      fxRateDate: "2025-01-09",
      fxRateSource: "RBI_REFERENCE",
    },
  });
  await expect(page.getByText("Market price").locator("..")).toContainText("SGD");
  await expect(page.getByTestId("stock-position-native-current")).toContainText("SGD");
  await expect(page.getByTestId("stock-live-fx-provenance")).toContainText("Live pricing in SGD");
  await expect(page.getByTestId("stock-live-fx-provenance")).toContainText("FX 63");
  await expect(page.getByTestId("stock-live-fx-provenance")).toContainText("09-01-25");
  await expect(page.getByTestId("stock-live-fx-provenance")).toContainText("RBI_REFERENCE");
  await expect(page.getByText("Position value").locator("..")).toContainText("₹20,85,300.00");
});