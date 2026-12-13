/**
 * Custom messages: the office's own WhatsApp text, with an optional picture, video or PDF, to
 * people it picks. They go out as WhatsApp templates through Zernio, like the holiday greetings,
 * from a second number used only for sending.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md
 */
export const CUSTOM_MESSAGES = `
-- A custom message's one file, served to WhatsApp at a public, unguessable link.
CREATE TABLE message_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'document')),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'video/mp4', 'application/pdf')),
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 120),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  created_by uuid REFERENCES staff_users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Numbers that get no messages of any kind: WhatsApp's block, a reply asking to stop, or a card's switch.
CREATE TABLE message_opt_outs (
  phone text PRIMARY KEY,
  reason text NOT NULL CHECK (reason IN ('whatsapp-block', 'replied-stop', 'office')),
  by_user_id uuid REFERENCES staff_users (id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now()
);

-- A campaign is a holiday greeting or a custom message.
ALTER TABLE campaigns
  ADD COLUMN kind text NOT NULL DEFAULT 'holiday' CHECK (kind IN ('holiday', 'custom')),
  ADD COLUMN title text,
  ADD COLUMN is_ad boolean NOT NULL DEFAULT true,
  ADD COLUMN media_id uuid REFERENCES message_media (id) ON DELETE SET NULL,
  ADD COLUMN audience_all_customers boolean NOT NULL DEFAULT false,
  ADD COLUMN audience_lead_statuses text[] NOT NULL DEFAULT '{}',
  ADD COLUMN audience_customer_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN audience_lead_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN stopped_at timestamptz,
  ADD COLUMN stopped_by uuid REFERENCES staff_users (id) ON DELETE SET NULL;
ALTER TABLE campaigns
  ALTER COLUMN holiday DROP NOT NULL,
  ALTER COLUMN hebrew_year DROP NOT NULL,
  ALTER COLUMN eve DROP NOT NULL,
  ALTER COLUMN send_at DROP NOT NULL;
ALTER TABLE campaigns DROP CONSTRAINT campaigns_audience_kind_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_audience_kind_check CHECK (audience_kind IN ('all', 'groups', 'mixed'));
ALTER TABLE campaigns DROP CONSTRAINT campaigns_status_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_status_check
  CHECK (status IN ('draft', 'in-review', 'awaiting-approval', 'scheduled', 'sending', 'completed', 'stopped'));
ALTER TABLE campaigns ADD CONSTRAINT campaigns_kind_fields CHECK (
  (kind = 'holiday' AND holiday IS NOT NULL AND hebrew_year IS NOT NULL AND eve IS NOT NULL AND send_at IS NOT NULL
     AND title IS NULL AND audience_kind IN ('all', 'groups'))
  OR (kind = 'custom' AND holiday IS NULL AND hebrew_year IS NULL AND eve IS NULL
     AND title IS NOT NULL AND char_length(title) BETWEEN 1 AND 80 AND audience_kind = 'mixed')
);
-- A custom message without a time goes as soon as it's approved: approving sets the time.
ALTER TABLE campaigns ADD CONSTRAINT campaigns_started_has_time
  CHECK (status IN ('draft', 'in-review', 'awaiting-approval') OR send_at IS NOT NULL);
ALTER TABLE campaigns ADD CONSTRAINT campaigns_lead_statuses_check
  CHECK (audience_lead_statuses <@ ARRAY['new', 'no-answer', 'talking', 'details-sent', 'registered', 'not-relevant']::text[]);

-- A custom message's template can carry its file above the text and an advertisement's footer below it.
ALTER TABLE whatsapp_templates DROP CONSTRAINT whatsapp_templates_purpose_check;
ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_purpose_check CHECK (purpose IN ('holiday', 'birthday', 'custom'));
ALTER TABLE whatsapp_templates
  ADD COLUMN header_kind text CHECK (header_kind IN ('image', 'video', 'document')),
  ADD COLUMN header_media_id uuid REFERENCES message_media (id) ON DELETE SET NULL,
  ADD COLUMN footer text CHECK (char_length(footer) BETWEEN 1 AND 60);

ALTER TABLE messages DROP CONSTRAINT messages_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_kind_check CHECK (kind IN ('holiday', 'birthday', 'custom'));
ALTER TABLE messages
  ADD COLUMN lead_id uuid REFERENCES leads (id) ON DELETE SET NULL,
  ADD COLUMN media_id uuid REFERENCES message_media (id) ON DELETE SET NULL;
CREATE INDEX messages_lead_idx ON messages (lead_id);
-- The count of numbers messaged in the last 24 hours (Meta's daily limit).
CREATE INDEX messages_sent_window_idx ON messages (sent_at) WHERE sent_at IS NOT NULL;
`;
