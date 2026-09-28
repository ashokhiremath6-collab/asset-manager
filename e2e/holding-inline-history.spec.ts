import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function setup(page: Page, terminalUnits?: number) {
  const original = {
    id: "trade-a", portfolioId: "portfolio-meta", appliedHoldingId: "holding-meta",
    name: "Fixture Debt Fund", entityId: "owner-a", entityName: "Fixture Owner",
    portfolioType: "MUTUAL_FUND", assetType: "mutual_fund", action: "BUY",
    tradeDate: "2026-09-11", quantity: 17224.47, price: 43.81, amount: 754604.06,
    currency: "INR", entryMode: "APPLIED",
  };
  const state = { trades: [original] as any[], writes: [] as any[], reject: false,
    additionalHoldings: [] as any[], performancePositions: [] as any[] };
  const holding = {
    id: "holding-meta", companyName: original.name, entityId: "owner-a", entityName: original.entityName,
    portfolioId: "portfolio-meta", portfolioName: "Fixture Funds", snapshotId: "snapshot-meta",
    quantity: terminalUnits ?? original.quantity, avgCost: original.price, purchaseValue: original.amount,
    marketPrice: original.price, currentValue: original.amount, currency: "INR",
  };
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/entities", route => route.fulfill({ json: [{ id: "owner-a", name: "Fixture Owner" }] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: { runs: [], openExceptions: [], entityCoverage: [] } }));
  await page.route("**/api/portfolios", route => route.fulfill({ json: [
    { id: "portfolio-meta", name: "Fixture Funds", type: "MUTUAL_FUND", entityId: "owner-a", currency: "INR" },
  ] }));
  await page.route("**/api/portfolios/mf-consolidated", route => route.fulfill({ json: {
    holdings: [holding, ...state.additionalHoldings], totalValue: holding.currentValue, totalSchemes: 1,
    performancePositions: state.performancePositions, entityBreakdown: {}, portfolioCount: 1,
  } }));
  await page.route("**/api/snapshots/snapshot-meta/holdings", route => route.fulfill({ json: [holding] }));
  await page.route("**/api/trade-transactions", route => route.fulfill({ json: state.trades }));
  await page.route("**/api/trade-transactions?positionHoldingId=holding-meta", route => route.fulfill({ json: state.trades }));
  await page.route("**/api/trade-transactions/trade-a", async route => {
    const patch = route.request().postDataJSON();
    state.writes.push(patch);
    if (state.reject) return route.fulfill({ status: 409, json: { message: "This transaction has changed. Reload before editing." } });
    state.trades = [original,
      { ...original, id: "reversal", reversalOfTransactionId: original.id },
      { ...original, ...patch, id: "corrected", correctionOfTransactionId: original.id },
    ];
    return route.fulfill({ json: state.trades[2] });
  });
  return Object.assign(state, { holding });
}

test("edit a fund date directly inside its holding popup, preserve amount, refresh and retain audit", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/mutual-funds-cas-import-test.html");
  await page.getByTestId("row-mf-holding-holding-meta").click();
  await page.getByTestId("button-edit-history-trade-a").click();
  await expect(page.getByTestId("inline-edit-transaction")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByTestId("button-edit-txn-save")).toBeDisabled();
  await page.getByTestId("input-edit-txn-date").fill("11-09-25");
  await expect(page.getByTestId("input-edit-txn-amount")).toHaveValue("754604.06");
  await page.getByTestId("button-edit-txn-save").click();
  await expect(page.getByTestId("inline-edit-transaction")).toHaveCount(0);
  expect(state.writes).toEqual([{ tradeDate: "2025-09-11" }]);
  await expect(page.getByTestId("history-transaction-corrected")).toContainText("11-09-25");
  await expect(page.getByTestId("history-transaction-trade-a")).toHaveCount(0);
  await page.getByRole("button", { name: "Show audit history", exact: true }).click();
  await expect(page.getByTestId("history-transaction-trade-a")).toContainText("11-09-26");
  await expect(page.getByTestId("button-edit-history-trade-a")).toHaveCount(0);
  await page.reload();
  await page.getByTestId("row-mf-holding-holding-meta").click();
  await expect(page.getByTestId("history-transaction-corrected")).toContainText("11-09-25");
  await expect(page).toHaveURL(/mutual-funds-cas-import-test/);
});

test("inline units/price edit validates, supports cancellation and keeps drafts on failure", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/mutual-funds-cas-import-test.html");
  await page.getByTestId("row-mf-holding-holding-meta").click();
  await page.getByTestId("button-edit-history-trade-a").click();
  await page.getByTestId("input-edit-txn-date").fill("31-02-25");
  await expect(page.getByTestId("button-edit-txn-save")).toBeDisabled();
  await page.getByTestId("inline-edit-transaction").getByRole("button", { name: "Cancel" }).click();
  expect(state.writes).toHaveLength(0);
  await page.getByTestId("button-edit-history-trade-a").click();
  await page.getByTestId("input-edit-txn-qty").fill("100");
  await page.getByTestId("input-edit-txn-price").fill("50");
  await expect(page.getByTestId("input-edit-txn-amount")).toHaveValue("5000");
  state.reject = true;
  await page.getByTestId("button-edit-txn-save").click();
  await expect(page.getByText("This transaction has changed. Reload before editing.").first()).toBeVisible();
  await expect(page.getByTestId("input-edit-txn-qty")).toHaveValue("100");
  expect(state.writes).toEqual([{ quantity: 100, price: 50 }]);
  state.reject = false;
  await page.getByTestId("button-edit-txn-save").click();
  await expect(page.getByTestId("inline-edit-transaction")).toHaveCount(0);
  await expect(page.getByTestId("history-transaction-corrected")).toContainText("100");
});

test("fund detail shows one transaction area and opens entry without writing", async ({ page }) => {
  const state = await setup(page);
  const writes: string[] = [];
  page.on("request", req => { if (["POST", "PATCH", "PUT", "DELETE"].includes(req.method())) writes.push(req.url()); });
  await page.goto("/mutual-funds-cas-import-test.html");
  await page.getByTestId("row-mf-holding-holding-meta").click();
  const detail = page.getByTestId("dialog-holding-detail");
  await expect(detail.getByTestId("button-detail-reconstruct-history")).toHaveCount(0);
  const history = detail.getByTestId("fund-transactions");
  await expect(history.getByTestId("history-transaction-trade-a")).toBeVisible();
  await expect(history.getByRole("columnheader", { name: "Transaction date" })).toBeVisible();
  await expect(detail.getByText("Loading independent performance check…")).toHaveCount(0);
  const before = await detail.innerText();
  await history.getByTestId("button-trade-open").click();
  await expect(page.getByRole("heading", { name: "Record transactions", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(detail).toBeVisible();
  expect(await detail.innerText()).toBe(before);
  expect(writes).toEqual([]);
  expect(state.writes).toEqual([]);
});

test("fund transaction view keeps separate purchase lots and redemptions with exact amounts", async ({ page }) => {
  const state = await setup(page, 0.068);
  state.trades = [
    { id: "lot-2022", action: "BUY", tradeDate: "2022-06-28", quantity: 881829.01, price: 11.34, amount: 10000000 },
    { id: "lot-feb", action: "BUY", tradeDate: "2024-02-19", quantity: 702002.73, price: 20.80, amount: 14600000 },
    { id: "lot-jul", action: "BUY", tradeDate: "2024-07-02", quantity: 438107.09, price: 24.38, amount: 10679000 },
    { id: "sale-1", action: "SELL", tradeDate: "2026-09-15", quantity: 881829, price: 20.63, amount: 18194866 },
    { id: "sale-2", action: "SELL", tradeDate: "2026-09-15", quantity: 438107.1, price: 20.63, amount: 9039507 },
    { id: "sale-3", action: "SELL", tradeDate: "2026-09-15", quantity: 702002.75, price: 20.63, amount: 14484493 },
  ].map(t => ({ ...t, portfolioId: "portfolio-meta", portfolioType: "MUTUAL_FUND",
    assetType: "mutual_fund", appliedHoldingId: "holding-meta",
    name: "Fixture Debt Fund", entityId: "owner-a", entityName: "Fixture Owner", currency: "INR" }));
  await page.goto("/mutual-funds-cas-import-test.html");
  await page.getByTestId("row-mf-holding-holding-meta").click();
  const history = page.getByTestId("fund-transactions");
  await expect(history.locator("tbody tr")).toHaveCount(6);
  await expect(history.getByTestId("history-transaction-lot-2022")).toContainText("₹1,00,00,000");
  await expect(history.getByTestId("history-transaction-lot-feb")).toContainText("₹1,46,00,000");
  await expect(history.getByTestId("history-transaction-lot-jul")).toContainText("₹1,06,79,000");
  await expect(history.getByRole("columnheader", { name: "Balance after (units)" })).toBeVisible();
  await expect(history.getByTestId("history-transaction-sale-1")).toContainText("Redemption");
  await expect(history.getByTestId("balance-after-lot-2022")).toHaveText("8,81,829.01");
  await expect(history.getByTestId("balance-after-lot-feb")).toHaveText("15,83,831.74");
  await expect(history.getByTestId("balance-after-lot-jul")).toHaveText("20,21,938.83");
  await expect(history.getByTestId("balance-after-sale-1")).toHaveText("11,40,109.83");
  await expect(history.getByTestId("balance-after-sale-2")).toHaveText("7,02,002.73");
  await expect(history.getByTestId("balance-after-sale-3")).toHaveText("-0.02");
  await expect(history.getByTestId("transaction-balance-warning")).toContainText("the saved holding has 0.068 units");
  const downloadEvent = page.waitForEvent("download");
  await history.getByRole("button", { name: "Download final CSV" }).click();
  const download = await downloadEvent;
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain("Balance after (units)");
  expect(csv).toContain('"-0.02"');
  await history.getByRole("button", { name: "Show audit history" }).click();
  await expect(history.getByRole("columnheader", { name: "Balance after (units)" })).toHaveCount(0);
  await expect(history.getByTestId("button-trade-open")).toHaveCount(1);
});

test("fund history without an opening purchase does not invent running balances", async ({ page }) => {
  const state = await setup(page, 0.068);
  state.trades = [{ ...state.trades[0], id: "only-sale", action: "SELL",
    quantity: 50, tradeDate: "2026-09-15" }];
  await page.goto("/mutual-funds-cas-import-test.html");
  await page.getByTestId("row-mf-holding-holding-meta").click();
  const history = page.getByTestId("fund-transactions");
  await expect(history.getByTestId("balance-after-only-sale")).toHaveText("—");
  await expect(history.getByTestId("transaction-balance-warning")).toContainText("No recorded purchase");
});

test("reviewed opening evidence seeds the reopened fund balance without claiming an earlier purchase", async ({ page }) => {
  const state = await setup(page, 96);
  state.trades = [
    { id: "opening", action: "OPENING_UNITS", tradeDate: "2026-04-19", quantity: 100,
      price: null, amount: null, entryMode: "HISTORY_ONLY",
      evidenceJson: { kind: "FUND_OPENING_UNITS", reference: "AMC statement folio-123" } },
    { id: "redemption", action: "SELL", tradeDate: "2026-05-20", quantity: 4,
      price: 100, amount: 400, entryMode: "HISTORY_ONLY" },
  ].map(t => ({ ...t, portfolioId: "portfolio-meta", portfolioType: "MUTUAL_FUND",
    assetType: "mutual_fund", appliedHoldingId: "holding-meta",
    name: "Fixture Debt Fund", entityId: "owner-a", entityName: "Fixture Owner", currency: "INR" }));
  await page.goto("/mutual-funds-cas-import-test.html");
  await page.getByTestId("row-mf-holding-holding-meta").click();
  const history = page.getByTestId("fund-transactions");
  await expect(history.getByTestId("balance-after-opening")).toHaveText("100");
  await expect(history.getByTestId("balance-after-redemption")).toHaveText("96");
  await expect(history.getByTestId("history-transaction-opening")).toContainText("Dated opening units (not a purchase)");
  await expect(history.getByTestId("transaction-balance-warning")).toHaveCount(0);
  await expect(history.getByText("Purchase lots are missing")).toHaveCount(0);
  await page.reload();
  await page.getByTestId("row-mf-holding-holding-meta").click();
  await expect(page.getByTestId("fund-transactions").getByTestId("balance-after-redemption")).toHaveText("96");
});

test("rounded closed fund stays out of current holdings while portfolio XIRR retains its flows", async ({ page }) => {
  const state = await setup(page, 0);
  Object.assign(state.holding, { purchaseValue: 0, currentValue: 0, roundoff: {
    savedUnits: 0.068, savedValue: 1.45, savedPurchaseValue: 1.186,
    ledgerUnits: -0.02, terminalDate: "2026-09-15",
  } });
  state.trades = [
    { id: "buy", action: "BUY", tradeDate: "2022-06-02", quantity: 100.01, amount: 100 },
    { id: "sell", action: "SELL", tradeDate: "2026-09-15", quantity: 100.03, amount: 150 },
  ].map(t => ({ ...t, portfolioId: "portfolio-meta", portfolioType: "MUTUAL_FUND",
    assetType: "mutual_fund", appliedHoldingId: "holding-meta",
    name: "Fixture Debt Fund", entityId: "owner-a", entityName: "Fixture Owner", currency: "INR" }));
  state.additionalHoldings.push({ ...state.holding, id: "holding-open", companyName: "Open Fund",
    quantity: 1, currentValue: 120, purchaseValue: 100, roundoff: null });
  state.performancePositions.push(
    { id: "holding-meta", companyName: "Fixture Debt Fund", entityName: "Fixture Owner",
      portfolioId: "portfolio-meta", currency: "INR", closed: true, valuationDate: "2026-09-15",
      flows: [{ date: "2025-01-01", amount: -100 }, { date: "2026-09-15", amount: 150 }],
      ledgerIds: ["buy", "sell"], reason: null },
    { id: "holding-open", companyName: "Open Fund", entityName: "Fixture Owner",
      portfolioId: "portfolio-meta", currency: "INR", closed: false, valuationDate: "2026-09-25",
      flows: [{ date: "2025-09-25", amount: -100 }, { date: "2026-09-25", amount: 120 }],
      ledgerIds: ["open-buy"], reason: null },
  );
  await page.goto("/mutual-funds-cas-import-test.html");
  await expect(page.getByTestId("text-mf-current-holdings-xirr")).toHaveText("20.00%");
  await expect(page.getByTestId("text-mf-portfolio-xirr")).not.toHaveText("20.00%");
  await expect(page.getByTestId("row-mf-holding-holding-meta")).toHaveCount(0);
  await expect(page.getByTestId("row-mf-holding-holding-open")).toBeVisible();
});

test("old stock-history links open fund history without stock labels or reconstruction", async ({ page }) => {
  await setup(page);
  await page.goto("/stock-position-test.html");
  await expect(page.getByTestId("fund-transaction-history-page")).toBeVisible();
  await expect(page.getByText("Reconstruct complete share history")).toHaveCount(0);
  await expect(page.getByText("UNLISTED", { exact: true })).toHaveCount(0);
  await page.getByTestId("button-edit-history-trade-a").click();
  await expect(page.getByTestId("inline-edit-transaction")).toBeVisible();
});