import { expect, test } from "@playwright/test";

test("bank statement comparison, retained PDF links and atomic review flow", async ({ page }) => {
  const account = { id: "bank-1", legacy: false, bankName: "Kotak Bank", accountNumber: "100200300",
    currency: "INR", entityId: "owner", entityName: "Example Owner", latestBalance: "175.00", balanceDate: "2026-09-18" };
  const history = { version: 1, accountNumber: account.accountNumber, accountHolder: "Example Owner", accountType: "Savings",
    currency: "INR", startDate: "2026-08-01", endDate: "2026-09-18", completeThrough: "2026-09-18",
    openingBalance: "100.00", closingBalance: "175.00", transactions: [
      { sequence: 1, date: "2026-08-28", description: "CREDIT", reference: "TEST-1", debit: "0.00", credit: "100.00", balance: "200.00" },
      { sequence: 2, date: "2026-09-18", description: "DEBIT", reference: "TEST-2", debit: "25.00", credit: "0.00", balance: "175.00" },
    ] };
  const source = { id: "statement-1", accountId: account.id, fileName: "example.pdf", history, hasFile: true };
  let confirmed = false;
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "example" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Example Owner" }] });
    if (path === "/api/bank-cash") return route.fulfill({ json: [account] });
    if (path === "/api/bank-cash/bank-1") return route.fulfill({ json: { ...account, balanceHistory: [] } });
    if (path === "/api/bank-cash/history-register") return route.fulfill({ json: [source] });
    if (path === "/api/bank-cash/snapshot") return route.fulfill({ json: { from: "2026-08-28", to: "2026-09-18", asOf: "2026-09-18", accounts: [{
      accountId: account.id, currency: "INR", completeThrough: "2026-09-18", transactionCount: 2,
      asOf: { available: true, date: "2026-09-18", balance: "175.00" },
      bridge: { available: true, opening: "200.00", closing: "175.00", credits: "0.00", debits: "25.00", change: "-25.00" },
    }] } });
    if (path === "/api/bank-cash/bank-1/history") return route.fulfill({ json: { sources: [source], transactions: history.transactions,
      comparison: { available: true, opening: "200.00", closing: "175.00", debits: "25.00", credits: "0.00", change: "-25.00" } } });
    if (path === "/api/bank-cash/history/preview") return route.fulfill({ json: { statements: [{ hash: "fixture-hash", fileName: "example.pdf", history, candidateAccountId: account.id, duplicate: false }] } });
    if (path === "/api/bank-cash/history/confirm") {
      expect(route.request().postData()).toContain("fixture-hash");
      confirmed = true;
      return route.fulfill({ json: { saved: [{ accountId: account.id, statementId: source.id }] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/bank-cash");
  const overview = page.getByTestId("bank-history-overview");
  await expect(overview).toContainText("₹200.00");
  await expect(overview).toContainText("-₹25.00");
  await page.screenshot({ path: "/tmp/bank-history-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Running statement", exact: true }).click();
  await page.getByText("Source documents & audit (1 retained PDFs)", { exact: true }).click();
  await expect(page.getByRole("link", { name: "View original PDF" })).toHaveAttribute("href", "/api/bank-cash/bank-1/statements/statement-1");
  await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveAttribute("href", /download=1/);
  await expect(page.getByText("All retained transactions (2, overlaps counted once)")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByText("Add / update", { exact: true }).click();
  await page.getByRole("button", { name: "Import statements & transactions" }).click();
  await page.getByLabel("Bank statement PDFs").setInputFiles({ name: "example.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-test") });
  await page.getByRole("button", { name: "Review selected statements" }).click();
  await expect(page.getByText("Matched existing account:", { exact: false })).toBeVisible();
  expect(confirmed).toBe(false);
  await page.getByRole("button", { name: "Confirm and save all statements" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 PDF files processed" })).toBeVisible();
  expect(confirmed).toBe(true);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(overview).toBeVisible();
  await page.screenshot({ path: "/tmp/bank-history-mobile.png", fullPage: true });
});

test("one PDF reviews every account, keeps negative and zero balances and requires an owner", async ({ page }) => {
  const common = { version: 1, accountHolder: "Example Test Owner", accountType: null, currency: "INR",
    crn: "900001", startDate: "2026-05-31", endDate: "2026-08-18", completeThrough: "2026-08-18",
    openingBalance: "0.00", transactions: [] };
  let confirms = 0;
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "example" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Example Test Owner" }] });
    if (path === "/api/bank-cash/history/preview") return route.fulfill({ json: {
      statements: ["9000000001", "9000000002"].map((number, i) => ({
        hash: `section-${i}`, fileName: "multi.pdf", candidateAccountId: null, duplicate: false,
        history: { ...common, accountNumber: number, closingBalance: i ? "0.00" : "-25.00" },
      })),
    } });
    if (path === "/api/bank-cash/history/confirm") {
      confirms++;
      expect(route.request().postData()).toContain("section-0");
      expect(route.request().postData()).toContain("section-1");
      if (confirms === 1) return route.fulfill({ status: 400, json: { message: "Review conflict; nothing saved." } });
      return route.fulfill({ json: { fileCount: 1, saved: [{ accountId: "one" }, { accountId: "two" }] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/bank-cash");
  await page.getByText("Add / update", { exact: true }).click();
  await page.getByRole("button", { name: "Import statements & transactions" }).click();
  await page.getByLabel("Bank statement PDFs").setInputFiles({ name: "multi.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-test") });
  await page.getByRole("button", { name: "Review selected statements" }).click();
  await expect(page.getByText("1 PDFs · 2 account sections.", { exact: false })).toBeVisible();
  await expect(page.getByText("Closing balance: -₹25.00")).toBeVisible();
  await expect(page.getByText("Closing balance: ₹0.00")).toBeVisible();
  const save = page.getByRole("button", { name: "Confirm and save all statements" });
  await expect(save).toBeDisabled();
  const destinations = page.getByLabel("Destination for multi.pdf");
  await destinations.first().selectOption("entity:owner");
  await expect(destinations.nth(1)).toHaveValue("entity:owner");
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "Review conflict" })).toBeVisible();
  await expect(destinations.first()).toHaveValue("entity:owner");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "1 PDF files processed across 2 accounts (2 account sections)" })).toBeVisible();
});