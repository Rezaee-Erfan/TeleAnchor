-- TeleAnchor v2 Multi-Account D1 Migration
-- Also applied idempotently at runtime via ensureSchema() for zero-CLI deployments.

CREATE TABLE IF NOT EXISTS telegram_accounts (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  api_id_enc TEXT,
  api_hash_enc TEXT,
  auth_string_enc TEXT NOT NULL,
  display_name TEXT,
  username TEXT,
  masked_phone TEXT,
  user_id TEXT,
  session_status TEXT NOT NULL DEFAULT 'active' CHECK (session_status IN ('active', 'expired', 'unlinked')),
  last_ping_at TEXT,
  last_otp_code_enc TEXT,
  last_otp_received_at INTEGER NOT NULL DEFAULT 0,
  last_otp_fetched_at INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_telegram_accounts_status
  ON telegram_accounts (session_status);

CREATE TABLE IF NOT EXISTS member_accounts (
  member_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  PRIMARY KEY (member_id, account_id),
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES telegram_accounts(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_member_accounts_account
  ON member_accounts (account_id);

-- For fresh installs where 0001_init.sql already ran, add nullable columns via ensureSchema().
-- Standard SQLite migrations here assume sequential application after 0001_init.sql.
ALTER TABLE audit_logs ADD COLUMN account_id TEXT;
ALTER TABLE audit_logs ADD COLUMN account_label TEXT;

CREATE INDEX IF NOT EXISTS idx_audit_logs_account_id
  ON audit_logs (account_id);
