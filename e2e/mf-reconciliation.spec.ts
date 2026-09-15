import { expect, test, type Page } from "@playwright/test";

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

test("Short Term Funds is separate from Debt Funds and requires its own confirmation", async ({ page }) => {
  const payload = reconciliationPayload(true);
  const item = { ...payload.openExceptions[0], matchStatus: "MISSING", comparisonStatus: "MISSING" };
  let confirmed: any = { destination: "SHORT_TERM_FUND", isin: item.sourceIsin };
  const patches: any[] = [];
  await page.route("**/api/mf-reconciliations", route => route.fulfill(json({ ...payload, openExceptions: [item] })));
  await page.route("**/api/mf-reconciliations/latest/items/hsbc/candidates", route => {
    const lookup = publicLookup(item.sourceIsin);
    lookup.recommended.destination = "SHORT_TERM_FUND";
    lookup.candidates.forEach(candidate => candidate.destination = "SHORT_TERM_FUND");
    return route.fulfill(json({ item, candidates: [], requiredInputs: [], publicLookup: lookup, confirmedIdentity: confirmed }));
  });
  await page.route("**/api/mf-reconciliations/latest/items/hsbc", async route => {
    const body = route.request().postDataJSON();
    patches.push(body);
    if (body.action === "CONFIRM_SOURCE") confirmed = { ...body, isin: body.sourceIsin };
    await route.fulfill(json({ ok: true }));
  });
  await page.goto("/mf-reconciliation-test.html");
  await page.getByTestId("button-review-exception-hsbc").click();
  await expect(page.getByTestId("select-mf-destination")).toContainText("Debt Funds");
  await page.getByTestId("select-mf-destination").click();
  await expect(page.getByRole("option", { name: "Debt Funds", exact: true })).toBeVisible();
  await page.getByRole("option", { name: "Short Term Funds", exact: true }).click();
  await expect(page.getByTestId("button-add-to-stf-register")).toBeDisabled();
  await page.getByRole("button", { name: "Confirm identification", exact: true }).click();
  await expect(page.getByTestId("button-add-to-stf-register")).toBeEnabled();
  await expect(page.getByTestId("button-add-to-short-term-funds")).toBeDisabled();
  await page.getByTestId("button-add-to-stf-register").click();
  await expect.poll(() => patches.some(patch => patch.action === "ADD_NEW")).toBe(true);
  expect(patches.find(patch => patch.action === "ADD_NEW")).toMatchObject({ destination: "SHORT_TERM_FUND", register: "STF" });
});

const publicLookup = (isin: string) => ({
  status: "EXACT_ISIN",
  source: "AMFI",
  recommended: {
    schemeCode: isin.endsWith("1") ? "101" : "102",
    schemeName: "Verified AMFI scheme",
    navName: "Verified AMFI scheme - Direct - Growth",
    isin,
    isinVariant: "GROWTH",
    category: "Equity Scheme",
    destination: "MUTUAL_FUND",
    confidence: "EXACT",
    reasons: ["exact_isin"],
  },
  candidates: [{
    schemeCode: isin.endsWith("1") ? "101" : "102",
    schemeName: "Verified AMFI scheme",
    navName: "Verified AMFI scheme - Direct - Growth",
    isin,
    isinVariant: "GROWTH",
    category: "Equity Scheme",
    destination: "MUTUAL_FUND",
    confidence: "EXACT",
    reasons: ["exact_isin"],
  }],
  requiresConfirmation: false,
  message: "Exact AMFI identity",
});

function reconciliationPayload(blockerResolved: boolean) {
  const hsbc = {
    id: "hsbc", runId: "latest", sourceIndex: 0, sourceSchemeName: "HSBC Equity Fund",
    sourceIsin: "INF000A01001", sourceFolio: "HSBC-1", assignedEntityId: "entity-1",
    sourceKind: "SOA", matchStatus: "DIFFERENT", comparisonStatus: "DIFFERENT",
    resolution: "ASSIGNED", resolutionStatus: "OPEN", requiredInputs: [],
  };
  const blocker = {
    id: "blocker", runId: "latest", sourceIndex: 1, sourceSchemeName: "Other matched fund",
    sourceIsin: "INF000A01002", sourceFolio: blockerResolved ? "OTHER-2" : null,
    assignedEntityId: "entity-1", sourceKind: "SOA", matchStatus: "MATCHED",
    comparisonStatus: "MATCHED", resolution: "PENDING", resolutionStatus: "MATCHED",
    requiredInputs: blockerResolved ? [] : ["folio"],
  };
  const blockers = blockerResolved ? [] : [{
    ...blocker, requiredInputs: ["folio"], actionable: true,
  }];
  return {
    runs: [
      {
        id: "latest", sourceHolderName: "Current statement", status: "REVIEW",
        summary: {
          total: 2, matched: 1,
          tally: {
            sourceCount: 2, sourceValue: 10000, equityCount: blockerResolved ? 2 : 1,
            equityValue: blockerResolved ? 10000 : 6000, debtCount: 0, debtValue: 0,
            unresolvedCount: blockerResolved ? 0 : 1, unresolvedValue: blockerResolved ? 0 : 4000,
            ignoredValue: 0, readyToConfirm: blockerResolved,
          },
          blockers,
        },
      },
      {
        id: "older", sourceHolderName: "Older statement", status: "REVIEW",
        summary: {
          total: 1,
          tally: { sourceCount: 1, sourceValue: 3000, unresolvedCount: 1, readyToConfirm: false },
          blockers: [{ id: "old-row", runId: "older", requiredInputs: ["folio"], actionable: true }],
        },
      },
    ],
    openExceptions: [hsbc],
    entityCoverage: [],
  };
}

test("confirmed hybrid identity unlocks a matching folio despite AMFI still requiring destination review", async ({ page }) => {
  const item = reconciliationPayload(true).openExceptions[0];
  let confirmed: any = null;
  const patches: any[] = [];
  await page.route("**/api/mf-reconciliations", route => route.fulfill(json(reconciliationPayload(true))));
  await page.route("**/api/mf-reconciliations/latest/items/hsbc/candidates", route => {
    const lookup = publicLookup(item.sourceIsin);
    lookup.requiresConfirmation = true;
    lookup.recommended.destination = "REVIEW";
    lookup.candidates.forEach(candidate => candidate.destination = "REVIEW");
    return route.fulfill(json({
      item, publicLookup: lookup, confirmedIdentity: confirmed,
      requiredInputs: confirmed ? [] : ["destination"],
      candidates: [{ targetKind: "MF_HOLDING", targetId: "hybrid", name: "Hybrid fund",
        ISIN: item.sourceIsin, folio: item.sourceFolio, matchReasons: ["exact_isin", "exact_folio"] }],
    }));
  });
  await page.route("**/api/mf-reconciliations/latest/items/hsbc", async route => {
    const body = route.request().postDataJSON();
    patches.push(body);
    if (body.action === "CONFIRM_SOURCE") confirmed = { ...body, isin: body.sourceIsin };
    await route.fulfill(json({ ok: true }));
  });
  await page.goto("/mf-reconciliation-test.html");
  await page.getByTestId("button-review-exception-hsbc").click();
  const link = page.getByTestId("button-link-candidate-hybrid");
  await expect(link).toBeDisabled();
  await page.getByTestId("select-mf-destination").click();
  await page.getByRole("option", { name: "Equity Mutual Funds", exact: true }).click();
  await page.getByRole("button", { name: "Confirm identification", exact: true }).click();
  await expect(link).toBeEnabled();
  await page.getByLabel("Source folio").fill("changed-folio");
  await expect(link).toBeDisabled();
  await page.getByLabel("Source folio").fill(item.sourceFolio!);
  await page.getByRole("button", { name: "Confirm identification", exact: true }).click();
  await expect(link).toBeEnabled();
  await link.click();
  await expect.poll(() => patches.some(p => p.action === "LINK_EXISTING")).toBe(true);
  expect(patches.find(p => p.action === "LINK_EXISTING")).toMatchObject({ targetKind: "MF_HOLDING", targetId: "hybrid" });
});

test("completes the other matched row before enabling HSBC link", async ({ page }) => {
  let blockerResolved = false;
  let hsbcIsin = "INF000A01001";
  let hsbcFolio = "HSBC-1";
  let hsbcConfirmed = false;
  const patches: any[] = [];
  await page.route("**/api/mf-reconciliations", route =>
    route.fulfill(json(reconciliationPayload(blockerResolved))));
  await page.route(/\/api\/mf-reconciliations\/latest\/items\/[^/]+\/candidates$/, route => {
    const id = route.request().url().includes("/blocker/") ? "blocker" : "hsbc";
    const isin = id === "blocker" ? "INF000A01002" : hsbcIsin;
    return route.fulfill(json({
      item: {
        id, runId: "latest", assignedEntityId: "entity-1", sourceKind: "SOA",
        sourceSchemeName: id === "blocker" ? "Other matched fund" : "HSBC Equity Fund",
        sourceIsin: isin, sourceFolio: id === "blocker" ? (blockerResolved ? "OTHER-2" : null) : hsbcFolio,
        matchStatus: id === "blocker" ? "MATCHED" : "DIFFERENT", resolution: "ASSIGNED",
        sourceRawJson: (blockerResolved && id === "blocker") || (hsbcConfirmed && id === "hsbc") ? { publicIdentity: { isin, destination: "MUTUAL_FUND" } } : {},
      },
      candidates: id === "hsbc" ? [{
        targetKind: "MF_HOLDING", targetId: "holding-hsbc", name: "HSBC existing holding",
        ISIN: isin, folio: "OLD-HSBC", units: 10, value: 5500, matchReasons: ["normalized_scheme_name"],
      }] : [],
      publicLookup: publicLookup(isin),
      requiredInputs: id === "blocker" && !blockerResolved ? ["folio"] : [],
      confirmedIdentity: (blockerResolved && id === "blocker") || (hsbcConfirmed && id === "hsbc") ? { isin, destination: "MUTUAL_FUND" } : null,
    }));
  });
  await page.route(/\/api\/mf-reconciliations\/latest\/items\/[^/]+$/, async route => {
    const body = route.request().postDataJSON();
    patches.push(body);
    if (body.action === "CONFIRM_SOURCE" && route.request().url().includes("/blocker")) blockerResolved = true;
    if (body.action === "CONFIRM_SOURCE" && route.request().url().includes("/hsbc")) {
      hsbcIsin = body.sourceIsin;
      hsbcFolio = body.sourceFolio;
      hsbcConfirmed = true;
    }
    await route.fulfill(json({ ok: true }));
  });

  await page.goto("/mf-reconciliation-test.html");
  await page.getByTestId("button-review-exception-hsbc").click();
  await expect(page.getByTestId("button-link-candidate-holding-hsbc")).toBeDisabled();
  await page.getByRole("button", { name: "Review next blocking row" }).click();
  await expect(page.getByText(/Blocked: enter a folio/)).toBeVisible();
  await page.getByLabel("Source folio").fill("OTHER-2");
  await page.getByRole("button", { name: "Confirm identification" }).click();
  await expect(page.getByText("Ready to confirm", { exact: true })).toBeVisible();
  await page.getByTestId("button-leave-pending").click();
  await page.getByTestId("button-review-exception-hsbc").click();
  await expect(page.getByTestId("button-link-candidate-holding-hsbc")).toBeEnabled();
  await expect(page.getByTestId("button-update-exact-mf")).toBeEnabled();
  await expect(page.getByTestId("button-add-to-mutual-funds")).toBeEnabled();
  await page.getByLabel("Source ISIN").fill("INF000A01003");
  await page.getByLabel("Source folio").fill("HSBC-EDITED");
  await expect(page.getByText(/edited ISIN has not been verified yet/)).toBeVisible();
  await expect(page.getByTestId("button-link-candidate-holding-hsbc")).toBeDisabled();
  await expect(page.getByTestId("button-update-exact-mf")).toBeDisabled();
  await expect(page.getByTestId("button-add-to-mutual-funds")).toBeDisabled();
  await expect(page.getByTestId("button-add-to-short-term-funds")).toBeDisabled();
  await page.getByRole("button", { name: "Confirm identification" }).click();
  await expect(page.getByLabel("Source ISIN")).toHaveValue("INF000A01003");
  await expect(page.getByTestId("button-link-candidate-holding-hsbc")).toBeEnabled();
  await page.getByTestId("button-link-candidate-holding-hsbc").click();

  await expect.poll(() => patches.length).toBe(3);
  expect(patches[0]).toEqual({
    action: "CONFIRM_SOURCE", sourceIsin: "INF000A01002", sourceFolio: "OTHER-2",
    destination: "MUTUAL_FUND", schemeCode: "102",
  });
  expect(patches[1]).toEqual({
    action: "CONFIRM_SOURCE", sourceIsin: "INF000A01003", sourceFolio: "HSBC-EDITED",
    destination: "MUTUAL_FUND",
  });
  expect(patches[2]).toEqual({
    action: "LINK_EXISTING", targetKind: "MF_HOLDING", targetId: "holding-hsbc",
  });
  expect(reconciliationPayload(blockerResolved).runs[1].summary.tally.readyToConfirm).toBe(false);
});

test("candidate loading and error never enable reconciliation writes", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/mf-reconciliations", route => route.fulfill(json(reconciliationPayload(true))));
  await page.route("**/api/mf-reconciliations/latest/items/hsbc/candidates", async route => {
    await held;
    await route.fulfill(json({ message: "catalog failed" }, 500));
  });
  await page.goto("/mf-reconciliation-test.html");
  await page.getByTestId("button-review-exception-hsbc").click();
  await expect(page.getByText("Checking current row prerequisites…")).toBeVisible();
  await expect(page.getByRole("button", { name: "Link & update" })).toHaveCount(0);
  release();
  await expect(page.getByText("Blocked: current source details could not be loaded.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Link & update" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Add to/ })).toHaveCount(0);
});