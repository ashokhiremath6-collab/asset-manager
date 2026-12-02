import type { Express, Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { entities, sipSchedules } from "@shared/schema";
import { normalizedFolio, projectSipInstalments, sipScheduleInput, sipSchedulePatch, validateSipDates } from "@shared/sip-schedules";
import { checkTenantRole, hasRole, resolveActiveTenantId, withTenantDbContext, type TenantDbTx } from "./tenantContext";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { storage } from "./storage";

const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata",
  year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toUpperCase();

async function validateOwnerAndOverlap(tx: TenantDbTx, tenantId: string,
  input: typeof sipSchedules.$inferInsert, excludeId?: string) {
  const [owner] = await tx.select().from(entities).where(and(eq(entities.tenantId, tenantId), eq(entities.id, input.entityId)));
  if (!owner) throw new Error("Choose an investing entity in this workspace.");
  const existing = await tx.select().from(sipSchedules).where(eq(sipSchedules.tenantId, tenantId));
  const overlap = existing.find(row => row.id !== excludeId &&
    row.entityId === input.entityId && normalizedFolio(row.folio) === normalizedFolio(input.folio) &&
    row.plan === input.plan && row.option === input.option &&
    ((row.isin && input.isin && row.isin === input.isin) || nameKey(row.schemeName) === nameKey(input.schemeName)) &&
    row.startDate <= (input.endDate || "9999-12-31") && input.startDate <= (row.endDate || "9999-12-31"));
  if (overlap) throw new Error("An overlapping SIP schedule already exists for this investor, fund and folio. Edit that schedule instead of creating a duplicate.");
}

export function registerSipScheduleRoutes(app: Express) {
  const fail = (res: Response, error: unknown) => res.status(400).json({
    message: error instanceof Error ? error.message : "The SIP schedule could not be saved.",
  });
  async function scope(req: Request, res: Response, write = false) {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId || (write && !await checkTenantRole(req, res, tenantId, "analyst"))) return null;
    res.setHeader("Cache-Control", "private, no-store");
    return { tenantId, userId: (req.user as any).id as string };
  }
  app.get("/api/sip-schedules", async (req, res) => {
    const context = await scope(req, res); if (!context) return;
    try {
      const { tenantId, userId } = context;
      const canEdit = await hasRole(userId, tenantId, "analyst");
      const result = await withTenantDbContext(userId, tenantId, async tx => {
        const schedules = await tx.select().from(sipSchedules).where(eq(sipSchedules.tenantId, tenantId));
        const owners = await tx.select({ id: entities.id, name: entities.name }).from(entities).where(eq(entities.tenantId, tenantId));
        const trades = selectCurrentLedgerVersions(await storage.getTradeTransactions(tenantId, tx));
        return { canEdit, entities: owners, schedules: schedules.map(schedule => ({
          ...schedule, plan: schedule.plan as "DIRECT" | "REGULAR",
          option: schedule.option as "GROWTH" | "IDCW",
          status: schedule.status as "ACTIVE" | "PAUSED",
          ownerName: owners.find(owner => owner.id === schedule.entityId)?.name || "Owner unavailable",
          instalments: projectSipInstalments({
            ...schedule, plan: schedule.plan as "DIRECT" | "REGULAR",
            option: schedule.option as "GROWTH" | "IDCW", status: schedule.status as "ACTIVE" | "PAUSED",
          }, trades.filter(trade => /^(?:mutual_fund|MUTUAL_FUND|EQUITY_MF)$/.test(trade.assetType || "") &&
            (trade.currency || "INR") === "INR"), todayIst()),
        })) };
      });
      res.json(result);
    } catch (error) { fail(res, error); }
  });
  app.post("/api/sip-schedules", async (req, res) => {
    const context = await scope(req, res, true); if (!context) return;
    try {
      const input = sipScheduleInput.parse(req.body);
      validateSipDates(input);
      const { tenantId, userId } = context;
      const saved = await withTenantDbContext(userId, tenantId, async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sip-schedules:${tenantId}`}))`);
        const values = { ...input, folio: normalizedFolio(input.folio), isin: input.isin || null,
          tenantId, status: "ACTIVE" };
        await validateOwnerAndOverlap(tx, tenantId, values);
        const [row] = await tx.insert(sipSchedules).values({
          ...values, audit: [{ action: "CREATE", userId, at: new Date().toISOString(), after: input }],
        }).returning();
        return row;
      });
      res.status(201).json(saved);
    } catch (error) { fail(res, error); }
  });
  app.patch("/api/sip-schedules/:id", async (req, res) => {
    const context = await scope(req, res, true); if (!context) return;
    try {
      const patch = sipSchedulePatch.parse(req.body);
      const { tenantId, userId } = context;
      const result = await withTenantDbContext(userId, tenantId, async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sip-schedules:${tenantId}`}))`);
        const [existing] = await tx.select().from(sipSchedules).where(and(
          eq(sipSchedules.id, String(req.params.id)), eq(sipSchedules.tenantId, tenantId)));
        if (!existing) return { status: 404, body: { message: "SIP schedule not found in this workspace." } };
        if (patch.version !== existing.version)
          return { status: 409, body: { message: "The schedule changed. Refresh and review it before saving again." } };
        const { version: _, status, ...fields } = patch;
        const next = { ...existing, ...fields, folio: normalizedFolio(fields.folio || existing.folio),
          status: status || existing.status, version: existing.version + 1, updatedAt: new Date(),
          pausedOn: status === "PAUSED" ? todayIst() : status === "ACTIVE" ? null : existing.pausedOn };
        const reviewed = sipScheduleInput.parse(Object.fromEntries(Object.keys(sipScheduleInput.shape)
          .map(key => [key, next[key as keyof typeof next]])));
        validateSipDates(reviewed);
        await validateOwnerAndOverlap(tx, tenantId, next, existing.id);
        const { audit: _audit, ...before } = existing;
        const { audit: _nextAudit, ...after } = next;
        const [saved] = await tx.update(sipSchedules).set({
          ...next, audit: [...(Array.isArray(existing.audit) ? existing.audit : []),
            { action: "UPDATE", userId, at: new Date().toISOString(), before, after }],
        }).where(and(eq(sipSchedules.id, existing.id), eq(sipSchedules.tenantId, tenantId))).returning();
        return { status: 200, body: saved };
      });
      res.status(result.status).json(result.body);
    } catch (error) { fail(res, error); }
  });
}
