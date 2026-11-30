-- Lane 4 (Campaigns & Automations), wave two: advanced automation on the native flow engine (JRN-15..24).
-- Event waits, goals, sub-workflows, scheduled enrolment and quotas. Additive only.

-- An enrolment parked on a "Wait for event" step. The event router resumes it on a matching event; a timeout job
-- resumes it otherwise. Deleting the row is the claim, so a match and a timeout can never both advance the enrolment.
CREATE TABLE IF NOT EXISTS journey_event_waits (
  enrolment_id uuid PRIMARY KEY REFERENCES journey_enrolments(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  node_id text NOT NULL,
  contact_id bigint NOT NULL,
  event_type text NOT NULL,
  filters jsonb NOT NULL DEFAULT '{}',
  since timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS journey_event_waits_contact ON journey_event_waits (contact_id, event_type);

-- One conversion per enrolment and goal step, for reporting.
CREATE TABLE IF NOT EXISTS journey_goal_conversions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flow_id uuid NOT NULL REFERENCES journey_flows(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL REFERENCES journey_enrolments(id) ON DELETE CASCADE,
  version integer NOT NULL,
  goal_node text NOT NULL,
  contact_id bigint,
  event_id bigint REFERENCES events(id) ON DELETE SET NULL,
  -- 'jump' when the contact skipped ahead to the goal, 'in_sequence' when they reached it step by step.
  how text NOT NULL DEFAULT 'jump' CHECK (how IN ('jump', 'in_sequence')),
  converted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (enrolment_id, goal_node)
);
CREATE INDEX IF NOT EXISTS journey_goal_conversions_flow ON journey_goal_conversions (flow_id, goal_node);

-- Sub-workflows: the enrolment that started this one, and how deep the chain is (cycle and depth protection).
ALTER TABLE journey_enrolments ADD COLUMN IF NOT EXISTS parent_enrolment_id uuid REFERENCES journey_enrolments(id) ON DELETE SET NULL;
ALTER TABLE journey_enrolments ADD COLUMN IF NOT EXISTS depth integer NOT NULL DEFAULT 0;
-- The UTC day an enrolment counts against its flow's daily limit (a deferred enrolment counts on the day it starts).
ALTER TABLE journey_enrolments ADD COLUMN IF NOT EXISTS quota_day date;
CREATE INDEX IF NOT EXISTS journey_enrolments_quota ON journey_enrolments (flow_id, quota_day) WHERE quota_day IS NOT NULL;

-- Per-flow quota (operational setting, not versioned with the graph).
ALTER TABLE journey_flows ADD COLUMN IF NOT EXISTS daily_enrolment_cap integer CHECK (daily_enrolment_cap IS NULL OR daily_enrolment_cap > 0);
ALTER TABLE journey_flows ADD COLUMN IF NOT EXISTS cap_action text NOT NULL DEFAULT 'wait' CHECK (cap_action IN ('wait', 'skip'));

-- Scheduled enrolment runs: one row per flow, trigger and local run time, so a run happens once however often its job fires.
CREATE TABLE IF NOT EXISTS journey_schedule_runs (
  flow_id uuid NOT NULL REFERENCES journey_flows(id) ON DELETE CASCADE,
  trigger_id text NOT NULL,
  run_key text NOT NULL,
  version integer NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  matched integer NOT NULL DEFAULT 0,
  enrolled integer NOT NULL DEFAULT 0,
  skipped integer NOT NULL DEFAULT 0,
  note text NOT NULL DEFAULT '',
  PRIMARY KEY (flow_id, trigger_id, run_key)
);
