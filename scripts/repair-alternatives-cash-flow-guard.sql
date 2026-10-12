-- Approved repair: production cash-flow validation ONLY.
-- Run the whole file in the PRODUCTION database SQL runner.
-- No financial records, ownership assignments, RLS policies, or immutable
-- ledger protections are changed. No app republish is required.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.pms_cash_flows IN SHARE ROW EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION public.enforce_pms_cash_flow_consistency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- An assigned owner must still belong to this exact tenant.
  IF NEW.entity_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.entities
    WHERE id = NEW.entity_id AND tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Ledger entity and tenant do not match'
      USING ERRCODE = '23514';
  END IF;

  -- Null ownership is legitimate ONLY when the parent is also unassigned.
  IF NOT EXISTS (
    SELECT 1 FROM public.portfolios
    WHERE id = NEW.portfolio_id
      AND tenant_id = NEW.tenant_id
      AND entity_id IS NOT DISTINCT FROM NEW.entity_id
  ) THEN
    RAISE EXCEPTION 'Cash-flow portfolio, entity, and tenant do not match'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.pms_cash_flows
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
$$;

-- Replace ONLY this attachment, not the shared function used by other ledgers.
DROP TRIGGER IF EXISTS pms_cash_flows_consistency ON public.pms_cash_flows;
CREATE TRIGGER pms_cash_flows_consistency
BEFORE INSERT OR UPDATE ON public.pms_cash_flows
FOR EACH ROW EXECUTE FUNCTION public.enforce_pms_cash_flow_consistency();
COMMIT;

-- The consistency rule should now point to enforce_pms_cash_flow_consistency.
-- The separate immutable-ledger trigger must remain present and unchanged.
SELECT t.tgname, p.proname, t.tgenabled
FROM pg_trigger t
JOIN pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = 'public.pms_cash_flows'::regclass
  AND NOT t.tgisinternal
ORDER BY t.tgname;
