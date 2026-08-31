/**
 * Idempotent RLS policy application script.
 *
 * Run after drizzle-kit push to ensure all RLS policies and helper functions
 * are in place. Safe to run multiple times — uses DROP IF EXISTS before CREATE
 * so it is fully idempotent.
 *
 * Usage:
 *   npx tsx scripts/applyRlsPolicies.ts
 *
 * This script should be run as part of the deployment/startup sequence:
 *   npm run db:push && npx tsx scripts/applyRlsPolicies.ts && npm run dev
 */

import { Pool } from "pg";

if (!process.env.DATABASE_URL) {
  console.error("[rls] DATABASE_URL is not set");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function apply() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // ── SQL helper functions (CREATE OR REPLACE — always idempotent) ────────
    await client.query(`
      CREATE OR REPLACE FUNCTION current_app_tenant_id()
      RETURNS text LANGUAGE sql STABLE AS $$
        SELECT current_setting('app.active_tenant_id', true);
      $$
    `);
    await client.query(`
      CREATE OR REPLACE FUNCTION current_app_user_id()
      RETURNS text LANGUAGE sql STABLE AS $$
        SELECT current_setting('app.current_user_id', true);
      $$
    `);
    console.log("[rls] SQL helper functions: OK");

    // Backfill newly added nullable ownership columns before RLS is enabled.
    // Keep the physical columns nullable: Replit Publish adds columns before
    // this backfill runs, so making them NOT NULL in the development database
    // would generate a destructive production migration for a populated table.
    // Consistency triggers below reject null ownership on every new row.
    const pmsBackfill = await client.query(`
      UPDATE pms_cash_flows flow
      SET tenant_id = portfolio.tenant_id,
          entity_id = portfolio.entity_id,
          fund_group_key = upper(trim(portfolio.name)),
          type = CASE flow.type
            WHEN 'INVESTMENT' THEN 'CONTRIBUTION'
            WHEN 'DISTRIBUTION' THEN 'CAPITAL_DISTRIBUTION'
            ELSE flow.type
          END,
          currency = coalesce(nullif(upper(portfolio.currency), ''), 'INR'),
          source_type = coalesce(flow.source_type, 'MANUAL'),
          entry_kind = coalesce(flow.entry_kind, 'ORIGINAL')
      FROM portfolios portfolio
      WHERE flow.portfolio_id = portfolio.id
        AND (flow.tenant_id IS NULL OR flow.fund_group_key IS NULL
          OR flow.type IN ('INVESTMENT', 'DISTRIBUTION'))
    `);
    const unmappedPmsFlows = await client.query(`
      SELECT count(*)::integer AS count
      FROM pms_cash_flows
      WHERE tenant_id IS NULL OR fund_group_key IS NULL
    `);
    if (Number(unmappedPmsFlows.rows[0]?.count ?? 0) > 0) {
      throw new Error(
        `PMS ledger ownership backfill left ${unmappedPmsFlows.rows[0].count} unmapped row(s); refusing to enable tenant RLS`,
      );
    }
    console.log(`[rls] PMS ledger ownership backfilled: ${pmsBackfill.rowCount ?? 0} row(s)`);

    // Every MF snapshot writer participates in one tenant-scoped transaction
    // lock, including older code paths that do not explicitly call a lock
    // helper. Reconciliation acquires the same lock before freshness reads.
    await client.query(`
      CREATE OR REPLACE FUNCTION lock_tenant_mf_snapshot_write()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        tenant_key text;
      BEGIN
        SELECT tenant_id INTO tenant_key
        FROM portfolios
        WHERE id = NEW.portfolio_id
          AND type IN ('MUTUAL_FUND', 'EQUITY_MF');

        IF tenant_key IS NOT NULL THEN
          PERFORM pg_advisory_xact_lock(hashtext('mf-snapshot-write:' || tenant_key));
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await client.query(`DROP TRIGGER IF EXISTS snapshots_mf_write_lock ON snapshots`);
    await client.query(`
      CREATE TRIGGER snapshots_mf_write_lock
      BEFORE INSERT ON snapshots
      FOR EACH ROW
      EXECUTE FUNCTION lock_tenant_mf_snapshot_write()
    `);
    console.log("[rls] MF snapshot write lock trigger: OK");

    // ── rebalance_targets ────────────────────────────────────────────────────
    await client.query(`DROP POLICY IF EXISTS rebalance_targets_select_policy ON rebalance_targets`);
    await client.query(`DROP POLICY IF EXISTS rebalance_targets_insert_policy ON rebalance_targets`);
    await client.query(`DROP POLICY IF EXISTS rebalance_targets_update_policy ON rebalance_targets`);
    await client.query(`DROP POLICY IF EXISTS rebalance_targets_delete_policy ON rebalance_targets`);

    await client.query(`
      CREATE POLICY rebalance_targets_select_policy ON rebalance_targets
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY rebalance_targets_insert_policy ON rebalance_targets
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY rebalance_targets_update_policy ON rebalance_targets
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY rebalance_targets_delete_policy ON rebalance_targets
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE rebalance_targets ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] rebalance_targets: 4 policies applied, RLS enabled");

    // ── goals (Phase 7C) ─────────────────────────────────────────────────────
    await client.query(`DROP POLICY IF EXISTS goals_select_policy ON goals`);
    await client.query(`DROP POLICY IF EXISTS goals_insert_policy ON goals`);
    await client.query(`DROP POLICY IF EXISTS goals_update_policy ON goals`);
    await client.query(`DROP POLICY IF EXISTS goals_delete_policy ON goals`);

    await client.query(`
      CREATE POLICY goals_select_policy ON goals
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY goals_insert_policy ON goals
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY goals_update_policy ON goals
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY goals_delete_policy ON goals
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE goals ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] goals: 4 policies applied, RLS enabled");

    // ── watchlist (Phase 7D) ──────────────────────────────────────────────────
    await client.query(`DROP POLICY IF EXISTS watchlist_select_policy ON watchlist`);
    await client.query(`DROP POLICY IF EXISTS watchlist_insert_policy ON watchlist`);
    await client.query(`DROP POLICY IF EXISTS watchlist_update_policy ON watchlist`);
    await client.query(`DROP POLICY IF EXISTS watchlist_delete_policy ON watchlist`);

    await client.query(`
      CREATE POLICY watchlist_select_policy ON watchlist
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY watchlist_insert_policy ON watchlist
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY watchlist_update_policy ON watchlist
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY watchlist_delete_policy ON watchlist
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE watchlist ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] watchlist: 4 policies applied, RLS enabled");

    // ── notes (Phase 7E) ──────────────────────────────────────────────────────
    await client.query(`DROP POLICY IF EXISTS notes_select_policy ON notes`);
    await client.query(`DROP POLICY IF EXISTS notes_insert_policy ON notes`);
    await client.query(`DROP POLICY IF EXISTS notes_update_policy ON notes`);
    await client.query(`DROP POLICY IF EXISTS notes_delete_policy ON notes`);

    await client.query(`
      CREATE POLICY notes_select_policy ON notes
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY notes_insert_policy ON notes
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY notes_update_policy ON notes
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY notes_delete_policy ON notes
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE notes ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] notes: 4 policies applied, RLS enabled");

    // ── decisions (Phase 7F) ──────────────────────────────────────────────────
    await client.query(`DROP POLICY IF EXISTS decisions_select_policy ON decisions`);
    await client.query(`DROP POLICY IF EXISTS decisions_insert_policy ON decisions`);
    await client.query(`DROP POLICY IF EXISTS decisions_update_policy ON decisions`);
    await client.query(`DROP POLICY IF EXISTS decisions_delete_policy ON decisions`);

    await client.query(`
      CREATE POLICY decisions_select_policy ON decisions
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY decisions_insert_policy ON decisions
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY decisions_update_policy ON decisions
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY decisions_delete_policy ON decisions
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE decisions ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] decisions: 4 policies applied, RLS enabled");

    // ── triggers (Phase 7G) ───────────────────────────────────────────────────
    await client.query(`DROP POLICY IF EXISTS triggers_select_policy ON triggers`);
    await client.query(`DROP POLICY IF EXISTS triggers_insert_policy ON triggers`);
    await client.query(`DROP POLICY IF EXISTS triggers_update_policy ON triggers`);
    await client.query(`DROP POLICY IF EXISTS triggers_delete_policy ON triggers`);

    await client.query(`
      CREATE POLICY triggers_select_policy ON triggers
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY triggers_insert_policy ON triggers
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY triggers_update_policy ON triggers
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY triggers_delete_policy ON triggers
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE triggers ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] triggers: 4 policies applied, RLS enabled");

    // ── catalysts (Phase 7H) ─────────────────────────────────────────────────
    await client.query(`DROP POLICY IF EXISTS catalysts_select_policy ON catalysts`);
    await client.query(`DROP POLICY IF EXISTS catalysts_insert_policy ON catalysts`);
    await client.query(`DROP POLICY IF EXISTS catalysts_update_policy ON catalysts`);
    await client.query(`DROP POLICY IF EXISTS catalysts_delete_policy ON catalysts`);

    await client.query(`
      CREATE POLICY catalysts_select_policy ON catalysts
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY catalysts_insert_policy ON catalysts
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY catalysts_update_policy ON catalysts
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY catalysts_delete_policy ON catalysts
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE catalysts ENABLE ROW LEVEL SECURITY`);

    // ── trade_transactions (manual buy/sell ledger) ──────────────────────────
    await client.query(`DROP POLICY IF EXISTS trade_transactions_select_policy ON trade_transactions`);
    await client.query(`DROP POLICY IF EXISTS trade_transactions_insert_policy ON trade_transactions`);
    await client.query(`DROP POLICY IF EXISTS trade_transactions_update_policy ON trade_transactions`);
    await client.query(`DROP POLICY IF EXISTS trade_transactions_delete_policy ON trade_transactions`);

    await client.query(`
      CREATE POLICY trade_transactions_select_policy ON trade_transactions
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY trade_transactions_insert_policy ON trade_transactions
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY trade_transactions_update_policy ON trade_transactions
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY trade_transactions_delete_policy ON trade_transactions
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE trade_transactions ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] trade_transactions: 4 policies applied, RLS enabled");

    // ── contract_note_imports (contract note dedup fingerprints) ─────────────
    await client.query(`DROP POLICY IF EXISTS contract_note_imports_select_policy ON contract_note_imports`);
    await client.query(`DROP POLICY IF EXISTS contract_note_imports_insert_policy ON contract_note_imports`);
    await client.query(`DROP POLICY IF EXISTS contract_note_imports_update_policy ON contract_note_imports`);
    await client.query(`DROP POLICY IF EXISTS contract_note_imports_delete_policy ON contract_note_imports`);

    await client.query(`
      CREATE POLICY contract_note_imports_select_policy ON contract_note_imports
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY contract_note_imports_insert_policy ON contract_note_imports
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY contract_note_imports_update_policy ON contract_note_imports
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY contract_note_imports_delete_policy ON contract_note_imports
        FOR DELETE
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE contract_note_imports ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] contract_note_imports: 4 policies applied, RLS enabled");
    console.log("[rls] catalysts: 4 policies applied, RLS enabled");

    // ── mf_reconciliation_runs (SELECT + INSERT + UPDATE; no DELETE — retained records) ──
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_runs_select_policy ON mf_reconciliation_runs`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_runs_insert_policy ON mf_reconciliation_runs`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_runs_update_policy ON mf_reconciliation_runs`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_runs_delete_policy ON mf_reconciliation_runs`);

    await client.query(`
      CREATE POLICY mf_reconciliation_runs_select_policy ON mf_reconciliation_runs
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY mf_reconciliation_runs_insert_policy ON mf_reconciliation_runs
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY mf_reconciliation_runs_update_policy ON mf_reconciliation_runs
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE mf_reconciliation_runs ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] mf_reconciliation_runs: 3 policies applied (no DELETE), RLS enabled");

    // ── mf_reconciliation_items (SELECT + INSERT + UPDATE; no DELETE — retained records) ──
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_items_select_policy ON mf_reconciliation_items`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_items_insert_policy ON mf_reconciliation_items`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_items_update_policy ON mf_reconciliation_items`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_items_delete_policy ON mf_reconciliation_items`);

    await client.query(`
      CREATE POLICY mf_reconciliation_items_select_policy ON mf_reconciliation_items
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY mf_reconciliation_items_insert_policy ON mf_reconciliation_items
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY mf_reconciliation_items_update_policy ON mf_reconciliation_items
        FOR UPDATE
        USING  (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE mf_reconciliation_items ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] mf_reconciliation_items: 3 policies applied (no DELETE), RLS enabled");

    // ── mf_reconciliation_events (SELECT + INSERT only — append-only audit log) ──
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_events_select_policy ON mf_reconciliation_events`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_events_insert_policy ON mf_reconciliation_events`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_events_update_policy ON mf_reconciliation_events`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_events_delete_policy ON mf_reconciliation_events`);

    await client.query(`
      CREATE POLICY mf_reconciliation_events_select_policy ON mf_reconciliation_events
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY mf_reconciliation_events_insert_policy ON mf_reconciliation_events
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE mf_reconciliation_events ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] mf_reconciliation_events: 2 policies applied (SELECT+INSERT only), RLS enabled");

    // ── company research reports ────────────────────────────────────────────
    for (const operation of ["select", "insert", "update", "delete"]) {
      await client.query(`DROP POLICY IF EXISTS company_research_reports_${operation}_policy ON company_research_reports`);
    }
    await client.query(`
      CREATE POLICY company_research_reports_select_policy ON company_research_reports
        FOR SELECT USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY company_research_reports_insert_policy ON company_research_reports
        FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY company_research_reports_update_policy ON company_research_reports
        FOR UPDATE USING (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY company_research_reports_delete_policy ON company_research_reports
        FOR DELETE USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE company_research_reports ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE company_research_reports FORCE ROW LEVEL SECURITY`);
    console.log("[rls] company_research_reports: 4 policies applied, RLS enabled and forced");

    // ── insurance policy documents ──────────────────────────────────────────
    for (const operation of ["select", "insert", "update", "delete"]) {
      await client.query(`DROP POLICY IF EXISTS insurance_policy_documents_${operation}_policy ON insurance_policy_documents`);
    }
    await client.query(`CREATE POLICY insurance_policy_documents_select_policy ON insurance_policy_documents FOR SELECT USING (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY insurance_policy_documents_insert_policy ON insurance_policy_documents FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY insurance_policy_documents_update_policy ON insurance_policy_documents FOR UPDATE USING (tenant_id = current_app_tenant_id()) WITH CHECK (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY insurance_policy_documents_delete_policy ON insurance_policy_documents FOR DELETE USING (tenant_id = current_app_tenant_id())`);
    await client.query(`ALTER TABLE insurance_policy_documents ENABLE ROW LEVEL SECURITY`);
    console.log("[rls] insurance_policy_documents: 4 policies applied, RLS enabled");

    // ── real estate sellers and private documents ──────────────────────────
    for (const table of ["real_estate_sellers", "real_estate_documents"]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${operation}_policy ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select_policy ON ${table} FOR SELECT USING (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_insert_policy ON ${table} FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_update_policy ON ${table} FOR UPDATE USING (tenant_id = current_app_tenant_id()) WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_delete_policy ON ${table} FOR DELETE USING (tenant_id = current_app_tenant_id())`);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      console.log(`[rls] ${table}: 4 policies applied, RLS enabled and forced`);
    }
    await client.query(`
      CREATE OR REPLACE FUNCTION enforce_real_estate_vault_consistency()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM real_estate_properties
          WHERE id = NEW.property_id AND tenant_id = NEW.tenant_id
        ) THEN
          RAISE EXCEPTION 'Real estate vault property and tenant do not match'
            USING ERRCODE = '23514';
        END IF;
        IF TG_TABLE_NAME = 'real_estate_documents' THEN
          IF NEW.seller_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM real_estate_sellers
            WHERE id = NEW.seller_id
              AND property_id = NEW.property_id
              AND tenant_id = NEW.tenant_id
          ) THEN
            RAISE EXCEPTION 'Real estate document seller, property, and tenant do not match'
              USING ERRCODE = '23514';
          END IF;
        END IF;
        RETURN NEW;
      END
      $$;
    `);
    await client.query(`DROP TRIGGER IF EXISTS real_estate_sellers_consistency ON real_estate_sellers`);
    await client.query(`CREATE TRIGGER real_estate_sellers_consistency BEFORE INSERT OR UPDATE ON real_estate_sellers FOR EACH ROW EXECUTE FUNCTION enforce_real_estate_vault_consistency()`);
    await client.query(`DROP TRIGGER IF EXISTS real_estate_documents_consistency ON real_estate_documents`);
    await client.query(`CREATE TRIGGER real_estate_documents_consistency BEFORE INSERT OR UPDATE ON real_estate_documents FOR EACH ROW EXECUTE FUNCTION enforce_real_estate_vault_consistency()`);

    // ── bank cash import records ─────────────────────────────────────────────
    // These tables are tenant-owned and are always accessed inside
    // withBankCashTenantDbContext. The statement file itself is never stored.
    // The database connection may be an owner/superuser in development, so Bank
    // Cash transactions SET LOCAL ROLE to this deliberately restricted role.
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bank_cash_runtime') THEN
          CREATE ROLE bank_cash_runtime NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    const restrictedRoleResult = await client.query(`
      SELECT rolcanlogin, rolinherit, rolsuper, rolbypassrls
      FROM pg_roles
      WHERE rolname = 'bank_cash_runtime'
    `);
    const restrictedRole = restrictedRoleResult.rows[0];
    if (
      !restrictedRole ||
      restrictedRole.rolcanlogin ||
      restrictedRole.rolinherit ||
      restrictedRole.rolsuper ||
      restrictedRole.rolbypassrls
    ) {
      throw new Error("bank_cash_runtime exists with unsafe role attributes");
    }
    await client.query(`GRANT bank_cash_runtime TO CURRENT_USER`);
    await client.query(`GRANT USAGE ON SCHEMA public TO bank_cash_runtime`);
    await client.query(`GRANT SELECT ON entities TO bank_cash_runtime`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON bank_cash_accounts, bank_cash_balances, bank_cash_statement_imports TO bank_cash_runtime`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON insurance_policy_documents, real_estate_sellers, real_estate_documents TO bank_cash_runtime`);
    for (const table of ["bank_cash_accounts", "bank_cash_balances", "bank_cash_statement_imports"]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${operation}_policy ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select_policy ON ${table} FOR SELECT USING (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_insert_policy ON ${table} FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_update_policy ON ${table} FOR UPDATE USING (tenant_id = current_app_tenant_id()) WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_delete_policy ON ${table} FOR DELETE USING (tenant_id = current_app_tenant_id())`);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      // The application role owns these tables. FORCE prevents the owner from
      // bypassing the tenant policies when a query forgets its tenant context.
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    console.log("[rls] bank cash tables: 4 policies each, RLS enabled and forced");

    // ── append-only holding corrections ────────────────────────────────────
    for (const operation of ["select", "insert", "update", "delete"]) {
      await client.query(`DROP POLICY IF EXISTS holding_corrections_${operation}_policy ON holding_corrections`);
    }
    await client.query(`CREATE POLICY holding_corrections_select_policy ON holding_corrections FOR SELECT USING (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY holding_corrections_insert_policy ON holding_corrections FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id() AND actor_user_id = current_app_user_id())`);
    // Deliberately no UPDATE/DELETE policies: correction evidence is immutable.
    await client.query(`ALTER TABLE holding_corrections ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE holding_corrections FORCE ROW LEVEL SECURITY`);
    console.log("[rls] holding_corrections: SELECT+INSERT policies applied, RLS enabled and forced");

    // ── reconciliation source ledgers (append-only) ────────────────────────
    for (const table of ["external_cash_events", "property_capital_improvements", "asset_valuation_observations", "pms_cash_flows"]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${operation}_policy ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select_policy ON ${table} FOR SELECT USING (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_insert_policy ON ${table} FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id() AND actor_user_id = current_app_user_id())`);
      // Deliberately no UPDATE/DELETE policy: originals and their correction
      // chain are permanent source evidence.
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    for (const operation of ["select", "insert", "update", "delete"]) {
      await client.query(`DROP POLICY IF EXISTS instrument_identity_resolutions_${operation}_policy ON instrument_identity_resolutions`);
    }
    await client.query(`CREATE POLICY instrument_identity_resolutions_select_policy ON instrument_identity_resolutions FOR SELECT USING (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY instrument_identity_resolutions_insert_policy ON instrument_identity_resolutions FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id() AND actor_user_id = current_app_user_id())`);
    await client.query(`CREATE POLICY instrument_identity_resolutions_update_policy ON instrument_identity_resolutions FOR UPDATE USING (tenant_id = current_app_tenant_id()) WITH CHECK (tenant_id = current_app_tenant_id() AND actor_user_id = current_app_user_id())`);
    await client.query(`ALTER TABLE instrument_identity_resolutions ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE instrument_identity_resolutions FORCE ROW LEVEL SECURITY`);
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reconciliation_ledger_runtime') THEN
          CREATE ROLE reconciliation_ledger_runtime NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
        END IF;
      END $$;
    `);
    await client.query(`GRANT reconciliation_ledger_runtime TO CURRENT_USER`);
    await client.query(`GRANT USAGE ON SCHEMA public TO reconciliation_ledger_runtime`);
    await client.query(`GRANT SELECT ON entities, portfolios, real_estate_properties, private_investments, private_equity_funds, insurance_policies, debt_funds, fixed_income_holdings, equity_line_holdings TO reconciliation_ledger_runtime`);
    await client.query(`GRANT SELECT, INSERT ON external_cash_events, property_capital_improvements, asset_valuation_observations, pms_cash_flows TO reconciliation_ledger_runtime`);
    await client.query(`GRANT SELECT, INSERT, UPDATE ON instrument_identity_resolutions TO reconciliation_ledger_runtime`);
    await client.query(`
      CREATE OR REPLACE FUNCTION enforce_reconciliation_ledger_consistency()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $$
      BEGIN
        -- Equity-line registers carry a tenant-scoped free-text owner rather
        -- than an entity FK. Their valuation rows legitimately have no
        -- entity_id and are validated against the authoritative parent below.
        IF TG_TABLE_NAME NOT IN ('asset_valuation_observations', 'pms_cash_flows') OR NEW.entity_id IS NOT NULL THEN
          IF NOT EXISTS (
            SELECT 1 FROM entities
            WHERE id = NEW.entity_id AND tenant_id = NEW.tenant_id
          ) THEN
            RAISE EXCEPTION 'Ledger entity and tenant do not match' USING ERRCODE = '23514';
          END IF;
        END IF;

        IF TG_TABLE_NAME = 'external_cash_events' THEN
          IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM external_cash_events
            WHERE id = NEW.supersedes_id
              AND tenant_id = NEW.tenant_id
              AND entity_id = NEW.entity_id
          ) THEN
            RAISE EXCEPTION 'Cash-event parent, entity, and tenant do not match' USING ERRCODE = '23514';
          END IF;
          IF NEW.event_type = 'HOUSEHOLD_SPENDING' AND NEW.entry_kind <> 'REVERSAL' THEN
            PERFORM pg_advisory_xact_lock(hashtext(
              'monthly-spending:' || NEW.tenant_id || ':' || NEW.entity_id || ':' ||
              NEW.currency || ':' || NEW.period_month
            ));
            IF EXISTS (
              SELECT 1 FROM external_cash_events existing
              WHERE existing.tenant_id = NEW.tenant_id
                AND existing.entity_id = NEW.entity_id
                AND existing.currency = NEW.currency
                AND existing.period_month = NEW.period_month
                AND existing.event_type = 'HOUSEHOLD_SPENDING'
                AND existing.entry_kind <> 'REVERSAL'
                AND existing.id IS DISTINCT FROM NEW.supersedes_id
                AND NOT EXISTS (
                  SELECT 1 FROM external_cash_events child
                  WHERE child.supersedes_id = existing.id
                )
            ) THEN
              RAISE EXCEPTION 'A live monthly spending total already exists' USING ERRCODE = '23505';
            END IF;
          END IF;
        END IF;

        IF TG_TABLE_NAME = 'property_capital_improvements' THEN
          IF NOT EXISTS (
            SELECT 1 FROM real_estate_properties
            WHERE id = NEW.property_id
              AND tenant_id = NEW.tenant_id
              AND entity_id = NEW.entity_id
          ) THEN
            RAISE EXCEPTION 'Improvement property, entity, and tenant do not match' USING ERRCODE = '23514';
          END IF;
          IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM property_capital_improvements
            WHERE id = NEW.supersedes_id
              AND tenant_id = NEW.tenant_id
              AND entity_id = NEW.entity_id
              AND property_id = NEW.property_id
          ) THEN
            RAISE EXCEPTION 'Improvement parent, property, entity, and tenant do not match' USING ERRCODE = '23514';
          END IF;
        END IF;

        IF TG_TABLE_NAME = 'asset_valuation_observations' THEN
          IF NEW.entity_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM entities WHERE id = NEW.entity_id AND tenant_id = NEW.tenant_id
          ) THEN
            RAISE EXCEPTION 'Valuation entity and tenant do not match' USING ERRCODE = '23514';
          END IF;
          IF NOT (
            (NEW.asset_class = 'REAL_ESTATE' AND EXISTS (SELECT 1 FROM real_estate_properties WHERE id = NEW.asset_id AND tenant_id = NEW.tenant_id AND entity_id IS NOT DISTINCT FROM NEW.entity_id)) OR
            (NEW.asset_class = 'PRIVATE_INVESTMENT' AND EXISTS (SELECT 1 FROM private_investments WHERE id = NEW.asset_id AND tenant_id = NEW.tenant_id AND entity_id IS NOT DISTINCT FROM NEW.entity_id)) OR
            (NEW.asset_class = 'PRIVATE_EQUITY' AND EXISTS (SELECT 1 FROM private_equity_funds WHERE id = NEW.asset_id AND tenant_id = NEW.tenant_id AND entity_id IS NOT DISTINCT FROM NEW.entity_id)) OR
            (NEW.asset_class = 'INSURANCE_INVESTMENT' AND EXISTS (SELECT 1 FROM insurance_policies WHERE id = NEW.asset_id AND tenant_id = NEW.tenant_id AND entity_id IS NOT DISTINCT FROM NEW.entity_id)) OR
            (NEW.asset_class = 'DEBT_FUND' AND EXISTS (SELECT 1 FROM debt_funds WHERE id = NEW.asset_id AND tenant_id = NEW.tenant_id AND entity_id IS NOT DISTINCT FROM NEW.entity_id)) OR
            (NEW.asset_class = 'FIXED_INCOME' AND EXISTS (SELECT 1 FROM fixed_income_holdings WHERE id = NEW.asset_id AND tenant_id = NEW.tenant_id AND entity_id IS NOT DISTINCT FROM NEW.entity_id)) OR
            (NEW.asset_class IN ('PROMOTER','IIFL','LEGACY_BANK_CASH','SHORT_TERM_FUNDS') AND EXISTS (
              SELECT 1 FROM equity_line_holdings
              WHERE id = NEW.asset_id AND tenant_id = NEW.tenant_id
                AND bucket = CASE NEW.asset_class
                  WHEN 'PROMOTER' THEN 'PROMOTER' WHEN 'IIFL' THEN 'IIFL'
                  WHEN 'LEGACY_BANK_CASH' THEN 'CASH' ELSE 'STF' END
            ))
          ) THEN
            RAISE EXCEPTION 'Valuation asset, entity, class, and tenant do not match' USING ERRCODE = '23514';
          END IF;
          IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM asset_valuation_observations
            WHERE id = NEW.supersedes_id AND tenant_id = NEW.tenant_id
              AND asset_class = NEW.asset_class AND asset_id = NEW.asset_id
              AND currency = NEW.currency
          ) THEN
            RAISE EXCEPTION 'Valuation correction parent and asset do not match' USING ERRCODE = '23514';
          END IF;
        END IF;

        IF TG_TABLE_NAME = 'pms_cash_flows' THEN
          IF NEW.tenant_id IS NULL OR NEW.portfolio_id IS NULL OR NEW.fund_group_key IS NULL THEN
            RAISE EXCEPTION 'PMS flow tenant, portfolio, and fund group are required' USING ERRCODE = '23502';
          END IF;
          IF NEW.type NOT IN ('CONTRIBUTION', 'WITHDRAWAL', 'CAPITAL_DISTRIBUTION', 'TAX_PAYMENT') THEN
            RAISE EXCEPTION 'PMS flow type must use a normalized ledger event type' USING ERRCODE = '23514';
          END IF;
          IF NOT EXISTS (
            SELECT 1 FROM portfolios
            WHERE id = NEW.portfolio_id
              AND tenant_id = NEW.tenant_id
              AND entity_id IS NOT DISTINCT FROM NEW.entity_id
              AND type = 'PMS'
          ) THEN
            RAISE EXCEPTION 'PMS flow portfolio, entity, and tenant do not match' USING ERRCODE = '23514';
          END IF;
          IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM pms_cash_flows
            WHERE id = NEW.supersedes_id
              AND tenant_id = NEW.tenant_id
              AND entity_id IS NOT DISTINCT FROM NEW.entity_id
              AND portfolio_id = NEW.portfolio_id
          ) THEN
            RAISE EXCEPTION 'PMS correction parent and fund do not match' USING ERRCODE = '23514';
          END IF;
        END IF;
        RETURN NEW;
      END
      $$;
    `);
    for (const table of ["external_cash_events", "property_capital_improvements", "asset_valuation_observations", "pms_cash_flows"]) {
      await client.query(`DROP TRIGGER IF EXISTS ${table}_consistency ON ${table}`);
      await client.query(`CREATE TRIGGER ${table}_consistency BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION enforce_reconciliation_ledger_consistency()`);
    }
    await client.query(`
      CREATE OR REPLACE FUNCTION reject_reconciliation_ledger_mutation()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        -- Controlled maintenance escape hatch for tenant fixture/retention
        -- cleanup. Runtime requests never set this transaction-local GUC.
        IF current_setting('app.reconciliation_ledger_cleanup', true) = 'on' THEN
          RETURN COALESCE(NEW, OLD);
        END IF;
        RAISE EXCEPTION 'Reconciliation source ledgers are append-only; append a correction or reversal'
          USING ERRCODE = '55000';
      END
      $$;
    `);
    for (const table of ["external_cash_events", "property_capital_improvements", "asset_valuation_observations", "pms_cash_flows"]) {
      await client.query(`DROP TRIGGER IF EXISTS ${table}_immutable ON ${table}`);
      await client.query(`CREATE TRIGGER ${table}_immutable BEFORE UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION reject_reconciliation_ledger_mutation()`);
    }
    console.log("[rls] reconciliation ledgers: append-only policies and consistency triggers applied");

    await client.query("COMMIT");
    console.log("[rls] All RLS policies applied successfully.");
  } catch (e: any) {
    await client.query("ROLLBACK");
    console.error("[rls] ERROR — rolled back:", e.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

apply();
