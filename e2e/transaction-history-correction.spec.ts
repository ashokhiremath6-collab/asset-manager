import { expect, test } from "@playwright/test";

test("a ledger-only sale can be corrected directly from the quantity mismatch without re-entering a purchase", async ({ page }) => {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  let corrected = false;
  const requests: any[] = [];
  const sale = { id: "obsolete-sale", name: "Sealmatic", entityId: null, action: "SELL",
    quantity: 1800, amount: 696600, currency: "INR", tradeDate: "2026-09-15", appliedHoldingId: "removed-position" };
  const good = { name: "Sealmatic India", entityId: "owner", entityName: "Primary owner", securityKey: "holding:current-position",
    terminalValue: 673200, quantityReconciliation: { ledgerQuantity: 1800, currentQuantity: 1800, status: "MATCHED" }, reconciliation: {} };
  const bad = { name: "Sealmatic", entityId: null, entityName: "Unassigned", securityKey: "holding:removed-position",
    terminalValue: 0, quantityReconciliation: { ledgerQuantity: -1800, currentQuantity: 0, status: "MISMATCH" }, reconciliation: {} };
  await page.route("**/api/**", route => route.fulfill(json({})));
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner", name: "Primary owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/trade-transactions", route => route.fulfill(json(corrected
    ? [sale, { ...sale, id: "reversal", action: "BUY", reversalOfTransactionId: sale.id }] : [sale])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => route.fulfill(json({
    terminalDate: "2026-09-15", currencies: [{ currency: "INR", consolidated: { reconciliation: {} },
      securities: corrected ? [good] : [good, bad], entities: [] }],
  })));
  await page.route("**/api/trade-transactions/obsolete-sale", route => {
    expect(route.request().method()).toBe("DELETE");
    requests.push(route.request().postDataJSON());
    corrected = true;
    return route.fulfill(json({ ok: true, historyOnly: true }));
  });
  await page.goto("/transaction-history-correction-test.html");
  const report = page.getByTestId("card-direct-equity-complete-history");
  await expect(report).toContainText("-1,800 / 0");
  await expect(page.getByRole("button", { name: "History actions for Sealmatic India", exact: true })).toHaveCount(0);
  await report.getByRole("button", { name: "History actions for Sealmatic", exact: true }).click();
  await page.getByRole("menuitem", { name: "Correct mistaken sale", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("current shares, purchase details and other owners’ holdings will not change");
  await dialog.getByRole("button", { name: "Confirm — this sale did not happen", exact: true }).click();
  await expect(report).not.toContainText("Qty mismatch");
  await expect(report).toContainText("1,800 / 1,800");
  expect(requests).toHaveLength(1);
  expect(requests[0].historyOnly).toBe(true);
  expect(requests[0].reason).toContain("sale did not happen");
});

test("history-only correction requires a reason, preserves failed drafts and refreshes warnings after success", async ({ page }) => {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const row = { id: "mistake", name: "Sealmatic", entityId: "owner", entityName: "Primary owner", action: "SELL",
    quantity: 1800, amount: 160000, currency: "INR", tradeDate: "2026-09-15", appliedHoldingId: "removed-position" };
  let ledgerReads = 0;
  let historyReads = 0;
  let failSave = true;
  const requests: unknown[] = [];
  await page.route("**/api/**", route => route.fulfill(json({})));
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner", name: "Primary owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/trade-transactions", route => {
    ledgerReads++;
    return route.fulfill(json([row]));
  });
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route => {
    historyReads++;
    return route.fulfill(json({ currencies: [] }));
  });
  await page.route("**/api/trade-transactions/mistake", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ ...json(failSave ? { message: "Review the linked record." } : { ok: true, historyOnly: true }), status: failSave ? 409 : 200 });
  });
  await page.goto("/transaction-history-correction-test.html");
  await page.getByTestId("button-delete-txn-mistake").click();
  await page.getByRole("menuitem", { name: "Delete transaction record" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Reversing a sale can add shares back.");
  await dialog.getByRole("checkbox").check();
  await expect(dialog).toContainText("No shares are added or removed.");
  const save = dialog.getByRole("button", { name: "Correct history only", exact: true });
  await expect(save).toBeDisabled();
  const reason = "Cleanup mistake; the only purchase was on 25 August.";
  await dialog.getByLabel("Why was this entry a mistake?").fill(reason);
  await save.click();
  await expect(page.getByText("Review the linked record.", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Why was this entry a mistake?")).toHaveValue(reason);
  expect(requests).toEqual([{ historyOnly: true, reason }]);
  failSave = false;
  const previousLedgerReads = ledgerReads;
  const previousHistoryReads = historyReads;
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("History corrected", { exact: true })).toBeVisible();
  expect(ledgerReads).toBeGreaterThan(previousLedgerReads);
  expect(historyReads).toBeGreaterThan(previousHistoryReads);
});