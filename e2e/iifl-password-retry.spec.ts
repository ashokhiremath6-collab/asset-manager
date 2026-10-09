import { expect, test } from "@playwright/test";
import { clickEntryAction } from "./entry-menu";

const pdf = Buffer.from("%PDF-1.4 encrypted IIFL fixture");

async function openIiflPage(page: import("@playwright/test").Page) {
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("iifl");
}

for (const date of ["2026-04-30", "2026-05-31"]) {
  test(`monthly IIFL ${date} opens a dated signed-value preview without saving`, async ({ page }) => {
    let saves = 0;
    await page.route("**/api/**", route => route.fulfill({ json: [] }));
    await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
    await page.route("**/api/iifl-investments/statement/parse", route => route.fulfill({ json: {
      asOfDate: date, errors: [], holdings: [
        { name: "Reviewed managed fund", quantity: 10, avgCost: 100, marketPrice: 125,
          purchaseValue: 1000, currentValue: 1250, irrPct: null, asOfDate: date },
        { name: "Broker cash", quantity: null, avgCost: null, marketPrice: null,
          purchaseValue: null, currentValue: -20, irrPct: null, asOfDate: date },
      ],
    } }));
    await page.route("**/api/iifl-investments/statement", route => {
      saves++;
      return route.fulfill({ json: { imported: 2 } });
    });
    await openIiflPage(page);
    await clickEntryAction(page, "button-add-statement");
    await page.getByTestId("input-statement-file").setInputFiles({
      name: "anonymous-monthly-report.pdf", mimeType: "application/pdf", buffer: pdf,
    });
    await expect(page.getByTestId("input-name-0")).toHaveValue("Reviewed managed fund");
    await expect(page.getByTestId("input-name-1")).toHaveValue("Broker cash");
    await expect(page.getByTestId("input-currentValue-1")).toHaveValue("-20");
    await expect(page.getByTestId("input-date-0")).toHaveValue(date === "2026-04-30" ? "30-04-26" : "31-05-26");
    await expect(page.getByTestId("input-irrPct-0")).toHaveValue("");
    expect(saves).toBe(0);
  });
}

test("current IIFL statement retries the selected PDF password and stays in review", async ({ page }) => {
  let parseAttempts = 0;
  let saveAttempts = 0;
  const requestBodies: string[] = [];
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/iifl-investments", route => route.fulfill({ json: [] }));
  await page.route("**/api/iifl-investments/statement/parse", async route => {
    parseAttempts += 1;
    const body = route.request().postDataBuffer()?.toString("latin1") || "";
    requestBodies.push(body);
    if (parseAttempts === 1) {
      return route.fulfill({ status: 400, json: { code: "PASSWORD_REQUIRED", message: "PDF password required" } });
    }
    return route.fulfill({ json: { holdings: [{
      name: "Retry Corp", quantity: 12, avgCost: 100, marketPrice: 125,
      purchaseValue: 1200, currentValue: 1500, asOfDate: "01-01-26",
    }] } });
  });
  await page.route("**/api/iifl-investments/statement", async route => {
    saveAttempts += 1;
    return route.fulfill({ json: { imported: 1 } });
  });

  await openIiflPage(page);
  await clickEntryAction(page, "button-add-statement");
  await page.getByTestId("input-statement-file").setInputFiles({
    name: "encrypted-current.pdf", mimeType: "application/pdf", buffer: pdf,
  });
  await expect(page.getByLabel("PAN/PDF password")).toHaveAttribute("type", "password");
  await page.getByLabel("PAN/PDF password").fill("tenant-pan-password");
  await page.getByTestId("button-retry-iifl-statement-password").click();
  await expect(page.getByTestId("input-name-0")).toHaveValue("Retry Corp");
  expect(parseAttempts).toBe(2);
  expect(requestBodies[0]).toContain("encrypted-current.pdf");
  expect(requestBodies[1]).toContain("encrypted-current.pdf");
  expect(requestBodies[1]).toContain("tenant-pan-password");
  expect(requestBodies[1]).toContain(pdf.toString("latin1"));
  expect(saveAttempts).toBe(0);
});

test("historical IIFL password is retried and submitted with its selected PDF when saved", async ({ page }) => {
  let previewAttempts = 0;
  let saveBody = "";
  const report = {
    reportDate: "31-03-2024", periodFrom: null, periodTo: "31-03-2024",
    holdings: [
      { name: "Historical Corp", identifier: null, category: "Equity", quantity: 5, holdingCost: 400, marketValue: 500, priceDate: "2024-03-28" },
      { name: "Broker cash", identifier: null, category: "BROKER CASH", quantity: null, holdingCost: null, marketValue: -20 },
      { name: "Bank balance", identifier: "12345678901234", category: "BANK", quantity: null, holdingCost: null, marketValue: 1000 },
    ],
    cashFlowCoverage: "not_provided",
    transactions: [], cashFlows: [], portfolioTotal: 500, warnings: [],
  };
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/entities", route => route.fulfill({ json: [{ id: "owner-1", name: "Test Owner" }] }));
  await page.route("**/api/iifl-investments", route => route.fulfill({ json: [] }));
  await page.route("**/api/iifl-investments/historical-reports", route => route.fulfill({ json: [] }));
  await page.route("**/api/iifl-investments/historical-reports/preview", async route => {
    previewAttempts += 1;
    const body = route.request().postDataBuffer()?.toString("latin1") || "";
    if (previewAttempts === 1) {
      expect(body).toContain("encrypted-history.pdf");
      return route.fulfill({ status: 400, json: { code: "PASSWORD_REQUIRED", message: "PDF password required" } });
    }
    expect(body).toContain("encrypted-history.pdf");
    expect(body).toContain("history-pan-password");
    expect(body).toContain(pdf.toString("latin1"));
    return route.fulfill({ json: { report, fingerprint: "stable-fingerprint" } });
  });
  await page.route("**/api/iifl-investments/historical-reports", async route => {
    if (route.request().method() === "POST") {
      saveBody = route.request().postDataBuffer()?.toString("latin1") || "";
      return route.fulfill({ json: { id: "saved-report" } });
    }
    return route.fulfill({ json: [] });
  });

  await openIiflPage(page);
  await clickEntryAction(page, "button-iifl-historical-reports");
  await page.getByTestId("input-iifl-historical-pdfs").setInputFiles({
    name: "encrypted-history.pdf", mimeType: "application/pdf", buffer: pdf,
  });
  await expect(page.getByLabel("PAN/PDF password")).toBeVisible();
  await page.getByLabel("PAN/PDF password").fill("history-pan-password");
  await page.getByTestId("button-retry-iifl-historical-password").click();
  await expect(page.getByText("Historical Corp")).toBeVisible();
  await expect(page.getByText("Cash-flow section not provided")).toBeVisible();
  await expect(page.getByText("Its absence does not establish zero flows or complete cash-flow coverage.")).toBeVisible();
  await expect(page.getByText("Printed cash-flow lines (0)")).toHaveCount(0);
  await expect(page.getByText("2024-03-28")).toBeVisible();
  await expect(page.getByText("₹-20.00", { exact: true })).toBeVisible();
  await expect(page.getByText("••••1234", { exact: true })).toBeVisible();
  await expect(page.getByText("12345678901234", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("select-iifl-historical-owner")).toBeVisible();
  await page.getByTestId("select-iifl-historical-owner").click();
  await page.getByRole("option", { name: "Test Owner" }).click();
  await page.getByTestId("button-save-iifl-historical-report").click();
  await expect.poll(() => saveBody).not.toBe("");
  expect(previewAttempts).toBe(2);
  expect(saveBody).toContain("encrypted-history.pdf");
  expect(saveBody).toContain("history-pan-password");
  expect(saveBody).toContain("stable-fingerprint");
  expect(saveBody).toContain("owner-1");
  expect(saveBody).toContain(pdf.toString("latin1"));
});

test("current IIFL review requires owner confirmation and preserves same-name cash rows by owner", async ({ page }) => {
  let importedRows: any[] = [];
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/entities", route => route.fulfill({ json: [
    { id: "ashok", name: "Ashok" },
    { id: "cellular-trust", name: "Cellular Trust" },
  ] }));
  await page.route("**/api/iifl-investments", route => route.fulfill({ json: [] }));
  await page.route("**/api/iifl-investments/statement/parse", route => route.fulfill({ json: {
    holdings: [
      { name: "Cash Balance", entityName: "Unknown Family Trust", quantity: 1, currentValue: 2500 },
      { name: "Cash Balance", quantity: 1, currentValue: 2500 },
    ],
  } }));
  await page.route("**/api/iifl-investments/statement", async route => {
    importedRows = route.request().postDataJSON().holdings;
    return route.fulfill({ json: { imported: importedRows.length } });
  });

  await openIiflPage(page);
  await clickEntryAction(page, "button-add-statement");
  await page.getByTestId("input-statement-file").setInputFiles({
    name: "owner-review.pdf", mimeType: "application/pdf", buffer: pdf,
  });
  await expect(page.getByTestId("row-holding-1")).toBeVisible();
  await expect(page.getByTestId("source-owner-iifl-0")).toContainText("Unknown Family Trust");
  await expect(page.getByTestId("button-confirm-statement")).toBeDisabled();

  await page.getByTestId("select-iifl-row-owner-0").click();
  await page.getByRole("option", { name: "Cellular Trust" }).click();
  await page.getByTestId("select-iifl-row-owner-1").click();
  await page.getByRole("option", { name: "Ashok" }).click();
  await expect(page.getByTestId("button-confirm-statement")).toBeEnabled();
  await page.getByTestId("button-confirm-statement").click();

  await expect.poll(() => importedRows.length).toBe(2);
  expect(importedRows.map((row) => [row.name, row.entityName])).toEqual([
    ["Cash Balance", "Cellular Trust"],
    ["Cash Balance", "Ashok"],
  ]);
});

test("IIFL generic import keeps parsed source owner evidence separate from confirmed tenant owner", async ({ page }) => {
  let importedRows: any[] = [];
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/entities", route => route.fulfill({ json: [
    { id: "cellular-trust", name: "Cellular Trust" },
  ] }));
  await page.route("**/api/iifl-investments", route => route.fulfill({ json: [] }));
  await page.route("**/api/iifl-investments/parse", route => route.fulfill({ json: { rows: [
    { name: "Cash Balance", entityName: "Unrecognized Trust", quantity: 1, currentValue: 700 },
  ] } }));
  await page.route("**/api/iifl-investments/import", async route => {
    importedRows = route.request().postDataJSON().rows;
    return route.fulfill({ json: { imported: importedRows.length } });
  });

  await openIiflPage(page);
  await clickEntryAction(page, "button-open-import");
  await page.getByTestId("input-import-file").setInputFiles({
    name: "holdings.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Entity\nCash Balance,Unrecognized Trust"),
  });
  await expect(page.getByTestId("source-owner-iifl-0")).toContainText("Unrecognized Trust");
  await expect(page.getByTestId("button-confirm-import")).toBeDisabled();
  await page.getByTestId("select-iifl-row-owner-0").click();
  await page.getByRole("option", { name: "Cellular Trust" }).click();
  await page.getByTestId("button-confirm-import").click();
  await expect.poll(() => importedRows.length).toBe(1);
  expect(importedRows[0]).toMatchObject({ name: "Cash Balance", entityName: "Cellular Trust" });
  expect(importedRows[0]).not.toHaveProperty("sourceOwnerName");
  expect(importedRows[0]).not.toHaveProperty("ownerSelection");
});