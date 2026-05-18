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
