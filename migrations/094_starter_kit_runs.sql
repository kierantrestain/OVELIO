-- OVELIO 3.0 workstream E (O3E): applying a starter campaign kit. One row per attempt, keyed by the client's
-- idempotency key, so a retried request returns the drafts it already made instead of creating a second set, and a
-- failed attempt records that its drafts were removed.
CREATE TABLE IF NOT EXISTS starter_kit_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 100),
  kit_key text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'rolled_back')),
  campaign_id uuid REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  result jsonb NOT NULL DEFAULT '{}',
  error text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS starter_kit_runs_created ON starter_kit_runs (created_at DESC);
