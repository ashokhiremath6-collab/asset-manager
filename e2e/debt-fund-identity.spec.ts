import { expect, test } from "@playwright/test";

test("debt edit saves ISIN and folio only, restores them after reload and shows conflicts", async ({ page }) => {
  const fund = {
    id: "debt-a", fundName: "SBI Gilt Fund", entityId: "owner-a", category: "Gilt Fund",
    investedAmount: 90000, currentValue: 100000, units: 1000, nav: 100,
    schemeCode: "123456", sourceIsin: null as string | null, sourceFolio: null as string | null,
    purchaseDate: "2023-11-15", return1y: 6, ytm: 7,
  };
  let version = 0;
  let reject = false;
  const writes: any[] = [];
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/entities", route => route.fulfill({ json: [{ id: "owner-a", name: "Fixture Owner" }] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/debt-funds", route => route.fulfill({ json: [fund] }));
  await page.route("**/api/portfolios/debt-fund-consolidated", route => route.fulfill({ json: { holdings: [] } }));
  await page.route("**/api/holding-corrections/debt_fund/debt-a", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { version, sourceKind: "IMPORTED" } });
    const body = route.request().postDataJSON();
    writes.push(body);
    if (reject) return route.fulfill({ status: 409, json: { message: "This ISIN and folio already identify a current debt fund" } });
    expect(body.expectedVersion).toBe(version++);
    Object.assign(fund, body.changes);
    return route.fulfill({ json: { version, effectiveValues: fund } });
  });
  const open = async () => {
    await page.getByTestId("row-df-holding-debt-a").getByRole("button", { name: /actions/i }).click();
    await page.getByTestId("menuitem-df-edit-debt-a").click();
  };
  await page.goto("/debt-funds-test.html");
  await open();
  await expect(page.getByLabel("ISIN", { exact: true })).toHaveValue("");
  await page.getByLabel("ISIN", { exact: true }).fill("INVALID");
  await page.getByTestId("button-save-edit").click();
  await expect(page.getByText("Enter a valid ISIN", { exact: true })).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.getByLabel("ISIN", { exact: true }).fill("INF200K01SH3");
  await page.getByLabel("Folio Number", { exact: true }).fill("12345678/90");
  await page.getByTestId("input-correction-reason").fill("Confirmed identity against statement");
  await page.getByTestId("button-save-edit").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(writes[0].changes).toEqual({ sourceIsin: "INF200K01SH3", sourceFolio: "12345678/90" });
  await page.reload();
  await open();
  await expect(page.getByLabel("ISIN", { exact: true })).toHaveValue("INF200K01SH3");
  await expect(page.getByLabel("Folio Number", { exact: true })).toHaveValue("12345678/90");
  expect(fund.purchaseDate).toBe("2023-11-15");
  reject = true;
  await page.getByLabel("Folio Number", { exact: true }).fill("another-folio");
  await page.getByTestId("input-correction-reason").fill("Correct folio from statement");
  await page.getByTestId("button-save-edit").click();
  await expect(page.getByText(/already identify a current debt fund/).first()).toBeVisible();
  expect(fund.sourceFolio).toBe("12345678/90");
});