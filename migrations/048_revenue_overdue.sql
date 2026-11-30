-- Revenue, wave two: overdue invoices (REV-14). The daily job marks an open invoice overdue once (and emits
-- invoice.overdue), then emails numbered reminders on the configured days after the due date. Additive only.
ALTER TABLE rev_invoices ADD COLUMN IF NOT EXISTS overdue_at timestamptz;
ALTER TABLE rev_invoices ADD COLUMN IF NOT EXISTS reminders_sent integer NOT NULL DEFAULT 0;
ALTER TABLE rev_invoices ADD COLUMN IF NOT EXISTS last_reminder_at timestamptz;
-- The mailer's outcome for the last reminder, e.g. "sent" or "blocked: Not sent: …", shown on the invoice.
ALTER TABLE rev_invoices ADD COLUMN IF NOT EXISTS reminder_status text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS rev_invoices_due ON rev_invoices (due_date) WHERE status = 'open';
