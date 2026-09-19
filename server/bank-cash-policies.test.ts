import assert from "node:assert/strict";
import { test } from "node:test";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { bankCashAccounts, bankCashBalances, bankCashStatementImports } from "@shared/schema";
import { BANK_CASH_TENANT_PREDICATE } from "@shared/bank-cash-policies";
import { pool } from "./db";

test("publishable bank schema contains all RLS predicates, not just policy names", () => {
  const dialect = new PgDialect();
  for (const table of [bankCashAccounts, bankCashBalances, bankCashStatementImports]) {
    const config = getTableConfig(table);
    assert.equal(config.enableRLS, true);
    assert.equal(config.policies.length, 4);
    for (const operation of ["select", "insert", "update", "delete"]) {
      const policy = config.policies.find(p => p.for === operation)!;
      assert.equal(policy.name, `${config.name}_${operation}_policy`);
      assert.equal(policy.to, "public");
      if (operation !== "insert") assert.equal(dialect.sqlToQuery(policy.using!).sql, BANK_CASH_TENANT_PREDICATE);
      if (operation === "insert" || operation === "update") {
        assert.equal(dialect.sqlToQuery(policy.withCheck!).sql, BANK_CASH_TENANT_PREDICATE);
      }
    }
  }
});

test("development bank tables have enabled, forced RLS and nonempty policy expressions", async () => {
  const result = await pool.query(`
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
      p.polcmd, p.polqual IS NOT NULL AS has_using, p.polwithcheck IS NOT NULL AS has_check
    FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN ('bank_cash_accounts', 'bank_cash_balances', 'bank_cash_statement_imports')
  `);
  assert.equal(result.rows.length, 12);
  for (const row of result.rows) {
    assert.equal(row.relrowsecurity, true);
    assert.equal(row.relforcerowsecurity, true);
    if (row.polcmd !== "a") assert.equal(row.has_using, true);
    if (["a", "w"].includes(row.polcmd)) assert.equal(row.has_check, true);
  }
});