import type { RequestHandler } from "express";

const methods = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const excluded = new Set(["login", "logout", "register", "audit-events", "financial-audit"]);

/** A request receipt is not proof that every row in a request changed. */
export function shouldRecordAuditRequest(method: string, path: string): boolean {
  return methods.has(method) && path.startsWith("/api/") &&
    !excluded.has(path.slice(5).split("/")[0]);
}

export function correctionDelta(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) {
  return Object.entries(after).map(([field, value]) => ({
    field,
    before: before[field] ?? null,
    after: value,
  }));
}

export function auditRequestReceipt(method: string, route: string, id: unknown, status: number) {
  // Never capture request bodies, query strings, PDFs, passwords or tokens.
  return {
    method,
    route,
    recordId: typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id) ? id : null,
    status,
  };
}

type AuditRecorderDependencies = {
  memberships: (userId: string) => Promise<{ id: string }[]>;
  save: (userId: string, tenantId: string, resource: string, receipt: ReturnType<typeof auditRequestReceipt>) => Promise<void>;
  failed: () => void;
};

export function createAuditRecorder(deps: AuditRecorderDependencies): RequestHandler {
  return (req, res, next) => {
    if (!req.isAuthenticated?.() || !req.user ||
        !shouldRecordAuditRequest(req.method, req.originalUrl.split("?")[0])) {
      next(); return;
    }
    const userId = (req.user as { id: string }).id;
    const preferred = (req.session as any)?.activeTenantId;
    const memberships = deps.memberships(userId);
    res.once("finish", () => {
      if (res.statusCode < 200 || res.statusCode >= 300 || !req.route?.path) return;
      void memberships.then(async rows => {
        const tenant = rows.length === 1 ? rows[0] :
          preferred ? rows.find(row => row.id === preferred) : rows[0];
        if (!tenant) return;
        const receipt = auditRequestReceipt(req.method, req.route.path, req.params.id, res.statusCode);
        await deps.save(userId, tenant.id, req.route.path.split("/")[2] || "workspace", receipt);
      }).catch(deps.failed);
    });
    void memberships.catch(() => undefined);
    next();
  };
}
