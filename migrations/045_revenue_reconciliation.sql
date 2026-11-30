-- Revenue, wave two: accounting reconciliation (REV-10..12). Stripe balance transactions (charges, refunds, fees and
-- payouts) and bank-statement CSV rows are imported as statement lines, matched to recorded payments and invoices by
-- provider id, reference and amount, and the rest wait in an unmatched queue for a person. Additive only.

CREATE TABLE IF NOT EXISTS rev_statement_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (source IN ('stripe', 'bank_csv')),
  label text NOT NULL DEFAULT '',
  rows integer NOT NULL DEFAULT 0,
  inserted integer NOT NULL DEFAULT 0,
  duplicates integer NOT NULL DEFAULT 0,
  matched integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rev_statement_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid REFERENCES rev_statement_imports(id) ON DELETE SET NULL,
  source text NOT NULL CHECK (source IN ('stripe', 'bank_csv')),
  -- Stripe balance transaction id, the bank's transaction id, or a hash of the row (with its occurrence in the file).
  external_id text NOT NULL,
  -- Stripe: charge, payment, refund, payment_refund, payout, stripe_fee, adjustment, …; bank: credit or debit.
  kind text NOT NULL DEFAULT '',
  occurred_at timestamptz NOT NULL,
  available_on date,
  description text NOT NULL DEFAULT '',
  reference text NOT NULL DEFAULT '',
  -- Stripe payment intent (charges and refunds) or payout id: what auto-matching looks up.
  provider_ref text NOT NULL DEFAULT '',
  -- Signed gross amount: money in is positive.
  amount numeric(14, 2) NOT NULL,
  fee numeric(14, 2) NOT NULL DEFAULT 0,
  net numeric(14, 2) NOT NULL,
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'unmatched' CHECK (status IN ('unmatched', 'matched', 'ignored')),
  match_method text NOT NULL DEFAULT '',
  payment_id uuid REFERENCES rev_payments(id) ON DELETE SET NULL,
  invoice_id uuid REFERENCES rev_invoices(id) ON DELETE SET NULL,
  -- A bank credit and the Stripe payout it received.
  counterpart_id uuid REFERENCES rev_statement_lines(id) ON DELETE SET NULL,
  note text NOT NULL DEFAULT '',
  matched_by uuid REFERENCES users(id) ON DELETE SET NULL,
  matched_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, external_id)
);
CREATE INDEX IF NOT EXISTS rev_statement_lines_status ON rev_statement_lines (status, occurred_at DESC);
CREATE INDEX IF NOT EXISTS rev_statement_lines_provider ON rev_statement_lines (provider_ref) WHERE provider_ref <> '';
-- A payment is received once: at most one matched incoming line per payment (refund lines may point at it too).
CREATE UNIQUE INDEX IF NOT EXISTS rev_statement_lines_payment ON rev_statement_lines (payment_id) WHERE payment_id IS NOT NULL AND status = 'matched' AND amount > 0;
