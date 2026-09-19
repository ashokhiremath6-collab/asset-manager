import { sql } from "drizzle-orm";
import { pgPolicy } from "drizzle-orm/pg-core";

// Keep these in the schema, not only in development setup scripts. Otherwise
// schema synchronization can lose the predicates that protect statement data.
export const BANK_CASH_TENANT_PREDICATE =
  "tenant_id = NULLIF(current_setting('app.active_tenant_id', true), '')";

export function bankCashTenantPolicies(table: "bank_cash_accounts" | "bank_cash_balances" | "bank_cash_statement_imports") {
  const predicate = sql.raw(BANK_CASH_TENANT_PREDICATE);
  return [
    pgPolicy(`${table}_select_policy`, { for: "select", to: "public", using: predicate }),
    pgPolicy(`${table}_insert_policy`, { for: "insert", to: "public", withCheck: predicate }),
    pgPolicy(`${table}_update_policy`, { for: "update", to: "public", using: predicate, withCheck: predicate }),
    pgPolicy(`${table}_delete_policy`, { for: "delete", to: "public", using: predicate }),
  ];
}