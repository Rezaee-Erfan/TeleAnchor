-- TeleAnchor v2.1: Add real Telegram authorization creation timestamp (ISO-8601 UTC string)
-- Matches existing `created_at` and `last_ping_at` TEXT ISO format in `telegram_accounts`.
-- Also applied idempotently at runtime via ensureSchema().

ALTER TABLE telegram_accounts ADD COLUMN session_created_at TEXT;
