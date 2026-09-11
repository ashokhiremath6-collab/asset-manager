import { expect, test } from "@playwright/test";

test("gold fund can be confirmed as Alternatives and added; other destinations stay locked", async ({ page }) => {
  let confirmed = false;
  let applied = false;
  const writes: any[] = [];
  const item = () => ({
    id: "gold", runId: "gold-run", sourceIndex: 0, sourceSchemeName: "Kotak Gold Fund - Growth (Regular Plan)",
    sourceKind: "SOA", sourceIsin: "INF000A01003", sourceFolio: "GOLD-123", assignedEntityId: "entity-1",
    matchStatus: "MISSING", resolution: "ASSIGNED", resolutionStatus: "OPEN",
  });
  const candidate = {
    schemeCode: "gold", schemeName: "Kotak Gold Fund - Growth (Regular Plan)",
    isin: "INF000A01003", isinVariant: "GROWTH", category: "Other Scheme - FoF Domestic",
    destination: "REVIEW", confidence: "EXACT", reasons: ["exact_isin"],
  };
  await page.route("**/api/mf-reconciliations", route => route.fulfill({ json: {
    runs: [{ id: "gold-run", status: "REVIEW", summary: {
      total: 1, tally: { sourceCount: 1, sourceValue: 12000,
        alternativesCount: confirmed ? 1 : 0, alternativesValue: confirmed ? 12000 : 0,
        unresolvedCount: confirmed ? 0 : 1, readyToConfirm: confirmed },
      blockers: confirmed ? [] : [{ ...item(), actionable: true, requiredInputs: ["destination"] }],
    } }],
    openExceptions: applied ? [] : [item()], entityCoverage: [],
  } }));
  await page.route("**/gold-run/items/gold/candidates", route => route.fulfill({ json: {
    item: item(),
    publicLookup: { status: "EXACT_ISIN", recommended: candidate, candidates: [candidate], requiresConfirmation: !confirmed },
    confirmedIdentity: confirmed ? { isin: candidate.isin, destination: "ALTERNATIVES" } : null,
    requiredInputs: confirmed ? [] : ["destination"],
    candidates: [
      { targetKind: "MF_HOLDING", targetId: "equity", name: "Equity holding" },
      { targetKind: "ALTERNATIVE_HOLDING", targetId: "alt", name: "Existing Gold Fund" },
    ],
  } }));
  await page.route("**/gold-run/items/gold", async route => {
    const body = route.request().postDataJSON();
    writes.push(body);
    if (body.action === "CONFIRM_SOURCE") confirmed = true;
    if (body.action === "ADD_NEW") applied = true;
    await route.fulfill({ json: item() });
  });
  await page.goto("/mf-reconciliation-test.html");
  await page.getByTestId("button-review-exception-gold").click();
  await page.getByTestId("select-mf-destination").click();
  await page.getByRole("option", { name: "Alternatives", exact: true }).click();
  await expect(page.getByTestId("button-add-to-alternatives")).toBeDisabled();
  await page.getByRole("button", { name: "Confirm identification" }).click();
  await expect(page.getByTestId("mf-alternatives-tally")).toContainText("1 rows");
  await expect(page.getByTestId("button-add-to-alternatives")).toBeEnabled();
  await expect(page.getByTestId("button-add-to-mutual-funds")).toBeDisabled();
  await expect(page.getByTestId("button-add-to-short-term-funds")).toBeDisabled();
  await expect(page.getByTestId("button-link-candidate-equity")).toBeDisabled();
  await expect(page.getByTestId("button-link-candidate-alt")).toBeEnabled();
  await page.reload();
  await page.getByTestId("button-review-exception-gold").click();
  await expect(page.getByTestId("select-mf-destination")).toHaveText("Alternatives");
  await page.getByTestId("button-add-to-alternatives").click();
  await expect.poll(() => writes.at(-1)?.action).toBe("ADD_NEW");
  expect(writes[0]).toMatchObject({ action: "CONFIRM_SOURCE", destination: "ALTERNATIVES", sourceFolio: "GOLD-123" });
  expect(writes.at(-1)).toEqual({ action: "ADD_NEW", destination: "ALTERNATIVES" });
});