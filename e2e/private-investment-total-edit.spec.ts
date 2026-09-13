import { expect, test } from "@playwright/test";
import { normalizePrivateInvestmentPricing, reconcilePrivateInvestmentEdit } from "../shared/private-investment-domain";

test("private investment amount correction keeps its draft on failure and survives reload", async ({ page }) => {
  const source = {
    id: "pi-total-test", companyName: "Fixture Private Company", source: "Import",
    quantity: 30, avgCost: 10, marketPrice: 10, amountInvested: 300, currentValuation: 300,
    currency: "INR", status: "Active", investmentDate: "2024-01-01",
  };
  let effective: any = { ...source };
  let version = 0;
  let reject = true;
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/private-investments", route => route.fulfill({ json: [effective] }));
  await page.route("**/api/private-investments/summary", route => route.fulfill({ json: {} }));
  await page.route("**/api/holding-corrections/private_investment/pi-total-test", async route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      expect(body.expectedVersion).toBe(version);
      expect(body.changes).toEqual({ amountInvested: 2500000 });
      if (reject) return route.fulfill({ status: 400, json: { message: "Test save failure" } });
      const delta = reconcilePrivateInvestmentEdit(effective, body.changes);
      effective = normalizePrivateInvestmentPricing({ ...effective, ...delta });
      version++;
    }
    return route.fulfill({ json: { version, sourceKind: "IMPORTED", effectiveValues: effective } });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("privateInvestments");
  await page.getByText(source.companyName, { exact: true }).first().click();
  await page.getByTestId("button-detail-edit").click();
  await expect(page.getByTestId("dialog-edit-holding")).toContainText("updates average cost");
  await page.getByTestId("input-edit-purchaseValue").fill("2500000");
  await page.getByTestId("input-correction-reason").fill("Correct investment amount");
  await page.getByTestId("button-save-edit").click();
  await expect(page.getByText("Test save failure", { exact: false }).first()).toBeVisible();
  await expect(page.getByTestId("input-edit-purchaseValue")).toHaveValue("2500000");
  reject = false;
  await page.getByTestId("button-save-edit").click();
  await expect(page.getByTestId("dialog-edit-holding")).toHaveCount(0);
  await page.reload();
  await page.getByTestId("fixture-asset").selectOption("privateInvestments");
  await page.getByText(source.companyName, { exact: true }).first().click();
  await page.getByTestId("button-detail-edit").click();
  await expect(page.getByTestId("input-edit-purchaseValue")).toHaveValue("2500000");
  await expect(page.getByTestId("input-edit-quantity")).toHaveValue("30");
  await expect(page.getByTestId("input-edit-currentValue")).toHaveValue("300");
  expect(source.amountInvested).toBe(300);
  expect(version).toBe(1);
});