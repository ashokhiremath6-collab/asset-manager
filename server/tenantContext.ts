import type { Request, Response } from "express";
import { storage } from "./storage";
import { db } from "./db";
import { sql } from "drizzle-orm";

export type TenantRole = "owner" | "admin" | "analyst" | "viewer";

const ROLE_HIERARCHY: TenantRole[] = ["viewer", "analyst", "admin", "owner"];

export function hasMinRole(userRole: string, minRole: TenantRole): boolean {
  const userIdx = ROLE_HIERARCHY.indexOf(userRole as TenantRole);
  const minIdx = ROLE_HIERARCHY.indexOf(minRole);
  return userIdx !== -1 && userIdx >= minIdx;
}

export async function getTenantMembership(
  userId: string,
  tenantId: string
): Promise<{ role: TenantRole; status: string } | null> {
  if (!userId || !tenantId) return null;
  const member = await storage.getTenantMember(tenantId, userId);
  if (!member || member.status !== "active") return null;
  return { role: member.role as TenantRole, status: member.status };
}

export async function isActiveMember(userId: string, tenantId: string): Promise<boolean> {
  const membership = await getTenantMembership(userId, tenantId);
  return membership !== null;
}

export async function hasRole(
  userId: string,
  tenantId: string,
  minRole: TenantRole
): Promise<boolean> {
  const membership = await getTenantMembership(userId, tenantId);
  if (!membership) return false;
  return hasMinRole(membership.role, minRole);
}

/**
 * Resolve the active tenant for the current request.
 *
 * Resolution order:
 *   1. User must be authenticated (401 otherwise).
 *   2. Find all active tenant memberships for the user.
 *   3. If exactly one membership, return it.
 *   4. If multiple memberships, use req.session.activeTenantId if set and valid.
 *   5. Fall back to the first membership when no session preference is set.
 *
 * Tenant ID is NEVER accepted from the request body — always resolved server-side.
 *
 * Returns the tenant ID string, or sends an error response and returns null.
 */
export async function resolveActiveTenantId(
  req: Request,
  res: Response
): Promise<string | null> {
  if (!req.isAuthenticated() || !req.user) {
    res.status(401).json({ message: "Unauthenticated" });
    return null;
  }
  const userId = (req.user as any).id as string;
  const memberships = await storage.getTenantsForUser(userId);

  if (memberships.length === 0) {
    res.status(403).json({ message: "No active tenant membership" });
    return null;
  }

  if (memberships.length === 1) {
    return memberships[0].id;
  }

  // Multiple tenants — honour the session preference if valid.
  const sessionTenantId = (req.session as any)?.activeTenantId as string | undefined;
  if (sessionTenantId) {
    const match = memberships.find((m) => m.id === sessionTenantId);
    if (!match) {
      res.status(403).json({ message: "Active tenant not valid for this user" });
      return null;
    }
    return match.id;
  }

  // No session preference → use first active membership (stable alphabetical sort by slug).
  return memberships[0].id;
}

/**
 * Assert that a fetched record belongs to the active tenant.
 *
 * Records with tenantId = null pass through (backfill/legacy safety net).
 * If the record's tenantId doesn't match the active tenant, sends HTTP 404
 * (not 403) to avoid leaking whether a cross-tenant record exists.
 *
 * Returns true if the check passes, false if a response was already sent.
 */
export function assertRecordBelongsToTenant(
  record: { tenantId?: string | null },
  tenantId: string,
  res: Response
): boolean {
  if (record.tenantId !== null && record.tenantId !== undefined && record.tenantId !== tenantId) {
    res.status(404).json({ message: "Not found" });
    return false;
  }
  return true;
}

/**
 * Drizzle transaction handle type — inferred from db.transaction signature.
 * Used as the argument type for withTenantDbContext callbacks.
 */
export type TenantDbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Run a callback inside a PostgreSQL transaction with tenant/user context set.
 *
 * Security guarantees:
 *   - userId and tenantId are NEVER accepted from the frontend.
 *     Both must be resolved server-side before calling this helper.
 *   - Membership is verified before the transaction opens: if userId is not
 *     an active member of tenantId an error is thrown and no DB work runs.
 *   - SET LOCAL is used (not SET): values are scoped to the transaction and
 *     disappear automatically at COMMIT or ROLLBACK, preventing any context
 *     from leaking back to the connection pool or a subsequent request.
 *
 * Connection-pool safety:
 *   pg.Pool hands a single connection for the duration of db.transaction().
 *   Because SET LOCAL is transaction-scoped, the connection is returned to the
 *   pool with no residual GUC state regardless of whether the callback
 *   succeeds or throws.
 *
 * RLS note:
 *   RLS is NOT enabled yet. The SET LOCAL calls are no-ops from the database's
 *   perspective at this stage. They are put in place so that when RLS policies
 *   are created in Phase 7B+ they will find the correct values via
 *   current_setting('app.active_tenant_id', true).
 *
 * @param userId   Authenticated user ID — from req.user.id, never req.body
 * @param tenantId Active tenant ID — from resolveActiveTenantId, never req.body
 * @param callback Receives the transaction handle; all tenant queries go here
 * @throws         If userId or tenantId are blank, or if membership check fails
 */
export async function withTenantDbContext<T>(
  userId: string,
  tenantId: string,
  callback: (tx: TenantDbTx) => Promise<T>
): Promise<T> {
  if (!userId || !tenantId) {
    throw new Error("withTenantDbContext: userId and tenantId are required");
  }

  const membership = await getTenantMembership(userId, tenantId);
  if (!membership) {
    throw new Error(
      `withTenantDbContext: user ${userId} is not an active member of tenant ${tenantId}`
    );
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.active_tenant_id', ${tenantId}, true)`);
    await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
    return callback(tx);
  });
}

/**
 * Bank Cash carries account identifiers and statement-derived balances, so its
 * queries run as a non-owner role that cannot bypass RLS even when the shared
 * application connection is an owner or superuser.
 */
export async function withBankCashTenantDbContext<T>(
  userId: string,
  tenantId: string,
  callback: (tx: TenantDbTx) => Promise<T>
): Promise<T> {
  return withTenantDbContext(userId, tenantId, async (tx) => {
    const roleStatus = await tx.execute(sql`
      SELECT
        EXISTS (
          SELECT 1
          FROM pg_roles
          WHERE rolname = 'bank_cash_runtime'
        ) AS bank_cash_role_exists,
        current_role_status.rolsuper AS current_role_is_superuser,
        current_role_status.rolbypassrls AS current_role_bypasses_rls
      FROM pg_roles AS current_role_status
      WHERE current_role_status.rolname = current_user
    `);
    const status = roleStatus.rows[0] as {
      bank_cash_role_exists?: boolean;
      current_role_is_superuser?: boolean;
      current_role_bypasses_rls?: boolean;
    } | undefined;

    if (status?.bank_cash_role_exists) {
      await tx.execute(sql`SET LOCAL ROLE bank_cash_runtime`);
    } else if (
      !status ||
      status.current_role_is_superuser ||
      status.current_role_bypasses_rls
    ) {
      throw new Error(
        "Bank Cash database isolation is not configured for this environment"
      );
    }

    return callback(tx);
  });
}

/** Run reconciliation-ledger reads/writes as a non-BYPASSRLS runtime role. */
export async function withReconciliationLedgerTenantDbContext<T>(
  userId: string,
  tenantId: string,
  callback: (tx: TenantDbTx) => Promise<T>,
): Promise<T> {
  return withTenantDbContext(userId, tenantId, async (tx) => {
    const result = await tx.execute(sql`
      SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reconciliation_ledger_runtime') AS role_exists,
        current_role_status.rolsuper AS is_superuser,
        current_role_status.rolbypassrls AS bypasses_rls
      FROM pg_roles current_role_status WHERE current_role_status.rolname = current_user
    `);
    const status = result.rows[0] as { role_exists?: boolean; is_superuser?: boolean; bypasses_rls?: boolean } | undefined;
    if (status?.role_exists) await tx.execute(sql`SET LOCAL ROLE reconciliation_ledger_runtime`);
    else if (!status || status.is_superuser || status.bypasses_rls) {
      throw new Error("Reconciliation ledger database isolation is not configured for this environment");
    }
    return callback(tx);
  });
}

/**
 * Check that the authenticated user has at least `minRole` in `tenantId`.
 * Sends a 403 and returns false if the check fails.
 */
export async function checkTenantRole(
  req: Request,
  res: Response,
  tenantId: string,
  minRole: TenantRole
): Promise<boolean> {
  const userId = (req.user as any)?.id as string;
  const ok = await hasRole(userId, tenantId, minRole);
  if (!ok) {
    res.status(403).json({ message: `Requires ${minRole} role or higher to perform this action` });
    return false;
  }
  return true;
}
