import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { and, eq } from "drizzle-orm";
import express from "express";
import type { Server } from "node:http";
import { db } from "./db";
import { users, tenants, tenantMembers, entities, equityLineHoldings, bankCashAccounts, bankCashBalances, bankCashStatementImports } from "@shared/schema";
import { withBankCashTenantDbContext, withTenantDbContext } from "./tenantContext";
import { storeBankHistoryBatch } from "./bank-history-store";
import { registerBankHistoryRoutes } from "./bank-history-routes";
import { ReportDiscrepancyReviewRequired } from "./report-discrepancy-review";
import { parseKotakHistoryPages } from "./kotak-bank-history-parser";
import { classicPdf } from "./test-fixtures/kotak-classic";
import { iciciPages, iciciPdf } from "./test-fixtures/icici-transaction-list";
import { compareBankHistory, mergeBankHistory, type BankStatementHistory } from "@shared/bank-statement-history";

const history: BankStatementHistory = {
  version: 1, accountNumber: "100200300", accountHolder: "TEST OWNER", accountType: "Savings", currency: "INR",
  startDate: "2026-08-01", endDate: "2026-09-18", completeThrough: "2026-09-18",
  openingBalance: "100.00", closingBalance: "175.00", transactions: [
    { sequence: 1, date: "2026-08-28", description: "TEST CREDIT", reference: "REF1", debit: "0.00", credit: "100.00", balance: "200.00" },
    { sequence: 2, date: "2026-09-18", description: "TEST DEBIT", reference: "REF2", debit: "25.00", credit: "0.00", balance: "175.00" },
  ],
};
const overlap: BankStatementHistory = { ...history, startDate: "2026-09-01", openingBalance: "200.00",
  transactions: [{ ...history.transactions[1], sequence: 1 }] };
const positions = () => {
  const values: Array<Array<[number, string]>> = [
    [[36, "Account Statement"]], [[36, "01 Aug 2026 - 18 Sep 2026"]],
    [[348, "Account No."], [395, "100200300"]], [[38, "TEST OWNER"]],
    [[348, "Account Type"], [402, "Savings"]], [[348, "Currency"], [383, "INDIAN RUPEE"]],
    [[44, "#"], [75, "Date"], [124, "Description"], [280, "Chq/Ref. No."], [355, "Withdrawal (Dr.)"], [429, "Deposit (Cr.)"], [498, "Balance"]],
    [[119, "Opening Balance"], [516, "100.00"]],
    [[39, "1"], [73, "28 Aug 2026"], [119, "TEST CREDIT"], [275, "REF1"], [460, "100.00"], [520, "200.00"]],
    [[39, "2"], [73, "18 Sep 2026"], [119, "TEST DEBIT"], [275, "REF2"], [400, "25.00"], [520, "175.00"]],
    [[38, "Statement Generated on 19 Sep 2026"]],
    [[38, "Savings Account (SA):"], [410, "100.00"], [520, "175.00"]],
    [[38, "Kotak Mahindra Bank Ltd"]],
  ];
  return [{ page: 1, lines: values.map((items, i) => ({ page: 1, y: 750 - i * 5,
    items: items.map(([x, text]) => ({ x, text })), line: items.map(([, text]) => text).join(" ") })) }];
};
test("positioned parser reconciles complete rows and both printed balances", () => {
  assert.deepEqual(parseKotakHistoryPages(positions()), history);
});
test("missing sequence fails closed; readable monetary discrepancies require review", () => {
  const missing = positions(); missing[0].lines.splice(8, 1);
  assert.throws(() => parseKotakHistoryPages(missing), /incomplete|out of order/);
  const bad = positions(); bad[0].lines[8].items.at(-1)!.text = "201.00";
  const reviewed = parseKotakHistoryPages(bad);
  assert.ok(reviewed.reportWarnings?.length);
  assert.equal(reviewed.transactions[0].balance, "201.00");
  assert.equal(compareBankHistory([reviewed], reviewed.startDate, reviewed.endDate).available, false);
});
test("overlap is counted once and comparison excludes the From date", () => {
  assert.equal(mergeBankHistory([history, overlap]).length, 2);
  assert.deepEqual(compareBankHistory([history, overlap], "2026-08-28", "2026-09-18"),
    { available: true, opening: "200.00", closing: "175.00", credits: "0.00", debits: "25.00", change: "-25.00", transactionCount: 1 });
});
test("conflicts and gaps are explicit, not silently priced or deduplicated", () => {
  assert.throws(() => mergeBankHistory([history, { ...overlap, transactions: [] }]), /disagree/);
  assert.equal(compareBankHistory([overlap], "2026-08-28", "2026-09-18").available, false);
  assert.equal(compareBankHistory([{ ...history, completeThrough: "2026-09-17" }], "2026-08-28", "2026-09-18").available, false);
  assert.throws(() => compareBankHistory([history], "2026-02-30", "2026-09-18"), /valid dates/);
});

let userId = "", tenantId = "", entityId = "", otherUser = "", otherTenant = "", accountId = "", statementId = "";
let server: Server, base = "";
const tag = `bank-history-test-${Date.now()}`;
before(async () => {
  const [u] = await db.insert(users).values({ username: tag, password: "test-only" }).returning();
  userId = u.id;
  const [t] = await db.insert(tenants).values({ name: tag, slug: tag }).returning(); tenantId = t.id;
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  await withTenantDbContext(userId, tenantId, async tx => {
    const [e] = await tx.insert(entities).values({ tenantId, userId, name: "TEST OWNER" }).returning(); entityId = e.id;
  });
  const [u2] = await db.insert(users).values({ username: `${tag}-other`, password: "test-only" }).returning(); otherUser = u2.id;
  const [t2] = await db.insert(tenants).values({ name: `${tag}-other`, slug: `${tag}-other` }).returning(); otherTenant = t2.id;
  await db.insert(tenantMembers).values({ tenantId: otherTenant, userId: otherUser, role: "owner", status: "active" });
  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: req.headers["x-test-user"] || userId } as any;
    req.isAuthenticated = (() => !req.headers["x-anonymous"]) as any;
    req.session = {} as any; next();
  });
  registerBankHistoryRoutes(app);
  server = await new Promise<Server>(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  if (tenantId) {
    await withBankCashTenantDbContext(userId, tenantId, tx => tx.delete(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenantId)));
    await withTenantDbContext(userId, tenantId, tx => tx.delete(equityLineHoldings).where(eq(equityLineHoldings.tenantId, tenantId)));
    await withTenantDbContext(userId, tenantId, tx => tx.delete(entities).where(eq(entities.tenantId, tenantId)));
  }
  for (const id of [tenantId, otherTenant].filter(Boolean)) {
    await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, id));
    await db.delete(tenants).where(eq(tenants.id, id));
  }
  for (const id of [userId, otherUser].filter(Boolean)) await db.delete(users).where(eq(users.id, id));
});
const upload = (hash: string, h = history) => ({ hash, history: h, fileData: Buffer.from("%PDF-synthetic-private-test"), fileName: "synthetic.pdf", entityId });
test("save retains bytes, overlapping history and dated balances atomically", async () => {
  const result = await withBankCashTenantDbContext(userId, tenantId, tx => storeBankHistoryBatch(tx, tenantId, userId, [upload("one"), upload("two", overlap)]));
  accountId = result[0].accountId; statementId = result[0].statementId;
  assert.equal(result[1].accountId, accountId);
  const detail = await (await fetch(`${base}/api/bank-cash/${accountId}/history`)).json();
  assert.equal(detail.transactions.length, 2); assert.equal(detail.sources.length, 2);
  const response = await fetch(`${base}/api/bank-cash/${accountId}/statements/${statementId}`);
  assert.equal(await response.text(), "%PDF-synthetic-private-test");
  assert.match(response.headers.get("cache-control")!, /no-store/);
});
test("reviewed statement converts and links its selected legacy cash row", async () => {
  const [legacy] = await withTenantDbContext(userId, tenantId, tx => tx.insert(equityLineHoldings).values({
    tenantId,
    userId,
    bucket: "CASH",
    name: "Kotak Bank Ltd.-Savings",
    entityName: "TEST OWNER",
    currentValue: 150,
    source: "legacy",
  }).returning());
  const linkedHistory = { ...history, accountNumber: "987654321" };
  const first = await withBankCashTenantDbContext(userId, tenantId, tx => storeBankHistoryBatch(tx, tenantId, userId, [{
    ...upload("legacy-link", linkedHistory),
    legacyHoldingId: legacy.id,
  }]));
  const linked = await withBankCashTenantDbContext(userId, tenantId, tx => tx.select().from(bankCashAccounts)
    .where(and(eq(bankCashAccounts.id, first[0].accountId), eq(bankCashAccounts.tenantId, tenantId))));
  assert.equal(linked[0].legacyHoldingId, legacy.id);
  assert.equal(linked[0].source, "statement_import");

  const repeated = await withBankCashTenantDbContext(userId, tenantId, tx => storeBankHistoryBatch(tx, tenantId, userId, [{
    ...upload("legacy-link", linkedHistory),
    legacyHoldingId: legacy.id,
  }]));
  assert.equal(repeated[0].duplicate, true);
  assert.equal(repeated[0].accountId, first[0].accountId);
});
test("repeat import is idempotent and legacy balance-only uploads can gain their original file", async () => {
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    const result = await storeBankHistoryBatch(tx, tenantId, userId, [{ ...upload("one"), accountId }]);
    assert.equal(result[0].duplicate, true);
    const [balance] = await tx.insert(bankCashBalances).values({ tenantId, accountId, balanceDate: history.endDate, latestBalance: history.closingBalance, source: "statement_import", statementHash: "legacy" }).returning();
    await tx.insert(bankCashStatementImports).values({ tenantId, accountId, balanceId: balance.id, statementHash: "legacy" });
    const repaired = await storeBankHistoryBatch(tx, tenantId, userId, [{ ...upload("legacy"), accountId }]);
    assert.equal(repaired[0].duplicate, false);
  });
});
test("an exact reviewed account-number and currency match is not rejected by its saved bank label", async () => {
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    await tx.update(bankCashAccounts).set({ bankName: "ICICI Bank Ltd-Savings" })
      .where(and(eq(bankCashAccounts.id, accountId), eq(bankCashAccounts.tenantId, tenantId)));
    const result = await storeBankHistoryBatch(tx, tenantId, userId, [{ ...upload("saved-bank-label"), accountId }]);
    assert.equal(result[0].accountId, accountId);
  });
});
test("bad second file rolls back the first file; account mismatches are rejected", async () => {
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId, tx => storeBankHistoryBatch(tx, tenantId, userId, [
    { ...upload("rollback-first"), accountId }, { ...upload("rollback-second", { ...history, accountNumber: "WRONG" }), accountId },
  ])), /does not match/);
  const rows = await withBankCashTenantDbContext(userId, tenantId, tx => tx.select().from(bankCashStatementImports)
    .where(and(eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.statementHash, "rollback-first"))));
  assert.equal(rows.length, 0);
});
test("other workspaces and anonymous requests cannot read account history or PDF bytes", async () => {
  for (const url of [`/api/bank-cash/${accountId}/history`, `/api/bank-cash/${accountId}/statements/${statementId}`]) {
    assert.equal((await fetch(base + url, { headers: { "x-test-user": otherUser } })).status, 404);
    assert.equal((await fetch(base + url, { headers: { "x-anonymous": "1" } })).status, 401);
  }
  const hidden = await withBankCashTenantDbContext(otherUser, otherTenant, tx => tx.select().from(bankCashStatementImports).where(eq(bankCashStatementImports.id, statementId)));
  assert.equal(hidden.length, 0);
});
test("multi-account PDF preview and confirmation require every section, retain bytes and are idempotent", async () => {
  const bytes = classicPdf();
  const form = (selections?: unknown[]) => {
    const data = new FormData();
    data.append("files", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), "multi-account.pdf");
    if (selections) data.append("selections", JSON.stringify(selections));
    return data;
  };
  const previewResponse = await fetch(`${base}/api/bank-cash/history/preview`, { method: "POST", body: form() });
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.statements.length, 2);
  assert.notEqual(preview.statements[0].hash, preview.statements[1].hash);
  const choices = preview.statements.map((s: any) => ({ hash: s.hash, entityId }));
  const incomplete = await fetch(`${base}/api/bank-cash/history/confirm`, { method: "POST", body: form(choices.slice(0, 1)) });
  assert.equal(incomplete.status, 400);
  const confirmed = await fetch(`${base}/api/bank-cash/history/confirm`, { method: "POST", body: form(choices) });
  assert.equal(confirmed.status, 200);
  const result = await confirmed.json();
  assert.equal(result.fileCount, 1);
  assert.equal(new Set(result.saved.map((s: any) => s.accountId)).size, 2);
  for (const row of result.saved) {
    const response = await fetch(`${base}/api/bank-cash/${row.accountId}/statements/${row.statementId}`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  const repeatChoices = choices.map((c: any, i: number) => ({ hash: c.hash, accountId: result.saved[i].accountId }));
  const repeated = await fetch(`${base}/api/bank-cash/history/confirm`, { method: "POST", body: form(repeatChoices) });
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json()).saved.every((s: any) => s.duplicate), true);
});
test("three-page ICICI upload reviews, reconciles and saves once; altered rows or files save nothing", async () => {
  const bytes = iciciPdf();
  const form = (file: Buffer, selections?: unknown[]) => {
    const data = new FormData();
    data.append("files", new Blob([new Uint8Array(file)], { type: "application/pdf" }), "example-icici.pdf");
    if (selections) data.append("selections", JSON.stringify(selections));
    return data;
  };
  const previewResponse = await fetch(`${base}/api/bank-cash/history/preview`,
    { method: "POST", body: form(bytes) });
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.statements.length, 1);
  const { hash, history: parsed } = preview.statements[0];
  assert.equal(parsed.coverageBasis, "LISTED_TRANSACTIONS");
  assert.equal(parsed.accountNumber, "123456789012");
  assert.equal(parsed.startDate, "2025-04-03");
  assert.equal(parsed.endDate, "2026-03-31");
  assert.equal(parsed.openingBalance, "100.00");
  assert.equal(parsed.closingBalance, "140.00");
  assert.deepEqual(parsed.transactions.map((row: any) => [row.sequence, row.reference, row.balance]),
    [[1, "S12345678", "150.00"], [2, "S87654321", "120.00"], [3, "S11223344", "140.00"]]);
  const choices = [{ hash, entityId }];
  const originalCount = await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashStatementImports).where(eq(bankCashStatementImports.statementHash, hash)));
  assert.equal(originalCount.length, 0, "preview must not save a document");

  const damaged = iciciPages();
  damaged[1].lines[0].items.find(item => item.x === 836)!.text = "121.00";
  const damagedBytes = iciciPdf(damaged);
  const rejected = await fetch(`${base}/api/bank-cash/history/preview`,
    { method: "POST", body: form(damagedBytes) });
  assert.equal(rejected.status, 200);
  const discrepancyPreview = await rejected.json();
  assert.ok(discrepancyPreview.statements[0].history.reportWarnings.some((issue: string) => issue.includes("difference")));
  const challenged = await fetch(`${base}/api/bank-cash/history/confirm`,
    { method: "POST", body: form(damagedBytes, [{ hash: discrepancyPreview.statements[0].hash, entityId }]) });
  assert.equal(challenged.status, 409);
  assert.equal((await challenged.json()).code, "REPORT_DISCREPANCY_REVIEW_REQUIRED");
  const swapped = await fetch(`${base}/api/bank-cash/history/confirm`,
    { method: "POST", body: form(damagedBytes, choices) });
  assert.equal(swapped.status, 400);
  assert.equal((await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashStatementImports).where(eq(bankCashStatementImports.statementHash, hash)))).length, 0);

  const confirmed = await fetch(`${base}/api/bank-cash/history/confirm`,
    { method: "POST", body: form(bytes, choices) });
  assert.equal(confirmed.status, 200, JSON.stringify(await confirmed.clone().json()));
  const { saved } = await confirmed.json();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].duplicate, false);
  const stored = await fetch(`${base}/api/bank-cash/${saved[0].accountId}/history`);
  assert.equal(stored.status, 200);
  assert.equal((await stored.json()).transactions.length, 3);
  const retained = await fetch(`${base}/api/bank-cash/${saved[0].accountId}/statements/${saved[0].statementId}`);
  assert.deepEqual(Buffer.from(await retained.arrayBuffer()), bytes);
  const repeat = await fetch(`${base}/api/bank-cash/history/confirm`,
    { method: "POST", body: form(bytes, [{ hash, accountId: saved[0].accountId }]) });
  assert.equal(repeat.status, 200);
  assert.equal((await repeat.json()).saved[0].duplicate, true);
});
test("reviewed bank differences save the original figures and audit without balancing entries", async () => {
  const reviewedHistory = { ...history, accountNumber: "700888999",
    reportWarnings: ["Calculated closing INR 175.00; printed closing INR 180.00; difference INR 5.00."],
    closingBalance: "180.00" };
  const upload = () => ({ hash: `${tag}-reviewed`, fileName: "reviewed.pdf",
    fileData: Buffer.from("%PDF-reviewed"), entityId, history: structuredClone(reviewedHistory) });
  let token = "";
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId, tx =>
    storeBankHistoryBatch(tx, tenantId, userId, [upload()])), error => {
    assert.ok(error instanceof ReportDiscrepancyReviewRequired); token = error.token; return true;
  });
  const noWrites = await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashAccounts).where(eq(bankCashAccounts.accountNumber, reviewedHistory.accountNumber)));
  assert.equal(noWrites.length, 0);
  const altered = upload(); altered.history.closingBalance = "181.00";
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId, tx =>
    storeBankHistoryBatch(tx, tenantId, userId, [altered], { token, acknowledged: true })), ReportDiscrepancyReviewRequired);
  const saved = await withBankCashTenantDbContext(userId, tenantId, tx =>
    storeBankHistoryBatch(tx, tenantId, userId, [upload()], { token, acknowledged: true }));
  const [stored] = await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashStatementImports).where(eq(bankCashStatementImports.id, saved[0].statementId)));
  assert.equal(stored.history!.discrepancyReview!.actorId, userId);
  assert.equal(stored.history!.closingBalance, "180.00");
  assert.deepEqual(stored.history!.transactions, reviewedHistory.transactions);
  assert.deepEqual(stored.fileData, Buffer.from("%PDF-reviewed"));
});
test("older history preserves the newer balance and known account type", async () => {
  const older = { ...history, startDate: "2026-07-01", endDate: "2026-07-31", completeThrough: "2026-07-31",
    openingBalance: "100.00", closingBalance: "100.00", transactions: [], accountType: null };
  await withBankCashTenantDbContext(userId, tenantId, async tx => {
    await storeBankHistoryBatch(tx, tenantId, userId, [{ ...upload("older-classic", older), accountId }]);
    const [account] = await tx.select().from(bankCashAccounts).where(eq(bankCashAccounts.id, accountId));
    assert.equal(account.accountType, "Savings");
    const balances = await tx.select().from(bankCashBalances).where(eq(bankCashBalances.accountId, accountId));
    const latest = balances.sort((a, b) => b.balanceDate.localeCompare(a.balanceDate))[0];
    assert.equal(latest.balanceDate, "2026-09-18");
    assert.equal(latest.latestBalance, "175.00");
  });
});

test("verified replacements remove only PDF bytes, preserve balances and history, and keep repeat imports idempotent", async () => {
  const old = { ...history, accountNumber: "100200999", startDate: "2026-09-01",
    endDate: "2026-09-15", completeThrough: "2026-09-15", closingBalance: "200.00",
    transactions: [{ ...history.transactions[0], date: "2026-09-10" }] };
  const newer = { ...old, endDate: "2026-09-20", completeThrough: "2026-09-20", closingBalance: "175.00",
    transactions: [...old.transactions, { ...history.transactions[1], date: "2026-09-20" }] };
  const [first] = await withBankCashTenantDbContext(userId, tenantId, tx =>
    storeBankHistoryBatch(tx, tenantId, userId, [upload("retain-old", old)]));
  const [second] = await withBankCashTenantDbContext(userId, tenantId, tx =>
    storeBankHistoryBatch(tx, tenantId, userId, [{ ...upload("retain-new", newer), accountId: first.accountId }]));
  const stored = await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashStatementImports).where(eq(bankCashStatementImports.accountId, first.accountId)));
  const retired = stored.find(s => s.id === first.statementId)!;
  assert.equal(retired.fileData, null);
  assert.equal(retired.statementHash, "retain-old");
  assert.deepEqual(retired.history!.transactions, old.transactions);
  assert.equal(retired.history!.pdfRetention!.replacementStatementId, second.statementId);
  assert.equal(retired.history!.pdfRetention!.removedBy, userId);
  assert.ok(stored.find(s => s.id === second.statementId)!.fileData);
  const balancesBefore = await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashBalances).where(eq(bankCashBalances.accountId, first.accountId)));
  assert.equal(balancesBefore.length, 2);
  assert.equal(balancesBefore.find(b => b.balanceDate === old.endDate)!.latestBalance, "200.00");
  const repeat = await withBankCashTenantDbContext(userId, tenantId, tx =>
    storeBankHistoryBatch(tx, tenantId, userId, [{ ...upload("retain-old", old), accountId: first.accountId }]));
  assert.equal(repeat[0].duplicate, true);
  const latest = { ...newer, endDate: "2026-09-25", completeThrough: "2026-09-25" };
  const [third] = await withBankCashTenantDbContext(userId, tenantId, tx =>
    storeBankHistoryBatch(tx, tenantId, userId, [{ ...upload("retain-latest", latest), accountId: first.accountId }]));
  const detail = await (await fetch(`${base}/api/bank-cash/${first.accountId}/history`)).json();
  assert.equal(detail.sources.length, 3);
  assert.equal(detail.sources.filter((s: any) => s.hasFile).length, 1);
  assert.equal(detail.transactions.length, 2);
  assert.equal(detail.sources.find((s: any) => s.id === first.statementId).replacementStatementId, third.statementId);
  assert.deepEqual(detail.sources.find((s: any) => s.id === first.statementId).history.pdfRetention, retired.history!.pdfRetention);
  assert.equal((await fetch(`${base}/api/bank-cash/${first.accountId}/statements/${first.statementId}`)).status, 410);
  assert.equal((await fetch(`${base}/api/bank-cash/${first.accountId}/statements/${third.statementId}`)).status, 200);

  // Simulate pre-policy stored documents, then exercise explicit existing-file cleanup.
  await withBankCashTenantDbContext(userId, tenantId, tx => tx.update(bankCashStatementImports)
    .set({ fileData: upload("old").fileData, history: old }).where(eq(bankCashStatementImports.id, first.statementId)));
  const url = `${base}/api/bank-cash/${first.accountId}/optimize-pdfs`;
  assert.equal((await fetch(url, { method: "POST", headers: { "x-anonymous": "1" } })).status, 401);
  assert.equal((await fetch(url, { method: "POST", headers: { "x-test-user": otherUser } })).status, 404);
  await db.update(tenantMembers).set({ role: "viewer" }).where(and(eq(tenantMembers.tenantId, tenantId), eq(tenantMembers.userId, userId)));
  try { assert.equal((await fetch(url, { method: "POST" })).status, 403); }
  finally {
    await db.update(tenantMembers).set({ role: "owner" }).where(and(eq(tenantMembers.tenantId, tenantId), eq(tenantMembers.userId, userId)));
  }
  const response = await fetch(url, { method: "POST" });
  assert.equal(response.status, 200);
  const optimized = await response.json();
  assert.equal(optimized.removed, 1);
  assert.equal(optimized.bytesFreed, upload("old").fileData.length);
  assert.equal((await (await fetch(url, { method: "POST" })).json()).removed, 0);
  const balancesAfter = await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashBalances).where(eq(bankCashBalances.accountId, first.accountId)));
  assert.equal(balancesAfter.length, 3);
});

test("cleanup rolls back with its transaction, including the audit receipt", async () => {
  const h = { ...history, accountNumber: "100200888" };
  const [first] = await withBankCashTenantDbContext(userId, tenantId, tx =>
    storeBankHistoryBatch(tx, tenantId, userId, [upload("rollback-pdf-old", h)]));
  await assert.rejects(withBankCashTenantDbContext(userId, tenantId, async tx => {
    await storeBankHistoryBatch(tx, tenantId, userId, [{ ...upload("rollback-pdf-new", {
      ...h, endDate: "2026-09-20", completeThrough: "2026-09-20",
    }), accountId: first.accountId }]);
    const [retired] = await tx.select().from(bankCashStatementImports).where(eq(bankCashStatementImports.id, first.statementId));
    assert.equal(retired.fileData, null);
    throw new Error("synthetic failure");
  }), /synthetic failure/);
  const [retained] = await withBankCashTenantDbContext(userId, tenantId, tx =>
    tx.select().from(bankCashStatementImports).where(eq(bankCashStatementImports.id, first.statementId)));
  assert.ok(retained.fileData);
  assert.equal(retained.history!.pdfRetention, undefined);
});

test("bank-only snapshots and running CSVs preserve historical balances after PDF consolidation", async () => {
  const response = await fetch(`${base}/api/bank-cash/snapshot?asOf=2026-09-17&from=2026-09-15&to=2026-09-20`);
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.equal(report.scope, "canonical bank accounts only");
  const retained = report.accounts.find((row: any) => row.completeThrough === "2026-09-25");
  assert.equal(retained.asOf.balance, "200.00");
  assert.equal(retained.bridge.opening, "200.00");
  assert.equal(retained.bridge.closing, "175.00");
  assert.equal(retained.bridge.debits, "25.00");
  const detail = await (await fetch(`${base}/api/bank-cash/${retained.accountId}/history?asOf=2026-09-17`)).json();
  assert.equal(detail.asOf.balance, "200.00");
  assert.equal(detail.running.transactions.length, 2);
  assert.equal(detail.sources.filter((s: any) => s.hasFile).length, 1);
  const csvResponse = await fetch(`${base}/api/bank-cash/${retained.accountId}/running-statement.csv`);
  assert.equal(csvResponse.status, 200);
  assert.match(csvResponse.headers.get("content-type")!, /text\/csv/);
  const csv = await csvResponse.text();
  assert.match(csv, /App-consolidated running bank statement/);
  assert.equal(csv.split("TEST CREDIT").length - 1, 1);
  assert.equal(csv.split("TEST DEBIT").length - 1, 1);
  assert.equal((await fetch(`${base}/api/bank-cash/snapshot?asOf=invalid`)).status, 400);
  assert.equal((await fetch(`${base}/api/bank-cash/snapshot`, { headers: { "x-anonymous": "1" } })).status, 401);
  const other = await (await fetch(`${base}/api/bank-cash/snapshot`, { headers: { "x-test-user": otherUser } })).json();
  assert.deepEqual(other.accounts, []);
  assert.equal((await fetch(`${base}/api/bank-cash/${retained.accountId}/running-statement.csv`, { headers: { "x-test-user": otherUser } })).status, 404);
});