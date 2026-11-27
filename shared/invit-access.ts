export const invitTableNames = ["invit_records", "invit_documents"] as const;
export function invitPolicyExpressions(table: typeof invitTableNames[number]) {
  const scope = "tenant_id = NULLIF(current_setting('app.active_tenant_id', true), '')";
  const insert = `${scope} AND EXISTS (SELECT 1 FROM portfolios p JOIN entities e ON e.id = ${table}.entity_id
    WHERE p.id = ${table}.portfolio_id AND p.tenant_id = ${table}.tenant_id
    AND e.tenant_id = p.tenant_id AND p.type = 'ALTERNATIVES'
    AND (p.entity_id IS NULL OR p.entity_id = e.id))
    AND actor_user_id = NULLIF(current_setting('app.current_user_id', true), '')`;
  return { scope, insert };
}
/** PostgreSQL adds casts/parentheses when deparsing policy expressions.
 * Retain all names, operators and their order, including AND/OR and literals.
 */
export const normalizeInvitPolicy = (value: string | null) =>
  (value || "").replace(/::text\b/g, "").replace(/[\s"]/g, "").toLowerCase();

// Expected PostgreSQL deparse, including boolean grouping. Removing grouping
// would wrongly accept a policy that moved the owner OR outside tenant scope.
export function invitDeparsedPolicies(table: typeof invitTableNames[number]) {
  return {
    scope: "((tenant_id) = NULLIF(current_setting('app.active_tenant_id', true), ''))",
    insert: `(((tenant_id) = NULLIF(current_setting('app.active_tenant_id', true), ''))
      AND (EXISTS ( SELECT 1 FROM (portfolios p JOIN entities e ON (((e.id) = (${table}.entity_id))))
      WHERE (((p.id) = (${table}.portfolio_id)) AND ((p.tenant_id) = (${table}.tenant_id))
      AND ((e.tenant_id) = (p.tenant_id)) AND (p.type = 'ALTERNATIVES')
      AND ((p.entity_id IS NULL) OR ((p.entity_id) = (e.id))))))
      AND ((actor_user_id) = NULLIF(current_setting('app.current_user_id', true), '')))`,
  };
}
