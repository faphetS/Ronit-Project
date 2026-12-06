/**
 * Passport photos that customers send on WhatsApp, through Zernio.
 * Spec: docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md
 */
export const WHATSAPP_PASSPORTS = `
-- Every photo to read that a customer sent on WhatsApp, as Zernio's message.received announced it.
CREATE TABLE whatsapp_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- WhatsApp's message id and the attachment's index (wamid…#0): the same photo is stored once.
  message_key text NOT NULL UNIQUE,
  -- Zernio's conversation, for the reply.
  conversation_id text NOT NULL,
  sender_phone text,
  sender_name text,
  -- Zernio's media path, /v1/whatsapp/media/<id>.
  media_path text NOT NULL,
  mime_type text,
  sent_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  intake_id uuid REFERENCES passport_intakes (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_photos_due_idx ON whatsapp_photos (next_try_at) WHERE status = 'pending';
CREATE INDEX whatsapp_photos_conversation_idx ON whatsapp_photos (conversation_id, created_at);
CREATE INDEX whatsapp_photos_intake_idx ON whatsapp_photos (intake_id);

-- A passport that can't be read is 'unreadable', so 'needs-review' means one thing: whose passport is it.
ALTER TABLE passport_intakes DROP CONSTRAINT passport_intakes_status_check;
ALTER TABLE passport_intakes ADD CONSTRAINT passport_intakes_status_check
  CHECK (status IN ('received', 'matched', 'new-card', 'needs-review', 'unreadable', 'not-passport', 'failed'));

-- The photo of an unreadable passport, or of something else, is deleted, and its path with it.
ALTER TABLE passport_intakes ALTER COLUMN photo_path DROP NOT NULL;

-- The reply to the customer, on the intake itself: the greetings outbox sends every queued row of messages.
ALTER TABLE passport_intakes
  ADD COLUMN reply text CHECK (reply IN ('received', 'unreadable')),
  ADD COLUMN reply_claimed_at timestamptz,
  ADD COLUMN reply_sent_at timestamptz,
  ADD COLUMN reply_message_id text,
  ADD COLUMN reply_failure text;
CREATE INDEX passport_intakes_reply_idx ON passport_intakes (updated_at) WHERE reply IS NOT NULL AND reply_claimed_at IS NULL;
`;
