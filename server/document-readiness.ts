import { sql } from "drizzle-orm";
import type { TenantDbTx } from "./tenantContext";
import { insuranceDocumentPoliciesReady, type PolicyRule } from "./insurance-document-access";

export const DOCUMENT_TABLES = [
  "insurance_policy_documents", "real_estate_documents", "real_estate_sellers",
] as const;
export type DocumentTable = typeof DOCUMENT_TABLES[number];
export type DocumentCatalogRow = PolicyRule & {
  table: string; enabled: boolean; forced: boolean; consistency: boolean; runtimeSafe: boolean;
};

// Read-only catalog inspection. The LEFT JOINs deliberately preserve missing
// tables/policies; an empty catalog must never pass a release check.
export const DOCUMENT_READINESS_SQL = `
SELECT expected.name AS "table", c.relrowsecurity AS enabled,
  c.relforcerowsecurity AS forced, p.polcmd AS command,
  p.polpermissive AS permissive, p.polroles = ARRAY[0::oid] AS "publicRole",
  pg_get_expr(p.polqual, p.polrelid) AS "using",
  pg_get_expr(p.polwithcheck, p.polrelid) AS "check",
  (NOT runtime.rolsuper AND NOT runtime.rolbypassrls
    AND (runtime.oid <> c.relowner OR c.relforcerowsecurity)
    AND has_schema_privilege(runtime.oid, n.oid, 'USAGE')
    AND has_table_privilege(runtime.oid, c.oid, 'SELECT')
    AND has_table_privilege(runtime.oid, c.oid, 'INSERT')
    AND has_table_privilege(runtime.oid, c.oid, 'UPDATE')
    AND has_table_privilege(runtime.oid, c.oid, 'DELETE')
  ) AS "runtimeSafe",
  EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_proc f ON f.oid=t.tgfoid
    JOIN pg_namespace fn ON fn.oid=f.pronamespace
    WHERE t.tgrelid=c.oid AND NOT t.tgisinternal
      AND t.tgenabled IN ('O','A') AND t.tgtype=23
      AND t.tgname=expected.name || '_consistency'
      AND fn.nspname='public' AND f.proname='enforce_real_estate_vault_consistency'
  ) AS consistency
FROM (VALUES ('insurance_policy_documents'), ('real_estate_documents'),
  ('real_estate_sellers')) expected(name)
LEFT JOIN pg_namespace n ON n.nspname='public'
LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=expected.name
LEFT JOIN pg_policy p ON p.polrelid=c.oid
LEFT JOIN pg_roles runtime ON runtime.rolname=CASE
  WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='bank_cash_runtime')
    THEN 'bank_cash_runtime' ELSE current_user END
`;

export function documentReadiness(rows: DocumentCatalogRow[]) {
  const checks = DOCUMENT_TABLES.map(table => {
    const rules = rows.filter(row => row.table === table);
    const issues: string[] = [];
    if (!insuranceDocumentPoliciesReady(rules[0]?.enabled === true, rules))
      issues.push("tenant_access_rules");
    if (!rules.length || !rules.every(row => row.runtimeSafe === true))
      issues.push("restricted_runtime_access");
    // Insurance requests already run as a non-bypass role. Real estate also
    // requires FORCE RLS and its tenant/property/seller consistency triggers.
    if (table !== "insurance_policy_documents") {
      if (!rules.length || !rules.every(row => row.forced === true)) issues.push("forced_row_security");
      if (!rules.length || !rules.every(row => row.consistency === true)) issues.push("parent_consistency_guard");
    }
    return { table, ready: issues.length === 0, issues };
  });
  return { ready: checks.every(check => check.ready), checks };
}

export class PropertyDocumentAccessError extends Error {
  readonly status = 503;
  readonly code = "PROPERTY_DOCUMENT_ACCESS_UNAVAILABLE";
  constructor() {
    super("The property vault is temporarily unavailable because its access protections could not be verified. Existing documents have not been removed. Please retry or contact your workspace administrator.");
  }
}

export async function ensurePropertyDocumentAccess(tx: TenantDbTx): Promise<void> {
  const result = await tx.execute(sql.raw(DOCUMENT_READINESS_SQL));
  const report = documentReadiness(result.rows as unknown as DocumentCatalogRow[]);
  if (report.checks.some(check => check.table !== "insurance_policy_documents" && !check.ready))
    throw new PropertyDocumentAccessError();
}
