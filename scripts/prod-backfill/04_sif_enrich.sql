-- SIF enrichment: regulatory caps + verified fund-specific data
-- Source: SEBI Feb 27, 2025 SIF circular (caps) + INDmoney/Tickertape/Sharescart (fund data, May 2026)
-- Idempotent. Re-runnable. Only updates rows; never inserts.

DO $$
BEGIN
  -- ===== Uniform SEBI regulatory caps (apply to all 14 SIFs) =====
  -- Per SEBI Feb 27, 2025 circular: max unhedged short 25%, max sector exposure 25%.
  -- Single issuer cap: 20% NAV (debt AAA per SEBI); leaving as-is for equity-leaning funds
  -- since SIFs follow standard MF Regulations (10% equity, 20% debt) plus the SIF overlay.
  UPDATE sif_master SET
    unhedged_short_limit_pct = 25,
    short_exposure_limit_pct = 25,
    sector_limit_pct         = 25
  WHERE sebi_category = 'Specialised Investment Fund';

  -- ===== Per-fund verified data (May 2026) =====

  -- qsif Equity Long-Short Fund (Quant) — INDmoney
  UPDATE sif_master SET
    aum_inr_cr = 574, aum_as_of = '2026-05-01',
    exit_load  = '1.0% if redeemed within 1 year',
    lock_in_months = 0
  WHERE amc = 'Quant Mutual Fund' AND name = 'qsif Equity Long-Short Fund';

  -- Magnum Hybrid Long-Short Fund (SBI) — Tickertape
  UPDATE sif_master SET
    expense_ratio_pct = 1.28,
    exit_load  = '0.50% if redeemed within applicable period',
    lock_in_months = 0
  WHERE amc = 'SBI Mutual Fund' AND name = 'Magnum Hybrid Long-Short Fund';

  -- Arudha Hybrid Long-Short Fund (Bandhan) — Sharescart
  UPDATE sif_master SET
    expense_ratio_pct = 0.73,
    aum_inr_cr = 65.31, aum_as_of = '2026-05-01'
  WHERE amc = 'Bandhan AMC' AND name = 'Arudha Hybrid Long-Short Fund';

  -- Arudha Equity Long-Short Fund (Bandhan) — Sharescart
  UPDATE sif_master SET
    expense_ratio_pct = 0.90
  WHERE amc = 'Bandhan AMC' AND name = 'Arudha Equity Long-Short Fund';

  -- Titanium Hybrid Long-Short Fund (Tata) — Choice / INDmoney
  UPDATE sif_master SET
    aum_inr_cr = 364.84, aum_as_of = '2026-04-30'
  WHERE amc = 'Tata Asset Management' AND name = 'Titanium Hybrid Long-Short Fund';

  -- iSIF Hybrid Long-Short Fund (ICICI Pru) — Groww
  UPDATE sif_master SET
    aum_inr_cr = 615.50, aum_as_of = '2026-04-13'
  WHERE amc = 'ICICI Prudential Mutual Fund' AND name = 'iSIF Hybrid Long-Short Fund';

  -- Diviniti Equity Long-Short Fund (ITI) — INDmoney / Groww
  UPDATE sif_master SET
    expense_ratio_pct = 0.87,
    aum_inr_cr = 382, aum_as_of = '2026-05-01'
  WHERE amc = 'ITI Mutual Fund' AND name = 'Diviniti Equity Long-Short Fund';

  -- ===== Universal performance-fee note (SEBI standard structure for LS SIFs) =====
  -- Most SIFs follow: 15-20% performance fee over benchmark + hurdle, with high-water mark.
  -- Leaving NULL because exact terms vary per scheme SID and weren't verified per fund.

  RAISE NOTICE 'SIF enrichment complete. SEBI caps applied to all 14; per-fund data updated for 7 funds.';
END $$;
