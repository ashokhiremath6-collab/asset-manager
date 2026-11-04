import type { Express } from "express";
import { isNameBasedImportConfirmation, type ImportOwnerReviewIssue } from "@shared/import-owner-review";
import { matchImportOwner, type ImportOwner, type ImportAlias } from "@shared/import-name-matching";

type Dependencies = {
  tenant(req: any, res: any): Promise<string | null>;
  role(req: any, res: any, tenantId: string, role: "analyst"): Promise<boolean>;
  owners(tenantId: string): Promise<ImportOwner[]>;
  aliases(tenantId: string): Promise<ImportAlias[]>;
};

/** Pure planning: no record, alias, owner or financial write occurs here. */
export function reviewImportOwners(body: any, owners: ImportOwner[], aliases: ImportAlias[]) {
  const evidence: Array<{ field: string; context: string; before: string; after: string; entityId: string | null }> = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) return { body, issues: [], evidence };
  const result = structuredClone(body);
  const decisions = result?._importOwnerReview;
  const issues = new Map<string, ImportOwnerReviewIssue>();
  const ownerIds = new Set(owners.map(owner => owner.id));
  const nameFields = ["entityName", "ownerName", "investorName", "ownership"];
  const resolve = (name: string, selectedId?: unknown): ImportOwner | null | undefined => {
    if (!name.trim()) return undefined;
    if (typeof selectedId === "string" && ownerIds.has(selectedId)) {
      return owners.find(owner => owner.id === selectedId)!;
    }
    const matched = matchImportOwner(name, owners, aliases);
    if (matched.entity) return matched.entity;
    const decision = decisions && Object.prototype.hasOwnProperty.call(decisions, name) ? decisions[name] : undefined;
    if (decision === "__unassigned") {
      evidence.push({ field: "Investor", context: "Statement owner", before: name, after: "Explicitly unassigned", entityId: null });
      return null;
    }
    if (typeof decision === "string" && ownerIds.has(decision)) {
      const owner = owners.find(owner => owner.id === decision)!;
      evidence.push({ field: "Investor", context: "Statement owner", before: name, after: owner.name, entityId: owner.id });
      return owner;
    }
    issues.set(name, { name, candidates: matched.candidates.length
      ? matched.candidates.map(({ id, name }) => ({ id, name }))
      : owners.map(({ id, name }) => ({ id, name })) });
    return undefined;
  };
  const visit = (value: any) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    // Receipt-bound and explicitly selected update destinations own identity.
    if (Object.keys(value).some(key => /(?:session|receipt|token)/i.test(key) && value[key]) ||
        (value.importAction === "update" && value.targetFundId)) return;
    for (const key of nameFields) {
      if (typeof value[key] !== "string" || !/\p{L}/u.test(value[key])) continue;
      const selected = resolve(value[key], value.entityId ?? value.selectedEntityId ?? value.assignedEntityId);
      if (selected === undefined) continue;
      // A property ownership description can also include percentage shares;
      // resolve its owner without rewriting that financial/legal evidence.
      if (key !== "ownership") value[key] = selected?.name || "";
      value.entityId = selected?.id || null;
    }
    if (value.entityGroups && typeof value.entityGroups === "object" && !Array.isArray(value.entityGroups)) {
      const groups: Record<string, any[]> = Object.create(null);
      for (const [name, rows] of Object.entries(value.entityGroups)) {
        const selected = resolve(name);
        const key = selected === undefined ? name : selected?.name || "";
        groups[key] = [...(groups[key] || []), ...(Array.isArray(rows) ? rows : [])];
      }
      value.entityGroups = groups;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== "_importOwnerReview" && key !== "entityGroups") visit(child);
    }
  };
  visit(result);
  delete result._importOwnerReview;
  return { body: result, issues: [...issues.values()], evidence };
}

export function registerImportOwnerReview(app: Express, dependencies: Dependencies) {
  app.use("/api", async (req, res, next) => {
    if (req.method !== "POST" || !isNameBasedImportConfirmation(req.originalUrl)) return next();
    try {
      const tenantId = await dependencies.tenant(req, res);
      if (!tenantId || !await dependencies.role(req, res, tenantId, "analyst")) return;
      const [owners, aliases] = await Promise.all([dependencies.owners(tenantId), dependencies.aliases(tenantId)]);
      const review = reviewImportOwners(req.body, owners, aliases);
      if (review.issues.length) {
        res.status(409).json({
          code: "IMPORT_OWNER_REVIEW_REQUIRED",
          message: "Select the existing owner for these statement names. No records have been saved and no new owners will be created.",
          issues: review.issues,
        });
        return;
      }
      req.body = review.body;
      res.locals.importOwnerReviewEvidence = review.evidence;
      next();
    } catch (error) { next(error); }
  });
}
