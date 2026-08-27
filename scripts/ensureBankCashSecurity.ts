import { Pool } from "pg";

if (!process.env.DATABASE_URL) {
  console.error("[bank-cash-security] DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function ensureBankCashSecurity() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('bank-cash-security-bootstrap'))`
    );

    await client.query(`
      CREATE OR REPLACE FUNCTION current_app_tenant_id()
      RETURNS text LANGUAGE sql STABLE AS $$
        SELECT current_setting('app.active_tenant_id', true);
      $$
    `);

    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_roles WHERE rolname = 'bank_cash_runtime'
        ) THEN
          CREATE ROLE bank_cash_runtime
            NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    const roleResult = await client.query(`
      SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls
      FROM pg_roles
      WHERE rolname = 'bank_cash_runtime'
    `);
    const role = roleResult.rows[0];
    if (
      !role ||
      role.rolcanlogin ||
      role.rolinherit ||
      role.rolsuper ||
      role.rolbypassrls
    ) {
      throw new Error(
        "bank_cash_runtime exists with unsafe role attributes"
      );
    }
    await client.query(`GRANT bank_cash_runtime TO CURRENT_USER`);
    await client.query(`GRANT USAGE ON SCHEMA public TO bank_cash_runtime`);
    await client.query(`GRANT SELECT ON entities TO bank_cash_runtime`);
    await client.query(`
      GRANT SELECT, INSERT, UPDATE, DELETE
      ON bank_cash_accounts, bank_cash_balances, bank_cash_statement_imports,
         insurance_policy_documents
      TO bank_cash_runtime
    `);

    for (const table of [
      "bank_cash_accounts",
      "bank_cash_balances",
      "bank_cash_statement_imports",
      "insurance_policy_documents",
    ]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await client.query(
          `DROP POLICY IF EXISTS ${table}_${operation}_policy ON ${table}`
        );
      }
      await client.query(`
        CREATE POLICY ${table}_select_policy ON ${table}
        FOR SELECT USING (tenant_id = current_app_tenant_id())
      `);
      await client.query(`
        CREATE POLICY ${table}_insert_policy ON ${table}
        FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())
      `);
      await client.query(`
        CREATE POLICY ${table}_update_policy ON ${table}
        FOR UPDATE
        USING (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
      `);
      await client.query(`
        CREATE POLICY ${table}_delete_policy ON ${table}
        FOR DELETE USING (tenant_id = current_app_tenant_id())
      `);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }

    await client.query("COMMIT");
    console.log(
      "[data-security] restricted role and forced RLS are ready"
    );
  } catch (error: any) {
    await client.query("ROLLBACK");
    console.error(
      "[bank-cash-security] setup failed:",
      error?.message ?? error
    );
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

ensureBankCashSecurity();