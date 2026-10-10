CREATE TABLE IF NOT EXISTS aif_attachments (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id varchar NOT NULL REFERENCES tenants(id),
 entity_id varchar NOT NULL REFERENCES entities(id), portfolio_id varchar NOT NULL REFERENCES portfolios(id),
 actor_user_id varchar NOT NULL REFERENCES users(id), file_name text NOT NULL, mime_type text NOT NULL,
 file_data bytea NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS aif_records (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id varchar NOT NULL REFERENCES tenants(id),
 entity_id varchar NOT NULL REFERENCES entities(id), portfolio_id varchar NOT NULL REFERENCES portfolios(id),
 actor_user_id varchar NOT NULL REFERENCES users(id), kind text NOT NULL, entry_kind text NOT NULL DEFAULT 'ORIGINAL',
 supersedes_id varchar, identity text NOT NULL, data jsonb NOT NULL, reason text,
 cash_flow_id varchar REFERENCES pms_cash_flows(id), attachment_id varchar REFERENCES aif_attachments(id),
 created_at timestamp NOT NULL DEFAULT now(),
 CONSTRAINT aif_records_kind CHECK(kind IN ('SETUP','DISTRIBUTION','TAX')),
 CONSTRAINT aif_records_entry_kind CHECK(entry_kind IN ('ORIGINAL','CORRECTION','REVERSAL')),
 CONSTRAINT aif_records_parent_required CHECK((entry_kind='ORIGINAL' AND supersedes_id IS NULL) OR (entry_kind<>'ORIGINAL' AND supersedes_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS aif_records_scope ON aif_records(tenant_id,entity_id,portfolio_id);
CREATE UNIQUE INDEX IF NOT EXISTS aif_records_parent ON aif_records(supersedes_id);
CREATE UNIQUE INDEX IF NOT EXISTS aif_records_original ON aif_records(tenant_id,entity_id,portfolio_id,kind,identity) WHERE entry_kind='ORIGINAL';
CREATE OR REPLACE FUNCTION guard_aif_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'AIF evidence is append-only: use a correction or reversal'; END IF;
 IF NOT EXISTS(SELECT 1 FROM entities e WHERE e.id=NEW.entity_id AND e.tenant_id=NEW.tenant_id)
 OR NOT EXISTS(SELECT 1 FROM portfolios p WHERE p.id=NEW.portfolio_id AND p.tenant_id=NEW.tenant_id AND p.type='ALTERNATIVES' AND (p.entity_id IS NULL OR p.entity_id=NEW.entity_id))
 THEN RAISE EXCEPTION 'AIF parent scope mismatch'; END IF;
 IF TG_TABLE_NAME='aif_records' THEN
  IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM aif_records r WHERE r.id=NEW.supersedes_id AND r.tenant_id=NEW.tenant_id AND r.entity_id=NEW.entity_id AND r.portfolio_id=NEW.portfolio_id AND r.kind=NEW.kind AND r.entry_kind<>'REVERSAL') THEN RAISE EXCEPTION 'Invalid AIF correction parent'; END IF;
  IF NEW.attachment_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM aif_attachments a WHERE a.id=NEW.attachment_id AND a.tenant_id=NEW.tenant_id AND a.entity_id=NEW.entity_id AND a.portfolio_id=NEW.portfolio_id) THEN RAISE EXCEPTION 'AIF attachment scope mismatch'; END IF;
  IF NEW.cash_flow_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pms_cash_flows f WHERE f.id=NEW.cash_flow_id AND f.tenant_id=NEW.tenant_id AND f.entity_id=NEW.entity_id AND f.portfolio_id=NEW.portfolio_id) THEN RAISE EXCEPTION 'AIF cash-flow scope mismatch'; END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['aif_records','aif_attachments'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %I',tbl||'_select',tbl);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %I',tbl||'_insert',tbl);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %I',tbl||'_update',tbl);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %I',tbl||'_delete',tbl);
  EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (tenant_id=NULLIF(current_setting(''app.active_tenant_id'',true),''''))',tbl||'_select',tbl);
  EXECUTE format('CREATE POLICY %I ON %I FOR INSERT WITH CHECK (tenant_id=NULLIF(current_setting(''app.active_tenant_id'',true),'''') AND actor_user_id=NULLIF(current_setting(''app.current_user_id'',true),''''))',tbl||'_insert',tbl);
  EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE USING (false) WITH CHECK(false)',tbl||'_update',tbl);
  EXECUTE format('CREATE POLICY %I ON %I FOR DELETE USING (false)',tbl||'_delete',tbl);
  EXECUTE format('DROP TRIGGER IF EXISTS aif_evidence_guard ON %I',tbl);
  EXECUTE format('CREATE TRIGGER aif_evidence_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION guard_aif_record()',tbl);
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION protect_aif_cash_flow() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE protected_parent boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN
  IF OLD.evidence_metadata ? 'aifRecordId' THEN RAISE EXCEPTION 'AIF cash flows are append-only; use the AIF workflow'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
 END IF;
 SELECT EXISTS(SELECT 1 FROM pms_cash_flows WHERE id=NEW.supersedes_id AND evidence_metadata ? 'aifRecordId') INTO protected_parent;
 IF protected_parent OR NEW.evidence_metadata ? 'aifRecordId' THEN
  IF COALESCE(current_setting('app.aif_operation',true),'')='' OR current_setting('app.aif_operation',true) <> COALESCE(NEW.evidence_metadata->>'aifRecordId','') THEN
   RAISE EXCEPTION 'AIF-linked cash-flow changes must reconcile components and bank cash atomically';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aif_cash_flow_guard ON pms_cash_flows;
CREATE TRIGGER aif_cash_flow_guard BEFORE INSERT OR UPDATE OR DELETE ON pms_cash_flows FOR EACH ROW EXECUTE FUNCTION protect_aif_cash_flow();
