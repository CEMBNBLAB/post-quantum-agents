-- Mua v6 backward-compatible nullable columns (safe to run multiple times, zero downtime)
ALTER TABLE mua_payments ADD COLUMN IF NOT EXISTS executor text;
ALTER TABLE mua_approvals ADD COLUMN IF NOT EXISTS duress_handle text;
ALTER TABLE mua_approvals ADD COLUMN IF NOT EXISTS duress_proof text;
