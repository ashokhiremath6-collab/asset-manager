import { expect, test, type Page } from "@playwright/test";

test("distribution uses the one transaction workflow, not the simple ledger writer", async ({ page }) => {
  let ownerlessReads = 0;
  await page.route("**/api/portfolios/*/cash-flows**", route => route.fulfill({ json: [] }));
  await page.route("**/api/aif/options", route => route.fulfill({ json: {
    writeReady: true, entities: [{ id: "reviewed-owner", name: "Reviewed owner" }],
    portfolios: [{ id: "alt-credit-1", name: "Orchard Private Credit Fund", currency: "INR" }], bankAccounts: [],
  } }));
  await page.route("**/api/aif/alt-credit-1*", route => {
    if (!route.request().url().includes("entityId=")) ownerlessReads++;
    return route.fulfill({ json: { records: [], cashFlows: [], nav: null } });
  });
  await page.goto("/alternative-cash-flow-test.html");
  await page.getByTestId("button-open-alternative-cash-flow-entry").click();
  await page.getByTestId("select-alternative-cash-flow-type").click();
  await page.getByRole("option", { name: "Distribution", exact: true }).click();
  await expect(page.getByTestId("button-save-alternative-transaction")).toHaveCount(0);
  await expect(page.getByTestId("button-stage-alternative-cash-flow")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save distribution", exact: true })).toBeVisible();
  await expect(page.locator("#aif-fund")).toBeDisabled();
  expect(ownerlessReads).toBe(0);
  await page.getByTestId("select-alternative-cash-flow-type").click();
  await page.getByRole("option", { name: "Investment", exact: true }).click();
  await expect(page.getByTestId("button-save-alternative-transaction")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save distribution", exact: true })).toHaveCount(0);
});

test("fund audit view cannot create distributions, setup or tax allocations", async ({ page }) => {
  await page.route("**/api/aif/options", route => route.fulfill({ json: {
    writeReady: true, entities: [{ id: "test-owner", name: "Test owner" }],
    portfolios: [{ id: "test-fund", name: "Test fund", entityId: "test-owner" }], bankAccounts: [],
  } }));
  await page.route("**/api/aif/test-fund?*", route => route.fulfill({ json: {
    records: [{ id: "reviewed-setup", kind: "SETUP", entryKind: "ORIGINAL", portfolioId: "test-fund", entityId: "test-owner",
      data: { baselineDate: "2026-01-01", commitment: 1000, capitalPaid: 1000, capitalReturned: 0, units: 10, category: "II", accountingPolicy: "PERSONAL", policyNotes: "Reviewed fixture" },
      createdAt: "2026-01-01", actorUserId: "test-actor" }],
    cashFlows: [], nav: null,
  } }));
  await page.goto("/aif-distribution-test.html?auditOnly");
  await expect(page.getByRole("tab", { name: "Record distribution", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save distribution", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save annual tax allocation", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record / update setup", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByText("Audit & activity", { exact: true })).toBeVisible();
  await page.locator("details").filter({ has: page.getByLabel("Actions for reviewed-setup", { exact: true }) }).first().locator(":scope > summary").click();
  await page.getByLabel("Actions for reviewed-setup", { exact: true }).click();
  await page.getByRole("button", { name: "Append correction", exact: true }).click();
  await expect(page.getByText("Correcting setup record reviewed-setup.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record / update setup", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel correction", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cancel correction", exact: true })).toHaveCount(0);
});

test("Alternatives has one menu entry and no Payment or holding-detail shortcut", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/alternatives-list", route => route.fulfill({ json: [{
    id: "single-route-fund", name: "Synthetic Credit Fund", entityName: "Synthetic Owner",
    entityId: "synthetic-owner", category: "Invits", currency: "INR",
    latestValue: 100, purchaseValue: 90, asOfDate: "2026-09-30",
    performance: { calculationStatus: "incomplete", calculatedPostTaxXirr: null },
  }] }));
  await page.goto("/alternatives-performance-test.html");
  await expect(page.getByTestId("invit-workbench")).toHaveCount(0);
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await page.getByTestId("row-alt-holding-single-route-fund").click();
  await expect(page.getByTestId("dialog-holding-detail").getByRole("button", { name: "Enter transaction history", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await expect(page.getByRole("button", { name: "Payment", exact: true })).toHaveCount(0);
  await page.getByTestId("button-asset-entry-menu").click();
  await expect(page.getByTestId("button-invit-distributions")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Enter transaction history", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Enter transaction history", exact: true }).click();
  await expect(page.getByTestId("alternative-cash-flow-entry-panel")).toBeVisible();
});

async function openInvitEntry(page: Page) {
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/portfolios/alternatives-list*", route => route.fulfill({ json: [{
    id: "invit-entry", name: "Synthetic InvIT", entityId: "reviewed-owner",
    entityName: "Reviewed owner", category: "Invits", currency: "INR",
    latestValue: 100, purchaseValue: 90, asOfDate: "2026-09-30",
    performance: { calculationStatus: "incomplete", calculatedPostTaxXirr: null },
  }] }));
  await page.route("**/api/invit/invit-entry?*", route => route.fulfill({ json: {
    records: [], documents: [], projection: {}, summary: {},
  } }));
  await page.goto("/alternatives-performance-test.html");
  await expect(page.getByTestId("invit-workbench")).toHaveCount(0);
  await page.getByTestId("button-asset-entry-menu").click();
  await page.getByTestId("button-open-alternative-cash-flow-entry").click();
  await expect(page.getByTestId("invit-workbench")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Save reviewed distribution", exact: true })).toBeVisible();
  await expect(page.getByLabel("InvIT holding", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("select-alternative-cash-flow-type")).toHaveCount(0);
  await expect(page.getByTestId("button-save-alternative-transaction")).toHaveCount(0);
  await expect(page.getByTestId("button-stage-alternative-cash-flow")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save distribution", exact: true })).toHaveCount(0);
}

test("InvIT imported payout uses the existing entry route and saves once with unknown TDS preserved", async ({ page }) => {
  const writes: Array<{ url: string; body: any }> = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.method() === "POST" && !request.url().endsWith("/documents")) {
      writes.push({ url: request.url(), body: request.postDataJSON() });
    }
  });
  await openInvitEntry(page);
  await page.route("**/api/invit/invit-entry/documents", route => route.fulfill({ json: {
    document: { id: "source-doc", fileName: "synthetic-notice.pdf", sourceKind: "ISSUER_NOTICE" },
    extraction: { payouts: [{
      reference: "Imported payout", isin: "INE123456789", gross: 1250.55, net: 1200,
      tds: null, paymentDate: "2026-09-30",
    }] },
  } }));
  await page.getByLabel("Upload InvIT document", { exact: true }).setInputFiles({
    name: "synthetic-notice.pdf", mimeType: "application/pdf", buffer: Buffer.from("Mocked reader response; not a parser fixture"),
  });
  await page.getByRole("button", { name: "Review payout", exact: true }).click();
  await expect(page.getByLabel("Reference", { exact: true })).toHaveValue("Imported payout");
  await expect(page.getByLabel("Gross", { exact: true })).toHaveValue("1250.55");
  await page.getByLabel("Reference", { exact: true }).fill("Reviewed payout");
  let finishSave!: () => void;
  const saveGate = new Promise<void>(resolve => { finishSave = resolve; });
  await page.route("**/api/invit/invit-entry/records", async route => {
    await saveGate;
    await route.fulfill({ json: { id: "saved-distribution" } });
  });
  await page.getByRole("button", { name: "Save reviewed distribution", exact: true }).click();
  await expect(page.getByTestId("button-close-alternative-cash-flow-entry")).toBeDisabled();
  await expect(page.getByTestId("select-alternative-cash-flow-target")).toBeDisabled();
  expect(writes).toHaveLength(1);
  expect(writes[0].url).toContain("/api/invit/invit-entry/records");
  expect(writes[0].body).toMatchObject({
    entityId: "reviewed-owner", kind: "DISTRIBUTION", entryKind: "ORIGINAL", documentId: "source-doc",
    data: { reference: "Reviewed payout", gross: 1250.55, net: 1200, tds: null, status: "DRAFT" },
  });
  finishSave();
  await expect(page.getByRole("status")).toContainText("Distribution saved.");
  await expect(page.getByLabel("Reference", { exact: true })).toHaveValue("");
  await expect(page.getByTestId("button-close-alternative-cash-flow-entry")).toBeEnabled();
  expect(writes).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("InvIT failed save preserves entered values without a blank page or automatic retry", async ({ page }) => {
  let attempts = 0;
  await openInvitEntry(page);
  await page.route("**/api/invit/invit-entry/records", route => {
    attempts++;
    return route.fulfill({ status: 409, json: { message: "A matching payout already exists. Review the existing record." } });
  });
  await page.getByLabel("Reference", { exact: true }).fill("Keep my draft");
  await page.getByLabel("ISIN", { exact: true }).fill("INE123456789");
  await page.getByLabel("Gross", { exact: true }).fill("100.55");
  await page.getByRole("button", { name: "Save reviewed distribution", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Your draft is still here");
  await expect(page.getByLabel("Reference", { exact: true })).toHaveValue("Keep my draft");
  await expect(page.getByLabel("Gross", { exact: true })).toHaveValue("100.55");
  await expect(page.getByTestId("button-close-alternative-cash-flow-entry")).toBeEnabled();
  await expect(page.getByTestId("invit-workbench")).toBeVisible();
  expect(attempts).toBe(1);
});
