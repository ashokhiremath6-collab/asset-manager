import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { bankBalanceAsOf, bankRunningStatementCsv, buildBankRunningStatement } from "../shared/bank-running-statement";
import { compareBankHistory, type BankStatementHistory } from "../shared/bank-statement-history";

test("bank cash snapshots, cash bridge and one running download share dated evidence", async ({ page }) => {
  const account = { id: "bank-1", legacy: false, bankName: "Kotak Bank", accountNumber: "100200300",
    currency: "INR", entityId: "owner", entityName: "Example Owner", latestBalance: "175.00", balanceDate: "2026-09-20" };
  const old: BankStatementHistory = {
    version: 1, accountNumber: account.accountNumber, accountHolder: account.entityName, accountType: "Savings", currency: "INR",
    startDate: "2026-09-01", endDate: "2026-09-15", completeThrough: "2026-09-15",
    openingBalance: "100.00", closingBalance: "200.00",
    transactions: [{ sequence: 1, date: "2026-09-10", description: "CREDIT", reference: "ONE", debit: "0.00", credit: "100.00", balance: "200.00" }],
  };
  const delta = { ...old, startDate: "2026-09-16", endDate: "2026-09-20", completeThrough: "2026-09-20",
    openingBalance: "200.00", closingBalance: "175.00",
    transactions: [{ sequence: 1, date: "2026-09-18", description: "DEBIT", reference: "TWO", debit: "25.00", credit: "0.00", balance: "175.00" }],
  };
  const full = { ...old, endDate: delta.endDate, completeThrough: delta.completeThrough, closingBalance: delta.closingBalance,
    transactions: [...old.transactions, { ...delta.transactions[0], sequence: 2 }] };
  const sources = [old, delta, full].map((history, index) => ({
    id: `source-${index}`, accountId: account.id, fileName: `example-${index}.pdf`, history, hasFile: true,
  }));
  const running = buildBankRunningStatement(sources);
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url()), path = url.pathname;
    const from = url.searchParams.get("from") || "2026-09-15", to = url.searchParams.get("to") || "2026-09-20";
    const asOf = url.searchParams.get("asOf") || to;
    if (path === "/api/user") return route.fulfill({ json: { id: "user", username: "fixture" } });
    if (path === "/api/workspace/revision") return route.fulfill({ json: { scope: "fixture", revision: "0" } });
    if (path === "/api/entities") return route.fulfill({ json: [{ id: "owner", name: "Example Owner" }] });
    if (path === "/api/bank-cash") return route.fulfill({ json: [account] });
    if (path === "/api/bank-cash/bank-1") return route.fulfill({ json: { ...account, balanceHistory: [] } });
    if (path === "/api/bank-cash/snapshot") return route.fulfill({ json: { asOf, from, to, accounts: [
      { accountId: account.id, currency: "INR", asOf: bankBalanceAsOf(sources, asOf),
        bridge: compareBankHistory([old, delta, full], from, to), coverage: running.coverage, gaps: running.gaps,
        completeThrough: running.completeThrough, transactionCount: 2 },
      // A workspace account outside this visible entity view must not inflate its totals.
      { accountId: "not-visible", currency: "INR", asOf: { available: true, balance: "999999.00" },
        bridge: { available: true, opening: "999999.00", closing: "999999.00", credits: "0.00", debits: "0.00", change: "0.00" } },
    ] } });
    if (path === "/api/bank-cash/bank-1/history") return route.fulfill({ json: {
      sources, running, transactions: running.transactions, dates: { asOf, from, to },
      asOf: bankBalanceAsOf(sources, asOf), comparison: compareBankHistory([old, delta, full], from, to),
    } });
    if (path === "/api/bank-cash/bank-1/running-statement.csv") return route.fulfill({
      contentType: "text/csv; charset=utf-8", headers: { "Content-Disposition": 'attachment; filename="running-bank-statement.csv"' },
      body: bankRunningStatementCsv(account, running),
    });
    return route.fulfill({ json: [] });
  });
  await page.goto("/bank-cash");
  await page.getByTestId("bank-coverage").locator("summary").click();
  await expect(page.getByTestId("bank-coverage")).toContainText("2026-09-01 to 2026-09-20");
  const row = page.getByTestId("bank-cash-report-bank-1");
  await expect(row.getByRole("cell").nth(1)).toHaveText("₹175.00");
  await expect(page.getByTestId("bank-cash-total-INR")).not.toContainText("999");
  await expect(row).toContainText("-₹25.00");
  await page.getByLabel("Bank cash snapshot date").fill("2026-09-17");
  await expect(row.getByRole("cell").nth(1)).toHaveText("₹200.00");
  await page.getByLabel("Bank cash snapshot date").fill("2026-09-21");
  await expect(page.getByTestId("bank-coverage")).toContainText("No complete statement coverage for this date");
  await expect(row.getByRole("cell").nth(1)).toHaveText("Unavailable");
  await expect(page.getByTestId("bank-cash-total-INR")).toContainText("Unavailable — incomplete account coverage");
  await page.getByLabel("Bank cash snapshot date").fill("2026-09-17");
  await page.screenshot({ path: "/tmp/bank-cash-bridge-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Running statement", exact: true }).click();
  await expect(page.getByText("3 source statements · 2 transactions", { exact: false })).toBeVisible();
  await expect(page.getByText("example-0.pdf", { exact: true })).not.toBeVisible();
  await page.getByLabel("Account balance as of").fill("2026-09-17");
  await expect(page.getByTestId("bank-account-as-of")).toContainText("₹200.00");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download running statement (CSV)" }).click();
  const download = await downloadPromise;
  const csv = await readFile((await download.path())!, "utf8");
  expect(download.suggestedFilename()).toBe("running-bank-statement.csv");
  expect(csv.split('"CREDIT"')).toHaveLength(2);
  expect(csv.split('"DEBIT"')).toHaveLength(2);
  await page.getByLabel("Account balance as of").fill("2026-09-21");
  await expect(page.getByTestId("bank-account-as-of")).toContainText("Unavailable");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("bank-account-as-of").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/bank-running-mobile.png" });
  const dimensions = await page.getByRole("dialog").evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
});