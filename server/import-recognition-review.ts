import type { Express } from "express";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { isNameBasedImportConfirmation } from "@shared/import-owner-review";
import { importNamesEqual, suggestImportNames } from "@shared/import-name-matching";
import type { RecognitionIssue, RecognitionDecisions } from "@shared/import-recognition-review";
import { FI_INSTRUMENT_TYPES } from "@shared/fixed-income-types";

export type RecognitionRecord = Record<string, unknown>;
type Edit = { row: Record<string, any>; field: string; values: Map<string, string> };
const nameFields = ["companyName", "fundName", "instrumentName", "propertyName", "portfolioName", "schemeName"];
const labelFields = ["category", "subCategory", "subcategory", "instrumentType", "assetType"];
const identifierFields = ["isin", "schemeCode", "ticker", "symbol", "policyNumber"];
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const identifierText = (value: unknown) => text(value).replace(/\s+/g, "").toUpperCase();
const matchingIdentifiers = (source: RecognitionRecord, saved: RecognitionRecord) =>
  identifierFields.filter(field => identifierText(source[field]) &&
    identifierText(source[field]) === identifierText(saved[field]));

/** Suggestions never select a record or change economics on their own. */
export function planRecognitionReview(body: any, catalog: RecognitionRecord[], routePath = "") {
  const result = structuredClone(body);
  const issues: RecognitionIssue[] = [];
  const edits = new Map<string, Edit>();
  const walk = (node: any, path: string, inheritedOwner = "", inheritedCurrency = "") => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach((row, index) => walk(row, `${path}[${index}]`, inheritedOwner, inheritedCurrency)); return; }
    // The native signed review owns these fields. Never rewrite its receipt.
    if (Object.keys(node).some(key => /(?:session|receipt|token)/i.test(key) && node[key]) ||
      (node.importAction === "update" && node.targetFundId)) return;
    const hasOwner = ["entityId", "selectedEntityId", "assignedEntityId"].some(key => Object.hasOwn(node, key));
    const owner = hasOwner ? text(node.entityId ?? node.selectedEntityId ?? node.assignedEntityId) : inheritedOwner;
    const currency = text(node.currency).toUpperCase() || inheritedCurrency;
    const scope = catalog.filter(record =>
      (!owner || !record.entityId || record.entityId === owner) &&
      (!currency || !record.currency || text(record.currency).toUpperCase() === currency));
    const context = nameFields.map(field => text(node[field])).find(Boolean) || path || "Imported entry";
    for (const field of [...nameFields, ...labelFields, ...identifierFields]) {
      const source = text(node[field]);
      if (!source) continue;
      const names = nameFields.includes(field);
      const identifier = identifierFields.includes(field);
      let rows = scope;
      if (names) {
        // A different authoritative identifier is not a spelling variation.
        rows = scope.filter(record => !identifierFields.some(key =>
          identifierText(node[key]) && identifierText(record[key]) &&
          identifierText(node[key]) !== identifierText(record[key])));
      }
      if (identifier) {
        // Offer IDs only alongside a matching investment name, never an
        // unrelated security merely because its identifier is in the directory.
        rows = scope.filter(record => nameFields.some(key =>
          text(node[key]) && text(record[key]) && importNamesEqual(node[key], record[key])));
      }
      const nativeClassification = routePath === "/api/fixed-income/import-confirm" && field === "instrumentType";
      const options = nativeClassification ? [...FI_INSTRUMENT_TYPES]
        : [...new Set(rows.map(row => text(row[field])).filter(Boolean))];
      // A new or empty workspace has no saved labels to suggest. An unfamiliar
      // category still belongs in review; do not silently accept it or invent
      // a replacement. Existing native validators retain the final say.
      if ((!options.length && !labelFields.includes(field)) || options.includes(source)) continue;
      // Deterministic casing/punctuation differences need no approval.
      const exact = options.filter(value => importNamesEqual(source, value));
      if (exact.length === 1 && !identifier) { node[field] = exact[0]; continue; }
      const identifierNames = names
        ? rows.filter(record => matchingIdentifiers(node, record).length).map(record => text(record[field])).filter(Boolean)
        : [];
      const suggested = names
        ? [...new Set([...identifierNames, ...suggestImportNames(source, options, value => value).map(match => match.record)])]
        : options;
      // Native previews already display genuinely new investments. Ask about
      // potential links, not every new security in a large statement.
      if (names && !suggested.length) continue;
      const key = `${path}.${field}`;
      const values = new Map(suggested.map((value, index) => [`choice-${index}`, value]));
      issues.push({
        key, field, source, context, allowKeep: !nativeClassification,
        message: identifier
          ? "This identifier differs from saved evidence for a similarly named item. Confirm the source as distinct, or correct the extracted identifier after checking the document. This does not merge investments."
          : nativeClassification ? "Choose which fixed-income category this document label belongs to. Use OTHER if none fits; the app will not silently guess a different classification."
          : names ? "This heading may refer to an existing investment. Select its saved heading, or keep the document's heading as distinct. Normal update and duplicate checks still apply."
            : options.length ? "This classification is unfamiliar here. Choose an existing label or explicitly retain the document's label. No investment is moved to another asset class."
              : "No saved classification is available to suggest. Confirm the document's label; the usual validation still applies and this does not move an investment to another asset class.",
        choices: [...values].map(([id, label]) => {
          const candidates = rows.filter(record => text(record[field]) === label);
          const matched = [...new Set(candidates.flatMap(record => matchingIdentifiers(node, record)))];
          return { id, label, ...(matched.length ? {
            detail: `Matching identifiers: ${matched.join(", ")}. Check the source and confirm this association; no transactions or ownership are changed by this choice.`,
          } : {}) };
        }),
      });
      edits.set(key, { row: node, field, values });
    }
    for (const [key, child] of Object.entries(node)) {
      if (!key.startsWith("_")) walk(child, path ? `${path}.${key}` : key, owner, currency);
    }
  };
  walk(result, "");
  return { body: result, issues, apply(decisions: RecognitionDecisions) {
    const evidence: Array<{ field: string; context: string; before: string; after: string;
      sourceIdentifiers: Record<string, string> }> = [];
    if (Object.keys(decisions).length !== issues.length) throw new Error("Review every highlighted item.");
    for (const issue of issues) {
      const decision = decisions[issue.key];
      const edit = edits.get(issue.key)!;
      const value = decision === "__keep" && issue.allowKeep ? issue.source : edit.values.get(decision);
      if (!value) throw new Error("Select one of the displayed choices for each item.");
      edit.row[edit.field] = value;
      evidence.push({ field: issue.field, context: issue.context, before: issue.source, after: value,
        sourceIdentifiers: Object.fromEntries(identifierFields.filter(field => text(edit.row[field]))
          .map(field => [field, text(edit.row[field])])) });
    }
    return { body: result, evidence };
  } };
}

type Dependencies = {
  tenant(req: any, res: any): Promise<string | null>;
  role(req: any, res: any, tenantId: string, role: "analyst"): Promise<boolean>;
  user(req: any): string;
  catalog(path: string, tenantId: string, userId: string): Promise<RecognitionRecord[]>;
  record(tenantId: string, userId: string, reviewId: string, path: string, evidence: unknown): Promise<void>;
  signingSecret?: string;
};

/** Challenge before the native write handler, never retry an uncertain write. */
export function registerImportRecognitionReview(app: Express, dependencies: Dependencies) {
  // A review may reach a different autoscale instance. Bind it cryptographically
  // instead of relying on instance-local memory. record() claims its nonce once.
  const secret = dependencies.signingSecret || process.env.SESSION_SECRET;
  if (!secret) throw new Error("Import review signing is not configured.");
  const sign = (value: string) => createHmac("sha256", secret).update(value).digest("hex");
  const readToken = (token: unknown) => {
    if (typeof token !== "string" || token.length > 4096) return null;
    const [encoded, signature, extra] = token.split(".");
    if (!encoded || !/^[a-f0-9]{64}$/.test(signature || "") || extra) return null;
    if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(sign(encoded), "hex"))) return null;
    try { return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")); } catch { return null; }
  };
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  app.use("/api", async (req, res, next) => {
    if (req.method !== "POST" || !isNameBasedImportConfirmation(req.originalUrl)) return next();
    try {
      const tenantId = await dependencies.tenant(req, res);
      if (!tenantId || !await dependencies.role(req, res, tenantId, "analyst")) return;
      const userId = dependencies.user(req);
      const path = req.originalUrl.split("?")[0].replace(/\/+$/, "");
      const { _importRecognitionReview: approval, ...body } = req.body || {};
      const catalog = await dependencies.catalog(path, tenantId, userId);
      const plan = planRecognitionReview(body, catalog, path);
      const bodyHash = hash(body), catalogHash = hash(catalog);
      if (approval) {
        const saved = readToken(approval.reviewId);
        if (!saved || saved.expires < Date.now() || saved.tenantId !== tenantId || saved.userId !== userId ||
          saved.path !== path || saved.hash !== bodyHash || saved.catalogHash !== catalogHash) {
          return res.status(409).json({ code: "IMPORT_RECOGNITION_STALE", message: "The imported details or saved investments changed. Reopen the review before saving; nothing was written by this request." });
        }
        const reviewed = plan.apply(approval.decisions || {});
        await dependencies.record(tenantId, userId, saved.nonce, path, [
          ...(res.locals.importOwnerReviewEvidence || []), ...reviewed.evidence,
        ]);
        req.body = reviewed.body;
        return next();
      }
      if (!plan.issues.length) {
        if (res.locals.importOwnerReviewEvidence?.length) {
          await dependencies.record(tenantId, userId, randomUUID(), path, res.locals.importOwnerReviewEvidence);
        }
        req.body = plan.body;
        return next();
      }
      const encoded = Buffer.from(JSON.stringify({ nonce: randomUUID(), tenantId, userId, path, hash: bodyHash,
        catalogHash, expires: Date.now() + 10 * 60_000 })).toString("base64url");
      const reviewId = `${encoded}.${sign(encoded)}`;
      res.status(409).json({ code: "IMPORT_RECOGNITION_REVIEW_REQUIRED", reviewId,
        message: "Confirm where these document details belong. No financial records have been saved.", issues: plan.issues });
    } catch (error) {
      if ((error as any)?.code === "IMPORT_RECOGNITION_CONSUMED") {
        return res.status(409).json({ code: "IMPORT_RECOGNITION_CONSUMED", message: "This review has already been confirmed or is finishing. Check the saved import before trying again." });
      }
      if (error instanceof Error && /Review every|displayed choices/.test(error.message)) return res.status(400).json({ message: error.message });
      next(error);
    }
  });
}
