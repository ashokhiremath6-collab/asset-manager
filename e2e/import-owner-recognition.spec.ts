import { test, expect } from "@playwright/test";

for (const scenario of ["approved", "conflict", "unavailable"]) {
  const conflict = scenario === "conflict", unavailable = scenario === "unavailable";
  test(`remembered broker names ${unavailable ? "never guess while approved names are unavailable" : conflict ? "require review when another owner claims the name" : "preselect the approved existing investor"}`, async ({ page }) => {
    const brokerName = "MR EXAMPLE EXPANDED INVESTOR";
    let writes = 0;
    await page.route("**/api/**", route => route.fulfill({ json: [] }));
    await page.route("**/api/entities", route => route.fulfill({ json: [
      { id: "person", name: "Existing Investor" },
      ...(conflict || unavailable ? [{ id: "other", name: brokerName }] : []),
    ] }));
    await page.route("**/api/entity-aliases", route => route.fulfill(unavailable
      ? { status: 503, json: { message: "Unavailable" } } : { json: [{
      id: "reviewed:note:name", entityId: "person", alias: brokerName,
      source: "reviewed_contract_note", readOnly: true,
    }] }));
    await page.route("**/api/contract-notes/parse", route => route.fulfill({ json: {
      broker: "Synthetic Broker", clientName: brokerName, tradeDate: "2026-09-17", noteNumber: "OWNER-TEST",
      parseSessionId: "00000000-0000-4000-8000-000000000004", sourceFormat: "html",
      documentType: "CONTRACT_NOTE", documentConfidence: 1, warnings: [], alreadyImported: false,
      trades: [{ rowId: "a".repeat(64), name: "Renamed Company", isin: "INE000A01018",
        exchange: "NSE", series: "EQ", symbol: "EXAMPLE", action: "BUY", quantity: 1,
        price: 100, netAmount: 100, charges: 0, needsReview: false }],
    } }));
    await page.route("**/api/contract-notes/reconcile-preview", route => {
      expect(route.request().postDataJSON().entityName).toBe("Existing Investor");
      return route.fulfill({ json: { items: [], summary: {} } });
    });
    await page.route("**/api/contract-notes/import", route => {
      writes++; return route.fulfill({ json: {} });
    });
    await page.goto("/contract-note-review-test.html?parse");
    await page.getByTestId("input-contract-note-file").setInputFiles({
      name: "owner-note.htm", mimeType: "text/html",
      buffer: Buffer.from("<html>Synthetic confirmed-name fixture</html>"),
    });
    await expect(page.getByTestId("row-cn-trade-0")).toBeVisible();
    const owner = page.getByTestId("select-entity");
    if (conflict || unavailable) {
      await expect(owner).not.toContainText("Existing Investor");
      await expect(page.getByTestId("button-confirm-contract-note")).toBeDisabled();
      await expect(page.getByText(/Select the existing workspace owner before reconciliation or import/)).toBeVisible();
      if (unavailable) await expect(page.getByRole("alert")).toContainText("automatic name selection has been paused");
    } else {
      await expect(owner).toContainText("Existing Investor");
      await expect(page.getByTestId("button-confirm-contract-note")).toBeEnabled();
    }
    expect(writes).toBe(0, "recognising a name must not import anything automatically");
  });
}

for (const width of [390, 1100]) {
  test(`read-only split-profile evidence is visible without financial actions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    let writes = 0;
    await page.route("**/api/import-owner-diagnostics", route => {
      if (route.request().method() !== "GET") writes++;
      return route.fulfill({ json: {
        readOnly: true, checkedOwners: 2,
        coverage: "Stock rows include historical snapshots, not current values.",
        issues: [{ kind: "name_variant", reason: "Names alone do not establish identity.", brokerNames: [],
          owners: [
            { id: "short", name: "Example Investor", savedStockRows: 19, tradeRows: 12, ownedPortfolios: 2 },
            { id: "expanded", name: "Example Expanded Investor", savedStockRows: 0, tradeRows: 0, ownedPortfolios: 0 },
          ] }],
      } });
    });
    await page.goto("/contract-note-review-test.html?owner-diagnostics");
    await expect(page.getByText("Example Expanded Investor", { exact: true })).toBeVisible();
    await expect(page.getByText("Example Investor", { exact: true })).toBeVisible();
    await expect(page.getByText(/No profiles are merged and no financial data is changed/)).toBeVisible();
    await expect(page.getByText(/Saved stock rows include historical snapshots/)).toBeVisible();
    expect(await page.getByRole("button").allTextContents()).toEqual(["Refresh"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(writes).toBe(0);
  });
}
test("diagnostic failures are not shown as a clean review and recover only on requested refresh", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/import-owner-diagnostics", route => {
    requests++;
    return route.fulfill(requests === 1 ? { status: 503, json: { message: "Unavailable" } } : {
      json: { readOnly: true, checkedOwners: 2, issues: [], coverage: "Historical stock evidence only." },
    });
  });
  await page.goto("/contract-note-review-test.html?owner-diagnostics");
  await expect(page.getByRole("alert")).toContainText("Owner diagnostics are unavailable. No changes were made.");
  await expect(page.getByText("No possible owner conflicts found")).toHaveCount(0);
  expect(requests).toBe(1);
  await page.getByTestId("button-refresh-owner-diagnostics").click();
  await expect(page.getByText("No possible owner conflicts found")).toBeVisible();
  expect(requests).toBe(2);
});
