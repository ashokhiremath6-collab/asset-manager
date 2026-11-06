import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { registerRoutes } from "./routes";
import { dbsStatementDocuments, entities, equityHoldings, portfolios, snapshots, tenantMembers, tenants, tradeTransactions, users } from "@shared/schema";
import { dbsAlternativesPages, dbsCashEquivalentsPages, dbsPages, dbsPdf, dbsSettlementPages } from "./test-fixtures/dbs-investment";
import { clearDatedFxCacheForTests, getDatedFxRate } from "./dated-fx";

const tag = `dbs-gate-${crypto.randomUUID()}`;
let userId = "", tenantId = "", entityId = "", base = "";
let server: Server | undefined;

before(async () => {
  [userId] = (await db.insert(users).values({ username: tag, password: "test-only" })
    .returning({ id: users.id })).map(row => row.id);
  [tenantId] = (await db.insert(tenants).values({ name: tag, slug: tag })
    .returning({ id: tenants.id })).map(row => row.id);
  await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
  [entityId] = (await db.insert(entities).values({ tenantId, userId, name: "TEST OWNER" })
    .returning({ id: entities.id })).map(row => row.id);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: userId, username: tag, password: "test-only" };
    req.isAuthenticated = () => true;
    (req as any).session = {};
    next();
  });
  server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) =>
    server!.close(error => error ? reject(error) : resolve()));
  if (tenantId) {
    await db.delete(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
    await db.delete(dbsStatementDocuments).where(eq(dbsStatementDocuments.tenantId, tenantId));
    const portfolioIds = (await db.select({ id: portfolios.id }).from(portfolios)
      .where(eq(portfolios.tenantId, tenantId))).map(row => row.id);
    if (portfolioIds.length) {
      const snapshotIds = (await db.select({ id: snapshots.id }).from(snapshots)
        .where(inArray(snapshots.portfolioId, portfolioIds))).map(row => row.id);
      if (snapshotIds.length) {
        await db.delete(equityHoldings).where(inArray(equityHoldings.snapshotId, snapshotIds));
        await db.delete(snapshots).where(inArray(snapshots.id, snapshotIds));
      }
      await db.delete(portfolios).where(inArray(portfolios.id, portfolioIds));
    }
  }
  if (entityId) await db.delete(entities).where(eq(entities.id, entityId));
  if (tenantId) await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
  if (tenantId) await db.delete(tenants).where(eq(tenants.id, tenantId));
  if (userId) await db.delete(users).where(eq(users.id, userId));
});

test("cash-equivalents statement reaches the real upload preview without saving holdings", async () => {
  const existing = await db.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantId));
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(dbsPdf(dbsCashEquivalentsPages(), 6))],
    { type: "application/pdf" }), "synthetic-cash-equivalents.pdf");
  const response = await fetch(`${base}/api/snapshots/upload-wealth-register`, { method: "POST", body: form });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const preview = await response.json();
  assert.equal(preview.sourceKind, "dbs-investment-statement");
  assert.equal(preview.reportingTotal, 8005);
  assert.equal(preview.groups.length, 2);
  assert.equal(preview.transactionEvents.length, 4);
  assert.ok(preview.parseSessionId);
  assert.deepEqual(await db.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.tenantId, tenantId)), existing);
});

test("September Alternatives and pending purchase survive authoritative upload and recheck", async () => {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(dbsPdf(dbsAlternativesPages(), 6))],
    { type: "application/pdf" }), "synthetic-alternatives.pdf");
  const response = await fetch(`${base}/api/snapshots/upload-wealth-register`, { method: "POST", body: form });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const preview = await response.json();
  assert.equal(preview.reportingTotal, 8228);
  assert.equal(preview.groups.length, 4);
  const selectedGroups = preview.groups.map((g: any) => g.groupKey);
  const review = await fetch(`${base}/api/snapshots/recheck-wealth-register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parseSessionId: preview.parseSessionId, selectedGroups,
      selectedTransactionRowIds: preview.transactionEvents.map((t: any) => t.canonicalRowId),
      entitySelections: Object.fromEntries(selectedGroups.map((key: string) => [key, entityId])) }),
  });
  assert.equal(review.status, 200, JSON.stringify(await review.clone().json()));
  assert.ok((await review.json()).reconciliationReceipt);
  assert.deepEqual(preview.transactionEvents.filter((t: any) => t.action === "BUY" && t.settlementStatus === "PENDING")
    .map((t: any) => t.signedCashAmount), [null, null]);
});

const settlementRouteTest = async () => {
  const originalFetch = globalThis.fetch;
  clearDatedFxCacheForTests();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("finance.yahoo.com/v8/finance/chart/SGDINR")) {
      return Promise.resolve(new Response(JSON.stringify({ chart: { result: [{
        meta: { symbol: "SGDINR=X", currency: "INR", exchangeTimezoneName: "Asia/Kolkata" },
        timestamp: [Date.parse("2026-08-31T10:00:00Z") / 1000],
        indicators: { quote: [{ close: [60] }] },
      }] } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    for (const kind of ["pending", "unpriced", "unclear", "exchange"] as const) {
      const pages = dbsSettlementPages(kind === "exchange" ? "unclear" : kind);
      if (kind === "exchange") {
        const lines = pages[0].lines;
        const detail = lines.find(row => row.items.some(item => item.text === "652008888"))!;
        detail.items = detail.items.filter(item => item.text !== "75.00");
        detail.items.find(item => item.text === "Note Event")!.text = "Securities exchange";
        detail.items.find(item => item.text === "652008888")!.text = "652009990";
        detail.line = detail.items.map(item => item.text).join(" ");
        for (const y of [730, 710]) {
          const row = structuredClone(lines.find(row => row.y === y)!);
          row.y -= 50;
          for (const item of row.items) {
            if (item.text === "US0000000001") item.text = "OLD SW(C)";
            if (item.text === "Synthetic Security") item.text = "Synthetic Old Fund";
          }
          row.line = row.items.map(item => item.text).join(" ");
          lines.push(row);
        }
        lines.sort((a, b) => b.y - a.y);
      }
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(dbsPdf(pages))], { type: "application/pdf" }), `${kind}-synthetic.pdf`);
      const response = await fetch(`${base}/api/snapshots/upload-wealth-register`, { method: "POST", body: form });
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      const preview = await response.json();
      assert.equal(preview.transactionEvents.length, kind === "exchange" ? 2 : 1);
      const event = preview.transactionEvents[0];
      assert.equal(event.settlementStatus, kind === "pending" ? "PENDING" : kind === "unclear" || kind === "exchange" ? "NEEDS_ACTION" : "UNPRICED");
      assert.equal(event.signedCashAmount, null);
      const selectedGroups = preview.groups.map((group: any) => group.groupKey);
      const entitySelections = Object.fromEntries(selectedGroups.map(key => [key, entityId]));
      const selection = {
        parseSessionId: preview.parseSessionId,
        selectedGroups,
        selectedTransactionRowIds: preview.transactionEvents.map((row: any) => row.canonicalRowId),
        entitySelections,
      };
      const post = (route: string, body: object) => fetch(`${base}/api/snapshots/${route}-wealth-register`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const unclearClarification = kind === "unclear"
        ? { [event.canonicalRowId]: { movement: "DELIVERY_IN", note: "The knock-in delivered shares instead of a cash purchase." } }
        : kind === "exchange" ? Object.fromEntries(preview.transactionEvents.map((row: any, index: number) =>
          [row.canonicalRowId, { movement: index === 0 ? "EXCHANGE_IN" : "EXCHANGE_OUT", note: "Reviewed paired cashless fund conversion." }])) : {};
      if (kind === "exchange") {
        const incomplete = await post("recheck", { ...selection, settlementClarifications: unclearClarification,
          selectedTransactionRowIds: [event.canonicalRowId] });
        assert.equal(incomplete.status, 400);
        assert.match((await incomplete.json()).message, /both exchange legs/);
      }
      if (kind === "unclear") {
        const unresolved = await post("recheck", selection);
        assert.equal(unresolved.status, 400);
        assert.match((await unresolved.json()).message, /Clarify/);
      }
      const review = await post("recheck", { ...selection, settlementClarifications: unclearClarification });
      assert.equal(review.status, 200, JSON.stringify(await review.clone().json()));
      const receipt = await review.json();
      const unavailableReconciliationKeys = Object.values(receipt.reconciliations as Record<string, any>)
        .filter(row => row.status === "UNAVAILABLE").map(row => row.key);
      const confirmation = { ...selection, settlementClarifications: unclearClarification, unavailableReconciliationKeys,
        reconciliationReceipt: receipt.reconciliationReceipt, reconciliationFingerprint: receipt.reconciliationFingerprint };
      if (kind === "unpriced") {
        const missing = await post("confirm", confirmation);
        assert.equal(missing.status, 400);
        assert.match((await missing.json()).message, /Clarify/);
        const settlementClarifications = { [event.canonicalRowId]:
          { outcome: "delivery", note: "Share delivery requires further statement evidence." } };
        const recheck = await post("recheck", { ...selection, settlementClarifications });
        assert.equal(recheck.status, 200);
        const reviewed = await recheck.json();
        const stale = await post("confirm", { ...confirmation, settlementClarifications });
        assert.equal(stale.status, 409);
        Object.assign(confirmation, { settlementClarifications,
          reconciliationReceipt: reviewed.reconciliationReceipt, reconciliationFingerprint: reviewed.reconciliationFingerprint });
      }
      const saved = await post("confirm", confirmation);
      assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
      const persisted = await db.select().from(tradeTransactions).where(eq(tradeTransactions.tenantId, tenantId));
      const row = persisted.find(row => row.sourceFileHash && row.rowFingerprint === event.rowFingerprint);
      assert.ok(row);
      assert.equal(row.signedCashAmount, null);
      assert.equal(row.amount, null);
      if (kind === "pending") assert.equal(row.nativeCredit, 50);
      assert.equal(row.evidenceJson?.settlementStatus, kind === "unclear" || kind === "exchange" ? "NONCASH" : event.settlementStatus);
      if (kind === "exchange") {
        const legs = persisted.filter(row => preview.transactionEvents.some((event: any) => event.rowFingerprint === row.rowFingerprint));
        assert.equal(legs.length, 2);
        assert.deepEqual(legs.map(row => row.action).sort(), ["EXCHANGE_IN", "EXCHANGE_OUT"]);
        assert.equal(legs[0].linkedEventId, legs[1].linkedEventId);
        assert.ok(legs.every(row => row.amount == null && row.signedCashAmount == null));
      }
      if (kind === "unpriced") assert.equal(row.evidenceJson?.settlementClarification.outcome, "delivery");
      if (kind === "unclear") assert.equal(row.evidenceJson?.settlementClarification.movement, "DELIVERY_IN");
    }
  } finally {
    globalThis.fetch = originalFetch;
    clearDatedFxCacheForTests();
  }
};

test("DBS PDF preview is server-owned; unrechecked confirmation writes nothing", async () => {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(dbsPdf())], { type: "application/pdf" }), "synthetic-dbs.pdf");
  const preview = await fetch(`${base}/api/snapshots/upload-wealth-register`,
    { method: "POST", body: form });
  assert.equal(preview.status, 200, JSON.stringify(await preview.clone().json()));
  const body = await preview.json();
  assert.equal(body.sourceKind, "dbs-investment-statement");
  assert.equal(body.groups.length, 1);
  assert.equal(body.groups[0].holdings.length, 1);
  assert.ok(body.parseSessionId);
  const rejected = await fetch(`${base}/api/snapshots/confirm-wealth-register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parseSessionId: body.parseSessionId, selectedGroups: [body.groups[0].groupKey],
      entitySelections: { [body.groups[0].groupKey]: entityId },
    }),
  });
  assert.equal(rejected.status, 409, JSON.stringify(await rejected.clone().json()));
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.tenantId, tenantId))).length, 0);

  const selection = {
    parseSessionId: body.parseSessionId, selectedGroups: [body.groups[0].groupKey],
    entitySelections: { [body.groups[0].groupKey]: entityId },
  };
  const recheck = await fetch(`${base}/api/snapshots/recheck-wealth-register`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(selection),
  });
  assert.equal(recheck.status, 200, JSON.stringify(await recheck.clone().json()));
  const reviewed = await recheck.json();
  assert.ok(reviewed.reconciliationReceipt);
  const changed = await fetch(`${base}/api/snapshots/confirm-wealth-register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...selection, entitySelections: { [body.groups[0].groupKey]: crypto.randomUUID() },
      reconciliationReceipt: reviewed.reconciliationReceipt,
      reconciliationFingerprint: reviewed.reconciliationFingerprint }),
  });
  assert.equal(changed.status, 409);
  assert.equal((await db.select().from(portfolios).where(eq(portfolios.tenantId, tenantId))).length, 0);

  const originalFetch = globalThis.fetch;
  clearDatedFxCacheForTests();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("finance.yahoo.com/v8/finance/chart/SGDINR")) {
      return Promise.resolve(new Response(JSON.stringify({ chart: { result: [{
        meta: { symbol: "SGDINR=X", currency: "INR", exchangeTimezoneName: "Asia/Kolkata" },
        timestamp: [Date.parse("2026-08-31T10:00:00.000Z") / 1000],
        indicators: { quote: [{ close: [60] }] },
      }] } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    const acknowledgment = Object.values(reviewed.reconciliations as Record<string, any>)
      .filter(row => row.status === "UNAVAILABLE").map(row => row.key);
    const confirmation = {
      ...selection, unavailableReconciliationKeys: acknowledgment,
      reconciliationReceipt: reviewed.reconciliationReceipt,
      reconciliationFingerprint: reviewed.reconciliationFingerprint,
    };
    const save = await fetch(`${base}/api/snapshots/confirm-wealth-register`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(confirmation),
    });
    assert.equal(save.status, 200, JSON.stringify(await save.clone().json()));
    const saved = await save.json();
    assert.equal(saved.created.length, 1);
    const [portfolio] = await db.select().from(portfolios).where(eq(portfolios.tenantId, tenantId));
    assert.equal(portfolio.entityId, entityId);
    const [snapshot] = await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolio.id));
    const [holding] = await db.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshot.id));
    assert.equal(holding.currentValue, 7200);
    const [document] = await db.select().from(dbsStatementDocuments).where(eq(dbsStatementDocuments.tenantId, tenantId));
    assert.deepEqual(document.fileData, dbsPdf());
    const repeat = await fetch(`${base}/api/snapshots/confirm-wealth-register`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(confirmation),
    });
    assert.equal(repeat.status, 200, JSON.stringify(await repeat.clone().json()));
    assert.equal((await repeat.json()).created[0].status, "already imported");
    assert.equal((await db.select().from(snapshots).where(eq(snapshots.portfolioId, portfolio.id))).length, 1);
    assert.equal((await db.select().from(dbsStatementDocuments).where(eq(dbsStatementDocuments.tenantId, tenantId))).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    clearDatedFxCacheForTests();
  }
});

test("reclassified fund opening clears recheck and final confirmation, but changed evidence still blocks", async () => {
  const [priorPortfolio] = await db.insert(portfolios).values({
    name: "Synthetic reclassified fund", type: "FOREIGN_STOCKS", tenantId, userId, entityId,
  }).returning();
  const [priorSnapshot] = await db.insert(snapshots).values({
    portfolioId: priorPortfolio.id, asOfDate: "2026-08-31", totalValue: 120,
    sourceName: "DBS Investment Statement:synthetic-reclassification", fileType: "pdf",
  }).returning();
  const [priorHolding] = await db.insert(equityHoldings).values({
    snapshotId: priorSnapshot.id, entityId, companyName: "Synthetic Security", quantity: 1,
    accountId: "TEST-RECLASS", currentValue: 120,
    rawRowJson: { statementClassification: "Mutual Fund", securityCode: "US0000000001",
      ISIN: "US0000000001", nativeCurrency: "SGD", nativeCurrentValue: 120 },
  }).returning();
  const pages = dbsPages().map(page => ({
    ...page, lines: page.lines.map(line => {
      const items = line.items.map(item => ({ ...item, text: item.text
        .replace("31-Aug-2026", "30-Sep-2026").replace("TEST-1", "TEST-RECLASS") }));
      return { ...line, items, line: items.map(item => item.text).join(" ") };
    }),
  }));
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(dbsPdf(pages))], { type: "application/pdf" }), "synthetic-reclassification.pdf");
  const upload = await fetch(`${base}/api/snapshots/upload-wealth-register`, { method: "POST", body: form });
  assert.equal(upload.status, 200, JSON.stringify(await upload.clone().json()));
  const preview = await upload.json();
  const selection = { parseSessionId: preview.parseSessionId,
    selectedGroups: preview.groups.map((g: any) => g.groupKey),
    entitySelections: Object.fromEntries(preview.groups.map((g: any) => [g.groupKey, entityId])) };
  const post = (route: string, body: object) => fetch(`${base}/api/snapshots/${route}-wealth-register`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const recheck = await post("recheck", selection);
  assert.equal(recheck.status, 200);
  const reviewed = await recheck.json();
  assert.equal((Object.values(reviewed.reconciliations)[0] as any).status, "RECONCILED");
  const confirmation = { ...selection, reconciliationReceipt: reviewed.reconciliationReceipt,
    reconciliationFingerprint: reviewed.reconciliationFingerprint };
  clearDatedFxCacheForTests();
  try {
    // An injected fetcher bypasses the durable application cache and never
    // persists this synthetic rate. A global fetch mock alone cannot do that.
    const fx = await getDatedFxRate("SGD", "2026-09-30", {
      fetcher: async () => Response.json({ chart: { result: [{
        meta: { symbol: "SGDINR=X", currency: "INR", exchangeTimezoneName: "Asia/Kolkata" },
        timestamp: [Date.parse("2026-09-30T10:00:00Z") / 1000],
        indicators: { quote: [{ close: [60] }] },
      }] } }),
    });
    assert.equal(fx.status, "available");
    assert.equal(fx.rateToInr, 60);
    await db.update(equityHoldings).set({ quantity: 2 }).where(eq(equityHoldings.id, priorHolding.id));
    const blocked = await post("confirm", confirmation);
    assert.equal(blocked.status, 409);
    assert.match((await blocked.json()).message, /opening 2.*closing 1/);
    await db.update(equityHoldings).set({ quantity: 1 }).where(eq(equityHoldings.id, priorHolding.id));
    const fresh = await (await post("recheck", selection)).json();
    const saved = await post("confirm", { ...selection, reconciliationReceipt: fresh.reconciliationReceipt,
      reconciliationFingerprint: fresh.reconciliationFingerprint });
    assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
    assert.equal((await saved.json()).created[0].status, "imported");
  } finally {
    clearDatedFxCacheForTests();
  }
});

test("DBS PDF routes retain pending cash and ask for clarification on unpriced redemption", settlementRouteTest);

test("April 2025 automatically becomes a reconciled opening without consuming 2022 evidence", async () => {
  const originalFetch = globalThis.fetch;
  clearDatedFxCacheForTests();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("finance.yahoo.com/v8/finance/chart/SGDINR")) {
      return Promise.resolve(new Response(JSON.stringify({ chart: { result: [{
        meta: { symbol: "SGDINR=X", currency: "INR", exchangeTimezoneName: "Asia/Kolkata" },
        timestamp: [Date.parse("2025-04-30T10:00:00Z") / 1000],
        indicators: { quote: [{ close: [60] }] },
      }] } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    const pages = dbsPages().map(page => ({
      ...page, lines: page.lines.map(line => ({
        ...line,
        items: line.items.map(item => ({ ...item, text: item.text.replace("31-Aug-2026", "30-Apr-2025") })),
        line: line.line.replace("31-Aug-2026", "30-Apr-2025"),
      })),
    }));
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(dbsPdf(pages))], { type: "application/pdf" }), "opening-april-2025.pdf");
    const uploaded = await fetch(`${base}/api/snapshots/upload-wealth-register`, { method: "POST", body: form });
    assert.equal(uploaded.status, 200, JSON.stringify(await uploaded.clone().json()));
    const preview = await uploaded.json();
    assert.equal(preview.reportDate, "2025-04-30");
    const selectedGroups = preview.groups.map((group: any) => group.groupKey);
    const [olderPortfolio] = await db.insert(portfolios).values({
      name: "Retained DBS 2022", type: "FOREIGN_STOCKS", tenantId, userId, entityId,
    }).returning({ id: portfolios.id });
    const [olderSnapshot] = await db.insert(snapshots).values({
      portfolioId: olderPortfolio.id, asOfDate: "2022-04-30", sourceName: "DBS Investment Statement:older",
      evidenceKind: "HISTORY_ONLY",
    }).returning({ id: snapshots.id });
    await db.insert(equityHoldings).values({
      snapshotId: olderSnapshot.id, entityId,
      companyName: preview.groups[0].holdings[0].companyName,
      accountId: preview.groups[0].holdings[0].accountId,
      quantity: 2, currentValue: 240,
      rawRowJson: {
        statementClassification: preview.groups[0].classification,
        securityCode: preview.groups[0].holdings[0].securityCode,
      },
    });
    const selection = { parseSessionId: preview.parseSessionId, selectedGroups,
      selectedTransactionRowIds: (preview.transactionEvents || []).map((row: any) => row.canonicalRowId),
      entitySelections: Object.fromEntries(selectedGroups.map((key: string) => [key, entityId])) };
    const post = (route: string, body: object) => fetch(`${base}/api/snapshots/${route}-wealth-register`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const reviewed = await post("recheck", selection);
    assert.equal(reviewed.status, 200, JSON.stringify(await reviewed.clone().json()));
    const receipt = await reviewed.json();
    for (const row of Object.values(receipt.reconciliations as Record<string, any>)) {
      assert.equal(row.status, "RECONCILED");
      assert.equal(row.priorSnapshotId, null);
      assert.match(row.exceptions[0], /April 2025 is the reconciled starting position/);
    }
    const confirmation = { ...selection,
      reconciliationReceipt: receipt.reconciliationReceipt, reconciliationFingerprint: receipt.reconciliationFingerprint };
    const incomplete = await post("confirm", { ...confirmation, selectedGroups: [] });
    assert.equal(incomplete.status, 400);
    const saved = await post("confirm", confirmation);
    assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
    const [document] = await db.select().from(dbsStatementDocuments)
      .where(eq(dbsStatementDocuments.fileName, "opening-april-2025.pdf"));
    assert.equal(document.reconciliationStatus, "APRIL_2025_OPENING");
    assert.equal(document.evidenceKind, "DBS_RECONCILED");
    assert.equal(document.reportDate, "2025-04-30");
    const [retained] = await db.select().from(snapshots).where(eq(snapshots.id, olderSnapshot.id));
    assert.equal(retained.asOfDate, "2022-04-30");
  } finally {
    globalThis.fetch = originalFetch;
    clearDatedFxCacheForTests();
  }
});