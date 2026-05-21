-- SIF seed: 14 live Specialised Investment Funds as of May 21, 2026
-- Loads sif_master + one NAV snapshot per fund into sif_nav_history.
-- Idempotent: checks (amc, name) before inserting master; NAV uses unique index.
-- Source: SIF360 (intraday NAVs), individual AMC sites (master data).

DO $$
DECLARE
  v_today text := '2026-05-21';
  v_sif record;
  v_sif_id varchar;
  v_master_inserted int := 0;
  v_master_skipped  int := 0;
  v_nav_inserted    int := 0;
  v_tmp             int;
BEGIN
  FOR v_sif IN
    SELECT * FROM (VALUES
      -- amc, name, short_name, strategy_type, structure, launch_date, benchmark, factsheet_url, nav
      ('Quant Mutual Fund',                'qsif Equity Long-Short Fund',                  'qsif Equity LS',          'Equity Long-Short',              'Open-ended',   '2025-10-08', 'NIFTY 500 TRI',                          'https://www.qsif.com/equity/qsif-logn-short-fund',           10.12::real),
      ('Quant Mutual Fund',                'qsif Hybrid Long-Short Fund',                  'qsif Hybrid LS',          'Hybrid Long-Short',              'Open-ended',   '2025-12-01', 'NIFTY 50 Hybrid Composite Debt 50:50 TRI','https://www.qsif.com/',                                      10.35::real),
      ('Quant Mutual Fund',                'qsif Equity Ex-Top 100 Long-Short Fund',       'qsif Ex-Top100 LS',       'Equity Ex-Top 100 Long-Short',   'Open-ended',   '2026-02-01', 'NIFTY Midcap 150 / Smallcap 250',         'https://www.qsif.com/',                                      9.77::real),
      ('SBI Mutual Fund',                  'Magnum Hybrid Long-Short Fund',                'Magnum Hybrid LS',        'Hybrid Long-Short',              'Open-ended',   '2025-10-15', 'NIFTY 50 Hybrid Composite Debt 50:50 TRI','https://www.sbimf.com/magnumsif/longshorthybridfund',        10.25::real),
      ('Edelweiss Mutual Fund',            'Altiva Hybrid Long-Short Fund',                'Altiva Hybrid LS',        'Hybrid Long-Short',              'Open-ended',   '2025-10-20', 'NIFTY 50 Hybrid Composite Debt 50:50 TRI','https://www.edelweissmf.com/altivasif',                      10.55::real),
      ('Tata Asset Management',            'Titanium Hybrid Long-Short Fund',              'Titanium Hybrid LS',      'Hybrid Long-Short',              'Open-ended',   '2025-12-08', 'NIFTY 50 Hybrid Composite Debt 50:50 TRI','https://www.tatamutualfund.com/sif',                         9.87::real),
      ('Bandhan AMC',                      'Arudha Hybrid Long-Short Fund',                'Arudha Hybrid LS',        'Hybrid Long-Short',              'Interval',     '2026-01-22', 'NIFTY 50 Hybrid Composite Debt 50:50 TRI','https://bandhanmutual.com/',                                 10.13::real),
      ('Bandhan AMC',                      'Arudha Equity Long-Short Fund',                'Arudha Equity LS',        'Equity Long-Short',              'Open-ended',   '2026-03-05', 'NIFTY 500 TRI',                          'https://bandhanmutual.com/',                                 10.11::real),
      ('ICICI Prudential Mutual Fund',     'iSIF Hybrid Long-Short Fund',                  'iSIF Hybrid LS',          'Hybrid Long-Short',              'Open-ended',   '2026-02-01', 'NIFTY 50 Hybrid Composite Debt 50:50 TRI','https://www.isif.icicipruamc.com/',                          9.81::real),
      ('ICICI Prudential Mutual Fund',     'iSIF Equity Ex-Top 100 Long-Short Fund',       'iSIF Ex-Top100 LS',       'Equity Ex-Top 100 Long-Short',   'Open-ended',   '2026-02-15', 'NIFTY Midcap 150 / Smallcap 250',         'https://www.isif.icicipruamc.com/',                          9.90::real),
      ('ITI Mutual Fund',                  'Diviniti Equity Long-Short Fund',              'Diviniti Equity LS',      'Equity Long-Short',              'Open-ended',   '2025-11-01', 'NIFTY 500 TRI',                          'https://www.itimf.com/',                                     919.77::real),
      ('360 ONE Asset Management',         'Dyna Equity Long-Short Fund',                  'Dyna Equity LS',          'Equity Long-Short',              'Open-ended',   '2026-02-20', 'NIFTY 500 TRI',                          'https://www.360.one/',                                       10.13::real),
      ('360 ONE Asset Management',         'Dyna Active Asset Allocator Long-Short Fund',  'Dyna AAA LS',             'Active Asset Allocator',         'Open-ended',   '2026-03-10', 'NIFTY 50 Hybrid Composite Debt 50:50 TRI','https://www.360.one/',                                       10.11::real),
      ('Aditya Birla Sun Life AMC',        'APEX Hybrid Long-Short Fund',                  'APEX Hybrid LS',          'Hybrid Long-Short',              'Open-ended',   '2026-03-15', 'NIFTY 50 Hybrid Composite Debt 50:50 TRI','https://mutualfund.adityabirlacapital.com/',                 10.09::real)
    ) AS t(amc, name, short_name, strategy_type, structure, launch_date, benchmark, factsheet_url, nav)
  LOOP
    -- Look up existing master row by (amc, name)
    SELECT id INTO v_sif_id FROM sif_master WHERE amc = v_sif.amc AND name = v_sif.name;

    IF v_sif_id IS NULL THEN
      INSERT INTO sif_master (
        amc, name, short_name, sebi_category, strategy_type, structure,
        min_investment_inr, min_top_up_inr, benchmark, launch_date,
        factsheet_url, is_active
      ) VALUES (
        v_sif.amc, v_sif.name, v_sif.short_name, 'Specialised Investment Fund',
        v_sif.strategy_type, v_sif.structure,
        1000000, 10000, v_sif.benchmark, v_sif.launch_date,
        v_sif.factsheet_url, true
      ) RETURNING id INTO v_sif_id;
      v_master_inserted := v_master_inserted + 1;
    ELSE
      v_master_skipped := v_master_skipped + 1;
    END IF;

    -- NAV snapshot (unique on sif_id + as_of_date)
    INSERT INTO sif_nav_history (sif_id, as_of_date, nav, source)
    VALUES (v_sif_id, v_today, v_sif.nav, 'sif360.com')
    ON CONFLICT (sif_id, as_of_date) DO NOTHING;
    GET DIAGNOSTICS v_tmp = ROW_COUNT;
    v_nav_inserted := v_nav_inserted + v_tmp;
  END LOOP;

  RAISE NOTICE 'SIF seed complete. master_inserted=%, master_skipped=%, nav_rows_inserted_total=%',
    v_master_inserted, v_master_skipped, v_nav_inserted;
END $$;
