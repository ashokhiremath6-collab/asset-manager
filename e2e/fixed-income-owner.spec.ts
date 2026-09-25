import { expect, test } from "@playwright/test";

test("an unassigned NHAI bond can be assigned an owner from its detail", async ({ page }) => {
  const holding = {
    id: "nhai-bond", instrumentName: "NHAI // FVRS1000", instrumentType: "TAX_FREE_BOND",
    isin: null, entityId: null as string | null, quantity: 1000, faceValuePerUnit: 1000,
    purchasePrice: 107420, currentValue: 107420, purchaseDate: null,
    maturityDate: "2028-01-01", couponRate: null, issuer: "NHAI",
    creditRating: null, interestFrequency: null, notes: null, createdAt: "2026-08-01T00:00:00Z",
  };
  const writes: Record<string, any>[] = [];
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "fixture", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/family-groups") return route.fulfill({ json: { groups: [], members: [] } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner-a", name: "Asha Holder" }] });
    if (path === "/api/fixed-income") return route.fulfill({ json: [holding] });
    if (path === "/api/holding-corrections/fixed_income/nhai-bond") {
      if (route.request().method() === "GET")
        return route.fulfill({ json: { version: writes.length, sourceKind: "IMPORTED" } });
      const body = route.request().postDataJSON();
      writes.push(body);
      holding.entityId = body.changes.entityId;
      return route.fulfill({ json: { version: writes.length, effectiveValues: holding } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/fixed-income");
  await page.getByTestId("row-fi-holding-nhai-bond").click();
  const owner = page.getByTestId("holding-detail-owner");
  await expect(owner).toContainText("Unassigned");
  await owner.getByRole("button", { name: "Add owner" }).click();
  const editor = page.getByTestId("dialog-edit-holding");
  await expect(editor.getByLabel("Owner", { exact: true })).toBeVisible();
  await expect(editor.getByTestId("input-edit-currentValue")).toHaveCount(0);
  await editor.getByTestId("select-edit-entity").click();
  await page.getByRole("option", { name: "Asha Holder" }).click();
  await editor.getByTestId("input-correction-reason").fill("Confirmed owner from bond statement");
  await editor.getByTestId("button-save-edit").click();
  await expect(editor).toHaveCount(0);
  expect(writes).toEqual([{ expectedVersion: 0, reason: "Confirmed owner from bond statement", changes: { entityId: "owner-a" } }]);
  await page.getByTestId("row-fi-holding-nhai-bond").click();
  await expect(page.getByTestId("holding-detail-owner")).toContainText("Asha Holder");
  await expect(page.getByTestId("button-detail-edit-owner")).toHaveText("Change owner");
  await page.reload();
  await page.getByTestId("row-fi-holding-nhai-bond").click();
  await expect(page.getByTestId("holding-detail-owner")).toContainText("Asha Holder");
});