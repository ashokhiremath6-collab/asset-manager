import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown) => ({
  contentType: "application/json",
  body: JSON.stringify(body),
});

test("Direct Stocks protects saved history and requires approval for a locked replacement", async ({ page }) => {
  const holding = {
    id: "holding-meta",
    companyName: "Meta Platforms",
    ticker: "META",
    portfolioId: "portfolio-meta",
    quantity: 100,
    avgCost: 10,
    marketPrice: 12,
    purchaseValue: 1000,
    currentValue: 1200,
    currency: "INR",
    rawRowJson: {},
  };
  const transactions = [
    {
      id: "trade-active",
      appliedHoldingId: "holding-meta",
      resolvedHoldingId: "holding-meta",
      portfolioId: "portfolio-meta",
      action: "BUY",
      tradeDate: "2025-01-10",
      quantity: 100,
      price: 10,
      amount: 1000,
      currency: "INR",
      entryMode: "HISTORY_ONLY",
      isCurrentVersion: true,
    },
    {
      id: "trade-not-current",
      appliedHoldingId: "holding-meta",
      resolvedHoldingId: "holding-meta",
      portfolioId: "portfolio-meta",
      action: "BUY",
      tradeDate: "2025-01-11",
      quantity: 4,
      price: 10,
      amount: 40,
      currency: "INR",
      entryMode: "HISTORY_ONLY",
      isCurrentVersion: false,
    },
    {
      id: "trade-lock-excluded",
      appliedHoldingId: "holding-meta",
      resolvedHoldingId: "holding-meta",
      portfolioId: "portfolio-meta",
      action: "BUY",
      tradeDate: "2025-01-12",
      quantity: 6,
      price: 10,
      amount: 60,
      currency: "INR",
      entryMode: "HISTORY_ONLY",
      reconciliationLockExcluded: true,
    },
  ];
  let lockStatus = {
    locked: false,
    version: 6,
    canLock: true,
    activeTransactionIds: ["trade-active"],
  };
  const lockBodies: unknown[] = [];
  const confirmationBodies: any[] = [];

  await page.route("**/api/portfolios", route => route.fulfill(json([
    { id: "portfolio-meta", type: "DIRECT_EQUITY", name: "Direct Stocks", currency: "INR" },
  ])));
  await page.route("**/api/snapshots/snapshot-meta/holdings", route => route.fulfill(json([holding])));
  await page.route("**/api/trade-transactions?positionHoldingId=holding-meta", route => route.fulfill(json(transactions)));
  await page.route("**/api/holdings/holding-meta/performance", route => route.fulfill(json({
    calculatedXirr: null,
    calculationStatus: "incomplete",
  })));
  await page.route("**/api/portfolios/portfolio-meta/snapshots/snapshot-meta/holdings/holding-meta/history-lock", async route => {
    if (route.request().method() === "GET") {
      return route.fulfill(json(lockStatus));
    }
    lockBodies.push(route.request().postDataJSON());
    lockStatus = {
      locked: true,
      version: 7,
      canLock: false,
      activeTransactionIds: ["trade-active"],
      throughDate: "2025-01-10",
      confirmedAt: "2026-02-10T09:00:00.000Z",
    };
    return route.fulfill(json(lockStatus));
  });
  await page.route("**/api/portfolios/portfolio-meta/snapshots/snapshot-meta/holdings/holding-meta/history-reconstruction/confirm", async route => {
    confirmationBodies.push(route.request().postDataJSON());
    return route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ message: "The protected history version has changed. Review it again before replacing it." }),
    });
  });

  await page.goto("/stock-position-test.html");
  await expect(page.getByRole("heading", { name: "Meta Platforms" })).toBeVisible();
  await expect(page.getByText("Net history: 100 units · Current position: 100 units · Reconciled")).toBeVisible();
  const price = page.getByRole("spinbutton", { name: "Price per unit in INR" });
  await expect(price).toHaveCount(1);
  await expect(price).toHaveValue("10");

  const lockButton = page.getByTestId("stock-lock-saved-history");
  await expect(lockButton).toBeVisible();
  await lockButton.click();
  await expect.poll(() => lockBodies.length).toBe(1);
  expect(lockBodies[0]).toEqual({ expectedActiveTransactionIds: ["trade-active"] });
  await expect(page.getByTestId("stock-history-locked-badge")).toContainText("Protected history");
  await expect(page.getByTestId("stock-history-locked-date")).toContainText("through 10-01-25");
  await expect(price).toBeDisabled();

  await page.getByTestId("stock-review-locked-history").click();
  await expect(price).toBeEnabled();
  await price.fill("11");
  await page.getByRole("button", { name: "Confirm full history" }).click();
  const approval = page.getByTestId("stock-locked-history-approval");
  await expect(approval).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(approval).toHaveCount(0);
  expect(confirmationBodies).toHaveLength(0);

  await page.getByRole("button", { name: "Confirm full history" }).click();
  await page.getByTestId("stock-approve-locked-history-replacement").click();
  await expect.poll(() => confirmationBodies.length).toBe(1);
  expect(confirmationBodies[0]).toMatchObject({
    confirmLockedHistoryChange: true,
    expectedLockVersion: 7,
    expectedActiveTransactionIds: ["trade-active"],
    transactions: [{ sourceId: "trade-active", quantity: 100, price: 11 }],
  });

  await expect(page.getByText("History was not confirmed")).toBeVisible();
  await expect(price).toHaveValue("11");
  await expect(page.getByTestId("stock-audit-inr-trade-active")).toHaveText("₹1,000.00");
  await expect(page.getByTestId("stock-history-locked-badge")).toBeVisible();
});
