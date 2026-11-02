import { expect, test } from "@playwright/test";

test("Roha preview separates summary income and time-weighted return without saving", async ({ page }) => {
  let saves = 0;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/parse")) return route.fulfill({ json: {
      documentType: "pms_statement", fundName: "Roha Emerging Champions Portfolio",
      asOfDate: "2026-09-30", invested: null, currentValue: 2200, irrPct: null,
      rSI: 15.20, capitalFlows: [], statementReceipt: "synthetic-review", errors: [],
      capitalEvidence: { statementKind: "account_performance", initialInvestment: null,
        rohaSummary: { inceptionDate: "2021-05-27", netCapital: 1000,
          incomeReceived: 100, reportedTimeWeightedReturn: 15.20 },
        cashFlowEvidence: { flows: [], droppedRows: 0, status: "summary_only", pagesReviewed: [1] } },
    } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner-fixture", name: "Synthetic owner" }] });
    if (path === "/api/portfolios/pms-list") return route.fulfill({ json: [{
      id: "pms-fixture", name: "Roha Emerging Champions Portfolio",
      entityId: "owner-fixture", entityName: "Synthetic owner", currency: "INR",
      latestValue: 2000, investedValue: 1000, holdingsCount: 1, asOfDate: "2026-08-31",
    }] });
    if (route.request().method() === "POST") saves++;
    return route.fulfill({ json: [] });
  });
  await page.goto("/asset-entry-menu-test.html");
  await page.getByTestId("fixture-asset").selectOption("pms");
  await page.getByTestId("input-import-pms-excel").setInputFiles({
    name: "synthetic-roha.png", mimeType: "image/png", buffer: Buffer.from("fixture image"),
  });
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("roha-summary-review")).toContainText("first-page account summary");
  await expect(dialog.getByTestId("roha-summary-review")).toContainText("15.20% — not XIRR");
  await expect(dialog.getByTestId("roha-summary-review")).toContainText("not an investor payout");
  await expect(dialog.getByTestId("roha-summary-review")).toContainText("No explicitly dated investor dividend payout");
  await expect(dialog.getByTestId("input-stmt-import-irr")).toHaveValue("");
  await expect(dialog.getByTestId("input-stmt-import-invested")).toHaveValue("");
  await expect(dialog.getByTestId("input-stmt-import-current")).toHaveValue("2200");
  expect(saves).toBe(0);
});

for (const kind of ["account_performance", "holdings"]) {
  test(`${kind} review keeps initial capital separate and sends server review receipt`, async ({ page }) => {
    if (kind === "holdings") await page.setViewportSize({ width: 390, height: 844 });
    let savedBody = "";
    let attempts = 0;
    const initial = kind === "account_performance" ? 3500000 : null;
    const extractedFlows = [
      { date: "2018-05-31", type: "INVESTMENT", amount: 3500000, description: "Initial contribution" },
      { date: "2022-03-14", type: "INVESTMENT", amount: 250000.75, description: "Additional contribution" },
    ];
    const parsed = {
      documentType: "pms_statement", fundName: "Synthetic PMS", asOfDate: "2026-08-31",
      invested: initial, currentValue: 14637929.50, irrPct: null, capitalFlows: extractedFlows,
      statementReceipt: "signed-review-fixture",
      capitalEvidence: { statementKind: kind, initialInvestment: initial, initialInvestmentLabel: "Initial Investment",
        holdingsCost: kind === "holdings" ? 12516834.64 : null, unrealizedGain: kind === "holdings" ? 2121094.86 : null,
        cashFlowEvidence: { flows: extractedFlows, droppedRows: kind === "holdings" ? 1 : 0,
          status: kind === "holdings" ? "review_required" : "extracted", pageCount: 3,
          pagesReviewed: kind === "holdings" ? [1, 2] : [1, 2, 3], issues: [] } },
      errors: [],
    };
    await page.route("**/api/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/parse")) return route.fulfill({ json: parsed });
      if (path === "/api/pms/pms-fixture/statement") {
        savedBody = route.request().postData() || "";
        attempts++;
        if (attempts === 1) return route.fulfill({ status: 422, json: { message: "Holdings cost + unrealised gain does not equal market value. Review the statement." } });
        if (!savedBody.includes("continuityToken")) return route.fulfill({
          status: 409, json: { code: "PMS_CONTINUITY_REVIEW_REQUIRED", token: "continuity-fixture",
            issues: [{ code: "UNUSUAL_VALUE_CHANGE", message: "The valuation changed unusually. Check the original statement and missing cash movements." }] },
        });
        return route.fulfill({ json: { ok: true, invested: 3500000, capitalBasis: "confirmed_initial" } });
      }
      if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner-fixture", name: "Owner fixture" }] });
      if (path === "/api/portfolios/pms-list") return route.fulfill({ json: [{
        id: "pms-fixture", name: "Synthetic PMS", entityId: "owner-fixture", entityName: "Owner fixture",
        currency: "INR", latestValue: 13920478, investedValue: 3500000, holdingsCount: 1,
        asOfDate: "2026-08-31", irr: 17.25,
        calculationStatus: "ok", calculatedXirrPct: 17.25,
        calculationCurrency: "INR", calculationAsOfDate: "2026-08-31",
        latestReported: { date: "2026-07-31", valuePct: 18.68, label: "Statement since-inception return" },
      }] });
      return route.fulfill({ json: [] });
    });
    await page.goto("/asset-entry-menu-test.html");
    await page.getByTestId("fixture-asset").selectOption("pms");
    await expect(page.getByText("XIRR / return %", { exact: true })).toBeVisible();
    await expect(page.getByText(/statement since-inception return: 18.68%/i).first()).toBeVisible();
    await expect(page.getByText("17.25%", { exact: true }).first()).toBeVisible();
    await page.getByTestId("input-import-pms-excel").setInputFiles({
      name: "synthetic-statement.png", mimeType: "image/png", buffer: Buffer.from("fixture image"),
    });
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("pms-history-coverage")).toContainText(kind === "holdings" ? "Extraction needs review" : "All supplied pages reviewed");
    await expect(dialog.getByTestId("checkbox-capital-flow-0")).toBeChecked();
    await expect(dialog.getByTestId("checkbox-capital-flow-1")).toBeChecked();
    await expect(dialog.getByTestId("pms-capital-review")).toContainText(
      kind === "holdings" ? "Holdings snapshot ready to save" : kind.replace(/_/g, " "),
    );
    const field = dialog.getByTestId("input-stmt-import-invested");
    await expect(field).toHaveValue(initial == null ? "" : String(initial));
    await expect(field).toHaveAttribute("readonly");
    if (kind === "holdings") await expect(dialog.getByTestId("pms-capital-review")).toContainText(
      "Previously recorded capital and manually entered investment history will be preserved",
    );
    await dialog.getByTestId("button-save-stmt-import").click();
    await expect.poll(() => attempts).toBe(1);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("input-stmt-import-current")).toHaveValue("14637929.5");
    expect(savedBody).toContain("signed-review-fixture");
    expect(savedBody).not.toContain('name="invested"\r\n\r\n12516834');
    if (kind === "holdings") {
      await dialog.getByTestId("button-save-stmt-import").click();
      const review = page.getByRole("alertdialog");
      await expect(review).toContainText("valuation changed unusually");
      await review.getByRole("button", { name: "Go back and check" }).click();
      await expect.poll(() => attempts).toBe(2);
      await expect(dialog.getByTestId("button-save-stmt-import")).toBeEnabled();
      await expect(dialog).toBeVisible();
      expect(savedBody).not.toContain("continuityToken");
    }
    page.on("dialog", async warning => {
      await warning.dismiss();
      throw new Error("Statement acceptance must use the in-app review, not a browser popup.");
    });
    await dialog.getByTestId("button-save-stmt-import").click();
    const review = page.getByRole("alertdialog");
    await expect(review).toContainText("presume the fund manager uses the same calculation method");
    await expect(review).toContainText("valuation changed unusually");
    await review.getByRole("button", { name: "I have checked and accept the calculation", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(savedBody).toContain("continuity-fixture");
    expect(savedBody).toContain("I have checked and accept the calculation");
    expect(savedBody).toContain('"date":"2018-05-31"');
    expect(savedBody).toContain("250000.75");
  });
}