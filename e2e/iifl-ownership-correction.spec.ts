import { expect, test } from "@playwright/test";
import { clickEntryAction } from "./entry-menu";

test("IIFL ownership correction previews and explicitly applies only reviewed owner changes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const holdings = [
    { id: "holding-1", name: "Position One", entityName: "Owner North", currentValue: 123456.78, purchaseValue: 110000, purchaseDate: "2022-04-12", quantity: 5 },
    { id: "holding-2", name: "Position Two", entityName: "Owner North", currentValue: 24500, purchaseValue: 22000, purchaseDate: "2023-08-03", quantity: 2 },
    { id: "holding-3", name: "Position Three", entityName: "Owner East", currentValue: 78000, purchaseValue: 76000, purchaseDate: "2021-11-19", quantity: 3 },
    { id: "holding-4", name: "Position Four", entityName: "Owner South", currentValue: 9900, purchaseValue: 8500, purchaseDate: "2024-01-09", quantity: 1 },
    { id: "holding-5", name: "Keep Separate Five", entityName: "Owner West", currentValue: 45000, purchaseValue: 40000, purchaseDate: "2020-06-15", quantity: 4 },
    { id: "holding-6", name: "Keep Separate Six", entityName: "Owner East", currentValue: 61500, purchaseValue: 59000, purchaseDate: "2020-12-02", quantity: 6 },
  ];
  const owners = [
    { id: "owner-north", name: "Owner North" },
    { id: "owner-east", name: "Owner East" },
    { id: "owner-south", name: "Owner South" },
    { id: "trust-owner", name: "Trust owner" },
    { id: "owner-west", name: "Owner West" },
  ];
  const selected = ["holding-1", "holding-2", "holding-3", "holding-4"];
  const requests: Array<{ url: string; body: any }> = [];
  let previewCount = 0;
  let applyCount = 0;

  await page.route("**/api/**", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", (route) => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/entities", (route) => route.fulfill({ json: owners }));
  await page.route("**/api/iifl-investments", (route) => route.fulfill({ json: holdings }));
  await page.route("**/api/iifl-investments/ownership-corrections/**", async (route) => {
    const body = route.request().postDataJSON();
    requests.push({ url: route.request().url(), body });
    expect(body).not.toHaveProperty("currentValue");
    expect(body).not.toHaveProperty("purchaseValue");
    expect(body).not.toHaveProperty("amount");
    if (route.request().url().endsWith("/preview")) {
      previewCount += 1;
      return route.fulfill({ json: {
        targetOwner: { id: "trust-owner", name: "Trust owner" },
        rows: selected.map((id) => {
          const row = holdings.find((holding) => holding.id === id)!;
          return {
            id, name: row.name, fromOwner: row.entityName, toOwner: "Trust owner",
            expectedVersion: `version-${id}`, currentValue: row.currentValue,
            purchaseValue: row.purchaseValue, purchaseDate: row.purchaseDate,
          };
        }),
        message: "Four holdings are ready for an ownership-only correction.",
      } });
    }
    applyCount += 1;
    if (applyCount === 1) {
      return route.fulfill({ status: 409, json: { message: "Holdings changed since preview." } });
    }
    return route.fulfill({ json: { updated: 4, holdingIds: selected } });
  });

  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("iifl");
  await expect(page.getByTestId("text-page-title")).toContainText("IIFL");
  await clickEntryAction(page, "button-correct-iifl-ownership");
  const dialog = page.getByTestId("dialog-iifl-ownership-correction");
  await expect(dialog).toBeVisible();

  for (const id of selected) await dialog.getByTestId(`checkbox-iifl-correction-${id}`).check();
  await expect(dialog.getByTestId("checkbox-iifl-correction-holding-5")).not.toBeChecked();
  await expect(dialog.getByTestId("checkbox-iifl-correction-holding-6")).not.toBeChecked();
  await expect(dialog.getByText("Current owner: Owner North").first()).toBeVisible();
  await expect(dialog.getByText("Current value: ₹1,23,456.78")).toBeVisible();
  await expect(dialog.getByText("Purchase date: 2022-04-12")).toBeVisible();
  const ownerSelect = dialog.getByTestId("select-iifl-correction-owner");
  await ownerSelect.click();
  await page.getByRole("option", { name: "Trust owner" }).click();
  await dialog.getByTestId("input-iifl-correction-reason").fill("Correct reviewed trust ownership records");
  const prepare = dialog.getByTestId("button-preview-iifl-correction");
  const prepareBox = await prepare.boundingBox();
  expect(prepareBox!.x).toBeGreaterThanOrEqual(0);
  expect(prepareBox!.x + prepareBox!.width).toBeLessThanOrEqual(390);
  await prepare.click();
  await expect(dialog.getByTestId("review-iifl-correction-holding-1")).toContainText("Owner North");
  await expect(dialog.getByTestId("review-iifl-correction-holding-1")).toContainText("Trust owner");
  await expect(dialog.getByTestId("review-iifl-correction-holding-1").getByText("Invested: ₹1,10,000.00")).toBeVisible();
  await expect(dialog.getByTestId("review-iifl-correction-holding-1").getByText("Current value: ₹1,23,456.78")).toBeVisible();
  await expect(dialog.getByText("Current values WILL NOT change.")).toBeVisible();
  const apply = dialog.getByTestId("button-apply-iifl-correction");
  await expect(apply).toBeDisabled();
  await dialog.getByTestId("checkbox-iifl-correction-confirm").check();
  await apply.click();
  await expect(dialog.getByTestId("alert-iifl-correction-error")).toContainText("prepare a fresh review");
  await expect(dialog.getByTestId("input-iifl-correction-reason")).toHaveValue("Correct reviewed trust ownership records");
  await expect(dialog.getByTestId("checkbox-iifl-correction-holding-1")).toBeChecked();
  await expect(dialog.getByTestId("button-apply-iifl-correction")).toHaveCount(0);

  await expect(prepare).toBeEnabled();
  await prepare.click();
  await expect(dialog.getByTestId("review-iifl-correction-holding-4")).toBeVisible();
  await dialog.getByTestId("checkbox-iifl-correction-confirm").check();
  await dialog.getByTestId("button-apply-iifl-correction").click();
  await expect(dialog).toHaveCount(0);

  expect(previewCount).toBe(2);
  expect(applyCount).toBe(2);
  const previewRequests = requests.filter((request) => request.url.endsWith("/preview"));
  expect(previewRequests).toHaveLength(2);
  expect(previewRequests[0].body).toEqual({
    holdingIds: selected,
    targetEntityId: "trust-owner",
    reason: "Correct reviewed trust ownership records",
  });
  const applyRequests = requests.filter((request) => !request.url.endsWith("/preview"));
  expect(applyRequests[1].body).toEqual({
    holdingIds: selected,
    targetEntityId: "trust-owner",
    reason: "Correct reviewed trust ownership records",
    expectedVersions: Object.fromEntries(selected.map((id) => [id, `version-${id}`])),
  });
  expect(applyRequests[1].body.holdingIds).not.toContain("holding-5");
  expect(applyRequests[1].body.holdingIds).not.toContain("holding-6");
});