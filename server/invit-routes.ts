import type { Express, Request, Response } from "express";
import { randomUUID, createHash } from "node:crypto";
import multer from "multer";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { invitRecords, invitDocuments, portfolios, entities, tradeTransactions, pmsCashFlows } from "@shared/schema";
import { activeInvitRows, calculateInvitLots, invitDistributionSchema, invitPayoutMatches,
  componentAmount, invitFinancialYear, invitDate, roundMoney, type InvitDistribution, type InvitTrade } from "@shared/invit";
import { invitTableNames, invitDeparsedPolicies, normalizeInvitPolicy } from "@shared/invit-access";
import { withTenantDbContext, resolveActiveTenantId, checkTenantRole, type TenantDbTx } from "./tenantContext";
import { readInvitStatement, invitSourceKind } from "./invit-statement-reader";
import { storage } from "./storage";

const fail = (message: string, status = 400): never => { throw Object.assign(new Error(message), { status }); };
const param = (v: string | string[]) => Array.isArray(v) ? v[0] : v;
const amount = z.number().finite().nonnegative().max(1e12);
export const invitSetupSchema = z.object({
  isin: z.string().trim().toUpperCase().regex(/^IN[A-Z0-9]{10}$/),
  issuer: z.string().trim().min(1).max(300), symbol: z.string().trim().max(100).default(""),
  openingDate: invitDate.nullable().default(null),
  openingLots: z.array(z.object({ id: z.string().min(1), date: invitDate,
    quantity: z.number().finite().positive(), amount, charges: amount.default(0) })).max(500).default([]),
  bookValue: amount.nullable().default(null), accountingPolicy: z.string().max(1000).default(""),
}).superRefine((d, ctx) => {
  if (d.openingLots.length && (!d.openingDate || d.openingLots.some(l => l.date > d.openingDate!)))
    ctx.addIssue({ code: "custom", message: "Opening lots need a baseline date on or after their acquisition dates" });
  if (new Set(d.openingLots.map(l => l.id)).size !== d.openingLots.length)
    ctx.addIssue({ code: "custom", message: "Each opening lot needs a unique reference" });
});
const scope = (tenant: string, entity: string, portfolio: string) =>
  and(eq(invitRecords.tenantId, tenant), eq(invitRecords.entityId, entity), eq(invitRecords.portfolioId, portfolio));
const documentScope = (tenant: string, entity: string, portfolio: string) =>
  and(eq(invitDocuments.tenantId, tenant), eq(invitDocuments.entityId, entity), eq(invitDocuments.portfolioId, portfolio));
export async function invitParent(tx: TenantDbTx, tenant: string, entity: string, portfolio: string) {
  const [p] = await tx.select().from(portfolios).where(and(eq(portfolios.id, portfolio), eq(portfolios.tenantId, tenant)));
  const [e] = await tx.select().from(entities).where(and(eq(entities.id, entity), eq(entities.tenantId, tenant)));
  if (!p || !e || p.type !== "ALTERNATIVES" || !/^invits?$/i.test(p.category || "") ||
      (p.entityId && p.entityId !== entity) || p.currency !== "INR") fail("Select an INR InvIT and its recorded legal holder", 404);
  if (!p.entityId) {
    const snapshots = await storage.getSnapshotsByPortfolio(portfolio, tx);
    if (snapshots[0]) {
      const holdings = await storage.getHoldingsBySnapshot(snapshots[0].id, tx);
      const owners = new Set(holdings.map(h => h.entityId).filter(Boolean));
      if (owners.size && (owners.size !== 1 || !owners.has(entity))) fail("Confirm the InvIT's recorded owner; another holder's records were not opened", 403);
    }
  }
  return { portfolio: p, entity: e };
}
export async function invitWriteReady(tx: TenantDbTx) {
  const flags = (await tx.execute(sql`SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class
    WHERE oid IN (to_regclass('public.invit_records'),to_regclass('public.invit_documents'))`)).rows as any[];
  if (flags.length !== 2 || flags.some(f => !f.relrowsecurity || !f.relforcerowsecurity)) return false;
  const policies = (await tx.execute(sql`SELECT tablename,policyname,cmd,roles,qual,with_check FROM pg_policies
    WHERE schemaname='public' AND tablename IN ('invit_records','invit_documents')`)).rows as any[];
  return invitTableNames.every(table => {
    const ps = policies.filter(p => p.tablename === table), ex = invitDeparsedPolicies(table);
    if (ps.length !== 4) return false;
    return ["select", "insert", "update", "delete"].every(action => {
      const p = ps.find(p => p.policyname === `${table}_${action}` && p.cmd === action.toUpperCase());
      if (!p || String(p.roles) !== "{public}" && String(p.roles) !== "public") return false;
      const norm = normalizeInvitPolicy;
      return action === "select" ? norm(p.qual) === norm(ex.scope) :
        action === "insert" ? norm(p.with_check) === norm(ex.insert) :
        norm(p.qual) === "false" && (action === "delete" || norm(p.with_check) === "false");
    });
  });
}
export async function readInvit(tx: TenantDbTx, tenant: string, entity: string, portfolioId: string) {
  const parent = await invitParent(tx, tenant, entity, portfolioId);
  const records = await tx.select().from(invitRecords).where(scope(tenant, entity, portfolioId)).orderBy(invitRecords.createdAt);
  const active = activeInvitRows(records), setup = active.find(r => r.kind === "SETUP")?.data || null;
  const distributions = active.filter(r => r.kind === "DISTRIBUTION");
  const documents = await tx.select({ id: invitDocuments.id, fileName: invitDocuments.fileName,
    sourceKind: invitDocuments.sourceKind, extraction: invitDocuments.extraction, createdAt: invitDocuments.createdAt })
    .from(invitDocuments).where(documentScope(tenant, entity, portfolioId));
  const rawTrades = await tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenant),
    eq(tradeTransactions.portfolioId, portfolioId), eq(tradeTransactions.entityId, entity)));
  const reversed = new Set(rawTrades.map(t => t.reversalOfTransactionId).filter(Boolean));
  const eligible = rawTrades.filter(t => !t.reversalOfTransactionId && !reversed.has(t.id) &&
    t.reconciliationStatus !== "MATCHED_EXISTING" && !t.needsReview &&
    ["BUY", "SELL"].includes(t.action) && t.isin === setup?.isin && (!setup?.openingDate || t.tradeDate > setup.openingDate));
  const trades: InvitTrade[] = eligible.filter(t => t.amount != null).map(t => ({
    id: t.id, date: t.tradeDate, action: t.action as "BUY" | "SELL", quantity: t.quantity,
    amount: t.amount!, charges: t.charges ?? 0, isin: t.isin!,
  }));
  if (setup?.openingLots) trades.push(...setup.openingLots.map((l: any) => ({
    ...l, id: `opening:${l.id}`, action: "BUY", isin: setup.isin,
  })));
  const projection = calculateInvitLots(trades, distributions.map(r => ({ id: r.id, data: r.data as InvitDistribution })));
  if (eligible.some(t => t.amount == null)) {
    projection.warnings.push("Some trade costs are missing; adjusted tax cost and sale gains need review.");
    projection.lots.forEach(l => { l.adjustedTaxCost = null; l.pending = true; });
    projection.sales.forEach(s => { s.adjustedTaxCost = null; s.realisedTaxGain = null; });
  }
  const confirmed = distributions.filter(r => r.data.status === "RECONCILED");
  const sum = (key: string) => confirmed.length && confirmed.some(r => r.data[key] == null) ? null :
    roundMoney(confirmed.reduce((n, r) => n + Number(r.data[key] || 0), 0));
  const componentSum = (capital: boolean) => roundMoney(confirmed.reduce((n, r) =>
    n + (r.data.components || []).filter((c: any) => ["CAPITAL_REPAYMENT", "TAXABLE_CAPITAL"].includes(c.category) === capital)
      .reduce((s: number, c: any) => s + componentAmount(c, r.data.eligibleUnits), 0), 0));
  const incompleteSplit = confirmed.some(r => !r.data.components?.length || r.data.components.some((c: any) => c.category === "OTHER" && c.taxStatus === "PENDING"));
  const capital = incompleteSplit ? null : componentSum(true), income = incompleteSplit ? null : componentSum(false), net = sum("net");
  const invested = trades.filter(t => t.action === "BUY").reduce((n, t) => n + t.amount + t.charges, 0);
  return { ...parent, records, setup, distributions, documents, projection, trades,
    summary: { gross: sum("gross"), income, capital, tds: sum("tds"), net,
      cashYield: invested && net != null ? net / invested : null,
      incomeYield: invested && income != null ? income / invested : null } };
}
export async function saveInvitRecord(tx: TenantDbTx, tenant: string, actor: string, portfolio: string, body: any) {
  const entity = String(body.entityId || "");
  await invitParent(tx, tenant, entity, portfolio);
  if (!await invitWriteReady(tx)) fail("InvIT access protections need to be applied and verified before entries can be saved. No approval of individual entries is required.", 503);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`invit:${tenant}:${entity}:${portfolio}`},0))`);
  const rows = await tx.select().from(invitRecords).where(scope(tenant, entity, portfolio));
  const entryKind = body.entryKind || "ORIGINAL", kind = body.kind;
  if (!["SETUP", "DISTRIBUTION", "EVIDENCE"].includes(kind) || !["ORIGINAL", "CORRECTION", "REVERSAL"].includes(entryKind)) fail("Invalid record or audit action");
  const previous = rows.find(r => r.id === body.supersedesId);
  if (entryKind !== "ORIGINAL" && (!previous || previous.kind !== kind || previous.entryKind === "REVERSAL" || rows.some(r => r.supersedesId === previous.id))) fail("This entry changed; reload its latest version. Your draft has not been saved.", 409);
  if (entryKind === "ORIGINAL" && body.supersedesId) fail("Original entries cannot replace another record");
  if (entryKind !== "ORIGINAL" && !String(body.reason || "").trim()) fail("Enter a reason for the correction or reversal");
  const data: Record<string, any> = entryKind === "REVERSAL" ? previous!.data : kind === "SETUP" ? invitSetupSchema.parse(body.data) :
    kind === "DISTRIBUTION" ? invitDistributionSchema.parse(body.data) :
      z.object({ distributionId: z.string().min(1), notes: z.string().max(4000).default("") }).parse(body.data);
  const active = activeInvitRows(rows);
  if (kind === "SETUP" && entryKind === "REVERSAL" && active.some(r => r.kind === "DISTRIBUTION"))
    fail("Correct security setup while payouts exist; reversing it would remove their identity context.");
  if (kind === "EVIDENCE" && !active.some(r => r.id === data.distributionId && r.kind === "DISTRIBUTION")) fail("Choose the existing payout to attach this evidence");
  if (body.documentId) {
    const [doc] = await tx.select({ id: invitDocuments.id }).from(invitDocuments).where(and(documentScope(tenant, entity, portfolio), eq(invitDocuments.id, body.documentId)));
    if (!doc) fail("Source document not found for this holder", 404);
  }
  if (kind === "EVIDENCE" && !body.documentId) fail("Select a saved source document");
  const setup = active.find(r => r.kind === "SETUP");
  if (kind === "SETUP" && setup && entryKind === "ORIGINAL") fail("Correct the existing security setup rather than creating a second one", 409);
  if (kind === "SETUP" && setup && data.isin !== setup.data.isin) fail("Security identity cannot change after setup. Select the correct investment.");
  if (kind === "DISTRIBUTION" && (!setup || setup.data.isin !== data.isin)) fail("Confirm this investment's ISIN in Security and lots first");
  if (kind === "DISTRIBUTION" && entryKind !== "REVERSAL") {
    const matches = active.filter(r => r.kind === "DISTRIBUTION" && r.id !== previous?.id && invitPayoutMatches(r.data as InvitDistribution, data as InvitDistribution));
    if (matches.length) throw Object.assign(new Error("This may be the same payout. Attach the document to the existing payment or correct that record; no duplicate was saved."), { status: 409, matches: matches.map(r => ({ recordId: r.id, reference: r.data.reference })) });
  }
  const id = randomUUID(), identity = kind === "SETUP" ? "setup" : kind === "EVIDENCE" ?
    `${body.documentId}:${data.distributionId}` : `${data.isin}:${data.reference.trim().toUpperCase()}`;
  let cashFlowId: string | null = null;
  if (kind === "DISTRIBUTION") {
    const newReceipt = entryKind !== "REVERSAL" && data.status === "RECONCILED" && data.net > 0;
    if (newReceipt || previous?.cashFlowId) {
      const [priorFlow] = previous?.cashFlowId ? await tx.select().from(pmsCashFlows).where(and(eq(pmsCashFlows.id, previous.cashFlowId), eq(pmsCashFlows.tenantId, tenant))) : [];
      if (previous?.cashFlowId && !priorFlow) fail("The linked receipt is missing; financial changes were not saved", 409);
      const [flow] = await tx.insert(pmsCashFlows).values({
        tenantId: tenant, entityId: entity, portfolioId: portfolio, actorUserId: actor,
        date: newReceipt ? data.paymentDate : priorFlow!.date,
        amount: newReceipt ? data.net : priorFlow!.amount, type: "DISTRIBUTION",
        currency: "INR", grossAmount: newReceipt ? data.gross : priorFlow?.grossAmount,
        withholdingTax: newReceipt ? data.tds : priorFlow?.withholdingTax, taxJurisdiction: "India",
        financialYear: invitFinancialYear(newReceipt ? data.paymentDate : priorFlow!.date),
        entryKind: !newReceipt ? "REVERSAL" : priorFlow ? "CORRECTION" : "ORIGINAL",
        supersedesId: priorFlow?.id || null, sourceType: body.documentId ? "IMPORT" : "MANUAL",
        description: `InvIT Distribution: ${data.reference}`,
        evidenceMetadata: { invitRecordId: id, sourceDocumentId: body.documentId || null },
        evidenceReference: data.bankReference || null,
      }).returning({ id: pmsCashFlows.id });
      cashFlowId = flow.id;
    }
  }
  const [record] = await tx.insert(invitRecords).values({
    id, tenantId: tenant, entityId: entity, portfolioId: portfolio, actorUserId: actor, kind, entryKind,
    supersedesId: previous?.id || null, identity, data, reason: body.reason || null,
    documentId: body.documentId || null, cashFlowId,
  }).returning();
  return record;
}
function errorResponse(res: Response, error: any) {
  const status = error.status || (error.code === "23505" ? 409 : error.name === "ZodError" ? 400 : 500);
  res.status(status).json({ message: status === 500 ? "InvIT operation failed. No partial financial changes were saved." :
    error.code === "23505" ? "This record or document was already saved. Refresh to review it; no duplicate was created." : error.message,
    ...(error.matches ? { matches: error.matches } : {}) });
}
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
export function registerInvitRoutes(app: Express) {
  const context = async (req: Request, res: Response, write: boolean) => {
    const tenant = await resolveActiveTenantId(req, res);
    if (!tenant || write && !await checkTenantRole(req, res, tenant, "analyst")) return null;
    return { tenant, actor: (req.user as any).id as string, portfolio: param(req.params.portfolioId),
      entity: String((write ? req.body?.entityId : req.query.entityId) || "") };
  };
  app.get("/api/invit/:portfolioId", async (req, res) => {
    const c = await context(req, res, false); if (!c) return;
    try { res.setHeader("Cache-Control", "private, no-store"); res.json(await withTenantDbContext(c.actor, c.tenant, tx => readInvit(tx, c.tenant, c.entity, c.portfolio))); }
    catch (e) { errorResponse(res, e); }
  });
  app.post("/api/invit/:portfolioId/records", async (req, res) => {
    const c = await context(req, res, true); if (!c) return;
    try { res.status(201).json(await withTenantDbContext(c.actor, c.tenant, tx => saveInvitRecord(tx, c.tenant, c.actor, c.portfolio, req.body))); }
    catch (e) { errorResponse(res, e); }
  });
  app.post("/api/invit/:portfolioId/documents", upload.single("file"), async (req, res) => {
    const c = await context(req, res, true); if (!c) return;
    try {
      const file = req.file;
      const sourceKind = invitSourceKind.parse(req.body.sourceKind);
      if (!file) return res.status(400).json({ message: "Choose a statement file" });
      if (!["application/pdf", "image/png", "image/jpeg", "text/csv", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"].includes(file.mimetype)) fail("Upload a PDF, PNG, JPEG, CSV or Excel statement up to 10 MB");
      const hash = createHash("sha256").update(file.buffer).digest("hex");
      const existing = await withTenantDbContext(c.actor, c.tenant, async tx => {
        await invitParent(tx, c.tenant, c.entity, c.portfolio);
        return (await tx.select().from(invitDocuments).where(and(documentScope(c.tenant, c.entity, c.portfolio), eq(invitDocuments.fileHash, hash))))[0];
      });
      // Reading does not record cash or tax entries. Failures retain the source
      // as an unmatched item so users can enter readable values manually.
      const extraction = existing?.extraction || await readInvitStatement(file.buffer, file.mimetype, file.originalname, sourceKind)
        .catch(() => ({ payouts: [], warnings: ["Automatic reading did not finish. The source is retained; review or enter the figures manually."], sourceValues: {} }));
      const result = await withTenantDbContext(c.actor, c.tenant, async tx => {
        await invitParent(tx, c.tenant, c.entity, c.portfolio);
        if (!await invitWriteReady(tx)) fail("InvIT document access protections need to be verified before storing the source", 503);
        const [document] = existing ? [existing] : await tx.insert(invitDocuments).values({
          tenantId: c.tenant, entityId: c.entity, portfolioId: c.portfolio, actorUserId: c.actor,
          fileName: file.originalname, mimeType: file.mimetype, fileHash: hash, fileData: file.buffer, sourceKind, extraction,
        }).onConflictDoNothing().returning();
        const stored = document || (await tx.select().from(invitDocuments).where(and(documentScope(c.tenant, c.entity, c.portfolio), eq(invitDocuments.fileHash, hash))))[0];
        const records = activeInvitRows(await tx.select().from(invitRecords).where(scope(c.tenant, c.entity, c.portfolio))).filter(r => r.kind === "DISTRIBUTION");
        const matches = (extraction.payouts || []).flatMap((p: any, payoutIndex: number) => records
          .filter(r => invitPayoutMatches(r.data as InvitDistribution, { ...p, isin: p.isin || r.data.isin }))
          .map(r => ({ payoutIndex, recordId: r.id, reference: r.data.reference })));
        return { document: { id: stored.id, fileName: stored.fileName, sourceKind: stored.sourceKind }, extraction, matches };
      });
      res.status(201).json(result);
    } catch (e) { errorResponse(res, e); }
  });
  app.get("/api/invit/:portfolioId/documents/:documentId", async (req, res) => {
    const c = await context(req, res, false); if (!c) return;
    try {
      const file = await withTenantDbContext(c.actor, c.tenant, async tx => {
        await invitParent(tx, c.tenant, c.entity, c.portfolio);
        return (await tx.select().from(invitDocuments).where(and(documentScope(c.tenant, c.entity, c.portfolio), eq(invitDocuments.id, param(req.params.documentId)))))[0];
      });
      if (!file) fail("Document not found", 404);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.type(file.mimeType).attachment(file.fileName).send(file.fileData);
    } catch (e) { errorResponse(res, e); }
  });
  app.get("/api/invit/:portfolioId/export", async (req, res) => {
    const c = await context(req, res, false); if (!c) return;
    try {
      const r = await withTenantDbContext(c.actor, c.tenant, tx => readInvit(tx, c.tenant, c.entity, c.portfolio));
      const year = String(req.query.financialYear || "");
      if (year && !/^\d{4}-\d{2}$/.test(year)) fail("Use financial year YYYY-YY");
      const cell = (v: any) => `"${String(v ?? "").replace(/^[=+@\t\r-]/, "'$&").replace(/"/g, '""')}"`;
      const header = ["Holder", "ISIN", "Payout ID", "Reference", "Record date", "Payment date", "FY", "Status", "Original label", "Category", "Amount", "Gross (once)", "TDS (once)", "Net (once)", "Lot", "Cost reduction", "Taxable capital", "Tax rule", "Review reason", "Actor", "Source document"];
      const lines: any[][] = [];
      for (const p of r.distributions) {
        const d = p.data as InvitDistribution, date = d.paymentDate || d.recordDate;
        if (year && (!date || invitFinancialYear(date) !== year)) continue;
        const components = d.components.length ? d.components : [null];
        components.forEach((part, i) => lines.push([r.entity.name, d.isin, p.id, d.reference, d.recordDate, d.paymentDate, date ? invitFinancialYear(date) : "", d.status,
          part?.label, part?.category, part ? componentAmount(part, d.eligibleUnits) : "", i ? "" : d.gross, i ? "" : d.tds, i ? "" : d.net,
          "", "", "", "", d.reviewNotes, p.actorUserId, p.documentId]));
        r.projection.adjustments.filter(a => a.distributionId === p.id).forEach(a => lines.push([r.entity.name, d.isin, p.id, d.reference, "", "", date ? invitFinancialYear(date) : "", "LOT TAX ADJUSTMENT", "", "", "", "", "", "", a.lotId, a.costReduction, a.taxableCapital, a.rule, a.reason, p.actorUserId, p.documentId]));
      }
      lines.push([], ["Purchase lot", "Acquired", "Remaining units", "Original purchase cost incl charges", "Remaining original cost", "Adjusted tax cost", "Tax status", "Statutory book value (separate)", "Accounting policy"]);
      r.projection.lots.forEach(l => lines.push([l.id, l.date, l.units, l.originalCost, l.remainingOriginalCost, l.adjustedTaxCost, l.pending ? "PENDING" : "REVIEWED", r.setup?.bookValue, r.setup?.accountingPolicy]));
      lines.push([], ["Sale", "Date", "Units", "Net proceeds", "Original cost", "Adjusted tax cost", "Realised tax gain before other eligible selling expenses"]);
      r.projection.sales.filter(s => !year || invitFinancialYear(s.date) === year).forEach(s =>
        lines.push([s.id, s.date, s.quantity, s.netProceeds, s.originalCost, s.adjustedTaxCost, s.realisedTaxGain]));
      res.type("text/csv").attachment("invit-holder-tax-year.csv").send([header, ...lines].map(row => row.map(cell).join(",")).join("\r\n"));
    } catch (e) { errorResponse(res, e); }
  });
}
