import { test, expect } from "@playwright/test";

const candidate = {
  reviewVersion: "reviewed-server-version",
  transaction: { id: "old-buy", name: "Example Medical", tradeDate: "2024-01-02", action: "BUY", quantity: 25, price: 10, amount: 250 },
  holding: { id: "current", name: "Example Medicare", portfolioId: "book", snapshotId: "snapshot",
    entityId: "owner", entityName: "Test owner", currency: "INR", quantity: 25 },
};
const json = (data: unknown) => ({ contentType: "application/json", body: JSON.stringify(data) });

test("review an existing purchase, preserve holdings and block retries after an uncertain result", async ({ page }) => {
  let linked = false;
  let fail = true;
  const writes: any[] = [];
  await page.route("**/api/**", route => route.fulfill(json({})));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner", name: "Test owner" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/trade-transactions", route => route.fulfill(json([])));
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill(json([])));
  await page.route("**/api/trade-transactions/direct-equity-complete-history*", route =>
    route.fulfill(json({ currencies: [], historyRepairCandidates: linked ? [] : [candidate] })));
  await page.route("**/history-reconstruction/confirm", route => {
    writes.push(route.request().postDataJSON());
    if (!fail) linked = true;
    return route.fulfill({ ...json(fail ? { message: "History changed; refresh the records." } : { ok: true }),
      status: fail ? 409 : 200 });
  });
  await page.goto("/transaction-history-correction-test.html");
  await page.getByRole("button", { name: "Review saved purchase link" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Example Medical");
  await expect(dialog).toContainText("Example Medicare");
  await expect(dialog).toContainText("holdings and their current value stay unchanged");
  await dialog.getByRole("button", { name: "Same investment — link saved history" }).click();
  await expect(dialog.getByRole("alert")).toContainText("History changed");
  await expect(dialog.getByRole("button", { name: "Same investment — link saved history" })).toBeDisabled();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ adoptTransactionId: "old-buy", confirmedExistingHistory: true,
    inputCurrency: "INR", expectedActiveTransactionIds: [], transactions: [{ sourceId: "old-buy", quantity: 25, amount: 250 }] });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.reload();
  fail = false;
  await page.getByRole("button", { name: "Review saved purchase link" }).click();
  await page.getByRole("button", { name: "Same investment — link saved history" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("stock-history-repair")).toHaveCount(0);
  expect(writes).toHaveLength(2);
});