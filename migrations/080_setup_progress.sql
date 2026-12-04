-- OVELIO 3.0 first-run setup (workstream A). Completion of each step is derived from real workspace state; this
-- table only records what a person chose: to skip a non-essential step for now, or to confirm a step that has no
-- machine-checkable signal (reviewing the default pipeline).
CREATE TABLE setup_steps (
  key text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('skipped', 'confirmed')),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
