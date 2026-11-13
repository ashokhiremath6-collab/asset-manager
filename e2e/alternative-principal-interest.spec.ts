import { expect, test } from "@playwright/test";
import { aifDistributionSchema, aifSetupSchema } from "../shared/aif-distributions";

test("principal + interest onboarding saves opening setup then one reconciled payment", async ({ page }) => {
  const records: any[] = [];
  const writes: any[] = [];
  let simpleLedgerWrites = 0;
  await page.route("**/api/portfolios/*/cash-flows**", route => {
    if (route.request().method() !== "GET") simpleLedgerWrites++;
    return route.fulfill({ json: [] });
  });
  await page.route("**/api/aif/options", route => route.fulfill({ json: {
    writeReady: true, entities: [{ id: "owner", name: "Reviewed owner" }],
    portfolios: [{ id: "alt-credit-1", name: "Orchard Private Credit Fund", entityId: "owner", currency: "INR" }],
    bankAccounts: [{ id: "bank", bankName: "Office bank", entityId: "owner", currency: "INR" }],
  } }));
  await page.route("**/api/aif/alt-credit-1?*", route => route.fulfill({ json: { records, cashFlows: [], nav: null } }));
  await page.route("**/api/aif/alt-credit-1/records", async route => {
    const body = route.request().postDataJSON();
    writes.push(body);
    records.push({ ...body, id: `record-${records.length}`, portfolioId: "alt-credit-1", actorUserId: "actor", createdAt: "2026-11-13" });
    await route.fulfill({ json: records.at(-1) });
  });
  await page.goto("/alternative-cash-flow-test.html");
  await page.getByTestId("button-open-alternative-cash-flow-entry").click();
  await page.getByTestId("select-alternative-cash-flow-type").click();
  await page.getByRole("option", { name: "Principal + interest payment", exact: true }).click();
  await page.locator("#aif-owner").selectOption("owner");
  await expect(page.getByRole("tab", { name: "2. Principal + interest payment" })).toBeDisabled();
  await page.getByLabel("Baseline date", { exact: true }).fill("2026-01-01");
  await page.locator("select").filter({ has: page.locator('option[value="TRUST"]') }).selectOption("TRUST");
  await page.getByLabel("Cumulative capital paid through baseline", { exact: false }).fill("2000000");
  await page.getByLabel("Policy rationale / notes", { exact: true }).fill("Reviewed opening capital");
  await page.getByRole("button", { name: "Save setup record", exact: true }).click();
  await expect(page.getByTestId("principal-interest-breakdown")).toBeVisible();
  expect(aifSetupSchema.safeParse(writes[0].data).success).toBe(true);
  await page.getByLabel("Receipt date", { exact: true }).fill("2026-02-01");
  await page.getByLabel("Statement reference", { exact: true }).fill("PAY-001");
  await page.getByLabel("Principal repaid", { exact: true }).fill("600000");
  await page.getByLabel("Gross interest", { exact: true }).fill("400000");
  await page.getByLabel("TDS / withholding", { exact: true }).fill("40000");
  await page.getByLabel("Net bank receipt", { exact: true }).fill("950000");
  await page.locator("select").filter({ has: page.locator('option[value="bank"]') }).selectOption("bank");
  await page.locator("select").filter({ has: page.locator('option[value="ALREADY_IN_BALANCE"]') }).selectOption("ALREADY_IN_BALANCE");
  await page.getByLabel("Existing bank credit / balance evidence", { exact: true }).fill("February bank statement");
  await page.getByRole("button", { name: "Save principal + interest payment", exact: true }).click();
  await expect(page.getByText("Final entries require a complete, classified and reconciled breakdown", { exact: false })).toBeVisible();
  expect(writes).toHaveLength(1);
  await page.getByLabel("Net bank receipt", { exact: true }).fill("960000");
  await page.getByRole("button", { name: "Save principal + interest payment", exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].kind).toBe("DISTRIBUTION");
  expect(aifDistributionSchema.safeParse(writes[1].data).success).toBe(true);
  expect(writes[1].data).toMatchObject({
    receiptDate: "2026-02-01", distributionDate: "2026-02-01", netReceipt: 960000,
    withholding: 40000, currency: "INR", status: "FINAL", bankTreatment: "ALREADY_IN_BALANCE",
    components: [{ kind: "RETURN_OF_CAPITAL", amount: 600000 }, { kind: "INTEREST", amount: 400000 }],
  });
  expect(simpleLedgerWrites).toBe(0);
  await expect(page.getByTestId("button-save-alternative-transaction")).toHaveCount(0);
  await expect(page.getByTestId("principal-interest-breakdown").getByLabel("Principal repaid")).toHaveValue("0");
});
