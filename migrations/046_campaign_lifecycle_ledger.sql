-- Lane 4 (JRN-30..33): campaign lifecycle, review requests and the budget and expenditure ledger.
-- The status check widens to the full lifecycle; 'planned' stays valid for rows written by older code and reads as draft.
ALTER TABLE marketing_campaigns DROP CONSTRAINT IF EXISTS marketing_campaigns_status_check;
ALTER TABLE marketing_campaigns ADD CONSTRAINT marketing_campaigns_status_check CHECK (status IN
  ('planned', 'draft', 'in_review', 'approved', 'scheduled', 'active', 'paused', 'completed', 'failed', 'archived'));
ALTER TABLE marketing_campaigns ALTER COLUMN status SET DEFAULT 'draft';
UPDATE marketing_campaigns SET status = 'draft' WHERE status = 'planned';
-- When a scheduled campaign launches (the journeys.campaign_launch job runs then), and why it last failed or reopened.
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS launch_at timestamptz;
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS status_reason text NOT NULL DEFAULT '';
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS channels text[] NOT NULL DEFAULT '{}';

-- One row per review request; decision stays null while the review is open.
CREATE TABLE IF NOT EXISTS campaign_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL DEFAULT '',
  decision text CHECK (decision IN ('approved', 'rejected', 'withdrawn')),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  comment text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS campaign_reviews_campaign ON campaign_reviews (campaign_id, requested_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS campaign_reviews_open ON campaign_reviews (campaign_id) WHERE decision IS NULL;

-- Planned budget lines and actual expenditure, both dated and categorised.
CREATE TABLE IF NOT EXISTS campaign_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('budget', 'expense')),
  entry_date date NOT NULL,
  category text NOT NULL,
  amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  note text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaign_ledger_campaign ON campaign_ledger (campaign_id, kind, entry_date);
