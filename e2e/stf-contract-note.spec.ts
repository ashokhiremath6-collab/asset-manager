import { test, expect } from "@playwright/test";

test("Short Term Funds has one contract-note menu route, owner review and separate holdings approval", async ({ page }) => {
  const rowId = "a".repeat(64);
  let saved = 0;
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/family-groups", route => route.fulfill({ json: { groups: [], members: [] } }));
  await page.route("**/api/entities", route => route.fulfill({ json: [{ id: "owner", name: "Synthetic Owner" }] }));
  await page.route("**/api/contract-notes/parse", route => {
    expect(route.request().postData()).toContain('name="bucket"\r\n\r\nSTF');
    return route.fulfill({ json: {
      parseSessionId: "11111111-1111-4111-8111-111111111111", noteNumber: "SYNTHETIC",
      tradeDate: "2026-10-12", documentType: "CONTRACT_NOTE", documentConfidence: 1,
      trades: [{ rowId, name: "Synthetic Liquid ETF", isin: "INF174KA1LV5",
        action: "SELL", quantity: 5320, price: 1126.57, netAmount: 5993057.27 }],
      warnings: [], equitySummary: [],
    } });
  });
  await page.route("**/api/contract-notes/reconcile-preview", route => route.fulfill({ json: {
    items: [{ rowId, status: "RECORDED_NEW" }], summary: { RECORDED_NEW: 1 },
  } }));
  await page.route("**/api/contract-notes/import", route => {
    const body = route.request().postDataJSON();
    expect(body.bucket).toBe("STF"); expect(body.entityName).toBe("Synthetic Owner");
    expect(body.selectedRowIds).toEqual([rowId]);
    saved++;
    return route.fulfill({ json: { ok: true, noteId: "synthetic-note", imported: 1, entryMode: "HISTORY_ONLY" } });
  });
  await page.route("**/api/contract-notes/synthetic-note/holdings-preview", route => route.fulfill({ json: {
    noteId: "synthetic-note", status: "ready", reviewToken: "b".repeat(64), issues: [],
    changes: [{ key: "isin:INF174KA1LV5", name: "Synthetic Liquid ETF", entityName: "Synthetic Owner",
      currency: "INR", action: "SELL", beforeQuantity: 5320, quantityChange: -5320,
      afterQuantity: 0, beforeCost: 5000000, afterCost: 0, location: "STF" }],
  } }));
  await page.goto("/short-term-contract-note-test.html");
  await expect(page.getByTestId("button-open-contract-note")).toBeHidden();
  await page.getByTestId("button-asset-entry-menu").click();
  await expect(page.getByTestId("button-open-contract-note")).toHaveCount(1);
  await page.getByTestId("button-open-contract-note").click();
  await page.getByTestId("input-contract-note-file").setInputFiles({
    name: "synthetic-note.pdf", mimeType: "application/pdf", buffer: Buffer.from("synthetic test"),
  });
  await expect(page.getByTestId("row-cn-trade-0")).toBeVisible();
  await expect(page.getByText("Family member (required)", { exact: true })).toBeVisible();
  await expect(page.getByTestId("button-confirm-contract-note")).toBeDisabled();
  await page.getByTestId("select-entity").click();
  await page.getByRole("option", { name: "Synthetic Owner", exact: true }).click();
  await expect(page.getByTestId("button-confirm-contract-note")).toBeEnabled();
  await page.getByTestId("button-confirm-contract-note").click();
  await expect(page.getByTestId("button-confirm-holding-application")).toBeVisible();
  expect(saved).toBe(1);
});
