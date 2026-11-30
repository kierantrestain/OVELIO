-- Incremental inbound calendar changes (CAL-11..14). One checkpoint per stored connection: a Google sync token or
-- a Microsoft Graph delta link. The cache holds only time intervals and transparency; provider titles, attendees
-- and bodies are never requested or stored. Revoking a connection cascades to its checkpoint and cache.
CREATE TABLE IF NOT EXISTS calendar_sync_state (
  user_id uuid NOT NULL,
  provider text NOT NULL,
  connection_revision uuid NOT NULL,
  checkpoint text,
  page_token text,
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'synced', 'error')),
  error text,
  failures integer NOT NULL DEFAULT 0,
  last_synced_at timestamptz,
  PRIMARY KEY (user_id, provider),
  FOREIGN KEY (user_id, provider) REFERENCES calendar_connections (user_id, provider) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS calendar_busy_cache (
  user_id uuid NOT NULL,
  provider text NOT NULL,
  event_key text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  transparent boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, provider, event_key),
  FOREIGN KEY (user_id, provider) REFERENCES calendar_sync_state (user_id, provider) ON DELETE CASCADE,
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS calendar_busy_cache_time ON calendar_busy_cache (user_id, provider, starts_at);

-- Detected differences stay open until the host reviews them. The unique key keeps repeated syncs idempotent.
CREATE TABLE IF NOT EXISTS calendar_conflicts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES calendar_appointments(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  kind text NOT NULL CHECK (kind IN ('copy_removed', 'copy_moved', 'overlap')),
  event_key text NOT NULL,
  detected_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  UNIQUE (appointment_id, provider, kind, event_key)
);
CREATE INDEX IF NOT EXISTS calendar_conflicts_open ON calendar_conflicts (host_id, detected_at DESC) WHERE reviewed_at IS NULL;
