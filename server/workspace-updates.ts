import type { Express, Request, Response, NextFunction } from "express";
import { pool } from "./db";
import { storage } from "./storage";
import { resolveActiveTenantId } from "./tenantContext";
import { isWorkspaceWrite } from "@shared/workspace-updates";

// Internal coordination metadata only: no holdings, identities or financial
// payloads. Resolve membership before accessing this server-only cache key.
const revisionKey = (tenantId: string) => `workspace-data-revision:v1:${tenantId}`;

export async function getWorkspaceRevision(tenantId: string): Promise<string> {
  const result = await pool.query("SELECT value FROM system_cache WHERE key = $1", [revisionKey(tenantId)]);
  return result.rows[0]?.value || "0";
}

export async function advanceWorkspaceRevision(tenantId: string): Promise<string> {
  const result = await pool.query(`
    INSERT INTO system_cache (key, value, updated_at) VALUES ($1, '1', clock_timestamp())
    ON CONFLICT (key) DO UPDATE
      SET value = (system_cache.value::bigint + 1)::text, updated_at = clock_timestamp()
    RETURNING value`, [revisionKey(tenantId)]);
  return result.rows[0].value;
}

export function registerWorkspaceUpdates(app: Express, invalidateTenant: (tenantId: string) => void) {
  app.get("/api/workspace/revision", async (req, res, next) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res);
      if (!tenantId) return;
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ scope: tenantId, revision: await getWorkspaceRevision(tenantId) });
    } catch (error) { next(error); }
  });

  app.use("/api", async (req: Request, res: Response, next: NextFunction) => {
    // No browser/intermediary 304 may validate a stale financial response.
    res.setHeader("Cache-Control", "private, no-store");
    if (!isWorkspaceWrite(req.method, req.originalUrl.split("?")[0]) || !req.isAuthenticated() || !req.user) return next();
    try {
      const memberships = await storage.getTenantsForUser(req.user.id);
      const selectedId = (req.session as any)?.activeTenantId;
      const tenant = memberships.length === 1 ? memberships[0]
        : selectedId ? memberships.find(item => item.id === selectedId) : memberships[0];
      // This layer is notification, not authorization. Existing route guards
      // still enforce membership, investor scope and write permissions.
      if (!tenant) return next();
      const end = res.end.bind(res);
      let ending = false;
      res.end = ((...args: any[]) => {
        if (ending || res.statusCode < 200 || res.statusCode >= 300 || res.statusCode === 202 || res.headersSent) {
          return (end as any)(...args);
        }
        ending = true;
        // Routes end successful writes after their transaction resolves.
        // Publish before releasing the response, not in an unawaited finish hook.
        invalidateTenant(tenant.id);
        void advanceWorkspaceRevision(tenant.id).then(revision => {
          res.setHeader("X-Workspace-Revision", revision);
          res.setHeader("X-Workspace-Scope", tenant.id);
        }).catch(() => {
          // Never turn a committed write into a misleading retryable 500.
          // Readers also have bounded revalidation if notification fails.
          res.setHeader("X-Workspace-Refresh", "required");
          console.warn("[workspace-updates] Save completed; revision notification unavailable");
        }).finally(() => { (end as any)(...args); });
        return res;
      }) as typeof res.end;
      next();
    } catch (error) { next(error); }
  });
}