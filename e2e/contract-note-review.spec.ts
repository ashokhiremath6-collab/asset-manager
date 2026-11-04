import { test, expect } from "@playwright/test";
import { contractNoteImportRequestSchema } from "../shared/contract-note-review-request";

test("reader failure offers manual correction with retained file and an explicit review, without saving automatically", async ({ page }) => {
  let parseCalls = 0;
  let writes = 0;
  await page.route("**/api/entities", route => route.fulfill({ json: [{ id: "owner", name: "Test Investor" }] }));
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [] }));
  await page.route("**/api/contract-notes/import", route => { writes++; return route.fulfill({ status: 500, json: {} }); });
  await page.route("**/api/contract-notes/parse", route => {
    parseCalls++;
    if (parseCalls === 1) return route.fulfill({ status: 504, json: { message: "Statement reading exceeded the processing limit." } });
    const body = route.request().postData() || "";
    expect(body).toContain('name="file"');
    expect(body).toContain("synthetic original evidence");
    expect(body).toContain('name="manualReview"');
    expect(body).toContain('"accepted":true');
    expect(body).toContain('"netAmount":1002');
    expect(body).not.toContain('name="password"');
    return route.fulfill({ json: {
      broker: "Test Broker", noteNumber: "TEST-1", tradeDate: "2025-01-02", clientName: "Test Investor",
      trades: [{ rowId: "a".repeat(64), name: "Example Ltd", isin: "INE000A01010", exchange: "NSE", action: "BUY",
        quantity: 10, price: 100, netAmount: 1002, needsReview: true, reviewReasons: ["User-entered figures"] }],
      warnings: ["User-entered figures. Check every fill against the original note."],
      parseSessionId: "00000000-0000-4000-8000-000000000001",
      documentType: "USER_ENTERED", documentConfidence: null, alreadyImported: false,
    } });
  });
  await page.route("**/api/contract-notes/reconcile-preview", route => route.fulfill({ json: { items: [], summary: {} } }));
  await page.goto("/contract-note-review-test.html?parse");
  await page.getByTestId("input-contract-note-file").setInputFiles({
    name: "source.pdf", mimeType: "application/pdf", buffer: Buffer.from("synthetic original evidence"),
  });
  await expect(page.getByTestId("contract-note-parse-error")).toContainText("processing limit");
  await page.getByRole("button", { name: "Enter or correct trades from original document" }).click();
  const entry = page.getByRole("region", { name: "Enter contract note from original" });
  await entry.getByLabel("Broker", { exact: true }).fill("Test Broker");
  await entry.getByLabel("Note number", { exact: true }).fill("TEST-1");
  await entry.getByLabel("Trade date", { exact: true }).fill("2025-01-02");
  await entry.getByLabel("Investor", { exact: true }).selectOption("Test Investor");
  await entry.getByLabel("Trade fills from your spreadsheet").fill("Example Ltd\tINE000A01010\tNSE\tBUY\t10\t100\t1002\t123");
  const review = entry.getByRole("button", { name: "Review entered trades" });
  await expect(review).toBeDisabled();
  await entry.getByRole("checkbox").check();
  await review.click();
  await expect(page.getByText("User-entered figures. Check every fill against the original note.", { exact: true })).toBeVisible();
  expect(parseCalls).toBe(2);
  expect(writes).toBe(0);
});

test("additional purchase shows matching alert and can be confirmed without an extra selection", async ({ page }) => {
  let applied = 0;
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [{
    id: "note", noteNumber: "TEST", tradeDate: "2026-11-02", tradesCount: 1,
    entryMode: "HISTORY_ONLY", holdingApplicationStatus: "NOT_APPLIED",
  }] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => route.fulfill({ json: {
    status: "ready", reviewToken: "purchase-review", issues: [],
    sourceReviews: [{
      key: "isin:INE075B01012", name: "Triveni Power", soldQuantity: 0, purchaseQuantity: 210,
      selectedHoldingId: "large",
      candidates: [
        { holdingId: "large", family: "equity_holding", name: "Triveni Power", location: "Direct Stocks", quantity: 11000, valueOnly: false },
        { holdingId: "small", family: "equity_holding", name: "Triveni Power", location: "Direct Stocks", quantity: 100, valueOnly: false },
      ],
    }],
    changes: [{
      key: "isin:INE075B01012", name: "Triveni Power", entityName: "Investor", isin: "INE075B01012",
      currency: "INR", action: "BUY", beforeQuantity: 11000, quantityChange: 210, afterQuantity: 11210,
      beforeCost: 8889070, afterCost: 8984391,
      matchingNotice: "More than one holding matches. This is an additional purchase: only the selected entry receives the new shares; all other entries remain unchanged.",
    }],
  } }));
  await page.route("**/api/contract-notes/note/apply-holdings", route => {
    expect(route.request().postDataJSON()).toEqual({ reviewToken: "purchase-review" });
    applied++;
    return route.fulfill({ json: { status: "applied", affectedPortfolioIds: [] } });
  });
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes", exact: true }).click();
  await expect(page.getByText(/This is an additional purchase:/)).toBeVisible();
  await expect(page.getByLabel("Existing holding for Triveni Power")).toHaveValue("large");
  await expect(page.getByText("Triveni Power · 210 units purchased")).toBeVisible();
  const confirm = page.getByTestId("button-confirm-holding-application");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText("This note has been applied to current holdings.", { exact: true })).toBeVisible();
  expect(applied).toBe(1);
});

for (const width of [1100, 390]) {
  test(`a saved note can recover its investor and match a renamed company by ISIN at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const ownerId = "00000000-0000-4000-8000-000000000001";
    const otherId = "00000000-0000-4000-8000-000000000002";
    let confirmations = 0, previews = 0;
    await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [{
      id: "note", noteNumber: "TEST", tradeDate: "2026-10-27", tradesCount: 1,
      entryMode: "HISTORY_ONLY", holdingApplicationStatus: "NOT_APPLIED",
    }] }));
    await page.route("**/api/contract-notes/note/holdings-preview", async route => {
      previews++;
      const selected = route.request().method() === "POST" ? route.request().postDataJSON().ownerEntityId : null;
      await route.fulfill({ json: {
        status: selected ? "ready" : "blocked",
        ...(selected ? { reviewToken: `review-for-${selected}` } : {}),
        issues: selected ? [] : ["Select the investor for this saved note. No re-upload is needed."],
        sourceReviews: [],
        ownerReview: { required: true, selectedEntityId: selected,
          sourceNames: ["MR EXPANDED INVESTOR NAME"],
          candidates: [{ id: ownerId, name: "Existing investor", suggested: true },
            { id: otherId, name: "Other investor", suggested: false }] },
        changes: selected ? [{
          key: "isin:INE818A01017", name: "SELAN EXPLORATION TE", entityName: "Existing investor",
          isin: "INE818A01017", currency: "INR", action: "SELL",
          beforeQuantity: 8600, quantityChange: -3381, afterQuantity: 5219, beforeCost: 7093017, afterCost: 4304523,
        }] : [],
      } });
    });
    await page.route("**/api/contract-notes/note/apply-holdings", route => {
      confirmations++;
      expect(route.request().postDataJSON()).toEqual({ reviewToken: `review-for-${ownerId}`, ownerEntityId: ownerId });
      return route.fulfill({ json: { status: "applied", affectedPortfolioIds: [] } });
    });
    await page.goto("/contract-note-review-test.html");
    await page.getByRole("button", { name: "Review holding changes", exact: true }).click();
    const owner = page.getByTestId("select-contract-note-owner");
    await expect(owner).toHaveValue("");
    await expect(page.getByText("MR EXPANDED INVESTOR NAME", { exact: true })).toBeVisible();
    const confirm = page.getByTestId("button-confirm-holding-application");
    await expect(confirm).toBeDisabled();
    await owner.selectOption(ownerId);
    await expect(confirm).toBeEnabled();
    await expect(page.getByRole("cell", { name: /SELAN EXPLORATION TE/ })).toContainText("INE818A01017");
    expect(confirmations).toBe(0);
    expect(previews).toBe(2);
    await confirm.click();
    await expect(page.getByText("This note has been applied to current holdings.", { exact: true })).toBeVisible();
    expect(confirmations).toBe(1);
  });
}

test("approved exited purchases confirm as supporting history without asking to add shares again", async ({ page }) => {
  let confirmations = 0;
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [
    { id: "note", noteNumber: "EXITED", tradeDate: "2026-05-25", tradesCount: 40,
      entryMode: "HISTORY_ONLY", holdingApplicationStatus: "NOT_APPLIED" },
  ] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => route.fulfill({ json: {
    status: "ready", reviewToken: "closed-history-review", issues: [], changes: [{
      key: "isin:INE183W23014", name: "Example InvIT", entityName: "Fixture owner",
      isin: "INE183W23014", currency: "INR", action: "BUY", evidenceOnly: true,
      beforeQuantity: 0, quantityChange: 0, afterQuantity: 0, beforeCost: 0, afterCost: 0,
      valuationNotice: "Already included in the approved fully exited history. No shares will be added again.",
    }],
  } }));
  await page.route("**/api/contract-notes/note/apply-holdings", route => {
    confirmations++;
    expect(route.request().postDataJSON()).toEqual({ reviewToken: "closed-history-review" });
    return route.fulfill({ json: { status: "applied", affectedPortfolioIds: [] } });
  });
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes" }).click();
  await expect(page.getByText(/No shares will be added again/)).toBeVisible();
  await expect(page.getByText("Already exited · unchanged")).toBeVisible();
  const confirm = page.getByRole("button", { name: "Confirm history only", exact: true });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText("Supporting history confirmed. Current holdings and cash flows were not changed.")).toBeVisible();
  expect(confirmations).toBe(1);
});

test("holding statement displays 0.64 Liquid BeES as a residual without rounding to one unit", async ({ page }) => {
  await page.goto("/contract-note-review-test.html?residual");
  await expect(page.getByText("Residual holding", { exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "0.64 Residual holding", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText("Residual holding", { exact: true })).toBeVisible();
});

test("cross-register review requires explicit links and preserves a fractional Liquid BeES residual", async ({ page }) => {
  let previews = 0, applies = 0;
  const invitId = "00000000-0000-4000-8000-000000000002";
  const liquidId = "00000000-0000-4000-8000-000000000003";
  const selections = [
    { key: "isin:INE183W23014", holdingId: invitId, family: "equity_holding", remainingQuantity: 22230 },
    { key: "isin:INF732E01037", holdingId: liquidId, family: "equity_line" },
  ];
  const sourceReviews = [
    { key: selections[0].key, name: "Example InvIT Fund", soldQuantity: 142770,
      candidates: [{ holdingId: invitId, family: "equity_holding", name: "Example InvIT Fund", location: "Alternatives", quantity: 1, valueOnly: true }] },
    { key: selections[1].key, name: "Nippon India ETF Liquid BeES", soldQuantity: 10,
      candidates: [{ holdingId: liquidId, family: "equity_line", name: "Nippon India ETF Liquid BeES", location: "Short Term Funds", quantity: 10.64, valueOnly: false }] },
  ];
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [
    { id: "note", noteNumber: "TEST", tradeDate: "2026-09-15", tradesCount: 1435, entryMode: "HISTORY_ONLY", holdingApplicationStatus: "NOT_APPLIED" },
  ] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: {
      status: "blocked", changes: [], sourceReviews, issues: ["Link the existing holdings before applying."],
    } });
    previews++;
    expect(route.request().postDataJSON()).toEqual({ selections });
    return route.fulfill({ json: { status: "ready", reviewToken: "a".repeat(64), issues: [], sourceReviews, changes: [
      { key: selections[0].key, name: "Example InvIT Fund", isin: "INE183W23014", entityName: "Test owner", currency: "INR", action: "SELL",
        beforeQuantity: 165000, quantityChange: -142770, afterQuantity: 22230, beforeCost: 9900000, afterCost: 1333800, location: "Alternatives",
        valuationNotice: "Remaining value and cost are prorated from the existing statement, not a new market valuation." },
      { key: selections[1].key, name: "Nippon India ETF Liquid BeES", isin: "INF732E01037", entityName: "Test owner", currency: "INR", action: "SELL",
        beforeQuantity: 10.64, quantityChange: -10, afterQuantity: 0.64, beforeCost: 10640, afterCost: 640, location: "Short Term Funds" },
    ] } });
  });
  await page.route("**/api/contract-notes/note/apply-holdings", route => {
    applies++;
    expect(route.request().postDataJSON()).toEqual({ reviewToken: "a".repeat(64), selections });
    return route.fulfill({ json: { status: "applied", affectedPortfolioIds: [] } });
  });
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes" }).click();
  const confirm = page.getByTestId("button-confirm-holding-application");
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Existing holding for Example InvIT Fund", { exact: true }).selectOption(invitId);
  await page.getByLabel("Remaining units for Example InvIT Fund").fill("22,230");
  await page.getByLabel("Existing holding for Nippon India ETF Liquid BeES", { exact: true }).selectOption(liquidId);
  await expect(confirm).toBeDisabled();
  await page.getByRole("button", { name: "Update holding preview" }).click();
  await expect(confirm).toBeEnabled();
  await expect(page.getByText("Residual holding · fractional units", { exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "0.64 Residual holding · fractional units", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "22,230", exact: true })).toBeVisible();
  await page.getByLabel("Remaining units for Example InvIT Fund").fill("22000");
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Remaining units for Example InvIT Fund").fill("22230");
  await page.getByRole("button", { name: "Update holding preview" }).click();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText("This note has been applied to current holdings.")).toBeVisible();
  expect(previews).toBeGreaterThanOrEqual(1);
  expect(applies).toBe(1);
});

test("a 1,435-fill note confirms once with every source row and no client-supplied amounts", async ({ page }) => {
  const trades = Array.from({ length: 1435 }, (_, index) => ({
    rowId: index.toString(16).padStart(64, "0"),
    name: "Example InvIT", isin: "INE000A01018", exchange: "NSE", series: "EQ",
    symbol: "EXAMPLE", action: "SELL", quantity: 1, price: 100, netAmount: 99, charges: 1,
    needsReview: false,
  }));
  let imports = 0;
  await page.route("**/api/entities", route => route.fulfill({ json: [] }));
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [] }));
  await page.route("**/api/contract-notes/parse", route => route.fulfill({ json: {
    trades, tradeDate: "2026-09-17", noteNumber: "LARGE-TEST",
    parseSessionId: "00000000-0000-4000-8000-000000000001",
    documentType: "CONTRACT_NOTE", documentConfidence: 1, warnings: [],
  } }));
  await page.route("**/api/contract-notes/reconcile-preview", route => route.fulfill({ json: { items: [], summary: {} } }));
  await page.route("**/api/contract-notes/import", route => {
    const payload = route.request().postDataJSON();
    expect(contractNoteImportRequestSchema.safeParse(payload).success).toBe(true);
    expect(payload.selectedRowIds).toEqual(trades.map(trade => trade.rowId));
    expect(payload.reviewedRowIds).toEqual([]);
    expect(payload.trades).toBeUndefined();
    imports++;
    return route.fulfill({ json: { noteId: "large-note", imported: 1435, entryMode: "HISTORY_ONLY" } });
  });
  await page.route("**/api/contract-notes/large-note/holdings-preview", route => route.fulfill({
    json: { status: "blocked", changes: [], issues: ["Synthetic note: holding application is not part of this test."] },
  }));
  await page.goto("/contract-note-review-test.html?parse");
  await page.getByTestId("input-contract-note-file").setInputFiles({
    name: "large-fixture.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nsynthetic"),
  });
  // Rendering this large fill table can exceed five seconds on a shared runner.
  await expect(page.getByTestId("cn-asset-summary").getByText("1435 fills · 1 asset/side groups · INR")).toBeVisible({ timeout: 15_000 });
  const confirm = page.getByTestId("button-confirm-contract-note");
  await expect(confirm).toBeEnabled();
  await expect(confirm).toContainText("Record 1435 trades");
  await confirm.click();
  await expect(page.getByText("Synthetic note: holding application is not part of this test.")).toBeVisible();
  expect(imports).toBe(1);
});

test("legacy Kotak .htm uploads use per-fill selection and history-only review", async ({ page }) => {
  const trades = [
    {
      rowId: "a".repeat(64), name: "Example Industries", isin: "INE000A01018",
      exchange: "NSE", series: "EQ", symbol: "EXAMPLE", action: "BUY",
      quantity: 10, price: 100, netAmount: 1000, charges: 0, needsReview: false,
    },
    {
      rowId: "b".repeat(64), name: "Sample Technologies", isin: "INE000B01019",
      exchange: "NSE", series: "EQ", symbol: "SAMPLE", action: "SELL",
      quantity: 2, price: 200, netAmount: 400, charges: 0, needsReview: false,
    },
  ];
  let parseBody = "";
  let importCount = 0;
  await page.route("**/api/entities", route => route.fulfill({ json: [] }));
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [] }));
  await page.route("**/api/contract-notes/parse", route => {
    parseBody = route.request().postData() || "";
    return route.fulfill({ json: {
      broker: "Kotak Securities", trades, tradeDate: "2026-09-17", noteNumber: "KOTAK-HTML-TEST",
      parseSessionId: "00000000-0000-4000-8000-000000000004",
      sourceFormat: "html", documentType: "CONTRACT_NOTE", documentConfidence: 1,
      warnings: [], alreadyImported: false,
    } });
  });
  await page.route("**/api/contract-notes/reconcile-preview", route => route.fulfill({ json: { items: [], summary: {} } }));
  await page.route("**/api/contract-notes/import", route => {
    const payload = route.request().postDataJSON();
    expect(contractNoteImportRequestSchema.safeParse(payload).success).toBe(true);
    expect(payload.selectedRowIds).toEqual([trades[0].rowId]);
    expect(payload.reviewedRowIds).toEqual([]);
    expect(payload.trades).toBeUndefined();
    importCount++;
    return route.fulfill({ json: { noteId: "html-note", imported: 1, entryMode: "HISTORY_ONLY" } });
  });
  await page.route("**/api/contract-notes/html-note/holdings-preview", route => route.fulfill({
    json: { status: "blocked", changes: [], issues: ["Synthetic HTML note: review holdings separately."] },
  }));

  await page.goto("/contract-note-review-test.html?parse");
  const fileInput = page.getByTestId("input-contract-note-file");
  await expect(fileInput).toHaveAttribute("accept", ".pdf,.htm,.html,.csv,.xls,.xlsx");
  await expect(page.getByText(/Legacy Kotak HTML notes are supported/)).toBeVisible();
  await page.getByTestId("input-contract-note-file").setInputFiles({
    name: "legacy-kotak-note.htm",
    mimeType: "text/html",
    buffer: Buffer.from("<html><body>Synthetic legacy Kotak note fixture</body></html>"),
  });
  await expect(page.getByTestId("row-cn-trade-1")).toBeVisible();
  expect(parseBody).toContain("legacy-kotak-note.htm");
  expect(parseBody).toContain("HISTORY_ONLY");
  await page.getByTestId("checkbox-cn-trade-1").uncheck();
  await expect(page.getByTestId("button-confirm-contract-note")).toContainText("Record 1 trade");
  await page.getByTestId("button-confirm-contract-note").click();
  await expect(page.getByText("Synthetic HTML note: review holdings separately.")).toBeVisible();
  expect(importCount).toBe(1);
});

test("preapproval asset summary combines fills and follows selection without importing", async ({ page }) => {
  let imports = 0;
  const base = { name: "Example InvIT", isin: "INE000A01018", exchange: "NSE", series: "EQ",
    symbol: "EXAMPLE", action: "BUY", charges: 0, needsReview: false };
  const trades = [
    { ...base, rowId: "a", quantity: 10, price: 100, netAmount: 1000 },
    { ...base, rowId: "b", quantity: 30, price: 120, netAmount: 3600 },
    { ...base, rowId: "c", action: "SELL", quantity: 5, price: 130, netAmount: 650 },
  ];
  await page.route("**/api/entities", route => route.fulfill({ json: [] }));
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [] }));
  await page.route("**/api/contract-notes/parse", route => route.fulfill({ json: {
    trades, tradeDate: "2026-09-17", noteNumber: "TEST", parseSessionId: "fixture",
    documentType: "CONTRACT_NOTE", documentConfidence: 1, warnings: [], alreadyImported: false,
  } }));
  await page.route("**/api/contract-notes/reconcile-preview", route => route.fulfill({ json: { items: [], summary: {} } }));
  await page.route("**/api/contract-notes/import", route => { imports++; return route.fulfill({ json: {} }); });
  await page.goto("/contract-note-review-test.html?parse");
  await page.getByTestId("input-contract-note-file").setInputFiles({ name: "fixture.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nfixture") });
  const summary = page.getByTestId("cn-asset-summary");
  await expect(summary.getByText("3 fills · 2 asset/side groups · INR")).toBeVisible();
  await expect(summary.getByRole("cell", { name: "₹115", exact: true })).toBeVisible();
  await expect(summary.getByText("Net payable: ₹3,950.00")).toBeVisible();
  await page.getByTestId("checkbox-cn-trade-1").uncheck();
  await summary.getByRole("button", { name: "Selected for approval" }).click();
  await expect(summary.getByText("2 fills · 2 asset/side groups · INR")).toBeVisible();
  await expect(summary.getByText("Net payable: ₹350.00")).toBeVisible();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(summary.getByText("No trades selected.", { exact: false })).toBeVisible();
  await summary.getByRole("button", { name: "All parsed trades" }).click();
  await expect(summary.getByText("Net payable: ₹3,950.00")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await summary.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(imports).toBe(0);
});
test("explicit evidence review keeps manual cash authoritative and refreshes after linking", async ({ page }) => {
  let saves = 0;
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill({ json: saves ? [] : [{
    noteId: "note", manualId: "manual", reviewVersion: "a".repeat(64), fillIds: ["fill1", "fill2"],
    name: "Broker company", manualName: "Legacy company", isin: "INE549A01026", entityName: "Test owner",
    date: "2026-09-15", action: "SELL", currency: "INR", quantity: 105096, manualAmount: 2252816.8, importedAmount: 2252817,
  }] }));
  await page.route("**/api/contract-notes/note/link-evidence", route => {
    expect(route.request().postDataJSON()).toEqual({ manualId: "manual", reviewVersion: "a".repeat(64), confirmedSameTransaction: true });
    saves++;
    return route.fulfill({ json: { status: "linked" } });
  });
  await page.goto("/contract-note-review-test.html?evidence");
  await page.getByRole("button", { name: "Review evidence link" }).click();
  await expect(page.getByText("INR 0.20", { exact: true })).toBeVisible();
  await expect(page.getByText("No holdings, purchase costs or sale proceeds will be changed.", { exact: false })).toBeVisible();
  expect(saves).toBe(0);
  await page.getByRole("button", { name: "Same transaction — link evidence" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review evidence link" })).toHaveCount(0);
  expect(saves).toBe(1);
});

test("contract-note holding review offers manual evidence links with differing amounts without applying holdings", async ({ page }) => {
  let links = 0, applications = 0;
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [
    { id: "note", noteNumber: "SUPPORT", tradeDate: "2026-09-15", tradesCount: 2, entryMode: "HISTORY_ONLY", holdingApplicationStatus: "NOT_APPLIED" },
  ] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => route.fulfill({ json: {
    status: "blocked", changes: [], issues: ["Existing manual history remains authoritative."],
  } }));
  await page.route("**/api/contract-notes/evidence-links/candidates", route => route.fulfill({ json: links ? [] : [{
    noteId: "note", manualId: "manual", reviewVersion: "a".repeat(64), fillIds: ["fill1", "fill2"],
    name: "Broker company", manualName: "Manual company", isin: "INE549A01026", entityName: "Test owner",
    date: "2026-09-15", action: "BUY", currency: "INR", quantity: 100,
    manualAmount: 10000, importedAmount: 10100, identityVerified: true,
  }] }));
  await page.route("**/api/contract-notes/note/link-evidence", route => {
    expect(route.request().postDataJSON()).toEqual({ manualId: "manual", reviewVersion: "a".repeat(64), confirmedSameTransaction: true });
    links++;
    return route.fulfill({ json: { status: "linked" } });
  });
  await page.route("**/api/contract-notes/note/apply-holdings", route => {
    applications++;
    return route.fulfill({ status: 500, json: { message: "Must not apply supporting evidence" } });
  });
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes" }).click();
  await page.getByRole("button", { name: "Review evidence link" }).click();
  await expect(page.getByText("INR 100.00", { exact: true })).toBeVisible();
  await expect(page.getByText("The manual entry and contract note have the same ISIN.")).toBeVisible();
  await expect(page.getByText(/Demerger allocations are preserved/)).toBeVisible();
  await page.getByRole("button", { name: "Same transaction — link evidence" }).click();
  await expect(page.getByRole("button", { name: "Review evidence link" })).toHaveCount(0);
  expect(links).toBe(1);
  expect(applications).toBe(0);
});
test("existing note reviews a full exit and applies only once", async ({ page }) => {
  let posts = 0;
  const changes = [{ key: "hcc", name: "HCC", isin: "INE075B01012", entityName: "Test owner", currency: "INR", action: "SELL", beforeQuantity: 105096, quantityChange: -105096, afterQuantity: 0, beforeCost: 100000, afterCost: 0 }];
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [{ id: "note", noteNumber: "TEST", tradeDate: "2026-09-15", tradesCount: 466, entryMode: "HISTORY_ONLY", holdingApplicationStatus: posts ? "APPLIED" : "NOT_APPLIED" }] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => route.fulfill({ json: { status: posts ? "applied" : "ready", changes, issues: [], reviewToken: "a".repeat(64) } }));
  await page.route("**/api/contract-notes/note/apply-holdings", route => {
    posts++;
    expect(route.request().postDataJSON()).toEqual({ reviewToken: "a".repeat(64) });
    return route.fulfill({ json: { status: "applied", changes } });
  });
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes" }).click();
  await expect(page.getByText("Full exit", { exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "1,05,096", exact: true })).toBeVisible();
  await page.getByTestId("button-confirm-holding-application").click();
  await expect(page.getByText("This note has been applied to current holdings.")).toBeVisible();
  expect(posts).toBe(1);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "View application" }).click();
  await expect(page.getByTestId("button-confirm-holding-application")).toHaveCount(0);
});
test("blocked review cannot apply", async ({ page }) => {
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [{ id: "note", noteNumber: "TEST", tradeDate: "2026-09-15", tradesCount: 1, entryMode: "HISTORY_ONLY" }] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => route.fulfill({ json: { status: "blocked", changes: [], issues: ["Insufficient current units"] } }));
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes" }).click();
  await expect(page.getByText("Insufficient current units")).toBeVisible();
  await expect(page.getByTestId("button-confirm-holding-application")).toBeDisabled();
});

test("an unfinished Liquid BeES review warns before closing and can resume without reimporting", async ({ page }) => {
  let applications = 0;
  const changes = [{ key: "isin:INF732E01037", name: "Nippon India ETF Liquid BeES", isin: "INF732E01037",
    entityName: "Test owner", location: "Short Term Funds", currency: "INR", action: "SELL",
    beforeQuantity: 10.52, quantityChange: -10, afterQuantity: 0.52, beforeCost: 10520, afterCost: 520 }];
  await page.route("**/api/contract-notes/recent?*", route => route.fulfill({ json: [{
    id: "note", noteNumber: "RESIDUAL", tradeDate: "2026-09-17", tradesCount: 1,
    entryMode: "HISTORY_ONLY", holdingApplicationStatus: applications ? "APPLIED" : "NOT_APPLIED",
  }] }));
  await page.route("**/api/contract-notes/note/holdings-preview", route => route.fulfill({ json: {
    status: applications ? "applied" : "ready", changes, issues: [], reviewToken: "a".repeat(64),
  } }));
  await page.route("**/api/contract-notes/note/apply-holdings", route => {
    applications++;
    return route.fulfill({ json: { status: "applied", changes } });
  });
  await page.route("**/api/contract-notes/import", () => { throw new Error("Recovery must not reimport the sale"); });
  await page.goto("/contract-note-review-test.html");
  await page.getByRole("button", { name: "Review holding changes" }).click();
  await expect(page.getByText("Step 1 saved the source evidence only.", { exact: false })).toBeVisible();
  await expect(page.getByRole("cell", { name: "10.52", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: /0.52.*Residual holding/ })).toBeVisible();
  await page.keyboard.press("Escape");
  const leave = page.getByRole("dialog", { name: "Leave holdings unchanged?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Continue review" }).click();
  await page.getByRole("button", { name: "Close without applying" }).click();
  await leave.getByRole("button", { name: "Leave without applying" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(applications).toBe(0);
  await page.getByRole("button", { name: "Review holding changes" }).click();
  await page.getByTestId("button-confirm-holding-application").click();
  await expect(page.getByText("This note has been applied to current holdings.")).toBeVisible();
  await expect(page.getByTestId("button-confirm-holding-application")).toHaveCount(0);
  expect(applications).toBe(1);
});