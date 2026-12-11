-- The platform's event record: one row per event the site reports to
-- POST /api/_site/events (page_view, task_start, task_complete, export, …).
-- The table already exists in both remote D1 databases with this exact shape
-- (occurred_at, not created_at); the IF NOT EXISTS keeps the migration a no-op
-- there and gives a fresh database the same columns the insert uses.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT NOT NULL,
  sid TEXT
);
