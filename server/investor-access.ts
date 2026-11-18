import type { Express, Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { entities, investorAccessLinks, tenantMembers, users } from "@shared/schema";
import { checkTenantRole, hasRole, resolveActiveTenantId, withTenantDbContext } from "./tenantContext";
import { canOpenInvestorLink } from "./investor-access-policy";
import { readInvestorPortfolio } from "./investor-portfolio";
import type { InvestorStockPricing } from "./investor-stock-valuation";

const draftSchema = z.object({ entityId: z.string().uuid(), label: z.string().trim().min(1).max(100) }).strict();
const updateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("enable"), username: z.string().trim().min(1).max(150) }).strict(),
  z.object({ action: z.literal("revoke") }).strict(),
]);
const idSchema = z.string().uuid();

export function registerInvestorAccessRoutes(app: Express, stockPricing?: () => Promise<InvestorStockPricing>) {
  const safe = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Vary", "Cookie");
    if (!req.isAuthenticated() || !req.user) return res.status(401).json({ message: "Sign in to continue." });
    try { await fn(req, res); }
    catch (error: any) {
      console.error("[investor-access]", error.name);
      res.status(500).json({ message: "Investor access could not be loaded. No access was changed." });
    }
  };
  async function management(req: Request, res: Response) {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId || !await checkTenantRole(req, res, tenantId, "admin")) return null;
    return tenantId;
  }

  app.get("/api/investor-access", safe(async (req, res) => {
    const tenantId = await management(req, res); if (!tenantId) return;
    const links = await withTenantDbContext(req.user!.id, tenantId, tx => tx.select({
      id: investorAccessLinks.id, label: investorAccessLinks.label, entityId: investorAccessLinks.entityId,
      status: investorAccessLinks.status, username: users.username,
    }).from(investorAccessLinks).leftJoin(users, eq(users.id, investorAccessLinks.recipientUserId))
      .where(eq(investorAccessLinks.tenantId, tenantId)));
    res.json(links.map(link => ({ ...link, path: `/investor/${link.id}` })));
  }));

  app.post("/api/investor-access", safe(async (req, res) => {
    const tenantId = await management(req, res); if (!tenantId) return;
    const parsed = draftSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Choose an investment owner and a display name." });
    const result = await withTenantDbContext(req.user!.id, tenantId, async tx => {
      const [entity] = await tx.select({ id: entities.id }).from(entities)
        .where(and(eq(entities.id, parsed.data.entityId), eq(entities.tenantId, tenantId)));
      if (!entity) return null;
      const [link] = await tx.insert(investorAccessLinks).values({
        ...parsed.data, tenantId, createdBy: req.user!.id, status: "draft",
      }).returning({ id: investorAccessLinks.id });
      return link;
    });
    if (!result) return res.status(400).json({ message: "That investment owner is not in this workspace." });
    res.status(201).json({ ...result, path: `/investor/${result.id}`, status: "draft" });
  }));

  app.patch("/api/investor-access/:id", safe(async (req, res) => {
    const tenantId = await management(req, res); if (!tenantId) return;
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success || !idSchema.safeParse(req.params.id).success) return res.status(400).json({ message: "Invalid access change." });
    const result = await withTenantDbContext(req.user!.id, tenantId, async tx => {
      const [link] = await tx.select().from(investorAccessLinks)
        .where(and(eq(investorAccessLinks.id, String(req.params.id)), eq(investorAccessLinks.tenantId, tenantId))).for("update");
      if (!link) return { status: 404, message: "Access link not found." };
      if (parsed.data.action === "revoke") {
        await tx.update(investorAccessLinks).set({ status: "revoked", updatedAt: new Date() }).where(eq(investorAccessLinks.id, link.id));
        return { status: 200, message: "Access revoked. The account remains restricted." };
      }
      const [target] = await tx.select().from(users).where(eq(users.username, parsed.data.username)).for("update");
      if (!target) return { status: 400, message: "Ask the recipient to create an app account first, then enter its exact username." };
      if (target.id === req.user!.id || target.isSystemAdmin) return { status: 409, message: "Your own account and system administrators cannot be restricted." };
      const memberships = await tx.select({ id: tenantMembers.id }).from(tenantMembers).where(eq(tenantMembers.userId, target.id));
      if (memberships.length) return { status: 409, message: "This account already has workspace membership. Use a separate restricted account; existing access will not be changed." };
      if (link.recipientUserId && link.recipientUserId !== target.id) return { status: 409, message: "A link cannot be reassigned to a different person. Create a new draft." };
      // No regular membership is created. This flag is never cleared on revoke.
      await tx.update(users).set({ investorOnly: true }).where(eq(users.id, target.id));
      await tx.update(investorAccessLinks).set({
        recipientUserId: target.id, status: "active", updatedAt: new Date(),
      }).where(eq(investorAccessLinks.id, link.id));
      return { status: 200, message: "Read-only investor access enabled." };
    });
    res.status(result.status).json({ message: result.message });
  }));

  const view = safe(async (req, res) => {
    const user = req.user as any;
    const id = req.params.id;
    if (id && !idSchema.safeParse(id).success) return res.status(404).json({ message: "Investor view unavailable." });
    let ownerTenant: string | null = null;
    if (!user.investorOnly) {
      ownerTenant = await resolveActiveTenantId(req, res);
      if (!ownerTenant) return;
      if (!await hasRole(user.id, ownerTenant, "admin")) return res.status(404).json({ message: "Investor view unavailable." });
    }
    // This context can only select the recipient's own grant, or the manager's
    // current-workspace grants. It never grants portfolio-table access.
    const link = await db.transaction(async tx => {
      await tx.execute(sql`select set_config('app.current_user_id', ${user.id}, true), set_config('app.active_tenant_id', ${ownerTenant || ""}, true)`);
      const clauses = user.investorOnly
        ? [eq(investorAccessLinks.recipientUserId, user.id)]
        : [eq(investorAccessLinks.tenantId, ownerTenant!)];
      if (id) clauses.push(eq(investorAccessLinks.id, String(id)));
      const [row] = await tx.select().from(investorAccessLinks).where(and(...clauses)).limit(1);
      return row;
    });
    const preview = !!ownerTenant && link?.tenantId === ownerTenant;
    if (!link || !canOpenInvestorLink(link, user.id, preview)) return res.status(404).json({ message: "No active investor access. Please contact the person who invited you." });
    if (!await hasRole(link.createdBy, link.tenantId, "admin")) return res.status(403).json({ message: "This investor view is no longer authorised." });
    // Explicit delegated read: use the authorising manager's tenant context
    // only inside this allowlisted projection. No raw objects or documents leave it.
    const pricing = await stockPricing?.();
    const portfolio = await withTenantDbContext(link.createdBy, link.tenantId,
      tx => readInvestorPortfolio(tx, link.tenantId, link.entityId, pricing));
    if (!portfolio) return res.status(404).json({ message: "Investor view unavailable." });
    res.json({ label: link.label, preview, status: link.status, ...portfolio });
  });
  app.get("/api/investor-view", view);
  app.get("/api/investor-view/:id", view);
}