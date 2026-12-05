import { expect, test } from "@playwright/test";

for (const extraction of ["masked", "blank", "saved Kotak alias", "supported bank heading", "saved correction"] as const) {
  test(`verified ${extraction} statement review updates the existing bank balance`, async ({ page }) => {
    test.setTimeout(60_000);
    const account = {
      id: "bank-1", legacy: false,
      bankName: extraction === "saved Kotak alias" ? "Kotak Bank Ltd.-Savings"
        : extraction === "supported bank heading" ? "Kotak Mahindra Banking Division" : "Kotak Mahindra Bank Ltd.",
      accountNumber: "120023456789", accountNumberMasked: "••••6789", crn: "100200330",
      entityId: "owner", entityName: "Test Owner", accountType: "Current",
      currency: "INR", latestBalance: "12500.00", balanceDate: "2026-09-30",
    };
    const otherBank = { ...account, id: "bank-2", bankName: "ICICI Bank Ltd-Savings" };
    const hasAmbiguousNumber = extraction === "saved Kotak alias";
    const hasFullNumber = hasAmbiguousNumber || extraction === "supported bank heading" || extraction === "saved correction";
    const recordedBalance = { balanceId: "original-balance", balanceDate: "2026-05-12", latestBalance: "900000.00" };
    const writes: unknown[] = [];
    await page.route("**/api/**", route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/user") return route.fulfill({ json: { id: "tester", username: "fixture" } });
      if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
      if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Test Owner" }] });
      if (path === "/api/bank-cash") return route.fulfill({ json: hasAmbiguousNumber ? [account, otherBank] : [account] });
      if (path === "/api/bank-cash/statement/parse") return route.fulfill({ json: {
        sessionId: "session", warnings: ["No full account number or CRN was read."],
        candidateAccountId: null,
        ...(extraction === "saved correction" ? { duplicate: true, recordedBalance } : {}),
        extracted: extraction === "blank" ? {} : hasFullNumber ? {
          bankName: "Kotak Mahindra Bank Ltd.", accountNumber: account.accountNumber, currency: "INR",
          statementStartDate: "2026-10-01", statementEndDate: "2026-10-31",
          latestBalance: "9001.23", balanceDate: "2026-10-31",
        } : {
          bankName: "Kotak Bank", accountNumber: "XXX67891", currency: "INR",
          statementStartDate: "2026-11-01", statementEndDate: "2026-10-31",
        },
      } });
      if (path === "/api/bank-cash/statement/confirm") {
        const body = request.postDataJSON();
        writes.push(body);
        account.latestBalance = body.latestBalance;
        account.balanceDate = body.balanceDate;
        return route.fulfill({ json: account });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto("/bank-cash");
    const row = page.getByTestId("bank-account-bank-1");
    const dialog = page.getByRole("dialog");
    const openStatement = async (accountRow: typeof row) => {
      await accountRow.getByTitle("Review latest statement").click();
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "test-statement.pdf", mimeType: "application/pdf", buffer: Buffer.from("synthetic fixture"),
      });
      await dialog.getByRole("button", { name: "Read statement" }).click();
    };
    const save = dialog.getByRole("button", { name: extraction === "saved correction" ? "Confirm reviewed correction" : "Confirm reviewed balance" });
    const verified = dialog.getByRole("checkbox", { name: /I verified the selected account/ });
    if (hasAmbiguousNumber) {
      await openStatement(page.getByTestId("bank-account-bank-2"));
      await dialog.getByRole("button", { name: /^Selected: ICICI Bank/ }).click();
      await expect(dialog.getByRole("alert")).toContainText("The statement bank differs");
      await verified.check();
      await expect(save).toBeDisabled();
      expect(writes).toHaveLength(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
    await openStatement(row);
    await expect(save).toBeDisabled();
    await dialog.getByRole("button", { name: /^Selected: Kotak/ }).click();
    await expect(dialog.getByLabel("Bank name *")).toHaveValue(extraction === "supported bank heading"
      ? "Kotak Mahindra Bank Ltd." : account.bankName);
    if (extraction === "supported bank heading")
      await expect(dialog.getByRole("status")).toContainText("full account number, selected owner and currency match");
    await expect(dialog.getByLabel("Latest balance *")).toHaveValue(hasFullNumber ? "9001.23" : "");
    await expect(dialog.getByLabel("Balance date *")).toHaveValue(hasFullNumber ? "2026-10-31" : "");
    if (extraction === "masked") {
      await expect(dialog.getByRole("alert")).toHaveText("Statement start cannot be after statement end.");
      await dialog.getByLabel("Statement start").fill("2026-10-01");
      await expect(dialog.getByRole("alert")).toContainText("reviewed account number does not match");
      await verified.check();
      await expect(save).toBeDisabled();
      await dialog.getByLabel("Account number").fill("XXXX6789");
      await expect(verified).not.toBeChecked();
    }
    await dialog.getByLabel("Latest balance *").fill("9001.23");
    await dialog.getByLabel("Balance date *").fill("2026-10-31");
    await expect(save).toBeDisabled();
    await verified.check();
    if (extraction === "saved correction") {
      await expect(dialog).toContainText("Review correction to an already-recorded statement");
      await expect(dialog).toContainText(/9,00,000|900,000/);
      await expect(save).toBeDisabled();
      const approveCorrection = dialog.getByRole("checkbox", { name: /I checked both figures/ });
      await approveCorrection.check();
      await dialog.getByLabel("Latest balance *").fill("9002.23");
      await expect(approveCorrection).not.toBeChecked();
      await expect(save).toBeDisabled();
      await dialog.getByLabel("Latest balance *").fill("9001.23");
      await verified.check();
      await approveCorrection.check();
    }
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("₹9,001.23");
    expect(writes).toEqual([{
      sessionId: "session", accountId: "bank-1", entityId: "owner",
      bankName: account.bankName, accountType: "Current", accountNumber: account.accountNumber,
      crn: account.crn, currency: "INR", balanceDate: "2026-10-31", latestBalance: "9001.23",
      ...(extraction === "saved correction" ? { correctionReview: recordedBalance } : {}),
    }]);
    await page.reload();
    await expect(row).toContainText("₹9,001.23");
  });
}
