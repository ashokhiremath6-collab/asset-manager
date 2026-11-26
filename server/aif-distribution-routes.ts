import type { Express } from "express";
import { randomUUID } from "node:crypto";
import multer from "multer";
import { and, eq, sql, desc } from "drizzle-orm";
import { aifRecords, aifAttachments, portfolios, entities, bankCashAccounts, bankCashBalances, pmsCashFlows } from "@shared/schema";
import { aifDistributionSchema, aifSetupSchema, aifTaxSchema, activeAifRecords, aifSummary, cents, reconciliation, type AifRecord, type AifDistribution } from "@shared/aif-distributions";
import { storage } from "./storage";
import { maskBankAccountNumber } from "@shared/bank-account-option";
import { resolveActiveTenantId, checkTenantRole, withTenantDbContext, type TenantDbTx } from "./tenantContext";
import { alternativesFundStatement } from "./alternatives-fund-statement";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const fail = (message: string, status = 400): never => { throw Object.assign(new Error(message), { status }); };
const param = (value: string | string[]) => Array.isArray(value) ? value[0] : value;
const scopeWhere = (tenant: string, entity: string, portfolio: string) => and(eq(aifRecords.tenantId, tenant), eq(aifRecords.entityId, entity), eq(aifRecords.portfolioId, portfolio));
async function aifWriteReady(tx: TenantDbTx) {
  const [row] = (await tx.execute(sql`SELECT
    (SELECT count(*)=2 FROM pg_class WHERE relname IN ('aif_records','aif_attachments') AND relrowsecurity AND relforcerowsecurity)
    AND (SELECT count(*)=3 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled='O'
      AND (tgname='aif_evidence_guard' AND tgrelid IN (to_regclass('aif_records'),to_regclass('aif_attachments'))
        OR tgname='aif_cash_flow_guard' AND tgrelid=to_regclass('pms_cash_flows'))) AS ready`)).rows as any[];
  return row?.ready === true;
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
async function parent(tx: TenantDbTx, tenant: string, entity: string, portfolio: string) {
  const [p] = await tx.select().from(portfolios).where(and(eq(portfolios.id, portfolio), eq(portfolios.tenantId, tenant)));
  const [e] = await tx.select().from(entities).where(and(eq(entities.id, entity), eq(entities.tenantId, tenant)));
  if (!p || !e || p.type !== "ALTERNATIVES" || (p.entityId && p.entityId !== entity)) fail("Investment or owner not found", 404);
  const snaps = await storage.getSnapshotsByPortfolio(portfolio, tx);
  if (!p.entityId && snaps[0]) {
    const holdings = await storage.getHoldingsBySnapshot(snaps[0].id, tx);
    const owners = new Set(holdings.map(h => h.entityId).filter(Boolean));
    if (owners.size && (owners.size !== 1 || !owners.has(entity))) fail("Select the investment's recorded owner");
  }
  return { p, nav: snaps[0] ? { date: snaps[0].asOfDate, value: snaps[0].totalValue } : null };
}
function handleError(res: any, error: any) {
  if (error.code === "23505") { res.status(409).json({ message: "Duplicate reference/payment or an already-corrected entry. Review the existing record and use a correction; nothing was discarded." }); return; }
  res.status(error.status || (error.name === "ZodError" ? 400 : 500)).json({ message: error.status || error.name === "ZodError" ? error.message : "AIF operation failed; no partial accounting changes were saved." });
}
export async function readAif(tx: TenantDbTx, tenant: string, entity: string, portfolio: string, projectReviewedCapital = true) {
  const { p, nav } = await parent(tx, tenant, entity, portfolio);
  const records = await tx.select().from(aifRecords).where(scopeWhere(tenant, entity, portfolio)).orderBy(aifRecords.createdAt);
  const flows = (await storage.getPmsCashFlows(portfolio, tx)).filter(f => !f.entityId || f.entityId === entity);
  const activeFlows = activeAifRecords(flows.map(f => ({ ...f, kind: "DISTRIBUTION", data: {}, entityId: f.entityId || "" })) as any);
  const setup = activeAifRecords(records as AifRecord[]).find(r => r.kind === "SETUP")?.data;
  const paid = setup ? setup.capitalPaid + activeFlows.filter(f => ["CONTRIBUTION", "INVESTMENT"].includes((f as any).type) && (f as any).date > setup.baselineDate)
    .reduce((n, f) => n + Number((f as any).amount), 0) : undefined;
  const summary = aifSummary(records as AifRecord[], paid);
  // Read-only presentation; retain the existing original-evidence write guards.
  const throughDate = flows.map(f => f.date).sort().at(-1) || null;
  const capital = projectReviewedCapital ? alternativesFundStatement({
    tenantId: tenant, scope: { entityId: entity, currency: p.currency || "INR", portfolioIds: [portfolio] },
    valuationDate: throughDate, value: null,
    purchase: { quantity: null, marketPrice: null, gainValue: null }, flows,
    records: records as Parameters<typeof alternativesFundStatement>[0]["records"],
  }) : null;
  const displayedSummary = capital?.capitalBasis ? {
    ...summary, capitalPaid: capital.called, capitalReturned: capital.returned, unreturnedCapital: capital.netInvested,
  } : summary;
  return { records, summary: displayedSummary, nav, cashFlows: activeFlows,
    capitalBasis: capital?.capitalBasis ? `${capital.capitalBasis} Includes transactions through ${throughDate}.` : null };
}
export async function saveAifRecord(tx: TenantDbTx, tenant: string, actor: string, portfolio: string, body: any) {
  const entity = String(body.entityId || "");
  await parent(tx, tenant, entity, portfolio);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`aif:${tenant}:${entity}:${portfolio}`},0))`);
  const rows = await tx.select().from(aifRecords).where(scopeWhere(tenant, entity, portfolio));
  const kind = body.kind;
  if (!["SETUP", "DISTRIBUTION", "TAX"].includes(kind)) fail("Unknown AIF record kind");
  const entryKind = body.entryKind || "ORIGINAL";
  if (!["ORIGINAL", "CORRECTION", "REVERSAL"].includes(entryKind)) fail("Unknown audit action");
  const previous = body.supersedesId ? rows.find(r => r.id === body.supersedesId) : undefined;
  if (entryKind !== "ORIGINAL" && (!previous || previous.kind !== kind || previous.entryKind === "REVERSAL" || rows.some(r => r.supersedesId === previous.id))) fail("Correction parent is missing or stale", 409);
  if (entryKind === "ORIGINAL" && body.supersedesId) fail("Original entries cannot supersede another entry");
  if (entryKind !== "ORIGINAL" && !String(body.reason || "").trim()) fail("Give an audit reason for the correction/reversal");
  const data: Record<string, any> = entryKind === "REVERSAL" ? previous!.data :
    (kind === "SETUP" ? aifSetupSchema : kind === "TAX" ? aifTaxSchema : aifDistributionSchema).parse(body.data);
  const id = randomUUID();
  const identity = kind === "SETUP" ? "setup" : kind === "TAX" ? `${data.taxYear}:${data.reference.trim().toUpperCase()}:${data.character}` :
    `${data.reference.trim().toUpperCase()}:${data.receiptDate}`;
  if (entryKind === "ORIGINAL" && rows.some(r => r.kind === kind && r.identity === identity && r.entryKind === "ORIGINAL")) fail("This payment/reference already exists. Review and correct the existing entry.", 409);
  if (previous && kind === "DISTRIBUTION") {
    const addingBankEvidence = entryKind === "CORRECTION" && previous.data.bankTreatment === "NO_BANK_LINK" && data.bankTreatment === "ALREADY_IN_BALANCE";
    const locked = addingBankEvidence ? ["currency", "existingCashFlowId", "receiptDate", "netReceipt"] : ["currency", "bankAccountId", "bankTreatment", "existingCashFlowId"];
    if (locked.some(key => previous.data[key] !== data[key])) {
      fail(addingBankEvidence ? "Link the existing bank credit without changing the saved receipt date, amount, currency or investment payout."
        : "Bank, currency and linked-history identity cannot change in place. Reverse and record a reviewed replacement.");
    }
    if (addingBankEvidence && !previous.cashFlowId) fail("The original investment payout could not be found. Review the ledger before linking bank evidence.", 409);
  }
  if (data.attachmentId) {
    const [a] = await tx.select({ id: aifAttachments.id }).from(aifAttachments).where(and(eq(aifAttachments.id, data.attachmentId), eq(aifAttachments.tenantId, tenant), eq(aifAttachments.entityId, entity), eq(aifAttachments.portfolioId, portfolio)));
    if (!a) fail("Attachment does not belong to this owner/investment", 404);
  }
  const candidate = { id, tenantId: tenant, entityId: entity, portfolioId: portfolio, actorUserId: actor,
    kind, entryKind, supersedesId: previous?.id || null, identity, data, reason: body.reason || null,
    attachmentId: data.attachmentId || null, cashFlowId: null as string | null, createdAt: new Date() };
  const before = await readAif(tx, tenant, entity, portfolio, false);
  const paid = kind === "SETUP" && entryKind !== "REVERSAL" ? data.capitalPaid + before.cashFlows
    .filter(f => ["INVESTMENT","CONTRIBUTION"].includes((f as any).type) && (f as any).date > data.baselineDate)
    .reduce((sum,f) => sum + Number((f as any).amount),0) : kind === "SETUP" ? undefined : before.summary.capitalPaid ?? undefined;
  const after = aifSummary([...rows, candidate] as AifRecord[], paid);
  if (kind !== "SETUP" && !activeAifRecords(rows as AifRecord[]).some(r => r.kind === "SETUP")) fail("Set up the reviewed capital/units baseline and accounting policy first");
  if (after.unitsHeld != null && after.unitsHeld < -0.000001) fail("Cancelled units exceed tracked units");
  if (after.allocations.some(a => a.unpaid < 0)) fail("Payment exceeds the earlier allocated income still unpaid");
  for (const payment of activeAifRecords([...rows, candidate] as AifRecord[]).filter(r => r.kind === "DISTRIBUTION")) {
    for (const component of payment.data.components.filter((c: any) => c.kind === "PREVIOUS_INCOME")) {
      if (!after.allocations.some(a => a.aliasIds.includes(component.allocationId))) fail("A paid prior-income allocation cannot be removed; correct or reverse its linked payment first");
    }
  }
  if (kind === "SETUP" && after.unreturnedCapital < 0) fail("The proposed baseline cannot cover the recorded capital returned");
  if (kind === "SETUP" && entryKind === "REVERSAL" && activeAifRecords(rows as AifRecord[]).some(r => r.kind !== "SETUP")) fail("Reverse dependent AIF entries before reversing their opening baseline");
  if (kind === "TAX" && entryKind === "REVERSAL" && rows.some(r => activeAifRecords(rows as AifRecord[]).includes(r as AifRecord) && r.kind === "DISTRIBUTION" && r.data.components.some((c: any) => c.allocationId === previous!.id))) fail("Reverse or correct linked prior-income payments before reversing their allocation");
  if (kind === "DISTRIBUTION") {
    const setup = activeAifRecords(rows as AifRecord[]).find(r => r.kind === "SETUP")!.data;
    const [p] = await tx.select().from(portfolios).where(eq(portfolios.id, portfolio));
    if (data.currency !== (p.currency || "INR").toUpperCase()) fail("Distribution currency must match investment currency");
    if (data.distributionDate < setup.baselineDate || data.receiptDate < setup.baselineDate) fail("Payment predates the reviewed opening baseline; review the baseline rather than double-counting history");
    if (after.unreturnedCapital < 0 && !data.capitalReviewReason?.trim()) fail("Capital returned exceeds contributed capital. An explicit review reason is required");
    for (const c of data.components.filter((c: any) => c.kind === "PREVIOUS_INCOME")) {
      const allocation = before.summary.allocations.find(a => a.id === c.allocationId || a.aliasIds.includes(c.allocationId));
      if (!allocation) fail("Earlier tax allocation not found in this owner/investment");
      if (allocation.date > data.receiptDate) fail("Earlier allocated income must be supported by an allocation dated on or before the cash receipt");
    }
    const oldNet = previous && previous.entryKind !== "REVERSAL" ? previous.data.netReceipt : 0;
    const newNet = entryKind === "REVERSAL" ? 0 : data.netReceipt;
    const delta = (cents(newNet) - cents(oldNet)) / 100;
    if (data.bankTreatment !== "NO_BANK_LINK") {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`bank:${tenant}:${data.bankAccountId}`},0))`);
      await bankRole(tx, async () => {
        const [bank] = await tx.select().from(bankCashAccounts).where(and(eq(bankCashAccounts.id, data.bankAccountId), eq(bankCashAccounts.tenantId, tenant), eq(bankCashAccounts.entityId, entity)));
        if (!bank || bank.currency !== data.currency || bank.reclassifiedAt) fail("Bank account must belong to the same owner and currency");
        if (data.bankTreatment === "NEW_CREDIT" && delta) {
          const [latest] = await tx.select().from(bankCashBalances).where(and(eq(bankCashBalances.tenantId, tenant), eq(bankCashBalances.accountId, bank.id))).orderBy(desc(bankCashBalances.balanceDate), desc(bankCashBalances.createdAt)).limit(1);
          if (!latest) fail("Record an opening bank balance before adding a receipt");
          if (!previous && data.receiptDate < latest.balanceDate) fail("A later bank balance already exists. If it includes this receipt, select Already in balance and reference its evidence; otherwise reconcile the bank first.");
          const balance = Number(latest.latestBalance) + delta;
          if (balance < 0) fail("This reversal/correction would make bank cash negative; review the bank evidence");
          await tx.insert(bankCashBalances).values({ tenantId: tenant, accountId: bank.id,
            balanceDate: latest.balanceDate > data.receiptDate ? latest.balanceDate : data.receiptDate,
            latestBalance: balance.toFixed(2), source: "aif_distribution", statementHash: `aif:${id}`, createdAt: sql`clock_timestamp()` });
        }
      });
    }
    let flowParent = previous?.cashFlowId || data.existingCashFlowId;
    let sourceFlow: any = null;
    if (flowParent) {
      [sourceFlow] = await tx.select().from(pmsCashFlows).where(and(eq(pmsCashFlows.id, flowParent), eq(pmsCashFlows.tenantId, tenant), eq(pmsCashFlows.portfolioId, portfolio))).for("update");
      if (!sourceFlow || (sourceFlow.entityId && sourceFlow.entityId !== entity) || sourceFlow.entryKind === "REVERSAL") fail("Existing cash-flow receipt not found", 404);
      const [child] = await tx.select().from(pmsCashFlows).where(eq(pmsCashFlows.supersedesId, flowParent)).limit(1);
      if (child) fail("The linked cash flow has already changed; refresh before saving", 409);
      if (!previous && (sourceFlow.date !== data.receiptDate || cents(sourceFlow.amount) !== cents(data.netReceipt) || sourceFlow.currency !== data.currency || !["DISTRIBUTION","INTEREST","DIVIDEND","PRINCIPAL_REPAYMENT","CAPITAL_DISTRIBUTION","WITHDRAWAL"].includes(sourceFlow.type))) fail("Existing cash flow must match the actual receipt date, currency and net amount");
      if (!previous && rows.some(r => r.cashFlowId === flowParent || r.data.existingCashFlowId === flowParent)) fail("Cash flow is already linked to an AIF receipt", 409);
    }
    await tx.execute(sql`SELECT set_config('app.aif_operation', ${id}, true)`);
    const [flow] = await tx.insert(pmsCashFlows).values({
      ...(sourceFlow ? { fundGroupKey: sourceFlow.fundGroupKey } : {}),
      tenantId: tenant, portfolioId: portfolio, entityId: entity, actorUserId: actor,
      date: data.receiptDate, amount: newNet || data.netReceipt, currency: data.currency,
      type: "DISTRIBUTION", sourceType: "MANUAL", entryKind: entryKind === "REVERSAL" ? "REVERSAL" : flowParent ? "CORRECTION" : "ORIGINAL",
      supersedesId: flowParent, grossAmount: reconciliation(data as AifDistribution).gross || null, withholdingTax: data.withholding,
      evidenceIdentity: `aif:${id}`, evidenceReference: data.reference,
      evidenceMetadata: { aifRecordId: id, status: data.status, components: data.components, grossVersusNet: "XIRR uses the recorded net receipt; gross components and bank reconciliation are separate evidence." },
      description: `AIF ${data.status.toLowerCase()} receipt: ${data.reference}`,
    }).returning();
    candidate.cashFlowId = flow.id;
  }
  const [saved] = await tx.insert(aifRecords).values(candidate).returning();
  return saved;
}
export function registerAifDistributionRoutes(app: Express) {
  app.get("/api/aif/options", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant) return;
    try { res.json(await withTenantDbContext((req.user as any).id, tenant, async tx => {
      const tenantEntities = await tx.select().from(entities).where(eq(entities.tenantId, tenant));
      const ownerNames = new Map(tenantEntities.map(entity => [entity.id, entity.name]));
      const banks = await bankRole(tx, () => tx.select({ id: bankCashAccounts.id, entityId: bankCashAccounts.entityId, name: bankCashAccounts.bankName, bankName: bankCashAccounts.bankName, currency: bankCashAccounts.currency, accountNumber: bankCashAccounts.accountNumber }).from(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenant)));
      return {
        writeReady: await aifWriteReady(tx),
        entities: tenantEntities,
        portfolios: await tx.select().from(portfolios).where(and(eq(portfolios.tenantId, tenant), eq(portfolios.type, "ALTERNATIVES"))),
        bankAccounts: banks.map(({ accountNumber, ...bank }) => ({
          ...bank,
          accountNumberMasked: maskBankAccountNumber(accountNumber),
          entityName: ownerNames.get(bank.entityId) || null,
        })),
      };
    })); } catch (e) { handleError(res, e); }
  });
  app.get("/api/aif/:portfolioId", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant) return;
    try { res.json(await withTenantDbContext((req.user as any).id, tenant, tx => readAif(tx, tenant, String(req.query.entityId || ""), param(req.params.portfolioId)))); } catch(e) { handleError(res,e); }
  });
  app.post("/api/aif/:portfolioId/records", async (req, res) => {
    const tenant = await resolveActiveTenantId(req, res); if (!tenant || !await checkTenantRole(req,res,tenant,"analyst")) return;
    try {
      const saved = await withTenantDbContext((req.user as any).id,tenant,async tx => {
        if (!await aifWriteReady(tx)) fail("Apply the included AIF migration/security guards before recording financial entries",503);
        return saveAifRecord(tx,tenant,(req.user as any).id,param(req.params.portfolioId),req.body);
      });
      res.status(201).json(saved);
    } catch(e) { handleError(res,e); }
  });
  app.post("/api/aif/:portfolioId/attachments", upload.single("file"), async (req,res) => {
    const tenant = await resolveActiveTenantId(req,res); if (!tenant || !await checkTenantRole(req,res,tenant,"analyst")) return;
    try {
      if (!req.file || !["application/pdf","image/png","image/jpeg"].includes(req.file.mimetype)) fail("Upload a PDF, PNG or JPEG up to 5 MB");
      const result = await withTenantDbContext((req.user as any).id,tenant,async tx => {
        await parent(tx,tenant,String(req.body.entityId),param(req.params.portfolioId));
        const [saved] = await tx.insert(aifAttachments).values({tenantId:tenant,entityId:String(req.body.entityId),portfolioId:param(req.params.portfolioId),actorUserId:(req.user as any).id,fileName:req.file!.originalname,mimeType:req.file!.mimetype,fileData:req.file!.buffer}).returning({id:aifAttachments.id});
        return saved;
      }); res.status(201).json(result);
    } catch(e) { handleError(res,e); }
  });
  app.get("/api/aif/attachments/:id", async (req,res) => {
    const tenant = await resolveActiveTenantId(req,res); if (!tenant) return;
    try {
      const [file] = await withTenantDbContext((req.user as any).id,tenant,tx => tx.select().from(aifAttachments).where(and(eq(aifAttachments.id,param(req.params.id)),eq(aifAttachments.tenantId,tenant))));
      if (!file) fail("Not found",404);
      res.setHeader("Content-Type",file.mimeType); res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("Content-Disposition",`attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`); res.send(file.fileData);
    } catch(e) { handleError(res,e); }
  });
  app.get("/api/aif/:portfolioId/export", async (req,res) => {
    const tenant = await resolveActiveTenantId(req,res); if (!tenant) return;
    try {
      const result = await withTenantDbContext((req.user as any).id,tenant,tx => readAif(tx,tenant,String(req.query.entityId || ""),param(req.params.portfolioId)));
      const cell = (v:any) => `"${String(v ?? "").replace(/^[=+@-]/,"'$&").replace(/\"/g,'""')}"`;
      const header = ["Record ID","Entity","Investment","Kind","Audit action","Supersedes","Date","Reference","Currency","Status","Component","Tax character","Component amount","TDS (once per record)","Deductions (once per record)","Net cash (once per record)","Unresolved difference","Tax year","Prior allocation","Actor","Recorded at","Reason","Allocated loss","Units cancelled","Unit cost","Tax certificate","Bank evidence","Unresolved reason"];
      const lines = result.records.flatMap(r => {
        const d = r.data; const parts = r.kind === "DISTRIBUTION" ? d.components.length ? d.components : [{kind:"UNCLASSIFIED",amount:null}] : [{kind:r.kind,amount:d.income,character:d.character}];
        return parts.map((c:any,i:number) => [r.id,r.entityId,r.portfolioId,r.kind,r.entryKind,r.supersedesId,d.receiptDate||d.date||d.baselineDate,d.reference,d.currency,d.status,c.kind,c.character,c.amount,i===0?d.withholding:"",i===0?d.deductions:"",i===0?d.netReceipt:"",i===0&&r.kind === "DISTRIBUTION" ? reconciliation(d as any).difference : "",d.taxYear,c.allocationId,r.actorUserId,r.createdAt,r.reason,i===0?d.loss:"",i===0?d.cancelledUnits:"",d.unitCost,d.taxReference,d.bankEvidence,d.unresolvedReason].map(cell).join(","));
      });
      res.type("text/csv").attachment("aif-component-audit-ledger.csv").send([header.map(cell).join(","),...lines].join("\r\n"));
    } catch(e) { handleError(res,e); }
  });
}
