import { expect, test } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test.describe("manual trade multi-entry dialog", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/entities", route => route.fulfill(json([])));
    await page.route("**/api/portfolios/*/snapshots", route => route.fulfill(json([{ id: "snapshot-1" }])));
    await page.route("**/api/snapshots/snapshot-1/holdings", route => route.fulfill(json([
      { id: "source-fund", companyName: "Source Fund", quantity: 25 },
    ])));
    await page.goto("/multi-entry-transactions-test.html");
  });

  test("adds, duplicates, removes, and sends one regular transaction batch", async ({ page }) => {
    let request: { transactions: unknown[] } | undefined;
    await page.route("**/api/portfolios/portfolio-a/manual-transaction", async route => {
      request = route.request().postDataJSON();
      await route.fulfill(json({}));
    });

    await page.getByTestId("button-browser-trade-open").click();
    await page.getByTestId("input-browser-trade-name").fill("Acme Ltd");
    await page.getByTestId("input-browser-trade-quantity").fill("10");
    await page.getByTestId("input-browser-trade-price").fill("125");
    await page.getByTestId("button-browser-trade-add-row").click();
    await expect(page.getByTestId("transaction-row-2")).toBeVisible();
    await page.getByTestId("button-browser-trade-duplicate-1").click();
    await expect(page.getByTestId("transaction-row-3")).toBeVisible();
    await page.getByTestId("button-browser-trade-remove-2").click();
    await expect(page.getByTestId("transaction-row-2")).toBeVisible();
    await expect(page.getByTestId("transaction-row-3")).toHaveCount(0);
    await page.getByTestId("button-browser-trade-remove-2").click();
    await expect(page.getByTestId("transaction-row-2")).toHaveCount(0);

    await page.getByTestId("button-browser-trade-save").click();
    await expect.poll(() => request?.transactions).toEqual([{
      portfolioId: "portfolio-a", action: "BUY", name: "Acme Ltd", quantity: 10, price: 125,
    }]);
  });

  test("creates linked switch-out and switch-in legs for a mutual fund switch", async ({ page }) => {
    let request: { transactions: Array<{ switchPairId: string }> } | undefined;
    await page.route("**/api/portfolios/portfolio-a/manual-transaction", async route => {
      request = route.request().postDataJSON();
      await route.fulfill(json({}));
    });

    await page.getByTestId("button-browser-mf-trade-open").click();
    await expect(page.getByTestId("button-browser-mf-trade-switch-in")).toBeVisible();
    await page.getByTestId("button-browser-mf-trade-switch-out").click();
    await page.getByRole("button", { name: "Link other fund" }).click();
    await page.getByTestId("select-browser-mf-trade-portfolio").click();
    await page.getByRole("option", { name: "Portfolio A" }).click();
    await page.getByTestId("select-browser-mf-trade-destination-portfolio").click();
    await page.getByRole("option", { name: "Portfolio B" }).click();
    await page.getByTestId("select-browser-mf-trade-source-holding").click();
    await page.getByText("Source Fund (25)", { exact: true }).click();
    await page.getByTestId("input-browser-mf-trade-destination-name").fill("Destination Fund");
    await page.getByTestId("input-browser-mf-trade-source-units").fill("5");
    await page.getByTestId("input-browser-mf-trade-source-nav").fill("20");
    await page.getByTestId("input-browser-mf-trade-destination-nav").fill("25");
    await page.getByTestId("button-browser-mf-trade-save").click();

    await expect.poll(() => request?.transactions).toEqual(expect.arrayContaining([
      expect.objectContaining({ portfolioId: "portfolio-a", action: "SWITCH_OUT", holdingId: "source-fund", quantity: 5, price: 20 }),
      expect.objectContaining({ portfolioId: "portfolio-b", action: "SWITCH_IN", name: "Destination Fund", quantity: 4, price: 25 }),
    ]));
    const legs = request!.transactions;
    expect(legs).toHaveLength(2);
    expect(legs[0].switchPairId).toBe(legs[1].switchPairId);
  });

  test("saves an unlinked Switch In for a new target fund", async ({ page }) => {
    let request: { transactions: Array<Record<string, unknown>> } | undefined;
    await page.route("**/api/portfolios/portfolio-a/manual-transaction", async route => {
      request = route.request().postDataJSON();
      await route.fulfill(json({}));
    });

    await page.getByTestId("button-browser-mf-trade-open").click();
    await page.getByTestId("button-browser-mf-trade-switch-in").click();
    await page.getByTestId("select-browser-mf-trade-portfolio").click();
    await page.getByRole("option", { name: "Portfolio A" }).click();
    await page.getByTestId("input-browser-mf-trade-name").fill("New Target Fund");
    await page.getByTestId("input-browser-mf-trade-source-units").fill("3");
    await page.getByTestId("input-browser-mf-trade-source-nav").fill("17");
    await page.getByTestId("button-browser-mf-trade-save").click();

    await expect.poll(() => request?.transactions).toEqual([
      expect.objectContaining({ portfolioId: "portfolio-a", action: "SWITCH_IN", name: "New Target Fund", quantity: 3, price: 17 }),
    ]);
    expect(request?.transactions[0].switchPairId).toBeUndefined();
  });

  test("keeps controls reachable in a short viewport", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 420 });
    await page.getByTestId("button-browser-mf-trade-open").click();
    await page.getByTestId("button-browser-mf-trade-add-row").click();
    await page.getByTestId("button-browser-mf-trade-add-row").click();
    await page.getByTestId("button-browser-mf-trade-save").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("button-browser-mf-trade-save")).toBeVisible();
    await expect(page.getByTestId("button-browser-mf-trade-cancel")).toBeVisible();
  });
});

test.describe("LRS staged trade workspace", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/entities", route => route.fulfill(json([])));
    await page.goto("/multi-entry-transactions-test.html");
  });

  test("opens inline, preserves staged rows, and resets them when closed", async ({ page }) => {
    const open = page.getByTestId("button-browser-lrs-trade-open");
    await expect(page.getByTestId("browser-lrs-trade-workspace").getByText("Record transactions")).toHaveCount(0);
    await open.click();
    await expect(page.getByTestId("browser-lrs-trade-workspace").getByText("Record transactions")).toBeVisible();
    await page.getByTestId("button-browser-lrs-trade-add-row").click();
    await expect(page.getByTestId("transaction-row-2")).toBeVisible();
    await page.getByTestId("button-browser-lrs-trade-close").click();
    await open.click();
    await expect(page.getByTestId("transaction-row-2")).toHaveCount(0);
  });
});

test.describe("manual portfolio mutual fund batches", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/manual-portfolios", route => route.fulfill(json([{ id: "manual-1", name: "Browser portfolio", currency: "INR", createdAt: "2024-01-01" }])));
    await page.route("**/api/manual-portfolios/manual-1/total-summary", route => route.fulfill(json({ totalInvested: 0, currentValue: 0, pnl: 0, pnlPct: 0, equity: {}, mf: {} })));
    await page.route("**/api/manual-portfolios/manual-1/mf-summary", route => route.fulfill(json({ totalInvested: 0, currentValue: 0, pnl: 0, pnlPct: 0, holdings: [] })));
    await page.route("**/api/mf-search?*", route => route.fulfill(json([
      { schemeCode: "SRC", schemeName: "Source Growth Fund", fundHouse: "Test AMC" },
      { schemeCode: "DST", schemeName: "Destination Income Fund", fundHouse: "Test AMC" },
    ])));
    await page.goto("/manual-portfolio-test.html");
  });

  test("submits a switch as two linked mutual fund legs", async ({ page }) => {
    let submitted: { transactions: Array<Record<string, unknown>> } | undefined;
    await page.route("**/api/manual-portfolios/manual-1/transactions", async route => {
      submitted = route.request().postDataJSON();
      await route.fulfill(json({}));
    });

    await page.getByTestId("tab-mf").click();
    await page.getByTestId("button-add-mf-tx").click();
    await page.getByTestId("select-mf-type-1").click();
    await page.getByRole("option", { name: "Switch In" }).click();
    await expect(page.getByTestId("input-mf-destination-fund-1")).toBeVisible();
    await page.getByTestId("select-mf-type-1").click();
    await page.getByRole("option", { name: "Switch Out" }).click();
    await page.getByTestId("input-mf-source-fund-1").fill("Source");
    await page.getByRole("button", { name: "Source Growth Fund" }).click();
    await page.getByTestId("input-mf-destination-fund-1").fill("Destination");
    await page.getByRole("button", { name: "Destination Income Fund" }).click();
    await page.getByTestId("input-mf-units-1").fill("4");
    await page.getByTestId("input-mf-source-nav-1").fill("25");
    await page.getByTestId("input-mf-destination-nav-1").fill("20");
    await expect(page.getByText("Linked switch: 4 units leave the source; 5.0000 units enter the destination.")).toBeVisible();
    await page.getByTestId("button-submit-mf-tx").click();

    await expect.poll(() => submitted?.transactions.length).toBe(2);
    expect(submitted?.transactions).toEqual([
      expect.objectContaining({ transactionType: "switch_out", schemeCode: "SRC", quantity: 4, pricePerUnit: 25, amount: 100 }),
      expect.objectContaining({ transactionType: "switch_in", schemeCode: "DST", quantity: 5, pricePerUnit: 20, amount: 100 }),
    ]);
    expect(submitted?.transactions[0].switchPairId).toBe(submitted?.transactions[1].switchPairId);
  });
});

test.describe("short term funds staggered holdings", () => {
  test("saves multiple independently entered holding rows together", async ({ page }) => {
    let submitted: { holdings: Array<Record<string, unknown>> } | undefined;
    await page.route("**/api/short-term-funds", async route => {
      if (route.request().method() === "POST") {
        submitted = route.request().postDataJSON();
        await route.fulfill(json({}));
      } else await route.fulfill(json([]));
    });
    await page.route("**/api/entities", route => route.fulfill(json([])));
    await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
    await page.goto("/short-term-funds-test.html");

    await page.getByTestId("button-add-holding").click();
    await page.getByTestId("input-holding-name").fill("Liquid Fund A");
    await page.getByTestId("input-holding-quantity").fill("12");
    await page.getByTestId("button-add-holding-row").click();
    await page.getByTestId("input-holding-name-1").fill("Liquid Fund B");
    await page.getByTestId("input-holding-current-1").fill("4500");
    await page.getByTestId("button-save-holding").click();

    await expect.poll(() => submitted?.holdings.length).toBe(2);
    expect(submitted?.holdings).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Liquid Fund A", quantity: 12 }),
      expect.objectContaining({ name: "Liquid Fund B", currentValue: 4500 }),
    ]));
  });
});