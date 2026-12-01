-- Known exceptions for the Intune drift check (Check for Drift on /devices).
-- A row here hides the matching issue on future runs, e.g. a shared
-- conference-room PC that intentionally has no single owner.

CREATE TABLE IF NOT EXISTS reconcile_exceptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  issue_key TEXT UNIQUE NOT NULL,   -- stable key from lib/reconcile.ts, e.g. intune_stale_assigned:serial:ABC123
  kind TEXT,
  label TEXT,
  reason TEXT,
  created_by TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE reconcile_exceptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow authenticated read access" ON reconcile_exceptions
  FOR SELECT TO authenticated USING (true);

CREATE POLICY "Service role can do everything on reconcile_exceptions" ON reconcile_exceptions
  FOR ALL TO service_role USING (true) WITH CHECK (true);
