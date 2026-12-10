-- The site's event record (owner-accounts.md "Events"): one row per event the
-- pages report through POST /api/_site/events, read by the owner's Studio.
-- id is "evt_" + 16 lowercase hex; props is the event's JSON object; sid is the
-- consented visit id ("" when the visit is not consented). Rows older than 90
-- days are deleted by the Worker's hourly cleanup.

CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  sid TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS shipsite_events_occurred_at ON shipsite_events (occurred_at);
