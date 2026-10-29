import { sql } from "drizzle-orm";
import type { TenantDbTx } from "./tenantContext";

export const INSURANCE_DOCUMENT_ACCESS_MESSAGE =
  "Policy attachment access is unavailable because document permissions could not be verified. Existing files have not been removed. Please contact your workspace administrator.";

export class InsuranceDocumentAccessError extends Error {
  readonly status = 503;
  readonly code = "INSURANCE_DOCUMENT_ACCESS_UNAVAILABLE";
  constructor() {
    super(INSURANCE_DOCUMENT_ACCESS_MESSAGE);
  }
}

export type PolicyRule = {
  command: string;
  permissive: boolean;
  publicRole: boolean;
  using: string | null;
  check: string | null;
};

// Accept only the project's existing tenant predicate or the explicitly
// approved NULLIF variant. An empty SELECT result is not evidence of absence
// if the database's visibility rules cannot first be verified.
const compact = (value: string) =>
  value.toLowerCase().replace(/::text\b/g, "").replace(/[\s()"]/g, "");
const predicates = [
  "tenant_id = current_app_tenant_id()",
  "tenant_id = NULLIF(current_setting('app.active_tenant_id', true), '')",
].map(compact);
const tenantPredicate = (value: string | null) =>
  value !== null && predicates.includes(compact(value));

export function insuranceDocumentPoliciesReady(
  rlsEnabled: boolean,
  rules: PolicyRule[],
): boolean {
  if (!rlsEnabled || rules.length !== 4) return false;
  const commands = new Set(rules.map(rule => rule.command));
  if (commands.size !== 4 || !["r", "a", "w", "d"].every(command => commands.has(command))) return false;
  return rules.every(rule =>
    rule.permissive && rule.publicRole &&
    (rule.command === "a" || tenantPredicate(rule.using)) &&
    (!["a", "w"].includes(rule.command) || tenantPredicate(rule.check)),
  );
}

export async function ensureInsuranceDocumentAccess(tx: TenantDbTx): Promise<void> {
  const result = await tx.execute(sql`
    SELECT c.relrowsecurity AS enabled,
      p.polcmd AS command, p.polpermissive AS permissive,
      p.polroles = ARRAY[0::oid] AS "publicRole",
      pg_get_expr(p.polqual, p.polrelid) AS "using",
      pg_get_expr(p.polwithcheck, p.polrelid) AS "check"
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_policy p ON p.polrelid = c.oid
    WHERE n.nspname = 'public' AND c.relname = 'insurance_policy_documents'
  `);
  const rows = result.rows as unknown as Array<PolicyRule & { enabled: boolean }>;
  if (!insuranceDocumentPoliciesReady(rows[0]?.enabled === true, rows)) {
    throw new InsuranceDocumentAccessError();
  }
}
