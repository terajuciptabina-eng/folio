ALTER TABLE payments ADD COLUMN gateway_provider TEXT NOT NULL DEFAULT 'toyyibpay';
ALTER TABLE payments ADD COLUMN provider_transaction_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_provider_transaction
  ON payments(gateway_provider, provider_transaction_id)
  WHERE provider_transaction_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS paypal_subscriptions (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'APPROVAL_PENDING',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
