import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) test(`history review includes missing links and blocks incomplete saves at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 900 });
  const writes: any[] = [];
  // Linked rows deliberately arrive first: the UI must put unlinked rows first.
  const transactions = [
    { id: "august", action: "SELL", quantity: 2894.1064, date: "2026-08-03", amount: 300003.1, linked: true },
    { id: "september", action: "SELL", quantity: 2973.8604, date: "2026-09-01", amount: 300003.03, linked: true },
    { id: "purchase", action: "BUY", quantity: 214878.73, date: "2024-09-30", amount: 21798910, linked: false },
    { id: "june", action: "SELL", quantity: .731, date: "2026-06-01", amount: 71.0491, linked: false },
  ].map(row => ({ ...row, name: "Synthetic fund", alreadyHistory: row.linked }));
  await page.route("**/api/mf-statement-history/fixture-fund", async route => {
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, quantity: 209010.0322 } });
    }
    return route.fulfill({ json: { receipt: "a".repeat(64), date: "2026-09-05",
      holdingName: "Synthetic fund", currentUnits: 209010.0322, statementUnits: 209010.0322,
      projectedUnits: 209010.0322, laterTransactions: [], transactions } });
  });
  await page.goto("/mf-statement-history-test.html");
  await page.getByRole("button", { name: "Reconcile history with statement" }).click();
  const confirm = page.getByRole("button", { name: "Confirm reconciliation" });
  await expect(page.getByText(/No purchase is included/)).toBeVisible();
  await expect(page.getByRole("combobox").first()).toHaveAccessibleName(/purchase$/);
  await page.getByLabel("Reason for correction").fill("Confirm the original purchase and June redemption.");
  await page.getByRole("checkbox").check();
  await expect(confirm).toBeDisabled();
  await page.getByRole("combobox", { name: /purchase$/ }).selectOption("KEEP");
  await expect(page.getByText(/1 same-name unlinked entry needs/)).toBeVisible();
  await page.getByRole("checkbox").check();
  await expect(confirm).toBeDisabled();
  await page.getByRole("combobox", { name: /june$/ }).selectOption("KEEP");
  await expect(page.getByText(/Selected history matches/)).toBeVisible();
  await expect(confirm).toBeDisabled(); // Every change requires fresh confirmation.
  await page.getByRole("checkbox").check();
  await expect(confirm).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("complete-review.png") });
  await confirm.click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(writes).toHaveLength(1);
  expect(writes[0].decisions).toEqual(transactions.map(row => ({ id: row.id, decision: "KEEP" })));
});