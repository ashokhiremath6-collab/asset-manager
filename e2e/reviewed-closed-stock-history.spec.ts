import { test, expect } from "@playwright/test";
import { approvedClosedStockPurchases } from "../server/reviewed-closed-stock-purchase";
import { approvedEstimatedClosedStockPurchase } from "../server/reviewed-estimated-closed-stock-purchase";
import { prepareDirectStockWorkingHistory } from "../server/direct-stock-working-history";
import { projectStockLedgerSnapshotLinks } from "../server/stock-ledger-snapshot-links";
import { reviewedPurchaseFixture } from "../server/test-fixtures/reviewed-stock-purchase-association";
test("approved R009 association displays matched history without creating shares or offering a repair", async ({ page }) => {
  const { rows, holding } = reviewedPurchaseFixture();
  const report = buildDirectEquityCompleteHistory({
    holdings: [holding],
    ledgerRows: prepareDirectStockWorkingHistory([holding],
      projectStockLedgerSnapshotLinks([holding], [], rows)),
    entityNames: { [holding.entityId]: "Example owner" }, terminalDate: "2026-10-08",
  });
  const json = (data: unknown) => ({ contentType: "application/json", body: JSON.stringify(data) });
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/") && !["GET", "HEAD"].includes(request.method())) writes.push(request.url());
  });
  await page.route("**/api/**", route => route.fulfill(json({})));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: holding.entityId, name: "Example owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/trade-transactions", route => route.fulfill(json([])));
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill(json([])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({
    ...report, historyRepairCandidates: [], snapshotQuantityChecks: [], historyReviewPositions: [],
  })));
  await page.goto("/transaction-history-correction-test.html");
  const row = page.getByTestId("card-direct-equity-complete-history").getByRole("row")
    .filter({ hasText: holding.companyName });
  await expect(row).toContainText("Qty matched");
  await expect(row).not.toContainText("History unresolved");
  await expect(row).not.toContainText("Source conflict");
  await expect(row).not.toContainText("Fully exited");
  await expect(page.getByTestId("stock-history-repair")).toHaveCount(0);
  expect(writes).toEqual([]);
});
import { buildDirectEquityCompleteHistory } from "../server/direct-equity-complete-history";

test("approved closed purchase appears as fully exited, with calculated return and explicit evidence provenance", async ({ page }) => {
  const r = approvedClosedStockPurchases[0];
  const sale = {
    id: r.saleId, tenantId: r.tenantId, portfolioId: r.portfolioId, entityId: r.entityId,
    appliedHoldingId: r.holdingId, appliedSnapshotId: r.snapshotId, currency: "INR",
    action: "SELL", entryMode: "APPLIED", name: "Example closed investment",
    portfolioType: "DIRECT_EQUITY", assetType: "equity",
    tradeDate: r.saleDate, quantity: r.quantity, amount: r.saleAmount, price: r.salePrice,
    avgCostAtSale: r.reportedAverageCost, realizedGain: r.reportedGain,
    positionLinkBlocked: true, positionLinkSourceMissing: true,
  };
  const report = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: prepareDirectStockWorkingHistory([], [sale]),
    entityNames: { [r.entityId]: "Example owner" }, terminalDate: "2026-10-08",
  });
  const json = (data: unknown) => ({ contentType: "application/json", body: JSON.stringify(data) });
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/") && !["GET", "HEAD"].includes(request.method())) writes.push(request.url());
  });
  await page.route("**/api/**", route => route.fulfill(json({})));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: r.entityId, name: "Example owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/trade-transactions", route => route.fulfill(json([])));
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill(json([])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({
    ...report, historyRepairCandidates: [], snapshotQuantityChecks: [], historyReviewPositions: [],
  })));
  await page.goto("/transaction-history-correction-test.html");
  const card = page.getByTestId("card-direct-equity-complete-history");
  const row = card.getByRole("row").filter({ hasText: "Example closed investment" });
  await expect(row).toContainText("Fully exited");
  await expect(row).toContainText("Qty matched");
  await expect(row).toContainText("15.30%");
  await expect(row).toContainText("43,384");
  await expect(row.getByTestId("reviewed-closed-stock-evidence")).toContainText("User-confirmed purchase");
  await expect(row).not.toContainText("History unresolved");
  await expect(row).not.toContainText("Source conflict");
  await expect(page.getByTestId("stock-history-repair")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("approved estimated exit clearly labels position and aggregate returns without offering a holding repair", async ({ page }) => {
  const r = approvedEstimatedClosedStockPurchase;
  const sales = r.sales.map(s => ({
    id: s.id, tenantId: r.tenantId, portfolioId: r.portfolioId, entityId: r.entityId,
    appliedHoldingId: r.holdingId, appliedSnapshotId: r.snapshotId,
    portfolioType: "DIRECT_EQUITY", assetType: "equity", currency: "INR",
    action: "SELL", entryMode: "APPLIED", name: "Example estimated closed investment",
    tradeDate: s.date, quantity: s.quantity, amount: s.amount, price: s.price,
    avgCostAtSale: r.averageCost, realizedGain: s.reportedGain,
    positionLinkBlocked: true, positionLinkSourceMissing: true,
  }));
  const report = buildDirectEquityCompleteHistory({
    holdings: [], ledgerRows: prepareDirectStockWorkingHistory([], sales),
    entityNames: { [r.entityId]: "Example owner" }, terminalDate: "2026-10-08",
  });
  const json = (data: unknown) => ({ contentType: "application/json", body: JSON.stringify(data) });
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/") && !["GET", "HEAD"].includes(request.method())) writes.push(request.url());
  });
  await page.route("**/api/**", route => route.fulfill(json({})));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: r.entityId, name: "Example owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/trade-transactions", route => route.fulfill(json([])));
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill(json([])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({
    ...report, historyRepairCandidates: [], snapshotQuantityChecks: [], historyReviewPositions: [],
  })));
  await page.goto("/transaction-history-correction-test.html");
  const card = page.getByTestId("card-direct-equity-complete-history");
  const row = card.getByRole("row").filter({ hasText: "Example estimated closed investment" });
  await expect(row).toContainText("Fully exited");
  await expect(row).toContainText("Qty matched");
  await expect(row.getByTestId("estimated-closed-stock-history")).toHaveText("Estimated gain / XIRR");
  await expect(row.getByTestId("reviewed-closed-stock-evidence")).toContainText("assumed purchase date 21 November 2022");
  await expect(row.getByTestId("reviewed-closed-stock-evidence")).toContainText("complete dividend/fee coverage are unavailable");
  await expect(card.getByText("Estimated realised gain/loss", { exact: true })).toBeVisible();
  await expect(card.getByText("Estimated since-inception XIRR", { exact: true })).toBeVisible();
  await expect(row).not.toContainText("History unresolved");
  await expect(row).not.toContainText("Source conflict");
  await expect(page.getByTestId("stock-history-repair")).toHaveCount(0);
  expect(writes).toEqual([]);
});
