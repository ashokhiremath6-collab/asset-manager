import { expect, test } from "@playwright/test";
const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/entities", r => r.fulfill(json([{ id: "owner", name: "Test Owner" }, { id: "other", name: "Other Owner" }])));
  await page.route("**/api/portfolios/*/snapshots", r => r.fulfill(json([{ id: "snapshot", entityIds: ["owner"] }])));
  await page.route("**/api/snapshots/snapshot/holdings", r => r.fulfill(json([
    { id: "source", companyName: "Source Fund", accountId: "123", quantity: 100, entityId: "owner" },
    { id: "removed", companyName: "Removed Fund", entityId: "owner", rawRowJson: { __removedDirectStock: true } },
  ])));
  await page.goto("/multi-entry-transactions-test.html");
});

for (const kind of ["mf", "stf"] as const) {
  test(`${kind}: shared selection, calculations, batch errors and retry`, async ({ page }, testInfo) => {
    const prefix = kind === "mf" ? "browser-mf-trade" : "stf-trade";
    const endpoint = kind === "mf" ? "**/api/portfolios/portfolio-a/manual-transaction" : "**/api/short-term-funds/manual-transaction";
    let submitted: any;
    let attempts = 0;
    await page.route(endpoint, async r => {
      submitted = r.request().postDataJSON();
      attempts++;
      await r.fulfill(attempts === 1 ? { status: 400, ...json({ message: "transactions[1]: Insufficient units" }) } : json({}));
    });
    await page.getByTestId(`button-${prefix}-open`).click();
    if (kind === "mf") {
      await page.getByLabel("Owner", { exact: true }).selectOption("owner");
      await page.getByLabel("Portfolio", { exact: true }).selectOption("portfolio-a");
      await page.getByLabel("Fund / folio").selectOption("source");
      await expect(page.getByRole("option", { name: "Removed Fund" })).toHaveCount(0);
    } else {
      await expect(page.getByLabel("Owner", { exact: true })).toHaveValue("Test Owner");
      await expect(page.getByLabel("Fund / folio")).toHaveValue("stf-source");
    }
    await page.getByLabel("Date 1", { exact: true }).fill("2026-01-01");
    await page.getByLabel("Amount 1", { exact: true }).fill("1000");
    await page.getByLabel("NAV 1", { exact: true }).fill("20");
    await expect(page.getByLabel("Units 1", { exact: true })).toHaveValue("50");
    await page.getByLabel("Notes 1", { exact: true }).fill("First tranche");
    await page.getByRole("button", { name: "Add row", exact: true }).click();
    await expect(page.getByLabel("Fund / folio")).toHaveCount(1);
    await page.getByLabel("Type 2").selectOption("SELL");
    await page.getByLabel("Date 2").fill("2026-02-01");
    await page.getByLabel("Calculate 2").selectOption("amount");
    await page.getByLabel("Units 2").fill("5");
    await page.getByLabel("NAV 2").fill("24");
    await expect(page.getByLabel("Amount 2")).toHaveValue("120");
    await page.screenshot({ path: testInfo.outputPath("compact-fund-entry.png"), fullPage: true });
    const save = page.getByTestId(kind === "mf" ? `button-${prefix}-save` : "button-stf-trade-submit");
    await save.click();
    await expect(page.getByTestId("transaction-row-2").getByRole("alert")).toContainText("Insufficient units");
    await expect(page.getByLabel("Notes 1")).toHaveValue("First tranche");
    expect(submitted.transactions).toHaveLength(2);
    expect(submitted.transactions[0]).toMatchObject({ action: "BUY", quantity: 50, price: 20, amount: 1000 });
    expect(submitted.transactions[1]).toMatchObject({ action: "SELL", quantity: 5, price: 24, amount: 120 });
    expect(submitted.transactions[0].holdingId).toBe(submitted.transactions[1].holdingId);
    await save.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(attempts).toBe(2);
  });
}

test("STF: linked switch and dividend are submitted in one batch", async ({ page }) => {
  let submitted: any;
  await page.route("**/api/short-term-funds/manual-transaction", async r => {
    submitted = r.request().postDataJSON();
    await r.fulfill(json({}));
  });
  await page.getByTestId("button-stf-trade-open").click();
  await page.getByLabel("Type 1").selectOption("SWITCH_OUT");
  await page.getByLabel("Amount 1", { exact: true }).fill("100");
  await page.getByLabel("NAV 1", { exact: true }).fill("20");
  await page.getByLabel("New destination name").fill("Destination Fund");
  await page.getByLabel("Destination NAV", { exact: true }).fill("25");
  await page.getByRole("button", { name: "Add row", exact: true }).click();
  await page.getByLabel("Type 2").selectOption("DIVIDEND");
  await page.getByLabel("Amount 2").fill("35");
  await expect(page.getByLabel("Units 2")).toHaveCount(0);
  await page.getByTestId("button-stf-trade-submit").click();
  await expect.poll(() => submitted?.transactions.length).toBe(3);
  expect(submitted.transactions[0]).toMatchObject({ action: "SWITCH_OUT", quantity: 5, price: 20 });
  expect(submitted.transactions[1]).toMatchObject({ action: "SWITCH_IN", quantity: 4, price: 25 });
  expect(submitted.transactions[0].switchPairId).toBe(submitted.transactions[1].switchPairId);
  expect(submitted.transactions[2]).toMatchObject({ action: "DIVIDEND", amount: 35 });
});

test("mobile: validation blocks writes, removal and cancel preserve no records", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let writes = 0;
  await page.route("**/api/short-term-funds/manual-transaction", async r => { writes++; await r.fulfill(json({})); });
  await page.getByTestId("button-stf-trade-open").click();
  await page.getByTestId("button-stf-trade-submit").click();
  await expect(page.getByTestId("transaction-row-1").getByRole("alert")).toBeVisible();
  expect(writes).toBe(0);
  await page.getByLabel("Calculate 1").selectOption("nav");
  await page.getByLabel("Amount 1").fill("120");
  await page.getByLabel("Units 1").fill("5");
  await expect(page.getByLabel("NAV 1")).toHaveValue("24");
  await page.getByRole("button", { name: "Add row", exact: true }).click();
  await page.getByRole("button", { name: "Row 2 actions" }).click();
  await page.getByRole("menuitem", { name: "Remove row" }).click();
  await expect(page.getByTestId("transaction-row-2")).toHaveCount(0);
  expect(await page.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toBe(0);
});