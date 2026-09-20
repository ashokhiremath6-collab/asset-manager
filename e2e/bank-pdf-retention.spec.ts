import { expect, test } from "@playwright/test";

test("storage cleanup preserves history, reports errors, updates PDF counts and exposes replacement audit links", async ({ page }) => {
  const account = { id: "bank-1", legacy: false, bankName: "Kotak Bank", accountNumber: "100200300",
    currency: "INR", entityId: "owner", entityName: "Example Owner", latestBalance: "175.00", balanceDate: "2026-09-20" };
  const history = { version: 1, accountNumber: account.accountNumber, accountHolder: "Example Owner", accountType: "Savings",
    currency: "INR", startDate: "2026-09-01", endDate: "2026-09-15", completeThrough: "2026-09-15",
    openingBalance: "200.00", closingBalance: "175.00", transactions: [
      { sequence: 1, date: "2026-09-10", description: "DEBIT", reference: "TEST-1", debit: "25.00", credit: "0.00", balance: "175.00" },
    ] };
  let requests = 0, optimized = false;
  const sources = () => [
    { id: "new", accountId: account.id, fileName: "through-20.pdf", hasFile: true,
      history: { ...history, endDate: "2026-09-20", completeThrough: "2026-09-20" } },
    { id: "old", accountId: account.id, fileName: "through-15.pdf", hasFile: !optimized,
      replacementStatementId: optimized ? "new" : null, history: {
        ...history, ...(optimized ? { pdfRetention: { policyVersion: 1, replacementStatementId: "new",
          removedAt: "2026-09-21T00:00:00Z", removedBy: "user", reason: "verified-full-coverage" } } : {}),
      } },
  ];
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "example" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Example Owner" }] });
    if (path === "/api/bank-cash") return route.fulfill({ json: [account] });
    if (path === "/api/bank-cash/bank-1") return route.fulfill({ json: { ...account, balanceHistory: [] } });
    if (path === "/api/bank-cash/history-register") return route.fulfill({ json: sources() });
    if (path === "/api/bank-cash/snapshot") return route.fulfill({ json: { from: "2026-09-01", to: "2026-09-20", asOf: "2026-09-20", accounts: [{
      accountId: account.id, currency: "INR", completeThrough: "2026-09-20", transactionCount: 1,
      asOf: { available: true, date: "2026-09-20", balance: "175.00" },
      bridge: { available: true, opening: "200.00", closing: "175.00", credits: "0.00", debits: "25.00", change: "-25.00" },
    }] } });
    if (path === "/api/bank-cash/bank-1/history") return route.fulfill({ json: {
      sources: sources(), transactions: history.transactions,
      comparison: { available: true, opening: "200.00", closing: "175.00", debits: "25.00", credits: "0.00", change: "-25.00" },
    } });
    if (path === "/api/bank-cash/bank-1/optimize-pdfs") {
      expect(route.request().method()).toBe("POST");
      if (++requests === 1) return route.fulfill({ status: 400, json: { message: "No files were removed." } });
      optimized = true;
      return route.fulfill({ json: { removed: 1, retained: 1, bytesFreed: 1024 } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/bank-cash");
  await page.getByRole("button", { name: "Running statement", exact: true }).click();
  await page.getByText("Source documents & audit (2 retained PDFs)", { exact: true }).click();
  await expect(page.getByRole("link", { name: "View original PDF" })).toHaveCount(2);
  await page.getByText("PDF storage", { exact: true }).click();
  await expect(page.getByText("This permanently removes", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Optimize PDF storage", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "No files were removed" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View original PDF" })).toHaveCount(2);
  await page.getByRole("button", { name: "Optimize PDF storage", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 redundant PDF copies removed" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View original PDF" })).toHaveCount(1);
  await expect(page.getByText("All retained transactions (1, overlaps counted once)")).toBeVisible();
  await expect(page.getByText("through-15.pdf", { exact: true })).not.toBeVisible();
  await page.getByText("Earlier statement audit records (1)", { exact: true }).click();
  await expect(page.getByText("through-15.pdf", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "View retained replacement PDF" }))
    .toHaveAttribute("href", "/api/bank-cash/bank-1/statements/new");
  await page.setViewportSize({ width: 390, height: 844 });
  const dialogWidth = await page.getByRole("dialog").evaluate(element => ({
    client: element.clientWidth, scroll: element.scrollWidth,
  }));
  expect(dialogWidth.scroll).toBeLessThanOrEqual(dialogWidth.client + 1);
  await page.getByText("Earlier statement audit records (1)", { exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("link", { name: "View retained replacement PDF" })).toBeVisible();
  await page.screenshot({ path: "/tmp/bank-pdf-retention-mobile.png" });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Running statement", exact: true })).toBeVisible();
});