/**
 * Passport photos that customers send on WhatsApp: read through GreenAPI in phase 1 (read-only),
 * through Zernio later.
 * Specs: docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md and
 * docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md
 */
export const WHATSAPP_PASSPORTS = `
-- Every photo to read that a customer sent on WhatsApp.
CREATE TABLE whatsapp_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- greenapi:<idMessage>, or Zernio's wamid…#<index>: the same photo is stored once.
  message_key text NOT NULL UNIQUE,
  -- Where it came from: GreenAPI (read-only, phase 1) or Zernio (later).
  channel text NOT NULL CHECK (channel IN ('greenapi', 'zernio')),
  -- The chat it came in: GreenAPI's chat id (9725…@c.us) or Zernio's conversation id.
  chat_id text NOT NULL,
  -- WhatsApp's message id, for a fresh link to its file.
  message_id text NOT NULL,
  sender_phone text,
  sender_name text,
  -- GreenAPI's file link, or Zernio's media path /v1/whatsapp/media/<id>. Emptied once the photo is done.
  media_ref text NOT NULL,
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
CREATE INDEX whatsapp_photos_chat_idx ON whatsapp_photos (chat_id, created_at);
CREATE INDEX whatsapp_photos_intake_idx ON whatsapp_photos (intake_id);

-- A passport that can't be read is 'unreadable', so 'needs-review' means one thing: whose passport is it.
ALTER TABLE passport_intakes DROP CONSTRAINT passport_intakes_status_check;
ALTER TABLE passport_intakes ADD CONSTRAINT passport_intakes_status_check
  CHECK (status IN ('received', 'matched', 'new-card', 'needs-review', 'unreadable', 'not-passport', 'failed'));

-- The photo of an unreadable passport, or of something else, is deleted, and its path with it.
ALTER TABLE passport_intakes ALTER COLUMN photo_path DROP NOT NULL;

-- The reply to the customer, on the intake itself (the greetings outbox sends every queued row of messages). Phase 1 records none.
ALTER TABLE passport_intakes
  ADD COLUMN reply text CHECK (reply IN ('received', 'unreadable')),
  ADD COLUMN reply_claimed_at timestamptz,
  ADD COLUMN reply_sent_at timestamptz,
  ADD COLUMN reply_message_id text,
  ADD COLUMN reply_failure text;
CREATE INDEX passport_intakes_reply_idx ON passport_intakes (updated_at) WHERE reply IS NOT NULL AND reply_claimed_at IS NULL;
`;
