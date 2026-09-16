import { test, expect } from "@playwright/test";
test("explicit evidence review keeps manual cash authoritative and refreshes after linking", async ({ page }) => {
  let saves = 0;
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill({ json: saves ? [] : [{
    noteId: "note", manualId: "manual", reviewVersion: "a".repeat(64), fillIds: ["fill1", "fill2"],
    name: "Broker company", manualName: "Legacy company", isin: "INE549A01026", entityName: "Test owner",
    date: "2026-09-15", action: "SELL", currency: "INR", quantity: 105096, manualAmount: 2252816.8, importedAmount: 2252817,
  }] }));
  await page.route("**/api/contract-notes/note/link-evidence", route => {
    expect(route.request().postDataJSON()).toEqual({ manualId: "manual", reviewVersion: "a".repeat(64), confirmedSameTransaction: true });
    saves++;
    return route.fulfill({ json: { status: "linked" } });
  });
  await page.goto("/contract-note-review-test.html?evidence");
  await page.getByRole("button", { name: "Review evidence link" }).click();
  await expect(page.getByText("INR 0.20", { exact: true })).toBeVisible();
  await expect(page.getByText("No holdings, purchase costs or sale proceeds will be changed.", { exact: false })).toBeVisible();
  expect(saves).toBe(0);
  await page.getByRole("button", { name: "Same transaction — link evidence" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review evidence link" })).toHaveCount(0);
  expect(saves).toBe(1);
});
test("existing note reviews a full exit and applies only once", async ({ page }) => {
  let posts = 0;
  const changes = [{ key: "hcc", name: "HCC", isin: "INE075B01012", entityName: "Test owner", currency: "INR", action: "SELL", beforeQuantity: 105096, quantityChange: -105096, afterQuantity: 0, beforeCost: 100000, afterCost: 0 }];
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [{ id: "note", noteNumber: "TEST", tradeDate: "2026-09-15", tradesCount: 466, entryMode: "HISTORY_ONLY", holdingApplicationStatus: posts ? "APPLIED" : "NOT_APPLIED" }] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => route.fulfill({ json: { status: posts ? "applied" : "ready", changes, issues: [], reviewToken: "a".repeat(64) } }));
  await page.route("**/api/contract-notes/note/apply-holdings", route => {
    posts++;
    expect(route.request().postDataJSON()).toEqual({ reviewToken: "a".repeat(64) });
    return route.fulfill({ json: { status: "applied", changes } });
  });
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes" }).click();
  await expect(page.getByText("Full exit", { exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "1,05,096", exact: true })).toBeVisible();
  await page.getByTestId("button-confirm-holding-application").click();
  await expect(page.getByText("This note has been applied to current holdings.")).toBeVisible();
  expect(posts).toBe(1);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "View application" }).click();
  await expect(page.getByTestId("button-confirm-holding-application")).toHaveCount(0);
});
test("blocked review cannot apply", async ({ page }) => {
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [{ id: "note", noteNumber: "TEST", tradeDate: "2026-09-15", tradesCount: 1, entryMode: "HISTORY_ONLY" }] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => route.fulfill({ json: { status: "blocked", changes: [], issues: ["Insufficient current units"] } }));
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes" }).click();
  await expect(page.getByText("Insufficient current units")).toBeVisible();
  await expect(page.getByTestId("button-confirm-holding-application")).toBeDisabled();
});