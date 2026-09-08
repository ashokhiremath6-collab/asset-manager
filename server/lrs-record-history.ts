import type { Express, Request, Response } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  equityHoldings,
  lrsAdvisors,
  lrsEntryMetadata,
  lrsRecordHistoryEvents,
  portfolios,
  snapshots,
  tradeTransactions,
} from "@shared/schema";
import { LRS_INVESTMENT_TYPES } from "@shared/lrs-entry";
import type { TenantDbTx, TenantRole } from "./tenantContext";

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export const lrsHistoryInputSchema = z.object({
  action: z.enum(["BUY", "SELL"]),
  tradeDate: z.string().regex(isoDate).refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Invalid trade date"),
  quantity: z.number().finite().positive(),
  price: z.number().finite().nonnegative(),
  fees: z.number().finite().nonnegative().default(0),
  currency: z.string().trim().min(3).max(12).regex(/^[A-Za-z][A-Za-z0-9._-]*$/),
  notes: z.string().max(10_000).nullable().optional(),
}).strict().superRefine((value, context) => {
  if (!Number.isFinite(value.quantity * value.price + value.fees)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: "Derived amount must be finite" });
  }
  if (value.action === "SELL" && value.fees > value.quantity * value.price) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["fees"], message: "Fees cannot exceed sale amount" });
  }
});

const lrsHistoryRevisionSchema = z.object({
  action: z.enum(["BUY", "SELL"]),
  tradeDate: z.string().regex(isoDate).refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Invalid trade date"),
  quantity: z.number().finite().positive(),
  price: z.number().finite().nonnegative(),
  fees: z.number().finite().nonnegative().default(0),
  currency: z.string().trim().min(3).max(12).regex(/^[A-Za-z][A-Za-z0-9._-]*$/),
  notes: z.string().max(10_000).nullable().optional(),
  version: z.number().int().positive().optional(),
  metadataVersion: z.number().int().positive().optional(),
}).strict().refine((value) => value.version !== undefined || value.metadataVersion !== undefined, {
  message: "Version is required",
}).refine((value) => value.version === undefined || value.metadataVersion === undefined || value.version === value.metadataVersion, {
  message: "Version fields must match",
}).superRefine((value, context) => {
  if (!Number.isFinite(value.quantity * value.price + value.fees)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: "Derived amount must be finite" });
  }
  if (value.action === "SELL" && value.fees > value.quantity * value.price) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["fees"], message: "Fees cannot exceed sale amount" });
  }
});

export function deriveLrsHistoryAmount(input: {
  action: "BUY" | "SELL"; quantity: number; price: number; fees: number;
}): number {
  const gross = input.quantity * input.price;
  return input.action === "BUY" ? gross + input.fees : gross - input.fees;
}

type Dependencies = {
  resolveTenantId(req: Request, res: Response): Promise<string | null>;
  checkRole(req: Request, res: Response, tenantId: string, role: TenantRole): Promise<boolean>;
  userId(req: Request): string;
  withTenant<T>(userId: string, tenantId: string, callback: (tx: TenantDbTx) => Promise<T>): Promise<T>;
};

type ScopedHolding = {
  holding: typeof equityHoldings.$inferSelect;
  metadata: typeof lrsEntryMetadata.$inferSelect | null;
  portfolio: typeof portfolios.$inferSelect;
};

const routeParam = (req: Request, name: string): string => {
  const value = req.params[name];
  return Array.isArray(value) ? value[0] : value;
};

function objectValue(value: unknown, key: string): string | null {
  if (!value || typeof value !== "object") return null;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === "string" && found ? found : null;
}

async function loadLineage(tx: TenantDbTx, tenantId: string, targetId: string) {
  const rows = await tx.select({
    holding: equityHoldings,
    metadata: lrsEntryMetadata,
    portfolio: portfolios,
  }).from(equityHoldings)
    .innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
    .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId))
    .leftJoin(lrsEntryMetadata, and(
      eq(lrsEntryMetadata.holdingId, equityHoldings.id),
      eq(lrsEntryMetadata.tenantId, tenantId),
    ))
    .where(and(eq(portfolios.tenantId, tenantId), eq(portfolios.type, "FOREIGN_STOCKS")));
  const byId = new Map(rows.map((row) => [row.holding.id, row as ScopedHolding]));
  const target = byId.get(targetId);
  if (!target) return null;

  const adjacency = new Map<string, Set<string>>();
  const connect = (left: string, right: string | null) => {
    if (!right || !byId.has(right)) return;
    if (!adjacency.has(left)) adjacency.set(left, new Set());
    if (!adjacency.has(right)) adjacency.set(right, new Set());
    adjacency.get(left)!.add(right);
    adjacency.get(right)!.add(left);
  };
  for (const row of rows) {
    connect(row.holding.id, objectValue(row.holding.rawRowJson, "supersedesHoldingId"));
    connect(row.holding.id, objectValue(row.metadata?.deletionSnapshot, "successorHoldingId"));
    const deletedHolding = row.metadata?.deletionSnapshot && typeof row.metadata.deletionSnapshot === "object"
      ? (row.metadata.deletionSnapshot as any).holding : null;
    connect(row.holding.id, objectValue(deletedHolding?.rawRowJson, "supersedesHoldingId"));
  }
  const ids = new Set<string>([targetId]);
  const queue = [targetId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const linked of Array.from(adjacency.get(current) || [])) {
      if (!ids.has(linked)) { ids.add(linked); queue.push(linked); }
    }
  }
  let current = target;
  const visited = new Set<string>();
  while (!visited.has(current.holding.id)) {
    visited.add(current.holding.id);
    const declaredSuccessor = objectValue(current.metadata?.deletionSnapshot, "successorHoldingId");
    const inferredSuccessors = rows.filter((row) =>
      objectValue(row.holding.rawRowJson, "supersedesHoldingId") === current.holding.id);
    const next = declaredSuccessor ? byId.get(declaredSuccessor) : (
      inferredSuccessors.length === 1 ? byId.get(inferredSuccessors[0].holding.id) : undefined
    );
    if (!next || !ids.has(next.holding.id)) break;
    current = next as ScopedHolding;
  }
  return { target, current, ids: Array.from(ids) };
}

function displayEvent(row: typeof lrsRecordHistoryEvents.$inferSelect) {
  return {
    id: row.recordId,
    version: row.version,
    metadataVersion: row.version,
    action: row.action as "BUY" | "SELL",
    tradeDate: row.tradeDate,
    quantity: row.quantity,
    price: row.price,
    fees: row.fees,
    amount: row.amount,
    currency: row.currency,
    notes: row.notes,
    source: row.source as "manual" | "imported",
  };
}

function importedDisplay(row: typeof tradeTransactions.$inferSelect) {
  const action = row.action as "BUY" | "SELL";
  const quantity = Number(row.quantity);
  const price = Number(row.price ?? 0);
  const fees = Number(row.charges ?? 0);
  return {
    id: row.id,
    version: 1,
    metadataVersion: 1,
    action,
    tradeDate: row.tradeDate,
    quantity,
    price,
    fees,
    amount: deriveLrsHistoryAmount({ action, quantity, price, fees }),
    currency: (row.currency || "USD").toUpperCase(),
    notes: row.notes,
    source: "imported" as const,
  };
}

async function assertWritableSetup(tx: TenantDbTx, lineage: NonNullable<Awaited<ReturnType<typeof loadLineage>>>) {
  const current = lineage.target;
  if ((current.holding.rawRowJson as any)?.summaryOnly === true) {
    throw Object.assign(new Error("Aggregate LRS summary rows cannot have instrument purchase/sale history"), { status: 409 });
  }
  if (current.metadata?.deletedAt) {
    throw Object.assign(new Error("Deleted or superseded LRS entries are read-only; history remains record-only"), { status: 409 });
  }
  if (!current.metadata?.advisorId || !current.metadata.investmentType ||
      !(LRS_INVESTMENT_TYPES as readonly string[]).includes(current.metadata.investmentType)) {
    throw Object.assign(new Error("Assign an advisor and documented investment type before changing record-only history"), { status: 409 });
  }
  const [advisor] = await tx.select({ id: lrsAdvisors.id }).from(lrsAdvisors).where(and(
    eq(lrsAdvisors.id, current.metadata.advisorId),
    eq(lrsAdvisors.tenantId, current.metadata.tenantId),
    sql`${lrsAdvisors.archivedAt} is null`,
  )).limit(1);
  if (!advisor) throw Object.assign(new Error("Assigned advisor is not active for this tenant"), { status: 409 });
}

export function registerLrsRecordHistoryRoutes(app: Express, deps: Dependencies) {
  app.get("/api/lrs/entries/:holdingId/history", async (req, res) => {
    const tenantId = await deps.resolveTenantId(req, res); if (!tenantId) return;
    try {
      const transactions = await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
        const lineage = await loadLineage(tx, tenantId, routeParam(req, "holdingId"));
        if (!lineage) throw Object.assign(new Error("LRS entry not found"), { status: 404 });
        const [events, imported] = await Promise.all([
          tx.select().from(lrsRecordHistoryEvents).where(and(
            eq(lrsRecordHistoryEvents.tenantId, tenantId),
            inArray(lrsRecordHistoryEvents.holdingId, lineage.ids),
          )),
          tx.select().from(tradeTransactions).where(and(
            eq(tradeTransactions.tenantId, tenantId),
            inArray(tradeTransactions.appliedHoldingId, lineage.ids),
            inArray(tradeTransactions.action, ["BUY", "SELL"]),
          )),
        ]);
        const latest = new Map<string, typeof lrsRecordHistoryEvents.$inferSelect>();
        for (const event of events) {
          if (!latest.has(event.recordId) || latest.get(event.recordId)!.version < event.version) latest.set(event.recordId, event);
        }
        const output: ReturnType<typeof displayEvent>[] = [];
        for (const trade of imported) {
          const override = latest.get(trade.id);
          if (override) {
            latest.delete(trade.id);
            if (!override.isDeleted) output.push(displayEvent(override));
          } else output.push(importedDisplay(trade));
        }
        for (const event of Array.from(latest.values())) if (!event.isDeleted) output.push(displayEvent(event));
        return output.sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id));
      });
      const status = await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
        const lineage = await loadLineage(tx, tenantId, routeParam(req, "holdingId"));
        if (!lineage) throw Object.assign(new Error("LRS entry not found"), { status: 404 });
        const targetIsCurrent = lineage.target.holding.id === lineage.current.holding.id &&
          !lineage.target.metadata?.deletedAt;
        let reason: string | null = null;
        if (!targetIsCurrent) reason = lineage.current.holding.id !== lineage.target.holding.id
          ? "This is a predecessor revision; reopen the current LRS entry to change history"
          : "This deleted LRS entry is read-only";
        else if ((lineage.target.holding.rawRowJson as any)?.summaryOnly === true) {
          reason = "Aggregate LRS summary rows cannot have instrument purchase/sale history";
        } else if (!lineage.target.metadata?.advisorId || !lineage.target.metadata?.investmentType ||
          !(LRS_INVESTMENT_TYPES as readonly string[]).includes(lineage.target.metadata.investmentType)) {
          reason = "Assign an advisor and documented investment type before changing record-only history";
        } else {
          const [advisor] = await tx.select({ id: lrsAdvisors.id }).from(lrsAdvisors).where(and(
            eq(lrsAdvisors.id, lineage.target.metadata.advisorId),
            eq(lrsAdvisors.tenantId, tenantId),
            sql`${lrsAdvisors.archivedAt} is null`,
          )).limit(1);
          if (!advisor) reason = "Assigned advisor is not active for this tenant";
        }
        return {
          currentHoldingId: lineage.current.holding.id,
          isWritable: reason === null,
          reason,
        };
      });
      res.json({ transactions, ...status });
    } catch (error: any) {
      res.status(error?.status || 500).json({ message: error?.message || "Failed to load record-only history" });
    }
  });

  app.post("/api/lrs/entries/:holdingId/history", async (req, res) => {
    const tenantId = await deps.resolveTenantId(req, res); if (!tenantId) return;
    if (!await deps.checkRole(req, res, tenantId, "analyst")) return;
    const parsed = lrsHistoryInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid record-only history transaction", issues: parsed.error.issues });
    try {
      const created = await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
        const lineage = await loadLineage(tx, tenantId, routeParam(req, "holdingId"));
        if (!lineage) throw Object.assign(new Error("LRS entry not found"), { status: 404 });
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`lrs-record-history:${tenantId}:${lineage.ids.sort()[0]}`}))`);
        await assertWritableSetup(tx, lineage);
        const input = parsed.data;
        const [row] = await tx.insert(lrsRecordHistoryEvents).values({
          tenantId, holdingId: lineage.target.holding.id, source: "manual", version: 1,
          action: input.action, tradeDate: input.tradeDate, quantity: input.quantity,
          price: input.price, fees: input.fees, amount: deriveLrsHistoryAmount(input),
          currency: input.currency.toUpperCase(), notes: input.notes ?? null,
          createdByUserId: deps.userId(req),
        }).returning();
        return row;
      });
      res.status(201).json({ transaction: displayEvent(created), message: "Recorded for history only; holding units and values were not changed" });
    } catch (error: any) {
      res.status(error?.status || 500).json({ message: error?.message || "Failed to add record-only history" });
    }
  });

  const revise = async (req: Request, res: Response, deleted: boolean) => {
    const tenantId = await deps.resolveTenantId(req, res); if (!tenantId) return;
    if (!await deps.checkRole(req, res, tenantId, "analyst")) return;
    const version = req.body?.version ?? req.body?.metadataVersion;
    const parsed = deleted
      ? z.object({ version: z.number().int().positive().optional(), metadataVersion: z.number().int().positive().optional() }).strict()
          .refine((v) => v.version !== undefined || v.metadataVersion !== undefined)
          .refine((v) => v.version === undefined || v.metadataVersion === undefined || v.version === v.metadataVersion)
          .safeParse(req.body)
      : lrsHistoryRevisionSchema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(version)) return res.status(400).json({ message: "Invalid history revision", issues: parsed.success ? [] : parsed.error.issues });
    try {
      const revised = await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
        const holdingId = routeParam(req, "holdingId");
        const recordId = routeParam(req, "recordId");
        const lineage = await loadLineage(tx, tenantId, holdingId);
        if (!lineage) throw Object.assign(new Error("LRS entry not found"), { status: 404 });
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`lrs-record-history:${tenantId}:${recordId}`}))`);
        await assertWritableSetup(tx, lineage);
        const [latestEvent] = await tx.select().from(lrsRecordHistoryEvents).where(and(
          eq(lrsRecordHistoryEvents.tenantId, tenantId), eq(lrsRecordHistoryEvents.recordId, recordId),
        )).orderBy(sql`${lrsRecordHistoryEvents.version} desc`).limit(1);
        let source: "manual" | "imported";
        let sourceTradeTransactionId: string | null;
        let current: any;
        if (latestEvent) {
          if (!lineage.ids.includes(latestEvent.holdingId)) throw Object.assign(new Error("History record not found"), { status: 404 });
          source = latestEvent.source as "manual" | "imported";
          sourceTradeTransactionId = latestEvent.sourceTradeTransactionId;
          current = latestEvent;
        } else {
          const [trade] = await tx.select().from(tradeTransactions).where(and(
            eq(tradeTransactions.id, recordId), eq(tradeTransactions.tenantId, tenantId),
            inArray(tradeTransactions.appliedHoldingId, lineage.ids), inArray(tradeTransactions.action, ["BUY", "SELL"]),
          )).limit(1);
          if (!trade) throw Object.assign(new Error("History record not found"), { status: 404 });
          source = "imported"; sourceTradeTransactionId = trade.id; current = importedDisplay(trade);
        }
        if (current.version !== version || current.isDeleted) throw Object.assign(new Error("History version is stale"), { status: 409 });
        const input: any = deleted ? current : parsed.data;
        const [row] = await tx.insert(lrsRecordHistoryEvents).values({
          tenantId, recordId, holdingId: lineage.target.holding.id,
          sourceTradeTransactionId, source, version: version + 1,
          action: input.action, tradeDate: input.tradeDate, quantity: input.quantity,
          price: input.price, fees: input.fees, amount: deriveLrsHistoryAmount(input),
          currency: input.currency.toUpperCase(), notes: input.notes ?? null,
          isDeleted: deleted, createdByUserId: deps.userId(req),
        }).returning();
        return row;
      });
      if (deleted) return res.status(204).end();
      res.json({ transaction: displayEvent(revised), message: "Corrected for history only; holding units and values were not changed" });
    } catch (error: any) {
      res.status(error?.status || (error?.code === "23505" ? 409 : 500)).json({ message: error?.message || "Failed to revise record-only history" });
    }
  };
  app.patch("/api/lrs/entries/:holdingId/history/:recordId", (req, res) => revise(req, res, false));
  app.delete("/api/lrs/entries/:holdingId/history/:recordId", (req, res) => revise(req, res, true));
}