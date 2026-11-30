-- Native website live chat (CHN-01..05). Settings are workspace-wide. A visitor holds an unguessable token; only
-- its hash is stored. Messages are plain text, at most 2,000 characters.
CREATE TABLE IF NOT EXISTS chat_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  show_on_pages boolean NOT NULL DEFAULT false,
  greeting text NOT NULL DEFAULT 'Hi! Send us a message and the team will reply here.',
  offline_message text NOT NULL DEFAULT 'The team is away right now. Leave your email and we will reply as soon as we can.',
  allowed_origins text[] NOT NULL DEFAULT '{}',
  agents_seen_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO chat_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS chat_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  contact_id bigint,
  visitor_name text,
  visitor_email text,
  assignee_id uuid REFERENCES users(id) ON DELETE SET NULL,
  origin text NOT NULL,
  page_url text,
  ip_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  awaiting_since timestamptz,
  first_response_at timestamptz,
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS chat_conversations_recent ON chat_conversations (status, last_message_at DESC);
CREATE INDEX IF NOT EXISTS chat_conversations_contact ON chat_conversations (contact_id) WHERE contact_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_messages (
  id bigserial PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  author text NOT NULL CHECK (author IN ('visitor', 'agent')),
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  client_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, client_id)
);
CREATE INDEX IF NOT EXISTS chat_messages_conversation ON chat_messages (conversation_id, id);
