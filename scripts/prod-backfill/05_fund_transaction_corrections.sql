BEGIN;

ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS switch_pair_id varchar;
ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS switch_link_state text NOT NULL DEFAULT 'NOT_APPLICABLE';
ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS applied_snapshot_id varchar REFERENCES snapshots(id) ON DELETE SET NULL;
ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS applied_holding_id varchar;
ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS correction_of_transaction_id varchar;
ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS corrected_by_user_id varchar;
ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS reversal_of_transaction_id varchar;
ALTER TABLE trade_transactions ADD COLUMN IF NOT EXISTS reversal_reason text;

UPDATE trade_transactions
SET switch_pair_id = NULLIF(raw_identifiers ->> 'switchPairId', '')
WHERE switch_pair_id IS NULL
  AND action IN ('SWITCH_IN', 'SWITCH_OUT');

UPDATE trade_transactions
SET switch_link_state = CASE WHEN switch_pair_id IS NULL THEN 'UNLINKED' ELSE 'LINKED' END
WHERE action IN ('SWITCH_IN', 'SWITCH_OUT');

CREATE INDEX IF NOT EXISTS idx_trade_transactions_switch_pair
  ON trade_transactions (tenant_id, switch_pair_id);
CREATE INDEX IF NOT EXISTS idx_trade_transactions_reversal
  ON trade_transactions (reversal_of_transaction_id);
CREATE INDEX IF NOT EXISTS idx_trade_transactions_correction
  ON trade_transactions (correction_of_transaction_id);

COMMIT;