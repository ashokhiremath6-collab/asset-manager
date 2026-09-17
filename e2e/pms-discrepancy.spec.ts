import { expect, test } from "@playwright/test";

test("discrepancy correction targets active history, confirms saves, and refreshes the warning", async ({ page }) => {
  let saved = false;
  let fail = true;
  const writes: unknown[] = [];
  await page.route("**/api/portfolios/fixture/real-irr", route => route.fulfill({ json: {
    historySetup: { initialDate: saved ? "2025-04-17" : "2025-04-16" },
    calculationWarnings: saved ? [] : ["Minor opening-date discrepancy: 16 April versus 17 April."],
    flows: [
      { id: "old", date: "2025-04-16", amount: 18000000, type: "INVESTMENT", entryKind: "ORIGINAL" },
      { id: "active", date: "2025-04-17", amount: 18000000, type: "INVESTMENT", entryKind: "CORRECTION", supersedesId: "old" },
    ],
  } }));
  await page.route("**/api/portfolios/fixture", async route => {
    writes.push(route.request().postDataJSON());
    if (fail) return route.fulfill({ status: 403, json: { message: "Permission denied" } });
    saved = true;
    await route.fulfill({ json: { id: "fixture", purchaseDate: "2025-04-17" } });
  });
  await page.goto("/pms-discrepancy-test.html#resolve-discrepancy");
  await page.getByRole("button", { name: "Correct opening transaction" }).click();
  await expect(page.getByText("Editing transaction active")).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "Correct inception date" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Confirmed inception date").fill("2025-04-17");
  await expect(dialog.getByRole("button", { name: "Save inception correction" })).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Save inception correction" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Permission denied");
  await expect(dialog.getByLabel("Confirmed inception date")).toHaveValue("2025-04-17");
  fail = false;
  await dialog.getByRole("button", { name: "Save inception correction" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("Inception date saved.", { exact: false })).toBeVisible();
  await expect(page.getByText("Minor opening-date discrepancy:", { exact: false })).toHaveCount(0);
  expect(writes).toEqual([{ purchaseDate: "2025-04-17" }, { purchaseDate: "2025-04-17" }]);
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = page.getByRole("region", { name: "Review and correct PMS discrepancies" });
  expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.getByRole("link", { name: "Review missing transactions" }).click();
  await expect(page).toHaveURL(/#pms-history-entry$/);
});