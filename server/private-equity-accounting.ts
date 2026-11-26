import type { Express } from "express";
import { randomUUID } from "node:crypto";
import multer from "multer";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  peFundRecords, peFundAttachments, privateEquityFunds, entities, manualAssetCashFlows,
  assetValuationObservations, bankCashAccounts, bankCashBalances,
} from "@shared/schema";
import {
  activeAifRecords, aifDistributionSchema, aifSetupSchema, aifTaxSchema, aifSummary,
  cents, reconciliation, type AifRecord, type AifDistribution,
} from "@shared/aif-distributions";
import { resolveActiveTenantId, checkTenantRole, withTenantDbContext, type TenantDbTx } from "./tenantContext";
import { acquireManualAssetWriteLock } from "./manual-asset-write-lock";
import { activeCashFlows } from "./pms-cash-flow-xirr";
import { alternativesFundStatement } from "./alternatives-fund-statement";
import { maskBankAccountNumber } from "@shared/bank-account-option";
import { selectLatestActiveManualValuation } from "./manual-asset-ledger";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const fail = (message: string, status = 400): never => { throw Object.assign(new Error(message), { status }); };
const where = (tenant: string, fund: string) => and(eq(peFundRecords.tenantId, tenant), eq(peFundRecords.portfolioId, fund));
const param = (v: string | string[]) => Array.isArray(v) ? v[0] : v;
function assertRecordScope(records: { entityId: string; data: Record<string, any> }[], fund: { entityId: string | null; currency: string | null }) {
  if (records.some(row => row.entityId !== fund.entityId ||
    (row.data.currency && row.data.currency !== (fund.currency || "INR").toUpperCase()))) {
    fail("The fund's owner or currency differs from its recorded accounting. Review that identity change; the original records have been retained.", 409);
  }
}
async function parent(tx: TenantDbTx, tenant: string, fund: string, owner?: string) {
  const [row] = await tx.select().from(privateEquityFunds).where(and(eq(privateEquityFunds.tenantId, tenant), eq(privateEquityFunds.id, fund)));
  if (!row || (owner !== undefined && row.entityId !== owner)) fail("Private-equity fund or owner not found", 404);
  return row;
}
export async function peAccountingWriteReady(tx: TenantDbTx) {
  const result = await tx.execute(sql`SELECT (SELECT count(*) = 2 FROM pg_class
    WHERE relname IN ('pe_fund_records','pe_fund_attachments') AND relrowsecurity AND relforcerowsecurity)
    AND (SELECT count(*) = 8 FROM pg_policies WHERE tablename IN ('pe_fund_records','pe_fund_attachments')
      AND ((cmd = 'SELECT' AND qual LIKE '%app.active_tenant_id%')
        OR (cmd = 'INSERT' AND with_check LIKE '%app.active_tenant_id%'
          AND with_check LIKE '%app.current_user_id%' AND with_check LIKE '%private_equity_funds%')
        OR (cmd IN ('UPDATE','DELETE') AND qual = 'false'))) AS ready`);
  return result.rows[0]?.ready === true;
}
async function bankRole<T>(tx: TenantDbTx, fn: () => Promise<T>) {
  const info = (await tx.execute(sql`SELECT current_user AS original_role,
    EXISTS(SELECT 1 FROM pg_roles WHERE rolname='bank_cash_runtime') AS available,
    (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname=current_user) AS bypasses`)).rows[0] as any;
  if (info.available) await tx.execute(sql`SET LOCAL ROLE bank_cash_runtime`);
  else if (info.bypasses) fail("Bank isolation is not configured", 503);
  try { return await fn(); }
  finally { if (info.available) await tx.execute(sql`SET LOCAL ROLE ${sql.identifier(info.original_role)}`); }
}
async function flowsFor(tx: TenantDbTx, tenant: string, fund: string) {
  const rows = await tx.select().from(manualAssetCashFlows).where(and(
    eq(manualAssetCashFlows.tenantId, tenant), eq(manualAssetCashFlows.assetClass, "PRIVATE_EQUITY"),
    eq(manualAssetCashFlows.assetId, fund),
  ));
  return rows.map(row => ({ ...row, portfolioId: fund, amount: Number(row.amount),
    grossAmount: row.grossAmount == null ? null : Number(row.grossAmount),
    withholdingTax: row.withholdingTax == null ? null : Number(row.withholdingTax) }));
}

export async function readPeAccounting(tx: TenantDbTx, tenant: string, fundId: string, owner?: string) {
  const fund = await parent(tx, tenant, fundId, owner);
  const records = await tx.select().from(peFundRecords).where(where(tenant, fundId)).orderBy(peFundRecords.createdAt);
  assertRecordScope(records, fund);
  const flows = await flowsFor(tx, tenant, fundId);
  const marks = await tx.select().from(assetValuationObservations).where(and(
    eq(assetValuationObservations.tenantId, tenant), eq(assetValuationObservations.assetClass, "PRIVATE_EQUITY"),
    eq(assetValuationObservations.assetId, fundId),
  ));
  const mark = selectLatestActiveManualValuation(marks).latest;
  const through = flows.map(row => row.date).concat(records.map(row =>
    row.kind === "SETUP" ? row.data.baselineDate : row.kind === "TAX" ? row.data.date : row.data.receiptDate,
  )).filter(Boolean).sort().at(-1) || null;
  const projected = alternativesFundStatement({
    tenantId: tenant, scope: { entityId: fund.entityId, currency: fund.currency || "INR", portfolioIds: [fundId] },
    valuationDate: through, value: null, purchase: { quantity: null, marketPrice: null, gainValue: null },
    flows, records: records as (AifRecord & { cashFlowId: string | null })[],
  });
  const summary = aifSummary(records as AifRecord[], projected.called ?? undefined);
  const setup = activeAifRecords(records as AifRecord[]).find(row => row.kind === "SETUP");
  const unitMovements = activeCashFlows(flows, false).filter(row => setup && row.date > setup.data.baselineDate
    && ["INVESTMENT", "CONTRIBUTION", "WITHDRAWAL", "PRINCIPAL_REPAYMENT", "CAPITAL_DISTRIBUTION"].includes(row.type));
  const unitsHeld = summary.unitsHeld == null || unitMovements.some(row => row.units == null || Number(row.units) <= 0)
    ? null : summary.unitsHeld + unitMovements.reduce((n, row) => n + Number(row.units) *
      (["INVESTMENT", "CONTRIBUTION"].includes(row.type) ? 1 : -1), 0);
  return {
    records, cashFlows: activeCashFlows(flows, false),
    summary: setup ? { ...summary, unitsHeld, capitalReturned: projected.returned, unreturnedCapital: projected.netInvested } : summary,
    nav: mark ? { date: mark.valuationDate, value: Number(mark.amount) } : null,
    capitalBasis: setup ? `Reviewed opening capital plus effective dated movements through ${through}. Opening amounts are not additional cash flows. Missing classifications remain unavailable.` : null,
  };
}

async function bankChange(tx: TenantDbTx, tenant: string, entity: string, id: string, data: AifDistribution, delta: number, correction: boolean) {
  if (data.bankTreatment === "NO_BANK_LINK") return;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`bank:${tenant}:${data.bankAccountId}`},0))`);
  const [bank] = await tx.select().from(bankCashAccounts).where(and(eq(bankCashAccounts.id, data.bankAccountId),
    eq(bankCashAccounts.tenantId, tenant), eq(bankCashAccounts.entityId, entity)));
  if (!bank || bank.currency !== data.currency || bank.reclassifiedAt) fail("Bank must belong to the same owner and currency");
  if (data.bankTreatment !== "NEW_CREDIT" || !delta) return;
  const [latest] = await tx.select().from(bankCashBalances).where(and(
    eq(bankCashBalances.tenantId, tenant), eq(bankCashBalances.accountId, bank.id),
  )).orderBy(desc(bankCashBalances.balanceDate), desc(bankCashBalances.createdAt)).limit(1);
  if (!latest) fail("Record an opening bank balance before adding a receipt");
  if (!correction && data.receiptDate < latest.balanceDate) fail("A later balance exists. Use Already in balance if it includes this receipt.");
  const value = Number(latest.latestBalance) + delta;
  if (value < 0) fail("This correction would make bank cash negative");
  await tx.insert(bankCashBalances).values({ tenantId: tenant, accountId: bank.id,
    balanceDate: latest.balanceDate > data.receiptDate ? latest.balanceDate : data.receiptDate,
    latestBalance: value.toFixed(2), source: "pe_distribution", statementHash: `pe-aif:${id}`, createdAt: sql`clock_timestamp()` });
}

export async function savePeAccounting(tx: TenantDbTx, tenant: string, actor: string, fundId: string, body: any) {
  const fund = await parent(tx, tenant, fundId, String(body.entityId || ""));
  const entityId = fund.entityId || fail("Assign the fund's owner before recording fund accounting");
  await acquireManualAssetWriteLock(tx, tenant, "PRIVATE_EQUITY", fundId);
  const rows = await tx.select().from(peFundRecords).where(where(tenant, fundId));
  assertRecordScope(rows, fund);
  const kind = body.kind;
  if (!["SETUP", "DISTRIBUTION", "TAX"].includes(kind)) fail("Unsupported record kind");
  const entryKind = body.entryKind || "ORIGINAL";
  if (!["ORIGINAL", "CORRECTION", "REVERSAL"].includes(entryKind)) fail("Unsupported audit action");
  const previous = body.supersedesId ? rows.find(row => row.id === body.supersedesId) : undefined;
  if (entryKind === "ORIGINAL" ? !!body.supersedesId : !previous) fail("Corrections and reversals require an existing record");
  if (previous && (previous.kind !== kind || previous.entryKind === "REVERSAL" || rows.some(row => row.supersedesId === previous.id))) fail("This entry has changed; reload before correcting it", 409);
  if (entryKind !== "ORIGINAL" && !String(body.reason || "").trim()) fail("Give a reason for the correction or reversal");
  const data: Record<string, any> = entryKind === "REVERSAL" ? previous!.data
    : (kind === "SETUP" ? aifSetupSchema : kind === "TAX" ? aifTaxSchema : aifDistributionSchema).parse(body.data);
  if (kind !== "DISTRIBUTION") data.currency = (fund.currency || "INR").toUpperCase();
  const id = randomUUID();
  const identity = kind === "SETUP" ? "setup" : kind === "TAX"
    ? `${data.taxYear}:${data.reference.trim().toUpperCase()}:${data.character}`
    : `${data.reference.trim().toUpperCase()}:${data.receiptDate}`;
  if (entryKind === "ORIGINAL" && rows.some(row => row.kind === kind && row.identity === identity && row.entryKind === "ORIGINAL")) fail("This reference already exists; correct the saved entry instead", 409);
  if (data.attachmentId) {
    const [attachment] = await tx.select().from(peFundAttachments).where(and(
      eq(peFundAttachments.id, data.attachmentId), eq(peFundAttachments.tenantId, tenant),
      eq(peFundAttachments.portfolioId, fundId), eq(peFundAttachments.entityId, entityId)));
    if (!attachment) fail("Attachment does not belong to this fund and owner");
  }
  const candidate = { id, tenantId: tenant, entityId, portfolioId: fundId,
    actorUserId: actor, kind, entryKind, supersedesId: previous?.id || null, identity, data,
    reason: body.reason || null, cashFlowId: null as string | null, attachmentId: data.attachmentId || null, createdAt: new Date() };
  const active = activeAifRecords([...rows, candidate] as AifRecord[]);
  const setup = active.find(row => row.kind === "SETUP")?.data;
  if (!setup && active.some(row => row.kind !== "SETUP")) fail("Record a reviewed opening capital/units baseline first");
  const flows = await flowsFor(tx, tenant, fundId);
  const calls = activeCashFlows(flows, false).filter(row => ["INVESTMENT", "CONTRIBUTION"].includes(row.type) && setup && row.date > setup.baselineDate);
  const paid = setup ? (cents(setup.capitalPaid) + calls.reduce((n, row) => n + cents(row.amount), 0)) / 100 : undefined;
  const summary = aifSummary([...rows, candidate] as AifRecord[], paid);
  if (kind === "SETUP" && setup) {
    const capital = alternativesFundStatement({
      tenantId: tenant, scope: { entityId, currency: fund.currency || "INR", portfolioIds: [fundId] },
      valuationDate: [...flows.map(row => row.date), setup.baselineDate].sort().at(-1)!,
      value: null, purchase: { quantity: null, marketPrice: null, gainValue: null }, flows,
      records: [...rows, candidate] as (AifRecord & { cashFlowId: string | null })[],
    });
    if (capital.netInvested != null && capital.netInvested < 0) fail("The proposed baseline cannot cover recorded capital repayments");
  }
  if (summary.unitsHeld != null && summary.unitsHeld < -0.000001) fail("Cancelled units exceed the reviewed units");
  if (summary.allocations.some(row => row.unpaid < 0)) fail("Payment exceeds the earlier unpaid allocation");
  for (const payment of active.filter(row => row.kind === "DISTRIBUTION")) {
    if (payment.data.receiptDate < setup.baselineDate || payment.data.distributionDate < setup.baselineDate) fail("A payment predates the proposed baseline; review the opening rather than count history twice");
    for (const part of payment.data.components.filter((row: any) => row.kind === "PREVIOUS_INCOME")) {
      const allocation = summary.allocations.find(row => row.aliasIds.includes(part.allocationId));
      if (!allocation || allocation.date > payment.data.receiptDate) fail("The earlier income allocation is missing or dated after payment");
    }
  }
  if (kind === "DISTRIBUTION") {
    if (data.currency !== (fund.currency || "INR").toUpperCase()) fail("Distribution currency must match the fund");
    if (summary.unreturnedCapital < 0 && !data.capitalReviewReason?.trim()) fail("Capital returned exceeds contributed capital; enter a review reason");
    if (previous) {
      const addingBankEvidence = entryKind === "CORRECTION" && previous.data.bankTreatment === "NO_BANK_LINK"
        && data.bankTreatment === "ALREADY_IN_BALANCE";
      const locked = addingBankEvidence ? ["currency", "existingCashFlowId", "receiptDate", "netReceipt"]
        : ["currency", "bankAccountId", "bankTreatment", "existingCashFlowId"];
      if (locked.some(key => previous.data[key] !== data[key])) fail("Bank and linked-history identity cannot change; reverse and replace");
      if (addingBankEvidence && !previous.cashFlowId) fail("The original payout could not be found; review the ledger first", 409);
    }
    const flowParent = previous?.cashFlowId || data.existingCashFlowId;
    if (flowParent) {
      const source = flows.find(row => row.id === flowParent) || fail("Linked cash flow not found", 404);
      if (source.entityId !== entityId || source.currency !== data.currency ||
        source.entryKind === "REVERSAL" || flows.some(row => row.supersedesId === source!.id)) fail("Linked cash flow has changed or belongs to another scope", 409);
      if (!previous && (source.date !== data.receiptDate || cents(source.amount) !== cents(data.netReceipt) ||
        !["DISTRIBUTION", "INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT", "CAPITAL_DISTRIBUTION", "WITHDRAWAL"].includes(source.type))) fail("Linked cash flow must match the receipt date and amount");
      if (!previous && rows.some(row => row.cashFlowId === flowParent || row.data.existingCashFlowId === flowParent)) fail("Cash flow is already linked", 409);
    }
    const newNet = entryKind === "REVERSAL" ? 0 : data.netReceipt;
    const syntheticFlowId = `review:${id}`;
    const proposedFlow = { id: syntheticFlowId, tenantId: tenant, entityId, portfolioId: fundId,
      date: data.receiptDate, amount: data.netReceipt, currency: data.currency, type: "DISTRIBUTION",
      entryKind: entryKind === "REVERSAL" ? "REVERSAL" : flowParent ? "CORRECTION" : "ORIGINAL",
      supersedesId: flowParent || null };
    const capital = alternativesFundStatement({
      tenantId: tenant, scope: { entityId, currency: fund.currency || "INR", portfolioIds: [fundId] },
      valuationDate: [...flows.map(row => row.date), data.receiptDate, setup.baselineDate].sort().at(-1)!,
      value: null, purchase: { quantity: null, marketPrice: null, gainValue: null },
      flows: [...flows, proposedFlow],
      records: [...rows, { ...candidate, cashFlowId: syntheticFlowId }] as (AifRecord & { cashFlowId: string | null })[],
    });
    if (capital.netInvested != null && capital.netInvested < 0 && !data.capitalReviewReason?.trim()) fail("Capital returned exceeds contributed capital; enter a review reason");
    if (data.bankTreatment !== "NO_BANK_LINK") await bankRole(tx, () =>
      bankChange(tx, tenant, entityId, id, data as AifDistribution,
        (cents(newNet) - cents(previous?.data.netReceipt || 0)) / 100, !!previous));
    // Detailed receipts are STATEMENT evidence, not independently editable manual
    // rows. All cash-flow consumers still read this same authoritative PE ledger.
    const [savedFlow] = await tx.insert(manualAssetCashFlows).values({
      tenantId: tenant, entityId, assetClass: "PRIVATE_EQUITY", assetId: fundId,
      currency: data.currency, date: data.receiptDate, amount: String(data.netReceipt), type: "DISTRIBUTION",
      sourceType: "STATEMENT", entryKind: entryKind === "REVERSAL" ? "REVERSAL" : flowParent ? "CORRECTION" : "ORIGINAL",
      supersedesId: flowParent || null, actorUserId: actor, evidenceReference: `PE distribution: ${data.reference}`,
      description: `Fund receipt (${data.status.toLowerCase()}): ${data.reference}`,
    }).returning();
    candidate.cashFlowId = savedFlow.id;
  }
  const [saved] = await tx.insert(peFundRecords).values(candidate).returning();
  return saved;
}

function handle(res: any, error: any) {
  const status = error.code === "23505" ? 409 : error.status || (error.name === "ZodError" ? 400 : 500);
  res.status(status).json({ message: status === 500 ? "Fund accounting could not be saved. No partial entries were committed."
    : error.code === "23505" ? "This entry already exists or has changed; reload its history." : error.message });
}
export function registerPrivateEquityAccounting(app: Express) {
  app.get("/api/pe-aif/options", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant) return;
    try { res.json(await withTenantDbContext((req.user as any).id, tenant, async tx => {
      const owners = await tx.select().from(entities).where(eq(entities.tenantId, tenant));
      const funds = await tx.select().from(privateEquityFunds).where(eq(privateEquityFunds.tenantId, tenant));
      const banks = await bankRole(tx, () => tx.select().from(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenant)));
      return { writeReady: await peAccountingWriteReady(tx), entities: owners,
        portfolios: funds.map(fund => ({ ...fund, name: fund.fundName })),
        bankAccounts: banks.map(bank => ({ id: bank.id, entityId: bank.entityId, bankName: bank.bankName,
          name: bank.bankName, currency: bank.currency, accountNumberMasked: maskBankAccountNumber(bank.accountNumber),
          entityName: owners.find(owner => owner.id === bank.entityId)?.name || null })) };
    })); } catch (error) { handle(res, error); }
  });
  app.get("/api/pe-aif/statements", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant) return;
    try { res.json(await withTenantDbContext((req.user as any).id, tenant, async tx => {
      const funds = await tx.select().from(privateEquityFunds).where(eq(privateEquityFunds.tenantId, tenant));
      const result: Record<string, unknown> = {};
      for (const fund of funds) {
        const records = await tx.select().from(peFundRecords).where(where(tenant, fund.id));
        assertRecordScope(records, fund);
        if (!activeAifRecords(records as AifRecord[]).some(row => row.kind === "SETUP")) continue;
        const flows = await flowsFor(tx, tenant, fund.id);
        // Register statement dates do not prove a valuation date. Capital is
        // explicitly reported through the latest accounting record, separately.
        const dates = records.map(row => row.kind === "SETUP" ? row.data.baselineDate : row.kind === "TAX" ? row.data.date : row.data.receiptDate)
          .concat(flows.map(row => row.date)).filter(Boolean).sort();
        result[fund.id] = alternativesFundStatement({
          tenantId: tenant, scope: { entityId: fund.entityId, currency: fund.currency || "INR", portfolioIds: [fund.id] },
          valuationDate: dates.at(-1) || null, value: null,
          purchase: { quantity: null, marketPrice: null, gainValue: null }, flows,
          records: records as (AifRecord & { cashFlowId: string | null })[],
        });
      }
      return result;
    })); } catch (error) { handle(res, error); }
  });
  app.get("/api/pe-aif/:fundId", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant) return;
    try { res.json(await withTenantDbContext((req.user as any).id, tenant, tx =>
      readPeAccounting(tx, tenant, param(req.params.fundId), String(req.query.entityId || "")))); } catch (error) { handle(res, error); }
  });
  app.post("/api/pe-aif/:fundId/records", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant || !await checkTenantRole(req, res, tenant, "analyst")) return;
    try {
      const result = await withTenantDbContext((req.user as any).id, tenant, async tx => {
        if (!await peAccountingWriteReady(tx)) fail("Fund accounting access protections need to be applied before entry is enabled", 503);
        return savePeAccounting(tx, tenant, (req.user as any).id, param(req.params.fundId), req.body);
      });
      res.status(201).json(result);
    } catch (error) { handle(res, error); }
  });
  app.post("/api/pe-aif/:fundId/attachments", upload.single("file"), async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant || !await checkTenantRole(req, res, tenant, "analyst")) return;
    try {
      if (!req.file || !["application/pdf", "image/png", "image/jpeg"].includes(req.file.mimetype)) fail("Upload a PDF, PNG or JPEG up to 5 MB");
      const result = await withTenantDbContext((req.user as any).id, tenant, async tx => {
        if (!await peAccountingWriteReady(tx)) fail("Fund accounting access protections need to be applied before uploading evidence", 503);
        const fund = await parent(tx, tenant, param(req.params.fundId), String(req.body.entityId));
        const [saved] = await tx.insert(peFundAttachments).values({ tenantId: tenant, entityId: fund.entityId!,
          portfolioId: fund.id, actorUserId: (req.user as any).id, fileName: req.file!.originalname,
          mimeType: req.file!.mimetype, fileData: req.file!.buffer }).returning({ id: peFundAttachments.id });
        return saved;
      });
      res.status(201).json(result);
    } catch (error) { handle(res, error); }
  });
  app.get("/api/pe-aif/attachments/:id", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant) return;
    try {
      const [file] = await withTenantDbContext((req.user as any).id, tenant, tx => tx.select().from(peFundAttachments)
        .where(and(eq(peFundAttachments.id, param(req.params.id)), eq(peFundAttachments.tenantId, tenant))));
      if (!file) fail("Not found", 404);
      res.setHeader("Content-Type", file.mimeType); res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
      res.send(file.fileData);
    } catch (error) { handle(res, error); }
  });
  app.get("/api/pe-aif/:fundId/export", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant) return;
    try {
      const result = await withTenantDbContext((req.user as any).id, tenant, tx =>
        readPeAccounting(tx, tenant, param(req.params.fundId), String(req.query.entityId || "")));
      const cell = (v: unknown) => `"${String(v ?? "").replace(/^[=+@-]/, "'$&").replace(/"/g, '""')}"`;
      const lines = [["Record", "Kind", "Action", "Supersedes", "Actor", "Recorded", "Reason", "Evidence"],
        ...result.records.map(row => [row.id, row.kind, row.entryKind, row.supersedesId, row.actorUserId, row.createdAt, row.reason, JSON.stringify(row.data)])];
      res.type("text/csv").attachment("private-equity-accounting.csv").send(lines.map(row => row.map(cell).join(",")).join("\r\n"));
    } catch (error) { handle(res, error); }
  });
}
