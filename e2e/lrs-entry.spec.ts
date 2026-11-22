import { expect, test, type Page } from "@playwright/test";
import { clickEntryAction } from "./entry-menu";

const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });

test("LRS statement history loads on open and Compare can retry the same dates", async ({ page }) => {
  await setup(page);
  let comparisons = 0;
  let dateRequests = 0;
  let finish: (() => void) | undefined;
  await page.route(url => url.pathname === "/api/lrs/statement-history", async route => {
    const query = new URL(route.request().url()).searchParams;
    const dates = ["2026-09-30", "2026-10-31"];
    if (!query.has("from")) {
      dateRequests++;
      return route.fulfill(json({ dates, bridge: null }));
    }
    comparisons++;
    expect(query.get("from")).toBe("2026-09-30");
    expect(query.get("to")).toBe("2026-11-20");
    if (comparisons === 1) {
      await new Promise<void>(resolve => { finish = resolve; });
      return route.fulfill({ ...json({ message: "Could not load dated LRS statement history" }), status: 503 });
    }
    return route.fulfill(json({ dates, bridge: {
      from: "2026-09-30", to: "2026-11-20", complete: true, note: "ELNs use face value",
      startValueInr: 100, endValueInr: 125, changeInr: 25, groups: [{
        name: "Listed positions", entityId: "owner-a", startStatementDate: "2026-09-30",
        endStatementDate: "2026-10-31", startValueInr: 100, endValueInr: 125, changeInr: 25,
        startPositions: [], endPositions: [], reasons: [],
      }],
    } }));
  });
  await page.reload();
  const workspace = page.getByTestId("history-workspace");
  await expect(page.getByTestId("row-lrs-holding-manual-a")).toBeVisible();
  expect(dateRequests, "the holdings must load without requesting statement history").toBe(0);
  await workspace.locator("summary").first().click();
  await page.getByLabel("LRS bridge start date", { exact: true }).fill("2026-09-30");
  await page.getByLabel("LRS bridge end date", { exact: true }).fill("2026-11-20");
  expect(dateRequests).toBe(1);
  const compare = workspace.getByRole("button", { name: "Compare values" });
  await compare.click();
  await expect(workspace.getByRole("button", { name: "Comparing…" })).toBeDisabled();
  await expect.poll(() => comparisons).toBe(1);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  finish!();
  await expect(workspace.getByRole("alert")).toContainText("Could not load dated LRS statement history");
  await compare.click();
  await expect(workspace.getByText("Statements used: 30-09-26 → 31-10-26")).toBeVisible();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(compare).toBeEnabled();
  expect(comparisons).toBe(2);
  await workspace.getByRole("button", { name: "Period XIRR", exact: true }).click();
  await workspace.getByRole("button", { name: "Movement bridge", exact: true }).click();
  await expect(workspace.getByText("Statements used: 30-09-26 → 31-10-26")).toBeVisible();
  expect(dateRequests).toBe(1);
});

async function openStatementReview(page: Page, mismatch = false) {
  await setup(page);
  const groups = ["Cash", "Equity"].map((classification, i) => ({
    groupKey: `${classification.toLowerCase()}::${classification}`, subcategory: classification,
    classification, assetType: "FOREIGN_STOCKS", currency: "USD", reportingCurrency: "SGD",
    reportingTotal: i ? 900 : 100,
    entityResolution: { extractedName: "Owner Alpha", entityId: null, needsReview: true },
    holdings: [{ companyName: "Synthetic investment", entityName: "Owner Alpha",
      quantity: 1, currentValue: i ? 900 : 100, currency: "USD" }],
    reconciliation: { key: `${classification}-review`, status: "UNAVAILABLE", exceptions: ["No prior statement."] },
  }));
  let rechecks = 0;
  const confirmations: any[] = [];
  await page.route("**/api/snapshots/upload-wealth-register", route => route.fulfill(json({
    sourceKind: "dbs-investment-statement", reportTitle: "Synthetic DBS Statement",
    reportDate: "2026-09-30", reportingTotal: 1000, reportingCurrency: "SGD",
    parseSessionId: "review-session", groups, transactionEvents: [], errors: [],
  })));
  await page.route("**/api/snapshots/recheck-wealth-register", route => {
    rechecks++;
    const body = route.request().postDataJSON();
    expect(Object.values(body.entitySelections)).toEqual(["owner-a", "owner-a"]);
    return route.fulfill(json({ reconciliationReceipt: `receipt-${rechecks}`, reconciliationFingerprint: "fingerprint",
      reconciliations: Object.fromEntries(groups.map(g => [g.groupKey, { ...g.reconciliation,
        status: mismatch ? "MISMATCH" : "UNAVAILABLE",
        exceptions: [mismatch ? "Quantity difference requires review." : "No prior statement."] }])) }));
  });
  await page.route("**/api/snapshots/confirm-wealth-register", route => {
    confirmations.push(route.request().postDataJSON());
    return route.fulfill(json({ created: [] }));
  });
  await clickEntryAction(page, "button-import-lrs");
  await page.getByRole("dialog").locator('input[type="file"]').setInputFiles({
    name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-synthetic"),
  });
  return { confirmations, get rechecks() { return rechecks; } };
}

test("DBS confirmation explains missing reviews and imports using the immediate recheck receipt", async ({ page }) => {
  const state = await openStatementReview(page);
  const confirm = page.getByTestId("button-confirm-wealth-import");
  const blockers = page.getByTestId("wealth-import-blockers");
  await expect(confirm).toBeDisabled();
  await expect(blockers).toContainText("Confirm the family entity");
  await page.getByTestId("wealth-group-Cash").getByRole("combobox").click();
  await page.getByRole("option", { name: "Owner Alpha", exact: true }).click();
  await expect(blockers).not.toContainText("Confirm the family entity");
  await expect(blockers).toContainText("Click Check reconciliation");
  await page.getByRole("button", { name: "Check reconciliation", exact: true }).click();
  await expect(blockers).not.toContainText("Click Check reconciliation");
  await expect(confirm).toBeDisabled();
  await page.getByTestId("wealth-group-Cash").getByRole("checkbox").nth(1).check();
  await expect(confirm).toBeEnabled();
  await expect(blockers).toHaveCount(0);
  await confirm.click();
  await expect.poll(() => state.confirmations.length).toBe(1);
  expect(state.rechecks).toBe(2);
  expect(state.confirmations[0].reconciliationReceipt).toBe("receipt-2");
  expect(state.confirmations[0].unavailableReconciliationKeys.sort()).toEqual(["Cash-review", "Equity-review"]);
});

test("DBS confirmation keeps a genuine mismatch blocked with an actionable reason", async ({ page }) => {
  const state = await openStatementReview(page, true);
  await page.getByTestId("wealth-group-Cash").getByRole("combobox").click();
  await page.getByRole("option", { name: "Owner Alpha", exact: true }).click();
  await page.getByRole("button", { name: "Check reconciliation", exact: true }).click();
  await expect(page.getByTestId("wealth-import-blockers")).toContainText("Resolve the reconciliation mismatch");
  await expect(page.getByTestId("button-confirm-wealth-import")).toBeDisabled();
  expect(state.confirmations).toHaveLength(0);
});

test("LRS rows and history show INR XIRR without native-return fallbacks", async ({ page }) => {
  const state = await setup(page);
  state.entries[0] = { ...manual, irr: 8 } as any;
  let missingFx = false;
  await page.route("**/api/lrs/category-xirr*", route => route.fulfill(json({
    categories: {},
    holdingReturns: { "manual-a": missingFx
      ? { status: "unavailable", value: null, reason: "Dated FX is missing", valuationDate: null }
      : { status: "calculated", value: 24.5, reason: null, valuationDate: "2026-08-31", currency: "INR" } },
  })));
  await page.reload();
  const row = page.getByTestId("row-lrs-holding-manual-a");
  await expect(page.getByRole("columnheader", { name: "XIRR (INR) %" })).toBeVisible();
  await expect(row).toContainText("24.50%");
  await expect(row).not.toContainText("8.00%");
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Purchase / sale / coupon history", exact: true }).click();
  await expect(page.getByTestId("lrs-history-xirr")).toContainText("Calculated XIRR (INR)");
  await expect(page.getByTestId("lrs-history-xirr")).toContainText("24.50%");
  missingFx = true;
  await page.reload();
  await expect(row).not.toContainText("24.50%");
  await expect(row).not.toContainText("8.00%");
});
const advisors = [{ id: "advisor-a", name: "Advisor Alpha" }, { id: "advisor-b", name: "Advisor Beta" }];
const types = [
  "ELN", "ORDINARY SHARES", "MUTUAL FUNDS",
  "PARTICIPATION CERTIFICATE", "BONDS & DEBENTURES", "ALTERNATIVE FUNDS", "CASH INVESTMENTS", "BANK CASH", "SAVINGS", "INVESTMENT ACCOUNT",
];
const manual = {
  id: "manual-a", name: "Manual bond", companyName: "Manual bond", isManualEntry: true,
  portfolioId: "portfolio-a", portfolioName: "LRS Manual bond", snapshotId: "snapshot-a",
  entityId: "owner-a", entityName: "Owner Alpha", advisorId: "advisor-a", advisorName: "Advisor Alpha",
  investmentType: "BONDS & DEBENTURES", currency: "USD", purchaseValue: 1000, currentValue: 1050,
  nativePurchaseValue: 1000, purchaseValueInr: 85000, nativeCurrentValue: 1050,
  nativeGainValue: 50, gainValueInr: 4250, irr: 7.25,
  purchaseDate: "2026-01-01", valuationDate: "2026-09-01", quantity: 10, avgCost: 100, nativeAvgCost: 100, avgCostInr: 8500, marketPrice: 105, nativeMarketPrice: 105,
  isin: null, notes: null, couponRate: 5, maturityDate: "2027-01-01", rawRowJson: { Source: "Manual" },
  investmentCurrency: "USD", fxRateToInr: 85, currentValueInr: 89250,
};
const imported = {
  ...manual, id: "import-a", name: "Imported fund", companyName: "Imported fund", isManualEntry: false,
  portfolioId: "portfolio-b", portfolioName: "LRS Imported fund", snapshotId: "snapshot-b",
  advisorId: null, advisorName: "Unassigned", investmentType: "MUTUAL FUNDS", currency: "SGD", currentValue: 500,
  investmentCurrency: "SGD", fxRateToInr: 65, currentValueInr: 32500,
};

async function setup(page: Page, foreignSummary: any = { totalValueInr: 0 }) {
  const state = {
    entries: [manual, imported] as any[], advisors: [...advisors],
    writes: [] as { method: string; id?: string; body: any }[],
    history: [{
      id: "imported-trade", version: 1, action: "BUY", tradeDate: "2026-01-01",
      quantity: 10, price: 100, fees: 2, amount: 1002, currency: "USD", notes: "Imported source",
      source: "imported",
    }] as any[],
    historyWrites: [] as { method: string; id?: string; body: any }[],
    headlineRequests: 0,
  };
  await page.route("**/api/**", route => route.fulfill(json([])));
  await page.route("**/api/entities", route => route.fulfill(json([{ id: "owner-a", name: "Owner Alpha" }])));
  await page.route("**/api/family-groups", route => route.fulfill(json({ groups: [], members: [] })));
  await page.route("**/api/portfolios", route => route.fulfill(json([
    { id: "portfolio-a", type: "FOREIGN_STOCKS", name: "LRS Manual bond", currency: "USD", entityId: "owner-a" },
    { id: "portfolio-b", type: "FOREIGN_STOCKS", name: "LRS Imported fund", currency: "SGD", entityId: "owner-a" },
  ])));
  await page.route("**/api/portfolios/foreign-summary*", route => route.fulfill(json(foreignSummary)));
  await page.route("**/api/lrs/aggregate-xirr*", route => route.fulfill(json({
    rateUnit: "percentage-points",
    currency: "INR",
    headline: {
      status: "unavailable",
      value: null,
      reason: "A very long backend reason for the first lineage; a very long backend reason for the second lineage; a very long backend reason for every remaining lineage.",
    },
    categories: {},
    diagnostics: {
      requestId: "request-lrs-test",
      lineages: [
        {
          holdingId: "manual-a",
          name: "Manual bond",
          investmentType: "BONDS & DEBENTURES",
          status: "included",
          stage: "cash-flow-selection",
          reason: "Complete dated history and terminal valuation selected.",
          reviewFlags: ["possible_unrecorded_corporate_action_review"],
          counts: { stored: 2, current: 2, candidate: 2, selected: 2 },
          selectedRows: [
            {
              id: "evidence-buy",
              action: "BUY",
              units: 10,
              price: 100,
              unitPriceProduct: 1000,
              amount: 1002,
              signedCashAmount: -1002,
              currency: "USD",
              tradeDate: "2026-01-01",
              valueDate: "2026-01-03",
              legKind: "historical-trade",
            },
            {
              id: "alphabet-buy-evidence",
              action: "BUY",
              units: 285,
              price: 2430.399,
              unitPriceProduct: 692663.715,
              amount: 692663.715,
              signedCashAmount: -692663.715,
              currency: "USD",
              tradeDate: "2026-01-01",
              valueDate: "2026-01-03",
              legKind: "historical-trade",
            },
          ],
          terminal: {
            quantity: 10,
            valuationQuantity: 10,
            currentValue: 1050,
            currency: "USD",
            valuationDate: "2026-09-01",
            isActive: true,
          },
          quantityEvidence: { projected: 10, purchased: 10, sold: 0, terminal: 10, valuation: 10 },
        },
        {
          holdingId: "historical-exit",
          name: "Historical exited fund",
          investmentType: "MUTUAL FUNDS",
          status: "unavailable",
          stage: "terminal-valuation",
          reason: "A terminal valuation is missing.",
          reviewFlags: [],
          counts: { stored: 1, current: 0, candidate: 1, selected: 0 },
          selectedRows: [],
          terminal: null,
          quantityEvidence: { projected: 2, purchased: 2, sold: 0, terminal: null, valuation: null },
        },
      ],
    },
  })));
  await page.route("**/api/lrs/headline*", route => {
    state.headlineRequests += 1;
    return route.fulfill(json({
    totalValueInr: foreignSummary.totalValueInr ?? foreignSummary.knownValueInr ?? 0,
    knownValueInr: foreignSummary.knownValueInr ?? foreignSummary.totalValueInr ?? 0,
    valuationComplete: foreignSummary.valuationComplete ?? true,
    missingInrValuations: foreignSummary.missingInrValuations ?? (foreignSummary.valuationComplete === false ? 1 : 0),
    holdingsCount: foreignSummary.totalStocks ?? 2,
    portfolioCount: foreignSummary.portfolioCount ?? 2,
    portfolioBreakdown: [{
      portfolioId: "portfolio-a",
      portfolioName: "LRS Manual bond",
      currency: "USD",
      value: 1050,
      valueInr: 89250,
      snapshotDate: "2026-09-01",
      valuationComplete: true,
    }],
    }));
  });
  await page.route("**/api/portfolios/lrs-holdings", route => route.fulfill(json(state.entries)));
  await page.route("**/api/lrs/advisors", async route => {
    if (route.request().method() === "POST") {
      const advisor = { id: "advisor-new", name: route.request().postDataJSON().name };
      state.advisors.push(advisor);
      await route.fulfill(json(advisor));
    } else await route.fulfill(json(state.advisors));
  });
  await page.route(/\/api\/lrs\/entries\/[^/?]+\/history(?:\/[^/?]+)?$/, async route => {
    const method = route.request().method();
    const id = decodeURIComponent(route.request().url().split("/history/")[1] || "");
    if (method === "GET") {
      const holdingId = route.request().url().split("/entries/")[1].split("/history")[0];
      return route.fulfill(json({ transactions: state.history, currentHoldingId: holdingId, isWritable: true }));
    }
    const body = route.request().postDataJSON();
    state.historyWrites.push({ method, id, body });
    if (method === "DELETE") {
      state.history = state.history.filter(h => h.id !== id);
      return route.fulfill({ status: 204 });
    }
    const isDividend = body.action === "DIVIDEND" || body.action === "INTEREST";
    const row = {
      ...body, id: id || "history-new", version: method === "PATCH" ? body.version + 1 : 1,
      source: state.history.find(h => h.id === id)?.source || "manual",
      quantity: isDividend ? null : body.quantity,
      price: isDividend ? null : body.price,
      fees: isDividend ? 0 : body.fees,
      grossAmount: isDividend ? body.grossAmount : null,
      taxWithheld: isDividend ? body.taxWithheld : null,
      netAmount: isDividend ? body.netAmount ?? body.grossAmount - body.taxWithheld : null,
      amount: isDividend
        ? body.netAmount ?? body.grossAmount - body.taxWithheld
        : body.quantity * body.price + (body.action === "BUY" ? body.fees : -body.fees),
    };
    state.history = [...state.history.filter(h => h.id !== id), row];
    await route.fulfill(json({ transaction: row, message: "History recorded" }));
  });
  await page.route(/\/api\/lrs\/entries(?:\/[^/?]+)?$/, async route => {
    const method = route.request().method();
    const id = route.request().url().split("/entries/")[1];
    state.writes.push({ method, id, body: method === "DELETE" ? null : route.request().postDataJSON() });
    if (method === "DELETE") {
      state.entries = state.entries.filter(e => e.id !== id);
      await route.fulfill({ status: 204 });
    } else {
      const body = route.request().postDataJSON();
      if (id) state.entries = state.entries.map(e => e.id === id ? { ...e, ...body } : e);
      else state.entries.push({
        ...body, id: "new-entry", companyName: body.name, isManualEntry: true,
        entityName: body.entityId === "owner-a" ? "Owner Alpha" : null,
        advisorName: state.advisors.find(advisor => advisor.id === body.advisorId)?.name,
        rawRowJson: { Source: "Manual" },
      });
      await route.fulfill(json({ id: id || "new-entry" }));
    }
  });
  await page.goto("/lrs-entry-test.html");
  await expect(page.getByRole("button", { name: "Manual bond actions", exact: true })).toBeVisible();
  return state;
}

test("DBS review window exposes missing settlement questions without deselecting their rows", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 560 });
  await setup(page);
  await page.route("**/api/snapshots/upload-wealth-register", route => route.fulfill(json({
    sourceKind: "dbs-investment-statement", parseSessionId: "test-session",
    reportTitle: "DBS Investment Statement", reportDate: "2026-08-31",
    reportingCurrency: "SGD", reportingTotal: 100,
    groups: [{ groupKey: "Equity", section: "Equity", classification: "Equity", subcategory: "Equity",
      assetType: "FOREIGN_STOCKS", reportingTotal: 100, holdings: [{ companyName: "Synthetic Note", currency: "USD", currentValue: 100 }] }],
    errors: [], transactionEvents: [
      { canonicalRowId: "unpriced-a", transactionDate: "2026-08-20", action: "REDEMPTION",
        securityName: "Synthetic Note", currency: "USD", quantity: 100, legKind: "SECURITY",
        settlementStatus: "UNPRICED", signedCashAmount: null, reference: "SYNTH-1", confidence: 0.65 },
      { canonicalRowId: "pending-b", transactionDate: "2026-08-30", action: "INTEREST",
        securityName: "Synthetic Note", currency: "USD", legKind: "CASH", nativeCredit: 5,
        settlementStatus: "PENDING", signedCashAmount: null, reference: "SYNTH-2", confidence: 0.95 },
    ],
  })));
  await clickEntryAction(page, "button-import-lrs");
  await page.getByTestId("input-wealth-file").setInputFiles({
    name: "dbs-synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4"),
  });
  const scroll = page.getByTestId("wealth-import-scroll");
  await expect(scroll).toBeVisible();
  expect(await scroll.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await expect(page.getByRole("button", { name: "Check reconciliation" })).toBeInViewport();
  await expect(page.getByTestId("button-confirm-wealth-import")).toBeInViewport();
  const review = page.getByTestId("dbs-statement-review");
  await expect(review).toBeVisible();
  await expect(review).toContainText("settlement amount is not printed");
  await expect(review).toContainText("no input needed");
  await review.getByRole("button", { name: "Enter details" }).click();
  await page.getByRole("combobox", { name: "Settlement outcome for Synthetic Note" }).selectOption("unknown");
  await page.getByRole("textbox", { name: "Settlement evidence for Synthetic Note" }).fill("Awaiting next DBS statement");
  await expect(page.getByRole("checkbox", { name: /Include REDEMPTION/ })).toBeChecked();
  await page.route("**/api/snapshots/recheck-wealth-register", route => route.fulfill(json({
    reconciliations: {}, reconciliationReceipt: "reviewed", reconciliationFingerprint: "fixture",
  })));
  await page.getByRole("button", { name: "Check reconciliation" }).click();
  await expect(page.getByRole("button", { name: "Recheck reconciliation" })).toBeInViewport();
  await expect(page.getByTestId("button-confirm-wealth-import")).toBeInViewport();
});

test("LRS retries a temporary holdings failure without showing an empty portfolio", async ({ page }) => {
  const state = await setup(page);
  let attempts = 0;
  await page.route("**/api/portfolios/lrs-holdings", route => {
    attempts += 1;
    return attempts === 1
      ? route.fulfill({ status: 503, ...json({ error: "Temporarily unavailable" }) })
      : route.fulfill(json(state.entries));
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "No LRS portfolios yet" })).toHaveCount(0);
  await expect(page.getByText("No holdings match this filter.")).toHaveCount(0);
  await expect(page.getByTestId("row-lrs-holding-manual-a")).toBeVisible();
  expect(attempts).toBe(2);
});

test("LRS load failure offers a read retry instead of showing zero holdings", async ({ page }) => {
  const state = await setup(page);
  let unavailable = true;
  await page.route("**/api/portfolios/lrs-holdings", route =>
    route.fulfill(unavailable
      ? { status: 503, ...json({ error: "Temporarily unavailable" }) }
      : json(state.entries)));
  await page.reload();
  await expect(page.getByText("LRS holdings could not be loaded. This is not an empty portfolio.")).toBeVisible();
  await expect(page.getByTestId("text-foreign-total-stocks")).toHaveText("Unavailable");
  unavailable = false;
  await page.getByRole("button", { name: "Retry loading holdings" }).click();
  await expect(page.getByTestId("row-lrs-holding-manual-a")).toBeVisible();
});

test("LRS holding details open the public chart for the verified ticker only", async ({ page, context }) => {
  test.setTimeout(60_000);
  const state = await setup(page);
  state.entries.push(
    { ...imported, id: "lrs-broadcom-chart", name: "Ordinary Share, Issuer: Broadcom Inc",
      investmentType: "ORDINARY SHARES", ticker: null, priceChartTicker: "AVGO" },
    { ...imported, id: "lrs-unmatched-chart", name: "Ordinary Share, Issuer: Unmatched",
      investmentType: "ORDINARY SHARES", ticker: "UNVERIFIED", priceChartTicker: null },
  );
  await page.reload();
  const detail = page.getByTestId("dialog-holding-detail");
  const chartLink = detail.getByRole("link", { name: /Price movement on Yahoo Finance/ });
  const chartUrl = "https://finance.yahoo.com/quote/AVGO/chart/";
  await context.route(chartUrl, route => route.fulfill({ contentType: "text/plain", body: "Public price chart" }));
  await page.getByTestId("row-lrs-holding-lrs-broadcom-chart").click();
  await expect(chartLink).toHaveAttribute("href", chartUrl);
  await expect(chartLink).toHaveAttribute("rel", "noopener noreferrer");
  await expect(chartLink).toBeInViewport();
  const popupPromise = page.waitForEvent("popup");
  await chartLink.click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(chartUrl);
  await popup.close();
  await expect(detail).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("row-lrs-holding-lrs-unmatched-chart").click();
  await expect(detail.getByText("Price chart unavailable — no verified market ticker.")).toBeVisible();
  await expect(chartLink).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("row-lrs-holding-manual-a").click();
  await expect(chartLink).toHaveCount(0);
  await expect(detail.getByText(/Price chart unavailable/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("row-lrs-holding-lrs-broadcom-chart").click();
  await expect(chartLink).toBeInViewport();
  expect(state.writes).toHaveLength(0);
});

test("holding details label dividends and splits by their recorded event type", async ({ page }, testInfo) => {
  await setup(page);
  await page.route("**/api/trade-transactions", route => route.fulfill(json(
    ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "DIVIDEND", "SPLIT", "INTEREST", "OTHER_EVENT"].map((action, i) => ({
      id: `event-${i}`, name: "Manual bond", entityName: "Owner Alpha", action,
      tradeDate: "2026-09-01", quantity: action === "DIVIDEND" ? 0 : 10,
      price: null, amount: action === "SPLIT" ? 0 : 42, currency: "USD",
    })),
  )));
  await page.getByTestId("row-lrs-holding-manual-a").click();
  const dialog = page.getByTestId("dialog-holding-detail");
  await expect(dialog.getByTestId("button-detail-reconstruct-history")).toBeInViewport();
  for (const label of ["Buy", "Sale", "Subscription", "Redemption", "Dividends", "Splits", "Interest / Coupon", "OTHER EVENT"]) {
    await expect(dialog.getByRole("cell", { name: label, exact: true })).toHaveCount(1);
  }
  const history = page.getByTestId("holding-transaction-history");
  await history.scrollIntoViewIfNeeded();
  await history.screenshot({ path: testInfo.outputPath("transaction-labels.png") });
  await dialog.getByTestId("button-detail-reconstruct-history").click();
  await expect(page).toHaveURL(/\/portfolio\/stock\/portfolio-a\/snapshot-a\/manual-a$/);
});

test("holding history removes reviewed duplicates and exports only the final version", async ({ page }, testInfo) => {
  await setup(page);
  const base = { name: "Manual bond", entityName: "Owner Alpha", action: "DIVIDEND", tradeDate: "2026-09-01", quantity: 0, price: null, amount: 42, currency: "USD", entryMode: "HISTORY_ONLY" };
  const ledger: any[] = [
    { ...base, id: "keep" }, { ...base, id: "duplicate" },
    { ...base, id: "old" }, { ...base, id: "old-reversal", reversalOfTransactionId: "old", amount: -42 },
    { ...base, id: "corrected", correctionOfTransactionId: "old", amount: 45 },
  ];
  let deletions = 0;
  let reject = true;
  await page.route("**/api/trade-transactions", route => route.fulfill(json(ledger)));
  await page.route("**/api/trade-transactions/duplicate", async route => {
    expect(route.request().method()).toBe("DELETE");
    if (reject) return route.fulfill({ status: 409, ...json({ message: "Transaction changed; review and retry." }) });
    deletions++;
    ledger.push({ ...base, id: "duplicate-reversal", reversalOfTransactionId: "duplicate", amount: -42 });
    return route.fulfill(json({ ok: true }));
  });
  const open = async () => {
    await page.getByTestId("row-lrs-holding-manual-a").click();
    await expect(page.getByRole("heading", { name: "Final version · 3 transactions", exact: true })).toBeVisible();
  };
  await open();
  await expect(page.getByTestId("history-transaction-old")).toHaveCount(0);
  const chooseRemove = async () => {
    await page.getByRole("button", { name: "Transaction actions duplicate", exact: true }).click();
    await page.getByRole("menuitem", { name: "Remove duplicate / transaction", exact: true }).click();
  };
  await chooseRemove();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(deletions).toBe(0);
  await expect(page.getByTestId("history-transaction-duplicate")).toBeVisible();
  await chooseRemove();
  await page.getByRole("button", { name: "Confirm removal", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Transaction changed");
  await expect(page.getByTestId("history-transaction-duplicate")).toBeAttached();
  reject = false;
  await page.getByRole("button", { name: "Confirm removal", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Final version · 2 transactions", exact: true })).toBeVisible();
  expect(deletions).toBe(1);
  await expect(page.getByTestId("history-transaction-duplicate")).toHaveCount(0);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download final CSV", exact: true }).click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  let csv = "";
  for await (const chunk of stream!) csv += chunk.toString();
  expect(csv).toContain('"keep"');
  expect(csv).toContain('"corrected"');
  expect(csv).not.toContain('"duplicate"');
  expect(csv).not.toContain('"old-reversal"');
  await page.getByRole("button", { name: "Show audit history", exact: true }).click();
  await expect(page.getByTestId("history-transaction-duplicate")).toContainText("Removed / superseded");
  await expect(page.getByTestId("history-transaction-duplicate-reversal")).toContainText("Reversal");
  await page.reload();
  await page.getByTestId("row-lrs-holding-manual-a").click();
  await expect(page.getByRole("heading", { name: "Final version · 2 transactions", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("holding-transaction-history").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("final-history-mobile.png") });
});

test("LRS list shows native and INR monetary columns without replacing native values", async ({ page }) => {
  await setup(page);
  await expect(page.getByRole("columnheader", { name: "Avg Cost (Native)" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Avg Cost (INR)" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Purchase Value (Native)" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Purchase Value (INR)" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Current Value (Native)" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Current Value (INR)" })).toBeVisible();
  await expect(page.getByTestId("text-lrs-value-manual-a")).toContainText("$1.1K");
  await expect(page.getByTestId("text-lrs-value-inr-manual-a")).toContainText("₹89,250");
  await expect(page.getByTestId("text-lrs-purchase-inr-manual-a")).toContainText("₹85,000");
  await expect(page.getByTestId("text-lrs-gain-native-manual-a")).toContainText("$50");
  await expect(page.getByTestId("text-lrs-gain-inr-manual-a")).toContainText("₹4,250");
  await expect(page.getByTestId("row-lrs-holding-manual-a")).not.toContainText("7.25%");
  await expect(page.getByTestId("row-lrs-holding-manual-a")).toContainText("XIRR (INR) unavailable");
  await expect(page.getByTestId("text-lrs-list-total-inr")).toContainText("₹1.22 L");
});

test("holdings numbers use readable bold sans-serif on desktop and mobile", async ({ page }, testInfo) => {
  const state = await setup(page);
  const row = page.getByTestId("row-lrs-holding-manual-a");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(row).toBeVisible();
    const numbers = row.locator(".font-mono");
    expect(await numbers.count()).toBeGreaterThan(5);
    for (const number of await numbers.all()) {
      await expect(number).toHaveCSS("font-weight", "700");
      await expect(number).toHaveCSS("font-size", "13px");
      await expect(number).toHaveCSS("font-family", /Inter.*sans-serif/);
      await expect(number).toHaveCSS("font-variant-numeric", "tabular-nums");
    }
    await expect(row.getByText("owner alpha", { exact: true })).toBeVisible();
    await expect(page.getByTestId("text-lrs-value-manual-a")).toContainText("$1.1K");
    await page.screenshot({ path: testInfo.outputPath(`holdings-${width}.png`) });
  }
  expect(state.writes).toHaveLength(0);
});

test("asset-class XIRRs load separately from headline and follow filters on desktop and mobile", async ({ page }) => {
  const queries: string[] = [];
  await setup(page);
  await page.route("**/api/lrs/category-xirr*", route => {
    queries.push(new URL(route.request().url()).search);
    return route.fulfill(json({ categories: {
      "BONDS & DEBENTURES": { status: "calculated", value: 12.3456, reason: null },
      "MUTUAL FUNDS": { status: "calculated", value: 0, reason: null },
    } }));
  });
  await page.reload();
  const bond = page.getByTestId("row-lrs-group-lrs-type:BONDS & DEBENTURES");
  const fund = page.getByTestId("row-lrs-group-lrs-type:MUTUAL FUNDS");
  await expect(bond).toContainText("12.35%");
  await expect(fund).toContainText("0.00%");
  await expect(bond.getByText("12.35%")).toHaveAttribute("title", /INR.*current holdings/);
  await expect(page.getByTestId("foreign-aggregate-xirr-incomplete")).toBeVisible();
  await page.getByTestId("select-lrs-advisor").click();
  await page.getByRole("option", { name: "Unassigned", exact: true }).click();
  await expect(bond).toHaveCount(0);
  await expect(fund).toContainText("0.00%");
  await expect.poll(() => queries.some(query => query.includes("advisorId=unassigned"))).toBe(true);
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(fund.getByText("0.00%", { exact: true })).toBeVisible();
});

test("asset-class XIRRs show loading and explicit errors, never fall back to a holding average", async ({ page }) => {
  await setup(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/lrs/category-xirr*", async route => {
    await pending;
    return route.fulfill({ status: 500, contentType: "application/json", body: '{"message":"test failure"}' });
  });
  await page.reload();
  const bond = page.getByTestId("row-lrs-group-lrs-type:BONDS & DEBENTURES");
  await expect(bond).toContainText("Loading…");
  release();
  await expect(bond).toContainText("Unavailable");
  await expect(bond).not.toContainText("7.25%");
  await expect(bond.getByText("Unavailable")).toHaveAttribute("title", /refresh to retry/);
});

test("asset-class review explains a currency blocker without requiring hover", async ({ page }) => {
  await setup(page);
  await page.route("**/api/lrs/category-xirr*", route => route.fulfill(json({
    categories: {
      "BONDS & DEBENTURES": {
        status: "unavailable", value: null,
        reason: "Transactions are recorded in INR, but the holding currency is USD. Review the transaction currencies.",
      },
    },
  })));
  await page.reload();
  const issues = page.getByTestId("lrs-category-xirr-issues");
  await issues.locator("summary").click();
  await expect(issues).toContainText("recorded in INR");
  await expect(issues).toContainText("holding currency is USD");
});

test("cash asset-class subtotals stay N/A without warnings or changing values, even if the query fails", async ({ page }) => {
  const state = await setup(page);
  state.entries.push({
    ...manual, id: "cash-a", name: "Cash balance", companyName: "Cash balance",
    investmentType: "CASH INVESTMENTS", nativeCurrentValue: 100, currentValue: 100, currentValueInr: 8500,
  });
  await page.route("**/api/lrs/category-xirr*", route => route.fulfill(json({
    categories: {
      "CASH INVESTMENTS": { status: "unavailable", value: null, reason: "Legacy missing cash history" },
      "BONDS & DEBENTURES": { status: "calculated", value: 12 },
    },
  })));
  await page.reload();
  const cash = page.getByTestId("row-lrs-group-lrs-type:CASH INVESTMENTS");
  await expect(cash).toContainText("N/A — Cash balance");
  await expect(cash).toContainText("$100");
  await expect(cash.getByText("N/A — Cash balance")).toHaveAttribute("title", /Cash remains included/);
  await expect(page.getByTestId("lrs-category-xirr-issues")).toHaveCount(0);
  await expect(page.getByTestId("row-lrs-group-lrs-type:BONDS & DEBENTURES")).toContainText("12.00%");
  await page.route("**/api/lrs/category-xirr*", route => route.fulfill({ status: 500, body: "{}" }));
  await page.reload();
  await expect(cash).toContainText("N/A — Cash balance");
  await expect(cash).not.toContainText("Unavailable");
  await expect(cash).toContainText("$100");
  expect(state.writes).toEqual([]);
  expect(state.historyWrites).toEqual([]);
});

test("aggregate XIRR diagnostics expose blockers and selected native evidence", async ({ page }) => {
  await setup(page);
  await expect(page.getByTestId("foreign-aggregate-xirr-incomplete")).toContainText("1 holding unavailable. See Diagnostics for details.");
  await expect(page.getByTestId("foreign-aggregate-xirr-incomplete")).not.toContainText("A very long backend reason");
  await expect(page.getByTestId("lrs-diagnostics-review-notice")).toContainText("Manual bond");
  await expect(page.getByTestId("lrs-diagnostics-review-notice")).toContainText("XIRR have not been corrected or estimated");
  await page.getByTestId("button-lrs-diagnostics").click();
  const panel = page.getByTestId("lrs-diagnostics-panel");
  await expect(panel).toContainText("Request ID: request-lrs-test");
  await expect(panel).toContainText("Historical exited fund");
  await expect(panel).toContainText("A terminal valuation is missing.");
  await panel.getByText("Manual bond", { exact: true }).click();
  await expect(panel).toContainText("Selected historical evidence ledger");
  await expect(panel).toContainText("Recorded buy amounts: USD 693,665.715");
  await expect(panel).toContainText("285");
  await expect(panel).toContainText("2,430.399");
  await expect(panel).toContainText("Possible unrecorded corporate action");
  await expect(panel.getByTestId("lrs-headline-decomposition")).toContainText("Same authoritative LRS register source used by Dashboard");
  await expect(panel.getByTestId("lrs-headline-decomposition")).toContainText("LRS Manual bond");
  await expect(panel).toContainText("2026-01-03");
  await expect(panel.getByRole("button", { name: "Edit history" }).first()).toBeEnabled();
  await panel.getByLabel("Search diagnostics").fill("terminal valuation is missing");
  await expect(panel).toContainText("Historical exited fund");
  await expect(panel.getByTestId("lrs-diagnostic-manual-a")).toHaveCount(0);
  await expect(panel.getByTestId("button-download-lrs-diagnostics")).toBeEnabled();
});

test("LRS stock rows use INR cash-flow evidence, not a separate native return", async ({ page }) => {
  const state = await setup(page);
  await page.route("**/api/holdings/manual-a/performance", route => route.fulfill(json({
    calculationStatus: "ok",
    calculatedXirr: 9.462740253569807,
  })));
  await page.route("**/api/lrs/category-xirr*", route => route.fulfill(json({
    currency: "INR", categories: [],
    holdingReturns: { "manual-a": { status: "calculated", value: 8.25, currency: "INR", valuationDate: "2026-09-01" } },
  })));
  state.entries = state.entries.map(entry => entry.id === "manual-a"
    ? { ...entry, investmentType: "ORDINARY SHARES", irr: null }
    : entry);
  await page.reload();
  await expect(page.getByTestId("row-lrs-holding-manual-a")).toContainText("8.25%");
  await expect(page.getByTestId("row-lrs-holding-manual-a")).not.toContainText("9.46%");
});

test("misclassified shares move out of alternative funds and legacy ELNs merge", async ({ page }) => {
  const state = await setup(page);
  state.entries = [
    {
      ...manual,
      id: "misclassified-share",
      name: "Ordinary Share, Issuer: Alphabet Inc; Custodian: Bank of New York",
      investmentType: "ALTERNATIVE FUNDS",
    },
    {
      ...manual,
      id: "misclassified-etf",
      name: "Exchange Traded Fund, Issuer: Invesco QQQ Trust Series 1",
      investmentType: "ALTERNATIVE FUNDS",
    },
    { ...manual, id: "legacy-eln-fixed", name: "Structured note A", investmentType: "ELN (FIXED COUPON RATE)" },
    { ...manual, id: "legacy-eln-other", name: "Structured note B", investmentType: "ELN (OTHER)" },
  ];
  await page.reload();

  await expect(page.getByTestId("row-lrs-holding-misclassified-share")).toBeVisible();
  await expect(page.getByTestId("row-lrs-holding-misclassified-etf")).toBeVisible();
  const visiblePageText = await page.locator("body").innerText();
  expect(visiblePageText).toContain("ORDINARY SHARES");
  expect(visiblePageText).toContain("ELN");
  expect(visiblePageText).not.toContain("ALTERNATIVE FUNDS");
  expect(visiblePageText).not.toContain("ELN (FIXED COUPON RATE)");
  expect(visiblePageText).not.toContain("ELN (OTHER)");
});

test("shows partial INR coverage without presenting a fake complete total", async ({ page }) => {
  await setup(page, {
    valuationComplete: false,
    knownValueInr: 85000,
    totalValueInr: null,
    warnings: ["Meta Platforms is missing a USD/INR close for 08-09-26."],
    portfolioCount: 2,
    totalStocks: 2,
    currencies: ["USD", "SGD"],
  });
  await expect(page.getByTestId("foreign-summary-incomplete")).toContainText("Complete INR total unavailable");
  await expect(page.getByTestId("text-foreign-known-value")).toContainText("₹85,000");
  await expect(page.getByTestId("foreign-summary-incomplete")).toContainText("1 holding missing an INR valuation");
  await expect(page.getByTestId("text-foreign-total-value")).toHaveCount(0);
  await expect(page.getByTestId("foreign-summary-incomplete")).not.toContainText("₹0");
  await expect(page.getByTestId("lrs-native-totals")).toContainText("USD");
  await expect(page.getByRole("button", { name: "Manual bond actions", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Imported fund actions", exact: true })).toBeVisible();
});

test("create advisors first, then choose an advisor and fixed investment type", async ({ page }) => {
  const state = await setup(page);
  await clickEntryAction(page, "button-manage-lrs-advisors");
  await page.getByPlaceholder("New advisor name").fill("New custom advisor");
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => state.advisors.length).toBe(3);
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await clickEntryAction(page, "button-add-lrs-entry");
  await page.getByTestId("lrs-transaction-new-investment").click();
  await page.getByTestId("lrs-entry-type").click();
  for (const type of types) await expect(page.getByRole("option", { name: type, exact: true })).toHaveCount(1);
  await page.getByRole("option", { name: "BANK CASH", exact: true }).click();
  await page.getByTestId("lrs-entry-name").fill("Foreign cash balance");
  await page.getByTestId("lrs-entry-valuation-date").fill("08-09-26");
  await page.getByTestId("lrs-entry-purchase-value").fill("0");
  await page.getByTestId("lrs-entry-current-value").fill("1200");
  await expect(page.getByRole("dialog").getByLabel("New advisor name")).toHaveCount(0);
  await page.getByTestId("lrs-entry-advisor").click();
  await page.getByRole("option", { name: "New custom advisor", exact: true }).click();
  await expect(page.getByTestId("lrs-entry-advisor")).toHaveText("New custom advisor");
  await page.getByTestId("lrs-entry-save").click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].body).toMatchObject({
    name: "Foreign cash balance", investmentType: "BANK CASH", advisorId: "advisor-new",
    entityId: "owner-a", currency: "USD", currentValue: 1200, purchaseValue: 0,
    quantity: null, avgCost: null, marketPrice: null, valuationDate: "2026-09-08",
  });
  await expect(page.getByRole("dialog")).toContainText("Purchase / sale / dividend history");
});

for (const [category, currency] of [["SAVINGS", "SGD"], ["INVESTMENT ACCOUNT", "USD"]]) {
  test(`${category} cash balance saves currency, survives reload and keeps other investments unchanged`, async ({ page }) => {
    const state = await setup(page);
    const previous = JSON.stringify(state.entries);
    await clickEntryAction(page, "button-add-lrs-entry");
    await page.getByTestId("lrs-transaction-new-investment").click();
    await page.getByTestId("lrs-entry-type").click();
    await page.getByRole("option", { name: category, exact: true }).click();
    await expect(page.getByText(/Cash balance only/)).toBeVisible();
    await page.getByTestId("lrs-entry-name").fill(`${category} cash`);
    await page.getByTestId("lrs-entry-valuation-date").fill("11-09-26");
    await page.getByTestId("lrs-entry-purchase-value").fill("0");
    await page.getByTestId("lrs-entry-current-value").fill("1234.56");
    await page.getByTestId("lrs-entry-currency").click();
    await page.getByRole("option", { name: currency, exact: true }).click();
    await page.getByTestId("lrs-entry-advisor").click();
    await page.getByRole("option", { name: state.advisors[0].name, exact: true }).click();
    await page.getByTestId("lrs-entry-save").click();
    await expect.poll(() => state.writes.length).toBe(1);
    expect(state.writes[0].body).toMatchObject({
      investmentType: category, currency, currentValue: 1234.56, quantity: null,
    });
    await page.reload();
    await expect(page.getByTestId(`row-lrs-group-lrs-type:${category}`)).toContainText("N/A — Cash balance");
    expect(JSON.stringify(state.entries.slice(0, 2))).toBe(previous);
    await page.getByRole("button", { name: `${category} cash actions`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Edit investment details", exact: true }).click();
    await expect(page.getByTestId("lrs-entry-type")).toHaveText(category);
    await expect(page.getByTestId("lrs-entry-currency")).toHaveText(currency);
    await expect(page.getByTestId("lrs-entry-current-value")).toHaveValue("1234.56");
  });
}

test("manual edit sends only allowed fields and keeps blank optional numbers null", async ({ page }) => {
  const state = await setup(page);
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit investment details", exact: true }).click();
  await expect(page.getByTestId("lrs-entry-name")).toHaveValue("Manual bond");
  await page.getByTestId("lrs-entry-current-value").fill("0");
  await page.getByTestId("lrs-entry-save").click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toMatchObject({ method: "PATCH", id: "manual-a", body: { currentValue: 0, quantity: 10, avgCost: 100, marketPrice: 105 } });
  expect(Object.keys(state.writes[0].body).sort()).toEqual([
    "advisorId", "avgCost", "couponRate", "currency", "currentValue", "entityId", "investmentType", "isin",
    "marketPrice", "maturityDate", "name", "notes", "purchaseDate", "purchaseValue", "quantity", "valuationDate",
  ].sort());
});

test("existing imported entries can be assigned and removed, with cancellation and history guidance", async ({ page }) => {
  const state = await setup(page);
  await page.getByRole("button", { name: "Imported fund actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit metadata", exact: true }).click();
  await expect(page.getByTestId("lrs-entry-current-value")).toBeDisabled();
  await page.getByTestId("lrs-entry-advisor").click();
  await page.getByRole("option", { name: "Advisor Beta", exact: true }).click();
  await page.getByTestId("lrs-entry-save").click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].body).toEqual({ advisorId: "advisor-b", investmentType: "MUTUAL FUNDS" });
  await expect(page.getByRole("dialog")).toContainText("Purchase / sale / dividend history");
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Imported fund actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove from current values", exact: true }).click();
  await expect(page.getByText(/not a sale and does not delete/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(state.writes).toHaveLength(1);
  await page.getByRole("button", { name: "Imported fund actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Remove from current values", exact: true }).click();
  await page.getByRole("button", { name: "Remove entry", exact: true }).click();
  await expect(page.getByRole("button", { name: "Imported fund actions", exact: true })).toHaveCount(0);
  expect(state.writes[1]).toMatchObject({ method: "DELETE", id: "import-a" });
  await expect(page.getByTestId("lrs-native-totals")).not.toContainText("SGD");
  await expect(page.getByText("Could not remove entry", { exact: true })).toHaveCount(0);
});

test("advisor filters preserve currency-specific totals and dialog works in a small viewport", async ({ page }) => {
  await setup(page);
  await page.getByTestId("select-lrs-advisor").click();
  await page.getByRole("option", { name: "Unassigned", exact: true }).click();
  await expect(page.getByRole("button", { name: "Manual bond actions", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Imported fund actions", exact: true })).toBeVisible();
  await expect(page.getByTestId("lrs-native-totals")).toContainText("SGD");
  await expect(page.getByTestId("lrs-native-totals")).not.toContainText("USD");
  await page.setViewportSize({ width: 390, height: 680 });
  await clickEntryAction(page, "button-add-lrs-entry");
  await page.getByTestId("lrs-transaction-new-investment").click();
  await page.getByTestId("lrs-entry-save").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("lrs-entry-save")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("header records purchases and sales against a selected holding without changing balances", async ({ page }) => {
  const state = await setup(page);
  const opening = { currentValue: manual.currentValue, purchaseValue: manual.purchaseValue };

  await clickEntryAction(page, "button-add-lrs-entry");
  await expect(page.getByRole("heading", { name: "Record new transaction", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("Dated history updates calculated XIRR");
  await page.getByTestId("lrs-transaction-holding").click();
  await page.getByRole("option", { name: "Manual bond — Owner Alpha — USD", exact: true }).click();
  await page.getByTestId("lrs-transaction-continue").click();

  await expect(page.getByRole("heading", { name: "Purchase / sale / coupon history — Manual bond", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("Investment values still use the current valuation, and bank balances are unchanged");
  await expect(page.getByRole("dialog").getByRole("table")).toBeVisible();
  await page.getByTestId("lrs-history-date").fill("2026-07-01");
  await page.getByTestId("lrs-history-quantity").fill("4");
  await page.getByTestId("lrs-history-price").fill("101.5");
  await page.getByTestId("lrs-history-fees").fill("2");
  await page.getByTestId("lrs-history-notes").fill("Additional purchase");
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(1);
  expect(state.historyWrites[0]).toMatchObject({
    method: "POST",
    body: { action: "BUY", tradeDate: "2026-07-01", quantity: 4, price: 101.5, fees: 2, currency: "USD", notes: "Additional purchase" },
  });

  await page.getByTestId("lrs-history-add").click();
  await page.getByTestId("lrs-history-action").click();
  await page.getByRole("option", { name: "Sale / redemption", exact: true }).click();
  await page.getByTestId("lrs-history-date").fill("2026-07-02");
  await page.getByTestId("lrs-history-quantity").fill("1.5");
  await page.getByTestId("lrs-history-price").fill("120");
  await page.getByTestId("lrs-history-fees").fill("3");
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(2);
  expect(state.historyWrites[1]).toMatchObject({
    method: "POST",
    body: { action: "SELL", tradeDate: "2026-07-02", quantity: 1.5, price: 120, fees: 3, currency: "USD" },
  });
  expect(state.entries.find(entry => entry.id === "manual-a")).toMatchObject(opening);
  expect(state.writes).toHaveLength(0);
});

test("investment setup uses fixed types and pre-created advisors before record-only history", async ({ page }) => {
  const state = await setup(page);
  const forbiddenWrites: string[] = [];
  page.on("request", request => {
    if (request.method() !== "GET" && /manual-transaction|stock-categor/.test(request.url())) forbiddenWrites.push(request.url());
  });
  await expect(page.getByText("Manage stock subcategories", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record Buy / Sell", exact: true })).toHaveCount(0);
  await page.getByText("Investment setup", { exact: true }).click();
  await page.getByTestId("lrs-setup-type-import-a").click();
  await expect(page.getByRole("option", { name: "Uncategorized", exact: true })).toHaveCount(0);
  for (const type of types) await expect(page.getByRole("option", { name: type, exact: true })).toHaveCount(1);
  await page.getByRole("option", { name: "PARTICIPATION CERTIFICATE", exact: true }).click();
  await page.getByTestId("lrs-setup-advisor-import-a").click();
  await expect(page.getByRole("option", { name: "Unassigned", exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: "Advisor Beta", exact: true }).click();
  await page.getByTestId("lrs-setup-save-import-a").locator("..").getByRole("button", { name: "Continue to history", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Split adjustments change projected units with zero cash and zero cost");
  expect(state.writes[0].body).toEqual({ advisorId: "advisor-b", investmentType: "PARTICIPATION CERTIFICATE" });
  await page.getByTestId("lrs-history-date").fill("2026-07-02");
  await page.getByTestId("lrs-history-action").click();
  await page.getByRole("option", { name: "Sale / redemption", exact: true }).click();
  await page.getByTestId("lrs-history-quantity").fill("2");
  await page.getByTestId("lrs-history-price").fill("120");
  await page.getByTestId("lrs-history-fees").fill("3");
  await page.getByTestId("lrs-history-notes").fill("Historical sale, not a current adjustment");
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(1);
  expect(state.historyWrites[0].body).toMatchObject({
    action: "SELL", tradeDate: "2026-07-02", quantity: 2, price: 120, fees: 3, currency: "SGD",
  });
  expect(state.history.find(history => history.action === "SELL")).toMatchObject({
    quantity: 2, price: 120, fees: 3, grossAmount: null, taxWithheld: null, netAmount: null,
  });
  await expect(page.getByRole("dialog").getByText("237", { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("lrs-record-only-history.png") });
  expect(state.entries.find(e => e.id === "import-a").currentValue).toBe(500);
  expect(state.entries.find(e => e.id === "import-a").purchaseValue).toBe(1000);
  expect(forbiddenWrites).toEqual([]);
});

test("dividend history derives net cash for XIRR without changing holding balances", async ({ page }) => {
  const state = await setup(page);
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /Purchase \/ sale \/ (dividend|coupon) history/ }).click();
  await page.getByTestId("lrs-history-action").click();
  await page.getByRole("option", { name: "Dividend", exact: true }).click();

  await expect(page.getByTestId("lrs-history-quantity")).toHaveCount(0);
  await expect(page.getByTestId("lrs-history-price")).toHaveCount(0);
  await expect(page.getByTestId("lrs-history-fees")).toHaveCount(0);
  await expect(page.getByTestId("lrs-history-date")).toHaveAccessibleName("Payment date");
  await expect(page.getByTestId("lrs-history-tax-withheld")).toHaveValue("0");
  await expect(page.getByTestId("lrs-history-net-amount")).toHaveJSProperty("readOnly", true);

  await page.getByTestId("lrs-history-date").fill("2026-07-04");
  await page.getByTestId("lrs-history-gross-amount").fill("250.5");
  await expect(page.getByTestId("lrs-history-net-amount")).toHaveValue("250.5");
  await page.getByTestId("lrs-history-tax-withheld").fill("-1");
  await expect(page.getByTestId("lrs-history-save")).toBeDisabled();
  await page.getByTestId("lrs-history-tax-withheld").fill("251");
  await expect(page.getByText("Tax withheld cannot exceed the gross dividend.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("lrs-history-save")).toBeDisabled();
  await page.getByTestId("lrs-history-tax-withheld").fill("25.25");
  await expect(page.getByTestId("lrs-history-net-amount")).toHaveValue("225.25");
  await page.getByTestId("lrs-history-notes").fill("Quarterly distribution");
  await page.setViewportSize({ width: 390, height: 680 });
  await page.getByTestId("lrs-history-save").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("lrs-history-save")).toBeVisible();
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(1);
  expect(state.historyWrites[0]).toMatchObject({
    method: "POST",
    body: {
      action: "DIVIDEND", tradeDate: "2026-07-04", currency: "USD", notes: "Quarterly distribution",
      grossAmount: 250.5, taxWithheld: 25.25,
    },
  });
  expect(Object.keys(state.historyWrites[0].body).sort()).toEqual([
    "action", "currency", "grossAmount", "notes", "requestId", "taxWithheld", "tradeDate",
  ].sort());
  expect(state.history[1]).toMatchObject({
    action: "DIVIDEND", quantity: null, price: null, fees: 0,
    grossAmount: 250.5, taxWithheld: 25.25, netAmount: 225.25, amount: 225.25,
  });
  await page.getByTestId("lrs-history-add").click();
  await expect(page.getByRole("dialog")).toContainText("250.5");
  await expect(page.getByRole("dialog")).toContainText("25.25");
  await expect(page.getByRole("dialog")).toContainText("225.25");
  await expect(page.getByRole("dialog")).toContainText("USD");
  await page.screenshot({ path: test.info().outputPath("dividend-history.png") });

  await page.getByRole("button", { name: "Actions for history history-new", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit record", exact: true }).click();
  await expect(page.getByTestId("lrs-history-gross-amount")).toHaveValue("250.5");
  await expect(page.getByTestId("lrs-history-tax-withheld")).toHaveValue("25.25");
  await expect(page.getByTestId("lrs-history-net-amount")).toHaveValue("225.25");
  await expect(page.getByTestId("lrs-history-notes")).toHaveValue("Quarterly distribution");
  await page.getByTestId("lrs-history-gross-amount").fill("300");
  await page.getByTestId("lrs-history-tax-withheld").fill("300");
  await expect(page.getByTestId("lrs-history-net-amount")).toHaveValue("0");
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(2);
  expect(state.historyWrites[1]).toMatchObject({
    method: "PATCH", id: "history-new",
    body: { version: 1, action: "DIVIDEND", grossAmount: 300, taxWithheld: 300 },
  });
  expect(state.history.find(history => history.id === "history-new")).toMatchObject({ version: 2, netAmount: 0, amount: 0 });

  await page.getByRole("button", { name: "Actions for history history-new", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete record", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(state.historyWrites).toHaveLength(2);
  await page.getByRole("button", { name: "Actions for history history-new", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete record", exact: true }).click();
  await page.getByRole("button", { name: "Delete record", exact: true }).click();
  await expect.poll(() => state.historyWrites.length).toBe(3);
  expect(state.historyWrites[2]).toMatchObject({ method: "DELETE", id: "history-new", body: { version: 2 } });
  expect(state.writes).toHaveLength(0);
  expect(state.entries.find(entry => entry.id === "manual-a")).toMatchObject({ currentValue: 1050, purchaseValue: 1000 });
  await expect(page.getByTestId("lrs-native-totals")).toContainText("USD");
});

test("LRS history prevents repeated clicks and reuses the same save ID on retry", async ({ page }) => {
  const state = await setup(page);
  state.entries[0] = { ...state.entries[0], currency: "INR", rawRowJson: { ...state.entries[0].rawRowJson, nativeCurrency: "USD" } } as any;
  await page.reload();
  const requestIds: string[] = [];
  await page.route("**/api/lrs/entries/manual-a/history", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    requestIds.push(route.request().postDataJSON().requestId);
    if (requestIds.length === 1) return route.fulfill({ status: 503, ...json({ message: "Temporary save response failure" }) });
    return route.fallback();
  });
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /Purchase \/ sale \/ (dividend|coupon) history/ }).click();
  await expect(page.getByTestId("lrs-history-currency")).toHaveValue("USD");
  await page.getByTestId("lrs-history-date").fill("2026-07-01");
  await page.getByTestId("lrs-history-quantity").fill("4");
  await page.getByTestId("lrs-history-price").fill("100");
  await page.getByTestId("lrs-history-save").evaluate((button: HTMLButtonElement) => {
    button.click(); button.click(); button.click();
  });
  await expect(page.getByText("Temporary save response failure", { exact: false }).first()).toBeVisible();
  expect(requestIds).toHaveLength(1);
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(1);
  expect(requestIds).toHaveLength(2);
  expect(requestIds[0]).toMatch(/^[a-f0-9-]{36}$/);
  expect(requestIds[1]).toBe(requestIds[0]);
  expect(state.historyWrites[0].body.currency).toBe("USD");
  expect(state.writes).toHaveLength(0);
});

test("history records can be corrected and deleted without changing investment values", async ({ page }) => {
  const state = await setup(page);
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /Purchase \/ sale \/ (dividend|coupon) history/ }).click();
  await page.getByRole("button", { name: "Actions for history imported-trade", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit record", exact: true }).click();
  await expect(page.getByTestId("lrs-history-quantity")).toHaveValue("10");
  await page.getByTestId("lrs-history-quantity").fill("8");
  await page.getByTestId("lrs-history-price").fill("110");
  const headlineRequestsBeforeCorrection = state.headlineRequests;
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(1);
  await expect.poll(() => state.headlineRequests).toBeGreaterThan(headlineRequestsBeforeCorrection);
  expect(state.historyWrites[0]).toMatchObject({ method: "PATCH", id: "imported-trade", body: { version: 1, quantity: 8, price: 110 } });
  await expect(page.getByRole("dialog").getByText("882", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Actions for history imported-trade", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete record", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(state.historyWrites).toHaveLength(1);
  await page.getByRole("button", { name: "Actions for history imported-trade", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete record", exact: true }).click();
  const headlineRequestsBeforeDelete = state.headlineRequests;
  await page.getByRole("button", { name: "Delete record", exact: true }).click();
  await expect.poll(() => state.historyWrites.length).toBe(2);
  await expect.poll(() => state.headlineRequests).toBeGreaterThan(headlineRequestsBeforeDelete);
  expect(state.historyWrites[1]).toMatchObject({ method: "DELETE", id: "imported-trade", body: { version: 2 } });
  await expect(page.getByText("No purchase, sale, or dividend records yet.", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
  expect(state.entries[0].currentValue).toBe(1050);
  expect(state.entries[0].purchaseValue).toBe(1000);
});

test("bond coupon payments can be recorded, corrected and deleted without quantity fields", async ({ page }) => {
  const state = await setup(page);
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Purchase / sale / coupon history", exact: true }).click();
  await expect(page.getByTestId("lrs-coupon-help")).toContainText("conditional coupons are not assumed");
  await page.getByTestId("lrs-history-action").click();
  await page.getByRole("option", { name: "Coupon payment", exact: true }).click();
  await page.getByLabel("Payment date", { exact: true }).fill("2026-07-04");
  await page.getByLabel("Gross coupon amount", { exact: true }).fill("100");
  await page.getByTestId("lrs-history-tax-withheld").fill("20");
  await expect(page.getByTestId("lrs-history-net-amount")).toHaveValue("80");
  await expect(page.getByTestId("lrs-history-quantity")).toHaveCount(0);
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(1);
  expect(state.historyWrites[0].body).toMatchObject({ action: "INTEREST", grossAmount: 100, taxWithheld: 20 });
  expect(state.historyWrites[0].body.quantity).toBeUndefined();
  await page.getByRole("button", { name: "Actions for history history-new", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit record", exact: true }).click();
  await page.getByLabel("Gross coupon amount", { exact: true }).fill("120");
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(2);
  expect(state.historyWrites[1].body).toMatchObject({ action: "INTEREST", grossAmount: 120, version: 1 });
  await page.getByRole("button", { name: "Actions for history history-new", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete record", exact: true }).click();
  await page.getByRole("button", { name: "Delete record", exact: true }).click();
  await expect.poll(() => state.historyWrites.length).toBe(3);
  expect(state.writes).toHaveLength(0);
});

test("saved coupon rates appear under Bond and ELN names without hiding the owner", async ({ page }) => {
  const state = await setup(page);
  const row = page.getByTestId("row-lrs-holding-manual-a");
  await expect(row).toContainText("Coupon reference rate: 5% p.a. · fixed/floating basis unverified");
  await expect(row.getByText("owner alpha", { exact: true })).toBeVisible();
  await expect(page.getByTestId("row-lrs-holding-import-a").getByText(/Coupon:/)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [investmentType, couponRate, caption] of [
    ["ELN", 8.125, "Coupon reference rate: 8.125% p.a. · fixed/floating basis unverified"],
    ["ELN (OTHER)", 0, "Coupon reference rate: 0% p.a. · fixed/floating basis unverified"],
    ["ELN (FIXED COUPON RATE)", null, "Coupon terms not recorded · rate and payment schedule unknown"],
  ] as const) {
    state.entries[0] = { ...manual, investmentType, couponRate };
    await page.reload();
    await expect(row).toBeVisible();
    if (caption) await expect(row).toContainText(caption);
    else await expect(row.getByText(/Coupon:/)).toHaveCount(0);
  }
  expect(state.writes).toHaveLength(0);
});

test("floating bond exposes missing coupon details and never displays an unverified fallback", async ({ page }, testInfo) => {
  const state = await setup(page);
  state.entries[0] = { ...manual, name: "Floating Rate Note: Example", couponRate: null, irr: -57.45,
    statedXirr: -57.45, xirrEvidence: { status: "unavailable", value: null,
      reason: "Complete dated buy history is required.", couponPayments: [] } };
  await page.reload();
  const row = page.getByTestId("row-lrs-holding-manual-a");
  await expect(row).toContainText("benchmark, spread and reset terms not recorded");
  await expect(row).toContainText("Floating-rate coupon");
  await expect(row).toContainText("XIRR (INR) unavailable");
  await expect(row).not.toContainText("-57.45%");
  state.entries[0] = { ...state.entries[0], xirrEvidence: {
    status: "calculated", value: 8, valuationDate: "2026-08-31",
    couponPayments: [{ date: "2026-07-01", netAmount: 80, afterValuation: false },
      { date: "2026-09-01", netAmount: 80, afterValuation: true }],
  } };
  await page.route("**/api/lrs/category-xirr*", route => route.fulfill(json({
    categories: {},
    holdingReturns: { "manual-a": { status: "calculated", value: 8, currency: "INR", valuationDate: "2026-08-31" } },
  })));
  await page.reload();
  await expect(row).toContainText("1 recorded coupons included");
  await expect(row).toContainText("8.00%");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("bond-coupon-evidence.png"), fullPage: true });
  expect(state.writes).toHaveLength(0);
});

test("floating bond shows missing terms and dated net coupon coverage separately from stated returns", async ({ page }) => {
  const state = await setup(page);
  state.entries[0] = { ...manual, name: "Sumitomo floating-rate note", couponRate: null, irr: -4.5, statementReportedXirr: -4.5 };
  await page.route("**/api/lrs/entries/manual-a/history", route => route.fulfill(json({
    transactions: state.history, isWritable: true, currentHoldingId: "manual-a",
    xirr: {
      status: "calculated", value: -2, valuationDate: "2026-09-01", currency: "USD",
      coverageExplanation: "Coupon schedule completeness is unverified. The first payment may not yet be due.",
      couponFlows: [
        { id: "paid", date: "2026-08-01", currency: "USD", gross: 100, withheld: 20, net: 80, treatment: "included" },
        { id: "late", date: "2026-09-02", currency: "USD", gross: 100, withheld: 20, net: 80, treatment: "after-valuation" },
      ],
    },
  })));
  await page.reload();
  const row = page.getByTestId("row-lrs-holding-manual-a");
  await expect(row).toContainText("Floating-rate coupon");
  await expect(row).toContainText("benchmark, spread and reset terms not recorded");
  await expect(row).not.toContainText("-4.50%");
  await expect(page.getByTestId("lrs-return-coverage")).toContainText("No recorded coupon does not mean none was due");
  await page.getByRole("button", { name: "Sumitomo floating-rate note actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Purchase / sale / coupon history", exact: true }).click();
  const coverage = page.getByTestId("lrs-history-xirr");
  await expect(coverage).toContainText("Statement-reported return (original currency basis unverified; not comparable to INR XIRR): -4.5%");
  await expect(coverage).toContainText("Gross 100 · Withheld 20 · Net 80 — Included");
  await expect(coverage).toContainText("Excluded: after terminal valuation");
  await expect(coverage).toContainText("first payment may not yet be due");
  await page.screenshot({ path: "/tmp/task171-coupon-coverage.png", fullPage: true });
  expect(state.writes).toHaveLength(0);
});

test("imported ELNs allow a coupon reference rate and payment entry on mobile", async ({ page }) => {
  const state = await setup(page);
  state.entries[0] = { ...manual, isManualEntry: false, investmentType: "ELN" };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit metadata", exact: true }).click();
  await page.getByLabel("Coupon reference rate % (annual, optional)", { exact: true }).fill("8.5");
  await page.getByTestId("lrs-entry-save").click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].body).toEqual({ advisorId: "advisor-a", investmentType: "ELN", couponRate: 8.5 });
  // Saving metadata opens this investment's history directly.
  await expect(page.getByRole("heading", { name: "Purchase / sale / coupon history — Manual bond", exact: true })).toBeVisible();
  await page.getByTestId("lrs-history-action").click();
  await page.getByRole("option", { name: "Coupon payment", exact: true }).click();
  await page.getByTestId("lrs-history-date").fill("2026-07-04");
  await page.getByLabel("Gross coupon amount", { exact: true }).fill("85");
  await expect(page.getByTestId("lrs-history-net-amount")).toHaveValue("85");
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(1);
  expect(state.historyWrites[0].body).toMatchObject({ action: "INTEREST", grossAmount: 85, taxWithheld: 0 });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("row-lrs-holding-manual-a")).toContainText("Coupon reference rate: 8.5% p.a. · fixed/floating basis unverified");
});

test("the history screen refreshes the server-calculated XIRR after saving a dividend", async ({ page }) => {
  const state = await setup(page);
  // The calculation is tested against PostgreSQL separately; this fixture
  // verifies that a successful history write refreshes the server result.
  let returnReads = 0;
  await page.route("**/api/lrs/category-xirr*", route => {
    returnReads++;
    const hasDividend = state.history.some(record => record.action === "DIVIDEND");
    return route.fulfill(json({
      categories: {},
      holdingReturns: { "manual-a": {
        status: "calculated", value: hasDividend ? 13.37 : 8.5,
        reason: null, valuationDate: "2026-09-01", currency: "INR",
      } },
    }));
  });
  await page.route("**/api/lrs/entries/manual-a/history", async route => {
    if (route.request().method() !== "GET") return route.fallback();
    const hasDividend = state.history.some(record => record.action === "DIVIDEND");
    return route.fulfill(json({
      transactions: state.history, currentHoldingId: "manual-a", isWritable: true,
      xirr: { status: "calculated", value: hasDividend ? 12.37 : 7.5, reason: null, valuationDate: "2026-09-01", currency: "USD" },
    }));
  });
  await page.reload();
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /Purchase \/ sale \/ (dividend|coupon) history/ }).click();
  await expect(page.getByTestId("lrs-history-xirr")).toContainText("8.50%");
  await page.getByTestId("lrs-history-action").click();
  await page.getByRole("option", { name: "Dividend", exact: true }).click();
  await page.getByTestId("lrs-history-date").fill("2026-07-04");
  await page.getByTestId("lrs-history-gross-amount").fill("0.30");
  await page.getByTestId("lrs-history-tax-withheld").fill("0.10");
  await expect(page.getByTestId("lrs-history-net-amount")).toHaveValue("0.2");
  const readsBeforeSave = returnReads;
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => returnReads).toBeGreaterThan(readsBeforeSave);
  await expect(page.getByTestId("lrs-history-xirr")).toContainText("13.37%");
  await expect(page.getByTestId("lrs-history-xirr")).toContainText("Calculated XIRR (INR)");
  await expect(page.getByTestId("lrs-history-xirr")).not.toContainText("12.37%");
  expect(state.entries[0].currentValue).toBe(1050);
});

test("misread imported values have an explicit audited correction editor", async ({ page }) => {
  await setup(page);
  let correction: any;
  await page.route("**/api/holding-corrections/equity_holding/import-a", async route => {
    if (route.request().method() === "POST") {
      correction = route.request().postDataJSON();
      await route.fulfill(json({ version: 1 }));
    } else {
      await route.fulfill(json({
        version: 0, sourceKind: "IMPORTED", editableFields: ["companyName", "quantity", "avgCost", "marketPrice", "purchaseValue", "currentValue"],
        effectiveValues: imported, history: [],
      }));
    }
  });
  await page.getByRole("button", { name: "Imported fund actions", exact: true }).click();
  await page.getByTestId("menuitem-lrs-edit-import-a").click();
  await expect(page.getByTestId("input-edit-avgCost")).toBeEnabled();
  await expect(page.getByTestId("input-edit-marketPrice")).toBeEnabled();
  await page.getByTestId("input-edit-currentValue").fill("525");
  await page.getByTestId("input-edit-avgCost").fill("98.5");
  await page.getByTestId("input-correction-reason").fill("Statement values read incorrectly");
  await page.getByTestId("button-save-edit").click();
  await expect.poll(() => correction).toMatchObject({
    changes: { currentValue: 525, avgCost: 98.5 }, reason: "Statement values read incorrectly",
  });
});

test("a history conflict requires reviewing the latest revision before retrying the retained draft", async ({ page }) => {
  const state = await setup(page);
  let conflicted = false;
  await page.route("**/api/lrs/entries/manual-a/history/imported-trade", async route => {
    if (route.request().method() === "PATCH" && !conflicted) {
      conflicted = true;
      state.history = state.history.map(h => ({ ...h, version: 2, price: 101 }));
      return route.fulfill({ status: 409, ...json({ message: "Record changed elsewhere" }) });
    }
    return route.fallback();
  });
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /Purchase \/ sale \/ (dividend|coupon) history/ }).click();
  await page.getByRole("button", { name: "Actions for history imported-trade", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit record", exact: true }).click();
  await page.getByTestId("lrs-history-quantity").fill("8");
  await page.getByTestId("lrs-history-save").click();
  await expect(page.getByRole("button", { name: "Review latest revision", exact: true })).toBeVisible();
  await expect(page.getByTestId("lrs-history-save")).toBeDisabled();
  await expect(page.getByTestId("lrs-history-quantity")).toHaveValue("8");
  await page.getByRole("button", { name: "Review latest revision", exact: true }).click();
  await page.getByTestId("lrs-history-save").click();
  await expect.poll(() => state.historyWrites.length).toBe(1);
  expect(state.historyWrites[0].body).toMatchObject({ version: 2, quantity: 8, price: 100 });
  expect(state.entries[0].currentValue).toBe(1050);
});

test("adding history after a concurrent investment revision refreshes and offers the exact successor", async ({ page }) => {
  const state = await setup(page);
  let superseded = false;
  await page.route("**/api/lrs/entries/manual-a/history", async route => {
    if (route.request().method() === "POST") {
      superseded = true;
      state.entries = state.entries.map(e => e.id === "manual-a" ? { ...e, id: "manual-successor", name: "Revised manual bond" } : e);
      return route.fulfill({ status: 409, ...json({ message: "Investment has a newer revision" }) });
    }
    if (superseded) return route.fulfill(json({
      transactions: state.history, currentHoldingId: "manual-successor", isWritable: false,
      reason: "Reopen the current investment before recording history.",
    }));
    return route.fallback();
  });
  await page.getByRole("button", { name: "Manual bond actions", exact: true }).click();
  await page.getByRole("menuitem", { name: /Purchase \/ sale \/ (dividend|coupon) history/ }).click();
  await page.getByTestId("lrs-history-date").fill("2026-07-03");
  await page.getByTestId("lrs-history-quantity").fill("3");
  await page.getByTestId("lrs-history-price").fill("120");
  await page.getByTestId("lrs-history-save").click();
  await expect(page.getByRole("button", { name: "Reopen current investment", exact: true })).toBeVisible();
  await expect(page.getByTestId("lrs-history-quantity")).toHaveValue("3");
  await expect(page.getByTestId("lrs-history-save")).toBeDisabled();
  expect(state.historyWrites).toHaveLength(0);
  await page.getByRole("button", { name: "Reopen current investment", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Purchase / sale / coupon history — Revised manual bond", exact: true })).toBeVisible();
});