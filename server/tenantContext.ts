import type { Request, Response } from "express";
import { storage } from "./storage";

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
