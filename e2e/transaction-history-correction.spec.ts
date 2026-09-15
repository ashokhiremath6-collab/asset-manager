import { expect, test } from "@playwright/test";

test("history-only correction requires a reason, preserves failed drafts and refreshes warnings after success", async ({ page }) => {
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  const row = { id: "mistake", name: "Sealmatic", entityId: "owner", entityName: "Primary owner", action: "SELL",
    quantity: 1800, amount: 160000, currency: "INR", tradeDate: "2026-09-15", appliedHoldingId: "removed-position" };
  let ledgerReads = 0;
  let historyReads = 0;
  let failSave = true;
  const requests: unknown[] = [];
  await page.route("**/api/**", route => route.fulfill(json({})));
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