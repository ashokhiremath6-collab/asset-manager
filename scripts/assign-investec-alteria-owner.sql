-- User-confirmed ownership correction for TWO existing Alternatives portfolios.
-- Run this entire file in the PRODUCTION SQL runner.
-- This does not change transactions, amounts, dates, units or valuations.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.pms_cash_flows, public.aif_records, public.aif_attachments
  IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  reviewed_tenant constant text := 'e873be72-912d-4be9-adb8-79667d3b0c55';
  reviewed_owner constant text := '385d6231-c13c-476c-85b1-5e5035137e62';
  reviewed_funds constant text[] := ARRAY[
    '1797329a-e295-42a7-8e85-89d0afe91d98',
    'd3da08b9-80bf-4fdf-92f0-cf9a728f9fb6'
  ];
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.entities
    WHERE id = reviewed_owner AND tenant_id = reviewed_tenant
  ) THEN
    RAISE EXCEPTION 'Reviewed owner is missing or belongs to a different workspace';
  END IF;

  PERFORM id FROM public.portfolios WHERE id = ANY(reviewed_funds) FOR UPDATE;
  IF (SELECT count(*) FROM public.portfolios
      WHERE id = ANY(reviewed_funds) AND tenant_id = reviewed_tenant
        AND type = 'ALTERNATIVES'
        AND (entity_id IS NULL OR entity_id = reviewed_owner)) <> 2 THEN
    RAISE EXCEPTION 'Reviewed fund ownership or workspace changed; no update applied';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.pms_cash_flows
    WHERE portfolio_id = ANY(reviewed_funds)
      AND (tenant_id IS DISTINCT FROM reviewed_tenant OR entity_id IS DISTINCT FROM reviewed_owner)
  ) OR EXISTS (
    SELECT 1 FROM public.aif_records
    WHERE portfolio_id = ANY(reviewed_funds)
      AND (tenant_id IS DISTINCT FROM reviewed_tenant OR entity_id IS DISTINCT FROM reviewed_owner)
  ) OR EXISTS (
    SELECT 1 FROM public.aif_attachments
    WHERE portfolio_id = ANY(reviewed_funds)
      AND (tenant_id IS DISTINCT FROM reviewed_tenant OR entity_id IS DISTINCT FROM reviewed_owner)
  ) THEN
    RAISE EXCEPTION 'Conflicting existing ownership evidence requires review; no history rewritten';
  END IF;

  UPDATE public.portfolios
  SET entity_id = reviewed_owner
  WHERE id = ANY(reviewed_funds) AND tenant_id = reviewed_tenant
    AND entity_id IS NULL;
END
$$;
COMMIT;

SELECT p.name, e.name AS owner
FROM public.portfolios p
JOIN public.entities e ON e.id = p.entity_id AND e.tenant_id = p.tenant_id
WHERE p.id IN ('1797329a-e295-42a7-8e85-89d0afe91d98',
               'd3da08b9-80bf-4fdf-92f0-cf9a728f9fb6');
