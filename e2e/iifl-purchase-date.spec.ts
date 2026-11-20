import { expect, test } from "@playwright/test";

test("IIFL purchase dates can be added and corrected without changing amounts", async ({ page }) => {
  test.setTimeout(60_000);
  const holdings = [
    { id: "original", name: "Test fund", entityName: "Test owner", purchaseDate: "2026-07-31", quantity: 5, purchaseValue: 100, currentValue: 150 },
    { id: "missing", name: "Second fund", entityName: "Test owner", purchaseDate: null as string | null, quantity: 10, purchaseValue: 200, currentValue: 300 },
    { id: "cash", name: "Broker cash", entityName: "Test owner", purchaseDate: null, quantity: null, purchaseValue: null, currentValue: 20 },
  ];
  const versions: Record<string, number> = { original: 2, missing: 0 };
  const writes: unknown[] = [];
  let role = "analyst";

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/workspace/members") return route.fulfill({ json: { myRole: role } });
    if (path === "/api/iifl-investments") return route.fulfill({ json: holdings });
    if (path.startsWith("/api/holding-corrections/equity_line/")) {
      const id = path.split("/").at(-1)!;
      const holding = holdings.find(row => row.id === id)!;
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push({ id, ...body });
        if (body.expectedVersion !== versions[id]) {
          return route.fulfill({ status: 409, json: { message: "Holding was corrected by another user" } });
        }
        holding.purchaseDate = body.changes.purchaseDate;
        versions[id]++;
        return route.fulfill({ status: 201, json: { effectiveValues: holding } });
      }
      return route.fulfill({ json: { version: versions[id], effectiveValues: holding, sourceKind: "IMPORTED" } });
    }
    return route.fulfill({ json: path === "/api/family-groups" ? { groups: [], members: [] } : [] });
  });
  const openIifl = async () => {
    await page.goto("/asset-entry-menu-test.html");
    await page.getByTestId("fixture-asset").selectOption("iifl");
  };
  await openIifl();

  const existingDate = page.getByTestId("button-eh-purchase-date-original");
  await expect(existingDate).toHaveText("31-07-26");
  await expect(page.getByTestId("button-eh-purchase-date-cash")).toHaveCount(0);
  await existingDate.click();
  const editor = page.getByTestId("dialog-edit-holding");
  const date = editor.getByLabel("Purchase Date", { exact: true });
  const save = editor.getByRole("button", { name: "Save purchase date" });
  await expect(editor.getByText("Owner: Test owner")).toBeVisible();
  await expect(date).toHaveValue("31-07-26");
  await expect(editor.getByTestId("input-edit-currentValue")).toHaveCount(0);
  await editor.getByTestId("input-correction-reason").fill("Corrected from original statement");
  await date.fill("");
  await save.click();
  await expect(page.getByText("A blank field will not remove the saved date.", { exact: true })).toBeVisible();
  await date.fill("31-02-22");
  await save.click();
  await expect(page.getByText("Enter a valid date", { exact: true })).toBeVisible();
  await date.fill("01-01-2060");
  await save.click();
  await expect(page.getByText("Future purchase date", { exact: true })).toBeVisible();
  expect(writes).toHaveLength(0);
  await date.fill("15-04-21");
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(existingDate).toHaveText("15-04-21");

  await page.getByTestId("button-eh-view-flat").click();
  await page.getByTestId("button-iifl-card-date-missing").click();
  await expect(date).toHaveValue("");
  await date.fill("23-06-2020");
  await editor.getByTestId("input-correction-reason").fill("Original purchase confirmed");
  await save.click();
  await expect(page.getByText("Purchase date: 23-06-20", { exact: true })).toBeVisible();

  expect(writes).toEqual([
    { id: "original", expectedVersion: 2, reason: "Corrected from original statement", changes: { purchaseDate: "2021-04-15" } },
    { id: "missing", expectedVersion: 0, reason: "Original purchase confirmed", changes: { purchaseDate: "2020-06-23" } },
  ]);
  await openIifl();
  await expect(existingDate).toHaveText("15-04-21");
  await expect(page.getByTestId("button-eh-purchase-date-missing")).toHaveText("23-06-20");

  await existingDate.click();
  await date.fill("16-04-21");
  await editor.getByTestId("input-correction-reason").fill("Another correction");
  versions.original += 1;
  await save.click();
  await expect(page.getByText("This holding changed while you were editing. Close and reopen it to review the latest date before saving.", { exact: true })).toBeVisible();
  await expect(date).toHaveValue("16-04-21");
  expect(holdings[0].purchaseDate).toBe("2021-04-15");

  role = "viewer";
  await openIifl();
  await expect(page.getByText("15-04-21", { exact: true })).toBeVisible();
  await expect(existingDate).toHaveCount(0);
});
