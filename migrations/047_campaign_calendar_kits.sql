-- Lane 4 (JRN-34, JRN-35): planned dates for campaign assets (the campaign calendar) and reusable campaign kits.
ALTER TABLE campaign_assets ADD COLUMN IF NOT EXISTS scheduled_at timestamptz;
CREATE INDEX IF NOT EXISTS campaign_assets_scheduled ON campaign_assets (scheduled_at) WHERE scheduled_at IS NOT NULL;

-- A kit stores a campaign's structure. Assets point at the originals; a campaign made from the kit gets fresh copies.
CREATE TABLE IF NOT EXISTS campaign_kits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  objective text NOT NULL DEFAULT '',
  channels text[] NOT NULL DEFAULT '{}',
  utm_source text NOT NULL DEFAULT '',
  utm_medium text NOT NULL DEFAULT '',
  currency text NOT NULL DEFAULT 'GBP',
  budget numeric(14, 2) CHECK (budget IS NULL OR budget >= 0),
  budget_lines jsonb NOT NULL DEFAULT '[]',
  assets jsonb NOT NULL DEFAULT '[]',
  source_campaign_id uuid REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaign_kits_created ON campaign_kits (created_at DESC);
