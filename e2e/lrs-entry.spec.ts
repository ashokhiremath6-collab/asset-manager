import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
const advisors = [{ id: "advisor-a", name: "Advisor Alpha" }, { id: "advisor-b", name: "Advisor Beta" }];
const types = [
  "ELN (FIXED COUPON RATE)", "ELN (OTHER)", "ORDINARY SHARES", "MUTUAL FUNDS",
  "PARTICIPATION CERTIFICATE", "BONDS & DEBENTURES", "ALTERNATIVE FUNDS", "CASH INVESTMENTS", "BANK CASH",
];
const manual = {
  id: "manual-a", name: "Manual bond", companyName: "Manual bond", isManualEntry: true,
  portfolioId: "portfolio-a", portfolioName: "LRS Manual bond", snapshotId: "snapshot-a",
  entityId: "owner-a", entityName: "Owner Alpha", advisorId: "advisor-a", advisorName: "Advisor Alpha",
  investmentType: "BONDS & DEBENTURES", currency: "USD", purchaseValue: 1000, currentValue: 1050,
  purchaseDate: "2026-01-01", valuationDate: "2026-09-01", quantity: null, avgCost: null, marketPrice: null,
  isin: null, notes: null, couponRate: 5, maturityDate: "2027-01-01", rawRowJson: { Source: "Manual" },
};
const imported = {
  ...manual, id: "import-a", name: "Imported fund", companyName: "Imported fund", isManualEntry: false,
  portfolioId: "portfolio-b", portfolioName: "LRS Imported fund", snapshotId: "snapshot-b",
  advisorId: null, advisorName: "Unassigned", investmentType: "MUTUAL FUNDS", currency: "SGD", currentValue: 500,
};

async function setup(page: Page) {
  const state = { entries: [manual, imported] as any[], advisors: [...advisors], writes: [] as { method: string; id?: string; body: any }[] };
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner-a", name: "Owner Alpha" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([
    { id: "portfolio-a", type: "FOREIGN_STOCKS", name: "LRS Manual bond", currency: "USD", entityId: "owner-a" },
    { id: "portfolio-b", type: "FOREIGN_STOCKS", name: "LRS Imported fund", currency: "SGD", entityId: "owner-a" },
  ])));
  await page.route("**/api/portfolios/foreign-summary*", route => route.fulfill(json({ totalValueInr: 0 })));
  await page.route("**/api/portfolios/lrs-holdings", route => route.fulfill(json(state.entries)));
  await page.route("**/api/lrs/advisors", async route => {
    if (route.request().method() === "POST") {
      const advisor = { id: "advisor-new", name: route.request().postDataJSON().name };
      state.advisors.push(advisor);
      await route.fulfill(json(advisor));
    } else await route.fulfill(json(state.advisors));
  });
  await page.route(/\/api\/lrs\/entries(?:\/[^/?]+)?$/, async route => {
    const method = route.request().method();
    const id = route.request().url().split("/entries/")[1];
    state.writes.push({ method, id, body: method === "DELETE" ? null : route.request().postDataJSON() });
    if (method === "DELETE") {
      state.entries = state.entries.filter(e => e.id !== id);
      await route.fulfill({ status: 204 });
    } else await route.fulfill(json({ id: id || "new-entry" }));
  });
  await page.goto("/lrs-entry-test.html");
  await expect(page.getByRole("button", { name: "Manual bond actions", exact: true })).toBeVisible();
  return state;
}

test("all requested investment types, inline advisor creation and a manual bank balance save", async ({ page }) => {
  const state = await setup(page);
  await page.getByTestId("button-add-lrs-entry").click();
  await page.getByTestId("lrs-entry-type").click();
  for (const type of types) await expect(page.getByRole("option", { name: type, exact: true })).toHaveCount(1);
  await page.getByRole("option", { name: "BANK CASH", exact: true }).click();
  await page.getByTestId("lrs-entry-name").fill("Foreign cash balance");
  await page.getByTestId("lrs-entry-valuation-date").fill("08-09-26");
  await page.getByTestId("lrs-entry-purchase-value").fill("0");
  await page.getByTestId("lrs-entry-current-value").fill("1200");
  await page.getByLabel("New advisor name").fill("New custom advisor");
  await page.getByRole("button", { name: "Add advisor", exact: true }).click();
  await expect(page.getByTestId("lrs-entry-advisor")).toHaveText("New custom advisor");
  await page.getByTestId("lrs-entry-save").click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].body).toMatchObject({
    name: "Foreign cash balance", investmentType: "BANK CASH", advisorId: "advisor-new",
    entityId: "owner-a", currency: "USD", currentValue: 1200, purchaseValue: 0,
    quantity: null, avgCost: null, marketPrice: null, valuationDate: "2026-09-08",
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("manual edit sends only allowed fields and keeps blank optional numbers null", async ({ page }) => {
  const state = await setup(page);
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit investment details", exact: true }).click();
  await expect(page.getByTestId("lrs-entry-name")).toHaveValue("Manual bond");
  await page.getByTestId("lrs-entry-current-value").fill("0");
  await page.getByTestId("lrs-entry-save").click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toMatchObject({ method: "PATCH", id: "manual-a", body: { currentValue: 0, quantity: null, avgCost: null, marketPrice: null } });
  expect(Object.keys(state.writes[0].body).sort()).toEqual([
    "advisorId", "avgCost", "couponRate", "currency", "currentValue", "entityId", "investmentType", "isin",
    "marketPrice", "maturityDate", "name", "notes", "purchaseDate", "purchaseValue", "quantity", "valuationDate",
  ].sort());
});

test("existing imported entries can be assigned and removed, with cancellation and history guidance", async ({ page }) => {
  const state = await setup(page);
  await page.getByRole("button", { name: "Imported fund actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Assign advisor / type", exact: true }).click();
  await expect(page.getByTestId("lrs-entry-current-value")).toBeDisabled();
  await page.getByTestId("lrs-entry-advisor").click();
  await page.getByRole("option", { name: "Advisor Beta", exact: true }).click();
  await page.getByTestId("lrs-entry-save").click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].body).toEqual({ advisorId: "advisor-b", investmentType: "MUTUAL FUNDS" });
  await page.getByRole("button", { name: "Imported fund actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove from current values", exact: true }).click();
  await expect(page.getByText(/not a sale and does not delete/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(state.writes).toHaveLength(1);
  await page.getByRole("button", { name: "Imported fund actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove from current values", exact: true }).click();
  await page.getByRole("button", { name: "Remove entry", exact: true }).click();
  await expect(page.getByRole("button", { name: "Imported fund actions", exact: true })).toHaveCount(0);
  expect(state.writes[1]).toMatchObject({ method: "DELETE", id: "import-a" });
  await expect(page.getByTestId("lrs-native-totals")).not.toContainText("SGD");
  await expect(page.getByText("Could not remove entry", { exact: true })).toHaveCount(0);
});

test("advisor filters preserve currency-specific totals and dialog works in a small viewport", async ({ page }) => {
  await setup(page);
  await page.getByTestId("select-lrs-advisor").click();
  await page.getByRole("option", { name: "Unassigned", exact: true }).click();
  await expect(page.getByRole("button", { name: "Manual bond actions", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Imported fund actions", exact: true })).toBeVisible();
  await expect(page.getByTestId("lrs-native-totals")).toContainText("SGD");
  await expect(page.getByTestId("lrs-native-totals")).not.toContainText("USD");
  await page.setViewportSize({ width: 390, height: 680 });
  await page.getByTestId("button-add-lrs-entry").click();
  await page.getByTestId("lrs-entry-save").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("lrs-entry-save")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});