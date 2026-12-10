-- 001_initial.sql — AI Flashcard Maker
-- Accounts (Google), sessions, purchases and payment-event dedupe, cloud
-- metering and generation records, deck sync, and the platform contact table.
-- Applied separately to the preview and the production database:
--   npx wrangler d1 migrations apply DB --env preview --remote
--   npx wrangler d1 migrations apply DB --env production --remote

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product TEXT NOT NULL,
  provider_ref TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  units_granted INTEGER NOT NULL DEFAULT 0,
  period_start TEXT,
  period_end TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_purchases_user_status ON purchases(user_id, status);

-- Payment webhook dedupe: only the first delivery of a Stripe event updates
-- purchases and entitlements.
CREATE TABLE shipsite_payment_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

-- Cloud metering. Only POST /api/cloud/generations writes here: one row per
-- generation, reserved before the provider call, settled on success, released
-- on failure. Released and abandoned rows never count against an allowance.
CREATE TABLE metered_usage (
  id TEXT PRIMARY KEY,
  visitor_key TEXT,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  route TEXT NOT NULL,
  period_key TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_metered_user_route_idem ON metered_usage(user_id, route, idempotency_key);
CREATE INDEX idx_metered_user_route_period ON metered_usage(user_id, route, period_key, status);
CREATE INDEX idx_metered_abandoned ON metered_usage(status, created_at);

-- Cloud generation records (source text and cards). The hourly cron deletes
-- every row whose expires_at has passed; cloud material never outlives it.
CREATE TABLE cloud_generations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_text TEXT NOT NULL,
  result_json TEXT,
  status TEXT NOT NULL DEFAULT 'done',
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_cloud_user_idem ON cloud_generations(user_id, idempotency_key);
CREATE INDEX idx_cloud_expiry ON cloud_generations(expires_at);

-- Deck sync. revision rises with every accepted update; expected_revision on
-- PATCH prevents duplicate or lost updates. Idempotency-Key is optional and
-- unique per user when supplied.
CREATE TABLE decks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  cards_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_decks_user_updated ON decks(user_id, updated_at);
CREATE UNIQUE INDEX uq_decks_user_idem ON decks(user_id, idempotency_key);

-- Fixed platform contact schema.
CREATE TABLE shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  created_at TEXT
);
CREATE INDEX idx_contact_created ON shipsite_contact_messages(created_at);
