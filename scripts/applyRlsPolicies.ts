import { BANK_CASH_TENANT_PREDICATE } from "../shared/bank-cash-policies";
import { invitTableNames, invitPolicyExpressions } from "../shared/invit-access";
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
import { readFile } from "node:fs/promises";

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

    for (const table of invitTableNames) {
      if (!(await client.query("SELECT to_regclass($1) AS name", [table])).rows[0]?.name) continue;
      const expressions = invitPolicyExpressions(table);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      for (const action of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${action} ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select ON ${table} FOR SELECT TO public USING (${expressions.scope})`);
      await client.query(`CREATE POLICY ${table}_insert ON ${table} FOR INSERT TO public WITH CHECK (${expressions.insert})`);
      await client.query(`CREATE POLICY ${table}_update ON ${table} FOR UPDATE TO public USING (false) WITH CHECK (false)`);
      await client.query(`CREATE POLICY ${table}_delete ON ${table} FOR DELETE TO public USING (false)`);
    }

    // New draft storage is optional on older schemas, but must be forced-tenant
    // scoped whenever present. This does not create tables during startup.
    await client.query(`DO $$ BEGIN
      IF to_regclass('public.import_drafts') IS NOT NULL THEN
        ALTER TABLE import_drafts ENABLE ROW LEVEL SECURITY;
        ALTER TABLE import_drafts FORCE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS import_drafts_tenant ON import_drafts;
        CREATE POLICY import_drafts_tenant ON import_drafts FOR ALL
          USING (tenant_id = current_app_tenant_id())
          WITH CHECK (tenant_id = current_app_tenant_id());
      END IF;
    END $$`);

    for (const action of ["select", "insert", "update", "delete"]) {
      await client.query(`DROP POLICY IF EXISTS fund_history_links_${action} ON fund_history_links`);
    }
    await client.query(`CREATE POLICY fund_history_links_select ON fund_history_links FOR SELECT
      USING (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY fund_history_links_insert ON fund_history_links FOR INSERT
      WITH CHECK (tenant_id = current_app_tenant_id() AND reviewed_by_user_id = current_app_user_id()
        AND EXISTS (SELECT 1 FROM equity_holdings h JOIN snapshots s ON s.id = h.snapshot_id
          JOIN portfolios p ON p.id = s.portfolio_id
          WHERE h.id = source_holding_id AND p.tenant_id = current_app_tenant_id())
        AND EXISTS (SELECT 1 FROM equity_holdings h JOIN snapshots s ON s.id = h.snapshot_id
          JOIN portfolios p ON p.id = s.portfolio_id
          WHERE h.id = target_holding_id AND p.tenant_id = current_app_tenant_id()))`);
    await client.query(`CREATE POLICY fund_history_links_update ON fund_history_links FOR UPDATE USING (false)`);
    await client.query(`CREATE POLICY fund_history_links_delete ON fund_history_links FOR DELETE USING (false)`);
    await client.query("ALTER TABLE fund_history_links ENABLE ROW LEVEL SECURITY");
    await client.query("ALTER TABLE fund_history_links FORCE ROW LEVEL SECURITY");

    await client.query(`DROP POLICY IF EXISTS april_opening_baselines_select ON april_opening_baselines`);
    await client.query(`DROP POLICY IF EXISTS april_opening_baselines_insert ON april_opening_baselines`);
    await client.query(`DROP POLICY IF EXISTS april_opening_baselines_update ON april_opening_baselines`);
    await client.query(`DROP POLICY IF EXISTS april_opening_baselines_delete ON april_opening_baselines`);
    await client.query(`CREATE POLICY april_opening_baselines_select ON april_opening_baselines FOR SELECT
      USING (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY april_opening_baselines_insert ON april_opening_baselines FOR INSERT
      WITH CHECK (tenant_id = current_app_tenant_id() AND reviewed_by_user_id = current_app_user_id())`);
    await client.query(`CREATE POLICY april_opening_baselines_update ON april_opening_baselines FOR UPDATE USING (false)`);
    await client.query(`CREATE POLICY april_opening_baselines_delete ON april_opening_baselines FOR DELETE USING (false)`);
    await client.query("ALTER TABLE april_opening_baselines ENABLE ROW LEVEL SECURITY");
    await client.query("ALTER TABLE april_opening_baselines FORCE ROW LEVEL SECURITY");

    // Investor grants are not workspace memberships. Recipients can read only
    // their own grant; only current-workspace managers can create/change grants.
    const investorManager = `tenant_id = current_app_tenant_id() AND EXISTS (
      SELECT 1 FROM tenant_members m WHERE m.tenant_id = investor_access_links.tenant_id
      AND m.user_id = current_app_user_id() AND m.status = 'active' AND m.role IN ('admin', 'owner')
    )`;
    const investorOwner = `EXISTS (SELECT 1 FROM entities e
      WHERE e.id = investor_access_links.entity_id AND e.tenant_id = investor_access_links.tenant_id)`;
    for (const operation of ["select", "insert", "update", "delete"]) {
      await client.query(`DROP POLICY IF EXISTS investor_access_${operation} ON investor_access_links`);
    }
    await client.query(`CREATE POLICY investor_access_select ON investor_access_links FOR SELECT
      USING (recipient_user_id = current_app_user_id() OR (${investorManager}))`);
    await client.query(`CREATE POLICY investor_access_insert ON investor_access_links FOR INSERT
      WITH CHECK (${investorManager} AND ${investorOwner} AND created_by = current_app_user_id())`);
    await client.query(`CREATE POLICY investor_access_update ON investor_access_links FOR UPDATE
      USING (${investorManager}) WITH CHECK (${investorManager} AND ${investorOwner})`);
    await client.query(`CREATE POLICY investor_access_delete ON investor_access_links FOR DELETE USING (false)`);
    await client.query("ALTER TABLE investor_access_links ENABLE ROW LEVEL SECURITY");
    await client.query("ALTER TABLE investor_access_links FORCE ROW LEVEL SECURITY");
    console.log("[rls] restricted investor access: tenant manager writes, recipient-only reads");

    for (const table of ["stock_categories", "stock_category_assignments"]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${operation}_policy ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select_policy ON ${table} FOR SELECT USING (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_insert_policy ON ${table} FOR INSERT WITH CHECK (
        tenant_id = current_app_tenant_id()
        AND EXISTS (SELECT 1 FROM portfolios p WHERE p.id = portfolio_id AND p.tenant_id = current_app_tenant_id())
      )`);
      await client.query(`CREATE POLICY ${table}_update_policy ON ${table} FOR UPDATE
        USING (tenant_id = current_app_tenant_id())
        WITH CHECK (
          tenant_id = current_app_tenant_id()
          AND EXISTS (SELECT 1 FROM portfolios p WHERE p.id = portfolio_id AND p.tenant_id = current_app_tenant_id())
        )`);
      await client.query(`CREATE POLICY ${table}_delete_policy ON ${table} FOR DELETE USING (tenant_id = current_app_tenant_id())`);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    await client.query(`DROP POLICY stock_category_assignments_insert_policy ON stock_category_assignments`);
    await client.query(`DROP POLICY stock_category_assignments_update_policy ON stock_category_assignments`);
    await client.query(`CREATE POLICY stock_category_assignments_insert_policy ON stock_category_assignments FOR INSERT WITH CHECK (
      tenant_id = current_app_tenant_id()
      AND EXISTS (SELECT 1 FROM portfolios p WHERE p.id = portfolio_id AND p.tenant_id = current_app_tenant_id())
      AND EXISTS (SELECT 1 FROM stock_categories c WHERE c.id = category_id
        AND c.portfolio_id = portfolio_id AND c.tenant_id = current_app_tenant_id())
    )`);
    await client.query(`CREATE POLICY stock_category_assignments_update_policy ON stock_category_assignments FOR UPDATE
      USING (tenant_id = current_app_tenant_id())
      WITH CHECK (
        tenant_id = current_app_tenant_id()
        AND EXISTS (SELECT 1 FROM portfolios p WHERE p.id = portfolio_id AND p.tenant_id = current_app_tenant_id())
        AND EXISTS (SELECT 1 FROM stock_categories c WHERE c.id = category_id
          AND c.portfolio_id = portfolio_id AND c.tenant_id = current_app_tenant_id())
      )`);
    console.log("[rls] stock categories: tenant policies applied, RLS enabled and forced");

    // LRS advisor names and entry metadata are tenant-owned.  Metadata also
    // records current-view removals, so it must never be visible cross-tenant.
    for (const table of ["lrs_advisors", "lrs_entry_metadata"]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${operation}_policy ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select_policy ON ${table} FOR SELECT USING (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_insert_policy ON ${table} FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_update_policy ON ${table} FOR UPDATE USING (tenant_id = current_app_tenant_id()) WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_delete_policy ON ${table} FOR DELETE USING (tenant_id = current_app_tenant_id())`);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    await client.query(`DROP POLICY lrs_entry_metadata_insert_policy ON lrs_entry_metadata`);
    await client.query(`DROP POLICY lrs_entry_metadata_update_policy ON lrs_entry_metadata`);
    const lrsMetadataTenantCheck = `
      tenant_id = current_app_tenant_id()
      AND (advisor_id IS NULL OR EXISTS (
        SELECT 1 FROM lrs_advisors a
        WHERE a.id = advisor_id AND a.tenant_id = current_app_tenant_id() AND a.archived_at IS NULL
      ))
      AND EXISTS (
        SELECT 1 FROM equity_holdings h
        JOIN snapshots s ON s.id = h.snapshot_id
        JOIN portfolios p ON p.id = s.portfolio_id
        WHERE h.id = holding_id AND p.tenant_id = current_app_tenant_id() AND p.type = 'FOREIGN_STOCKS'
      )
    `;
    await client.query(`CREATE POLICY lrs_entry_metadata_insert_policy ON lrs_entry_metadata FOR INSERT WITH CHECK (${lrsMetadataTenantCheck})`);
    await client.query(`CREATE POLICY lrs_entry_metadata_update_policy ON lrs_entry_metadata FOR UPDATE
      USING (tenant_id = current_app_tenant_id()) WITH CHECK (${lrsMetadataTenantCheck})`);
    console.log("[rls] LRS advisors and entry metadata: tenant policies applied, RLS enabled and forced");

    // Append-only record history: application users can select and insert
    // revisions, but can never update/delete prior evidence.
    // Drizzle push does not reliably reconcile changed CHECK expressions, so
    // make this additive/constraint refresh safe for existing installations.
    await client.query(`
      ALTER TABLE lrs_record_history_events
        ADD COLUMN IF NOT EXISTS gross_amount double precision,
        ADD COLUMN IF NOT EXISTS tax_withheld double precision,
        ADD COLUMN IF NOT EXISTS net_amount double precision;
      ALTER TABLE lrs_record_history_events
        DROP CONSTRAINT IF EXISTS lrs_record_history_action_check,
        DROP CONSTRAINT IF EXISTS lrs_record_history_quantity_check,
        DROP CONSTRAINT IF EXISTS lrs_record_history_price_check,
        DROP CONSTRAINT IF EXISTS lrs_record_history_dividend_fields_check;
      ALTER TABLE lrs_record_history_events
        ALTER COLUMN quantity DROP NOT NULL,
        ALTER COLUMN price DROP NOT NULL,
        ALTER COLUMN gross_amount TYPE double precision USING gross_amount::double precision,
        ALTER COLUMN tax_withheld TYPE double precision USING tax_withheld::double precision,
        ALTER COLUMN net_amount TYPE double precision USING net_amount::double precision;
      ALTER TABLE lrs_record_history_events
        ADD CONSTRAINT lrs_record_history_action_check CHECK (action IN ('BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'SPLIT')),
        ADD CONSTRAINT lrs_record_history_quantity_check CHECK (
          is_deleted OR action IN ('DIVIDEND', 'INTEREST') OR (action = 'SPLIT' AND quantity <> 0) OR quantity > 0
        ),
        ADD CONSTRAINT lrs_record_history_price_check CHECK (action IN ('DIVIDEND', 'INTEREST', 'SPLIT') OR price >= 0),
        ADD CONSTRAINT lrs_record_history_dividend_fields_check CHECK (
          (action IN ('DIVIDEND', 'INTEREST') AND quantity IS NULL AND price IS NULL AND fees = 0
            AND gross_amount > 0 AND tax_withheld >= 0 AND tax_withheld <= gross_amount
            AND abs(net_amount - (gross_amount - tax_withheld))
              <= 1e-6 * greatest(1.0, abs(gross_amount), abs(tax_withheld))
            AND abs(amount::double precision - net_amount)
              <= 1e-6 * greatest(1.0, abs(net_amount)))
          OR
          (action = 'SPLIT' AND quantity IS NOT NULL AND quantity <> 0 AND price IS NULL
            AND fees = 0 AND amount = 0
            AND gross_amount IS NULL AND tax_withheld IS NULL AND net_amount IS NULL)
          OR
          (action NOT IN ('DIVIDEND', 'INTEREST', 'SPLIT') AND quantity IS NOT NULL AND price IS NOT NULL
            AND gross_amount IS NULL AND tax_withheld IS NULL AND net_amount IS NULL)
        );
    `);
    for (const operation of ["select", "insert", "update", "delete"]) {
      await client.query(`DROP POLICY IF EXISTS lrs_record_history_events_${operation}_policy ON lrs_record_history_events`);
    }
    await client.query(`CREATE POLICY lrs_record_history_events_select_policy ON lrs_record_history_events
      FOR SELECT USING (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY lrs_record_history_events_insert_policy ON lrs_record_history_events
      FOR INSERT WITH CHECK (
        tenant_id = current_app_tenant_id()
        AND created_by_user_id = current_app_user_id()
        AND EXISTS (
          SELECT 1 FROM equity_holdings h
          JOIN snapshots s ON s.id = h.snapshot_id
          JOIN portfolios p ON p.id = s.portfolio_id
          WHERE h.id = holding_id AND p.tenant_id = current_app_tenant_id()
            AND p.type = 'FOREIGN_STOCKS'
        )
        AND (
          (source = 'manual' AND source_trade_transaction_id IS NULL)
          OR
          (source = 'imported' AND EXISTS (
            SELECT 1 FROM trade_transactions t
            WHERE t.id = source_trade_transaction_id
              AND t.tenant_id = current_app_tenant_id()
          ))
        )
      )`);
    await client.query(`ALTER TABLE lrs_record_history_events ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE lrs_record_history_events FORCE ROW LEVEL SECURITY`);
    console.log("[rls] LRS record-only history: append-only tenant policies applied, RLS enabled and forced");

    await client.query(`DROP POLICY IF EXISTS dbs_statement_documents_select_policy ON dbs_statement_documents`);
    await client.query(`DROP POLICY IF EXISTS dbs_statement_documents_insert_policy ON dbs_statement_documents`);
    await client.query(`DROP POLICY IF EXISTS dbs_statement_documents_update_policy ON dbs_statement_documents`);
    await client.query(`DROP POLICY IF EXISTS dbs_statement_documents_delete_policy ON dbs_statement_documents`);
    await client.query(`CREATE POLICY dbs_statement_documents_select_policy ON dbs_statement_documents FOR SELECT USING (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY dbs_statement_documents_insert_policy ON dbs_statement_documents FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY dbs_statement_documents_update_policy ON dbs_statement_documents FOR UPDATE USING (tenant_id = current_app_tenant_id()) WITH CHECK (tenant_id = current_app_tenant_id())`);
    await client.query(`CREATE POLICY dbs_statement_documents_delete_policy ON dbs_statement_documents FOR DELETE USING (tenant_id = current_app_tenant_id())`);
    await client.query(`ALTER TABLE dbs_statement_documents ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE dbs_statement_documents FORCE ROW LEVEL SECURITY`);
    console.log("[rls] dbs_statement_documents: 4 policies applied, RLS enabled and forced");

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

    // Tenant-owned broker accounts/transfers use their schema-declared policy
    // as well as FORCE, so a connection that owns the tables cannot bypass it.
    for (const table of ["broker_cash_accounts", "broker_cash_transfers", "sip_schedules"]) {
      await client.query(`DROP POLICY IF EXISTS ${table}_tenant ON ${table}`);
      await client.query(`CREATE POLICY ${table}_tenant ON ${table} FOR ALL
        USING (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }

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
    await client.query(`ALTER TABLE trade_transactions FORCE ROW LEVEL SECURITY`);
    console.log("[rls] trade_transactions: 4 policies applied, RLS enabled and forced");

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
    await client.query(`ALTER TABLE contract_note_imports FORCE ROW LEVEL SECURITY`);
    console.log("[rls] contract_note_imports: 4 policies applied, RLS enabled and forced");

    // ── contract_note_holding_reviews (durable reviewed-apply tokens) ───────
    for (const operation of ["select", "insert", "update", "delete"]) {
      await client.query(`DROP POLICY IF EXISTS contract_note_holding_reviews_${operation}_policy ON contract_note_holding_reviews`);
    }
    await client.query(`
      CREATE POLICY contract_note_holding_reviews_select_policy ON contract_note_holding_reviews
        FOR SELECT USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY contract_note_holding_reviews_insert_policy ON contract_note_holding_reviews
        FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id() AND created_by = current_app_user_id())
    `);
    await client.query(`
      CREATE POLICY contract_note_holding_reviews_update_policy ON contract_note_holding_reviews
        FOR UPDATE USING (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY contract_note_holding_reviews_delete_policy ON contract_note_holding_reviews
        FOR DELETE USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE contract_note_holding_reviews ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE contract_note_holding_reviews FORCE ROW LEVEL SECURITY`);
    console.log("[rls] contract_note_holding_reviews: tenant policies applied");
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

    // ── mf_reconciliation_documents (SELECT + INSERT only — immutable source PDFs) ──
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_documents_select_policy ON mf_reconciliation_documents`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_documents_insert_policy ON mf_reconciliation_documents`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_documents_update_policy ON mf_reconciliation_documents`);
    await client.query(`DROP POLICY IF EXISTS mf_reconciliation_documents_delete_policy ON mf_reconciliation_documents`);
    await client.query(`
      CREATE POLICY mf_reconciliation_documents_select_policy ON mf_reconciliation_documents
        FOR SELECT
        USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY mf_reconciliation_documents_insert_policy ON mf_reconciliation_documents
        FOR INSERT
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE mf_reconciliation_documents ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE mf_reconciliation_documents FORCE ROW LEVEL SECURITY`);
    console.log("[rls] mf_reconciliation_documents: SELECT+INSERT policies applied, RLS enabled and forced");

    // CAS statement vault uploads and filing overlays are tenant-private.
    // Reconciliation PDF bytes continue to use their immutable source table;
    // cas_statement_filings holds only mutable entity/date filing metadata.
    for (const table of ["cas_statement_documents", "cas_statement_filings"]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${operation}_policy ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select_policy ON ${table} FOR SELECT USING (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_insert_policy ON ${table} FOR INSERT WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_update_policy ON ${table} FOR UPDATE USING (tenant_id = current_app_tenant_id()) WITH CHECK (tenant_id = current_app_tenant_id())`);
      await client.query(`CREATE POLICY ${table}_delete_policy ON ${table} FOR DELETE USING (tenant_id = current_app_tenant_id())`);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    await client.query(`
      CREATE OR REPLACE FUNCTION enforce_cas_statement_filing_consistency()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
      BEGIN
        IF NEW.entity_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM entities WHERE id = NEW.entity_id AND tenant_id = NEW.tenant_id
        ) THEN
          RAISE EXCEPTION 'CAS statement filing entity and tenant do not match' USING ERRCODE = '23514';
        END IF;
        IF TG_TABLE_NAME = 'cas_statement_filings' THEN
          IF NOT EXISTS (
            SELECT 1 FROM mf_reconciliation_runs
            WHERE id = NEW.reconciliation_run_id AND tenant_id = NEW.tenant_id
          ) THEN
            RAISE EXCEPTION 'CAS statement filing run and tenant do not match' USING ERRCODE = '23514';
          END IF;
        END IF;
        RETURN NEW;
      END $$;
    `);
    for (const table of ["cas_statement_documents", "cas_statement_filings"]) {
      await client.query(`DROP TRIGGER IF EXISTS ${table}_consistency ON ${table}`);
      await client.query(`CREATE TRIGGER ${table}_consistency BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION enforce_cas_statement_filing_consistency()`);
    }
    console.log("[rls] CAS statement vault documents and filing overlays: tenant policies applied, RLS enabled and forced");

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

    // Match documentTenantPolicies in shared/schema.ts and preserve the
    // deployed rule: a missing or empty tenant setting grants no access.
    const documentTenantPredicate = "tenant_id = NULLIF(current_setting('app.active_tenant_id', true), '')";
    for (const table of ["insurance_policy_documents", "real_estate_sellers", "real_estate_documents"]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${operation}_policy ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select_policy ON ${table} FOR SELECT USING (${documentTenantPredicate})`);
      await client.query(`CREATE POLICY ${table}_insert_policy ON ${table} FOR INSERT WITH CHECK (${documentTenantPredicate})`);
      await client.query(`CREATE POLICY ${table}_update_policy ON ${table} FOR UPDATE USING (${documentTenantPredicate}) WITH CHECK (${documentTenantPredicate})`);
      await client.query(`CREATE POLICY ${table}_delete_policy ON ${table} FOR DELETE USING (${documentTenantPredicate})`);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      if (table !== "insurance_policy_documents") await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      console.log(`[rls] ${table}: document tenant policies applied`);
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
      await client.query(`CREATE POLICY ${table}_select_policy ON ${table} FOR SELECT USING (${BANK_CASH_TENANT_PREDICATE})`);
      await client.query(`CREATE POLICY ${table}_insert_policy ON ${table} FOR INSERT WITH CHECK (${BANK_CASH_TENANT_PREDICATE})`);
      await client.query(`CREATE POLICY ${table}_update_policy ON ${table} FOR UPDATE USING (${BANK_CASH_TENANT_PREDICATE}) WITH CHECK (${BANK_CASH_TENANT_PREDICATE})`);
      await client.query(`CREATE POLICY ${table}_delete_policy ON ${table} FOR DELETE USING (${BANK_CASH_TENANT_PREDICATE})`);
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

    // Preserve tenant isolation for source-evidence tables retained across the
    // application rollback. The restored UI does not write these tables, but
    // publishing must neither drop their policies nor disable their RLS.
    // A legacy shared reconciliation trigger rejected valid unassigned
    // Alternatives cash flows because it required every ledger row to point to
    // an entity. PMS/Alternatives ownership is inherited from the portfolio;
    // null is valid only when both parent and child are unassigned.
    await client.query(`
      CREATE OR REPLACE FUNCTION enforce_pms_cash_flow_consistency()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM portfolios
          WHERE id = NEW.portfolio_id
            AND tenant_id = NEW.tenant_id
            AND entity_id IS NOT DISTINCT FROM NEW.entity_id
        ) THEN
          RAISE EXCEPTION 'Cash-flow portfolio, entity, and tenant do not match'
            USING ERRCODE = '23514';
        END IF;
        IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM pms_cash_flows
          WHERE id = NEW.supersedes_id
            AND portfolio_id = NEW.portfolio_id
            AND tenant_id = NEW.tenant_id
            AND entity_id IS NOT DISTINCT FROM NEW.entity_id
        ) THEN
          RAISE EXCEPTION 'Cash-flow correction parent, portfolio, entity, and tenant do not match'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END
      $$
    `);
    await client.query(`DROP TRIGGER IF EXISTS pms_cash_flows_consistency ON pms_cash_flows`);
    await client.query(`
      CREATE TRIGGER pms_cash_flows_consistency
      BEFORE INSERT OR UPDATE ON pms_cash_flows
      FOR EACH ROW EXECUTE FUNCTION enforce_pms_cash_flow_consistency()
    `);
    await client.query(`DROP POLICY IF EXISTS pms_cash_flows_select_policy ON pms_cash_flows`);
    await client.query(`DROP POLICY IF EXISTS pms_cash_flows_insert_policy ON pms_cash_flows`);
    await client.query(`DROP POLICY IF EXISTS pms_cash_flows_update_policy ON pms_cash_flows`);
    await client.query(`DROP POLICY IF EXISTS pms_cash_flows_delete_policy ON pms_cash_flows`);
    await client.query(`ALTER TABLE pms_cash_flows DISABLE ROW LEVEL SECURITY`);
    // Keep the database constraint aligned with the native Alternatives ledger.
    // Older databases only admitted contribution/distribution rows and rejected
    // valid income and principal-repayment history during cross-register moves.
    await client.query(`ALTER TABLE pms_cash_flows DROP CONSTRAINT IF EXISTS pms_flows_type_check`);
    await client.query(`ALTER TABLE pms_cash_flows DROP CONSTRAINT IF EXISTS pms_flows_type_check_v2`);
    await client.query(`
      ALTER TABLE pms_cash_flows ADD CONSTRAINT pms_flows_type_check_v2 CHECK (
        type IN (
          'CONTRIBUTION', 'WITHDRAWAL', 'CAPITAL_DISTRIBUTION', 'TAX_PAYMENT',
          'INVESTMENT', 'DISTRIBUTION', 'INTEREST', 'DIVIDEND', 'PRINCIPAL_REPAYMENT'
        )
      )
    `);
    await client.query(`
      UPDATE pms_cash_flows AS flow
      SET
        tenant_id = COALESCE(flow.tenant_id, portfolio.tenant_id),
        entity_id = COALESCE(flow.entity_id, portfolio.entity_id),
        currency = COALESCE(
          NULLIF(upper(trim(flow.currency)), ''),
          NULLIF(upper(trim(portfolio.currency)), ''),
          'INR'
        ),
        fund_group_key = COALESCE(
          NULLIF(flow.fund_group_key, ''),
          upper(regexp_replace(trim(portfolio.name), '\\s+', ' ', 'g'))
            || '::' || COALESCE(portfolio.entity_id::text, '')
            || '::' || COALESCE(NULLIF(upper(trim(portfolio.currency)), ''), 'INR')
        ),
        source_type = COALESCE(NULLIF(flow.source_type, ''), 'LEGACY'),
        evidence_reference = COALESCE(
          NULLIF(flow.evidence_reference, ''),
          'Legacy PMS cash flow'
        )
      FROM portfolios AS portfolio
      WHERE flow.portfolio_id = portfolio.id
        AND (
          flow.tenant_id IS NULL
          OR flow.currency IS NULL
          OR flow.fund_group_key IS NULL
          OR flow.source_type IS NULL
          OR flow.evidence_reference IS NULL
        )
    `);
    await client.query(`
      CREATE POLICY pms_cash_flows_select_policy ON pms_cash_flows
        FOR SELECT USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY pms_cash_flows_insert_policy ON pms_cash_flows
        FOR INSERT WITH CHECK (
          tenant_id = current_app_tenant_id()
          AND actor_user_id = current_app_user_id()
        )
    `);
    await client.query(`
      CREATE POLICY pms_cash_flows_update_policy ON pms_cash_flows
        FOR UPDATE
        USING (tenant_id = current_app_tenant_id())
        WITH CHECK (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY pms_cash_flows_delete_policy ON pms_cash_flows
        FOR DELETE USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`ALTER TABLE pms_cash_flows ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE pms_cash_flows FORCE ROW LEVEL SECURITY`);
    console.log("[rls] pms_cash_flows: legacy rows backfilled; 4 policies applied, RLS enabled and forced");

    for (const table of ["pe_fund_records", "pe_fund_attachments"]) {
      if (!(await client.query("SELECT to_regclass($1) AS name", [table])).rows[0]?.name) continue;
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      for (const action of ["select", "insert", "update", "delete"]) {
        await client.query(`DROP POLICY IF EXISTS ${table}_${action} ON ${table}`);
      }
      await client.query(`CREATE POLICY ${table}_select ON ${table} FOR SELECT TO public
        USING (tenant_id = NULLIF(current_setting('app.active_tenant_id',true),''))`);
      await client.query(`CREATE POLICY ${table}_insert ON ${table} FOR INSERT TO public
        WITH CHECK (tenant_id = NULLIF(current_setting('app.active_tenant_id',true),'')
          AND actor_user_id = NULLIF(current_setting('app.current_user_id',true),'')
          AND EXISTS (SELECT 1 FROM private_equity_funds f WHERE f.id = fund_id
            AND f.tenant_id = ${table}.tenant_id AND f.entity_id = ${table}.entity_id))`);
      await client.query(`CREATE POLICY ${table}_update ON ${table} FOR UPDATE TO public USING(false) WITH CHECK(false)`);
      await client.query(`CREATE POLICY ${table}_delete ON ${table} FOR DELETE TO public USING(false)`);
    }

    for (const table of ["external_cash_events", "property_capital_improvements", "asset_valuation_observations", "manual_asset_cash_flows"]) {
      await client.query(`DROP POLICY IF EXISTS ${table}_select_policy ON ${table}`);
      await client.query(`DROP POLICY IF EXISTS ${table}_insert_policy ON ${table}`);
      await client.query(`
        CREATE POLICY ${table}_select_policy ON ${table}
          FOR SELECT USING (tenant_id = current_app_tenant_id())
      `);
      await client.query(`
        CREATE POLICY ${table}_insert_policy ON ${table}
          FOR INSERT WITH CHECK (
            tenant_id = current_app_tenant_id()
            AND actor_user_id = current_app_user_id()
          )
      `);
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    console.log("[rls] retained append-only evidence tables: SELECT+INSERT policies applied, RLS enabled and forced");

    await client.query(`DROP POLICY IF EXISTS iifl_historical_reports_select_policy ON iifl_historical_reports`);
    await client.query(`DROP POLICY IF EXISTS iifl_historical_reports_insert_policy ON iifl_historical_reports`);
    await client.query(`
      CREATE POLICY iifl_historical_reports_select_policy ON iifl_historical_reports
        FOR SELECT USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY iifl_historical_reports_insert_policy ON iifl_historical_reports
        FOR INSERT WITH CHECK (
          tenant_id = current_app_tenant_id()
          AND actor_user_id = current_app_user_id()
        )
    `);
    await client.query(`ALTER TABLE iifl_historical_reports ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE iifl_historical_reports FORCE ROW LEVEL SECURITY`);
    console.log("[rls] iifl_historical_reports: append-only tenant policies applied, RLS enabled and forced");

    await client.query(`DROP POLICY IF EXISTS instrument_identity_resolutions_select_policy ON instrument_identity_resolutions`);
    await client.query(`DROP POLICY IF EXISTS instrument_identity_resolutions_insert_policy ON instrument_identity_resolutions`);
    await client.query(`DROP POLICY IF EXISTS instrument_identity_resolutions_update_policy ON instrument_identity_resolutions`);
    await client.query(`
      CREATE POLICY instrument_identity_resolutions_select_policy ON instrument_identity_resolutions
        FOR SELECT USING (tenant_id = current_app_tenant_id())
    `);
    await client.query(`
      CREATE POLICY instrument_identity_resolutions_insert_policy ON instrument_identity_resolutions
        FOR INSERT WITH CHECK (
          tenant_id = current_app_tenant_id()
          AND actor_user_id = current_app_user_id()
        )
    `);
    await client.query(`
      CREATE POLICY instrument_identity_resolutions_update_policy ON instrument_identity_resolutions
        FOR UPDATE USING (tenant_id = current_app_tenant_id())
        WITH CHECK (
          tenant_id = current_app_tenant_id()
          AND actor_user_id = current_app_user_id()
        )
    `);
    await client.query(`ALTER TABLE instrument_identity_resolutions ENABLE ROW LEVEL SECURITY`);
    await client.query(`ALTER TABLE instrument_identity_resolutions FORCE ROW LEVEL SECURITY`);
    console.log("[rls] retained reconciliation evidence tables: tenant policies applied");

    // Cross-store authoritative investment identity guard. Both writers take
    // one tenant-scoped lock; the trigger deliberately never takes portfolio
    // locks. MF snapshot insertion already takes the tenant snapshot lock first,
    // so the order is snapshot lock -> identity lock for MF writers. Debt
    // writers only take the identity lock and perform MVCC reads, avoiding a
    // lock-order cycle.
    await client.query(`
      CREATE OR REPLACE FUNCTION mf_effective_holding_isin(
        top_level_isin text, raw_row jsonb, raw_text text
      ) RETURNS text LANGUAGE sql IMMUTABLE AS $$
        SELECT coalesce(
          nullif(trim(top_level_isin), ''),
          nullif(trim(raw_row->>'isin'), ''),
          nullif(trim(raw_row->>'ISIN'), ''),
          nullif(trim(raw_row->>'ISIN / CUSIP / Symbol'), ''),
          nullif(trim(substring(raw_text from '(?i)ISIN:[[:space:]]*([A-Z0-9]{10,14})')), '')
        )
      $$;
    `);
    await client.query(`
      CREATE OR REPLACE FUNCTION guard_debt_fund_investment_identity()
      RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE conflict_id text;
      BEGIN
        IF NEW.tenant_id IS NULL OR NEW.source_isin IS NULL OR trim(NEW.source_isin) = '' THEN
          RETURN NEW;
        END IF;
        PERFORM pg_advisory_xact_lock(hashtext('investment-identity-write:' || NEW.tenant_id));
        SELECT eh.id INTO conflict_id
        FROM portfolios p
        JOIN snapshots s ON s.portfolio_id = p.id
        JOIN equity_holdings eh ON eh.snapshot_id = s.id
        WHERE p.tenant_id = NEW.tenant_id
          AND p.type IN ('MUTUAL_FUND', 'EQUITY_MF')
          AND s.evidence_kind IS DISTINCT FROM 'HISTORY_ONLY'
          AND s.id = (
            SELECT s2.id FROM snapshots s2
            WHERE s2.portfolio_id = p.id
              AND s2.evidence_kind IS DISTINCT FROM 'HISTORY_ONLY'
            ORDER BY s2.created_at DESC, s2.id DESC LIMIT 1
          )
          AND upper(trim(mf_effective_holding_isin(eh.isin, eh.raw_row_json, eh.raw_holding_text))) = upper(trim(NEW.source_isin))
          AND upper(trim(coalesce(eh.account_id, ''))) = upper(trim(coalesce(NEW.source_folio, '')))
        LIMIT 1;
        IF conflict_id IS NOT NULL THEN
          RAISE EXCEPTION USING
            ERRCODE = 'P0001',
            MESSAGE = 'INVESTMENT_IDENTITY_CONFLICT: identity already exists in a current MF holding';
        END IF;
        RETURN NEW;
      END $$;
      DROP TRIGGER IF EXISTS debt_funds_investment_identity_guard ON debt_funds;
      CREATE TRIGGER debt_funds_investment_identity_guard
        BEFORE INSERT OR UPDATE OF tenant_id, source_isin, source_folio ON debt_funds
        FOR EACH ROW EXECUTE FUNCTION guard_debt_fund_investment_identity();
    `);

    await client.query(`
      CREATE OR REPLACE FUNCTION guard_mf_holding_investment_identity()
      RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        new_tenant text;
        new_portfolio text;
        new_type text;
        new_evidence text;
        new_effective_isin text;
        conflict_id text;
      BEGIN
        new_effective_isin := mf_effective_holding_isin(NEW.isin, NEW.raw_row_json, NEW.raw_holding_text);
        IF new_effective_isin IS NULL THEN RETURN NEW; END IF;
        SELECT p.tenant_id, p.id, p.type, s.evidence_kind
          INTO new_tenant, new_portfolio, new_type, new_evidence
        FROM snapshots s JOIN portfolios p ON p.id = s.portfolio_id
        WHERE s.id = NEW.snapshot_id;
        IF new_tenant IS NULL OR new_type NOT IN ('MUTUAL_FUND', 'EQUITY_MF')
           OR new_evidence = 'HISTORY_ONLY' THEN RETURN NEW; END IF;
        PERFORM pg_advisory_xact_lock(hashtext('investment-identity-write:' || new_tenant));

        SELECT df.id INTO conflict_id FROM debt_funds df
        WHERE df.tenant_id = new_tenant
          AND df.source_isin IS NOT NULL
          AND upper(trim(df.source_isin)) = upper(trim(new_effective_isin))
          AND upper(trim(coalesce(df.source_folio, ''))) = upper(trim(coalesce(NEW.account_id, '')))
        LIMIT 1;
        IF conflict_id IS NOT NULL THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
            MESSAGE = 'INVESTMENT_IDENTITY_CONFLICT: identity already exists in debt_funds';
        END IF;

        SELECT eh.id INTO conflict_id FROM equity_holdings eh
        WHERE eh.snapshot_id = NEW.snapshot_id
          AND eh.id IS DISTINCT FROM NEW.id
          AND upper(trim(mf_effective_holding_isin(eh.isin, eh.raw_row_json, eh.raw_holding_text))) = upper(trim(new_effective_isin))
          AND upper(trim(coalesce(eh.account_id, ''))) = upper(trim(coalesce(NEW.account_id, '')))
        LIMIT 1;
        IF conflict_id IS NOT NULL THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
            MESSAGE = 'INVESTMENT_IDENTITY_CONFLICT: duplicate identity in the same snapshot';
        END IF;

        SELECT eh.id INTO conflict_id
        FROM portfolios p
        JOIN snapshots s ON s.portfolio_id = p.id
        JOIN equity_holdings eh ON eh.snapshot_id = s.id
        WHERE p.tenant_id = new_tenant
          AND p.id <> new_portfolio
          AND p.type IN ('MUTUAL_FUND', 'EQUITY_MF')
          AND s.evidence_kind IS DISTINCT FROM 'HISTORY_ONLY'
          AND s.id = (
            SELECT s2.id FROM snapshots s2
            WHERE s2.portfolio_id = p.id
              AND s2.evidence_kind IS DISTINCT FROM 'HISTORY_ONLY'
            ORDER BY s2.created_at DESC, s2.id DESC LIMIT 1
          )
          AND eh.id IS DISTINCT FROM NEW.id
          AND upper(trim(mf_effective_holding_isin(eh.isin, eh.raw_row_json, eh.raw_holding_text))) = upper(trim(new_effective_isin))
          AND upper(trim(coalesce(eh.account_id, ''))) = upper(trim(coalesce(NEW.account_id, '')))
        LIMIT 1;
        IF conflict_id IS NOT NULL THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
            MESSAGE = 'INVESTMENT_IDENTITY_CONFLICT: identity exists in another current MF portfolio';
        END IF;
        RETURN NEW;
      END $$;
      DROP TRIGGER IF EXISTS equity_holdings_investment_identity_guard ON equity_holdings;
      CREATE TRIGGER equity_holdings_investment_identity_guard
        BEFORE INSERT OR UPDATE OF snapshot_id, isin, account_id, raw_row_json, raw_holding_text ON equity_holdings
        FOR EACH ROW EXECUTE FUNCTION guard_mf_holding_investment_identity();
    `);
    console.log("[rls] cross-store investment identity guards applied");

    await client.query(await readFile("scripts/migrations/aif-distributions.sql", "utf8"));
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
