-- OVELIO 3.0 workstream C (Newsletter Studio): persistent newsletter drafts. A draft keeps every choice of the
-- create flow (design, campaign-specific subject and sender, audience, schedule) so users can leave and resume.
-- Campaign-specific subject, preview text and sender never write back to the shared design; at launch the compiled
-- HTML and subject are snapshotted here so later design edits cannot change what was approved.
CREATE TABLE IF NOT EXISTS newsletter_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'launching', 'scheduled', 'sending', 'sent', 'failed', 'cancelled', 'archived')),
  step text NOT NULL DEFAULT 'design' CHECK (step IN ('design', 'audience', 'review', 'send')),
  design_id uuid REFERENCES designs(id) ON DELETE SET NULL,
  subject text NOT NULL DEFAULT '',
  preheader text NOT NULL DEFAULT '',
  from_name text NOT NULL DEFAULT '',
  reply_to text NOT NULL DEFAULT '',
  list_ids integer[] NOT NULL DEFAULT '{}',
  send_mode text NOT NULL DEFAULT 'schedule' CHECK (send_mode IN ('schedule', 'now')),
  send_at timestamptz,
  timezone text NOT NULL DEFAULT 'UTC',
  engine_campaign_id integer,
  launch_key text,
  approved_subject text,
  approved_preheader text,
  approved_html text,
  approved_at timestamptz,
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  last_error text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS newsletter_drafts_recent ON newsletter_drafts (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS newsletter_drafts_design ON newsletter_drafts (design_id) WHERE design_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS newsletter_drafts_engine ON newsletter_drafts (engine_campaign_id) WHERE engine_campaign_id IS NOT NULL;
