-- OVELIO 3.0 workstream B: lead qualification. One row per contact (the Mautic/directory contact id) that is being
-- worked as a lead. Ownership stays in record_owners and the lifecycle stage stays on the contact; this table holds
-- only the qualification state the CRM did not record before. Additive; existing data is untouched.
CREATE TABLE lead_qualifications (
  contact_id bigint PRIMARY KEY,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'working', 'qualified', 'disqualified')),
  -- 'form', 'import', 'manual', 'chat', 'booking' …; source_detail names the form or file, utm keeps the first touch.
  source text NOT NULL DEFAULT 'manual',
  source_detail text NOT NULL DEFAULT '',
  utm jsonb NOT NULL DEFAULT '{}',
  next_action text NOT NULL DEFAULT '',
  next_action_at timestamptz,
  disqualify_reason text NOT NULL DEFAULT '',
  converted_deal_id uuid REFERENCES deals(id) ON DELETE SET NULL,
  -- Set while a conversion creates its deal, so a double click or a retry cannot create two deals.
  converting_at timestamptz,
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT lead_disqualify_reason CHECK (status <> 'disqualified' OR disqualify_reason <> '')
);
CREATE INDEX lead_qualifications_status ON lead_qualifications (status, updated_at DESC);
CREATE INDEX lead_qualifications_next_action ON lead_qualifications (next_action_at) WHERE status IN ('new', 'working');

-- Backfill: every contact who has submitted a form is an inbound lead. The first submission is the source.
INSERT INTO lead_qualifications (contact_id, source, source_detail, utm, created_at, updated_at, status_changed_at)
SELECT DISTINCT ON (e.contact_id) e.contact_id, 'form', coalesce(e.properties->>'formName', ''), e.utm, e.occurred_at, e.occurred_at, e.occurred_at
FROM events e
WHERE e.type = 'form.submitted' AND e.contact_id IS NOT NULL
ORDER BY e.contact_id, e.occurred_at ASC
ON CONFLICT (contact_id) DO NOTHING;
