import { pool } from "../server/db";

// Explicit development setup only. Production gets the declared table through
// the normal publish schema migration; never run DDL during web startup.
try {
  await pool.query(`CREATE TABLE IF NOT EXISTS import_drafts (
    id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id varchar NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    created_by_user_id varchar NOT NULL REFERENCES users(id),
    kind text NOT NULL, portfolio_id varchar REFERENCES portfolios(id),
    file_name text NOT NULL, mime_type text NOT NULL, file_hash text NOT NULL,
    file_data bytea NOT NULL, status text NOT NULL DEFAULT 'UPLOADED',
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    parsed jsonb, review jsonb, issues jsonb NOT NULL DEFAULT '[]',
    audit jsonb NOT NULL DEFAULT '[]', applied_result jsonb,
    created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_import_drafts_tenant ON import_drafts(tenant_id, updated_at)`);
  await pool.query(`ALTER TABLE import_drafts ENABLE ROW LEVEL SECURITY`);
  await pool.query(`ALTER TABLE import_drafts FORCE ROW LEVEL SECURITY`);
  await pool.query(`DROP POLICY IF EXISTS import_drafts_tenant ON import_drafts`);
  await pool.query(`CREATE POLICY import_drafts_tenant ON import_drafts FOR ALL
    USING (tenant_id = current_setting('app.active_tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.active_tenant_id', true))`);
  console.log("Import draft storage and tenant policy ready.");
} finally {
  await pool.end();
}
