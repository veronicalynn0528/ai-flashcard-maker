-- The site's event record: one row per key action the measurement reports,
-- written by POST /api/_site/events (id "evt_" + 16 hex) and by the Worker's
-- own payment code (id "evs_" + 16 hex). Rows past 90 days are dropped by the
-- hourly cleanup (backend/router.mjs runCleanup).
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT NOT NULL,
  sid TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred ON shipsite_events(occurred_at);
