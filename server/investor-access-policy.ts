import type { Request, Response, NextFunction } from "express";

// Mounted BEFORE all application APIs, including legacy and correction routes.
// A revoked investor remains restricted. Never turn revocation into full access.
export function investorApiBoundary(req: Request, res: Response, next: NextFunction) {
  if (!(req.user as any)?.investorOnly) return next();
  res.setHeader("Cache-Control", "private, no-store");
  const path = req.path.toLowerCase();
  const allowed = (req.method === "GET" && (
    path === "/user" || path === "/auth/providers" || path === "/version" ||
    /^\/investor-view(?:\/[a-f0-9-]{36})?$/.test(path)
  )) || (req.method === "POST" && path === "/logout");
  if (allowed) return next();
  return res.status(403).json({ message: "This account has restricted, read-only investor access." });
}

export function canOpenInvestorLink(
  link: { status: string; recipientUserId: string | null },
  userId: string,
  ownerPreview: boolean,
) {
  return ownerPreview || (link.status === "active" && link.recipientUserId === userId);
}

export function investorOwnsRow(row: any, entityId: string, parentEntityId?: string | null) {
  // A holding's explicit owner outranks the portfolio owner. No branch/name,
  // unassigned or consolidated fallback can widen an investor's scope.
  return (row.entityId || parentEntityId || null) === entityId;
}