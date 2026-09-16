import { test, expect } from "@playwright/test";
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