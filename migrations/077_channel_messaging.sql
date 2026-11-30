-- Official SMS (Twilio Programmable Messaging) and WhatsApp Business (Meta WhatsApp Cloud API) channels, CHN-10..17.

-- Provider connections. Non-secret settings are plain; the secrets (auth token, access token, app secret, verify token)
-- are one AES-256-GCM sealed JSON value under MAILBOX_ENCRYPTION_KEY, the same sealing as mailbox and calendar tokens.
CREATE TABLE IF NOT EXISTS channel_providers (
  provider text PRIMARY KEY CHECK (provider IN ('twilio', 'whatsapp')),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  secrets_enc text NOT NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Channel consent, separate from email consent and kept per phone number, so a STOP from a number that matches no
-- contact still counts. Append-only with evidence: the newest row for a channel and number is the current state.
CREATE TABLE IF NOT EXISTS channel_consents (
  id bigserial PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp')),
  address text NOT NULL CHECK (address ~ '^\+[1-9][0-9]{6,14}$'),
  contact_id bigint,
  status text NOT NULL CHECK (status IN ('opted_in', 'opted_out')),
  evidence text NOT NULL CHECK (char_length(evidence) BETWEEN 3 AND 500),
  source text NOT NULL,
  recorded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS channel_consents_current ON channel_consents (channel, address, id DESC);

-- Every SMS and WhatsApp message, both directions. Outbound rows are reserved under the idempotency key before the
-- provider is called; inbound rows are unique per provider message id so a redelivered webhook is stored once.
CREATE TABLE IF NOT EXISTS channel_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp')),
  direction text NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  status text NOT NULL CHECK (status IN ('sending', 'sent', 'blocked', 'failed', 'not_sent', 'received')),
  status_reason text NOT NULL DEFAULT '',
  delivery_status text,
  delivery_error text,
  delivery_updated_at timestamptz,
  contact_id bigint,
  address text NOT NULL,
  body text NOT NULL DEFAULT '',
  template_name text,
  template_language text,
  source text NOT NULL,
  provider_message_id text,
  idempotency_key text UNIQUE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_messages_provider ON channel_messages (channel, provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_messages_contact ON channel_messages (contact_id, created_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_messages_inbound ON channel_messages (channel, address, created_at DESC) WHERE direction = 'inbound';
CREATE INDEX IF NOT EXISTS channel_messages_recent ON channel_messages (created_at DESC);
