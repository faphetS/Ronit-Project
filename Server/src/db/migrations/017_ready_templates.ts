/**
 * Ready templates (spec 2026-12-17): 8 WhatsApp templates that Meta approves once carry every custom message's text,
 * so a message no longer gets a template of its own. A ready template records its wording (an advertisement or a
 * plain update). A message records when its text, advertisement switch or file last changed, and only a test sent
 * after that counts. Open custom messages go back to writing, since their own templates aren't used any more.
 * Spec: docs/superpowers/specs/2026-12-17-ready-templates-design.md
 */
export const READY_TEMPLATES = `
-- One of the 8 ready templates, and which wording it has.
ALTER TABLE whatsapp_templates DROP CONSTRAINT whatsapp_templates_purpose_check;
ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_purpose_check
  CHECK (purpose IN ('holiday', 'birthday', 'custom', 'ready'));
ALTER TABLE whatsapp_templates ADD COLUMN ready_ad boolean;
ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_ready_ad
  CHECK ((purpose = 'ready') = (ready_ad IS NOT NULL));

-- When a message's text, advertisement switch or file last changed.
ALTER TABLE campaigns ADD COLUMN content_at timestamptz;
UPDATE campaigns SET content_at = COALESCE(updated_at, created_at);
ALTER TABLE campaigns ALTER COLUMN content_at SET DEFAULT now();
ALTER TABLE campaigns ALTER COLUMN content_at SET NOT NULL;

-- Open custom messages go back to writing: their template and approval go, and a time that has already passed.
-- Their wording changes to the ready template's, so a test sent before this never counts: content_at is now.
UPDATE campaigns
SET status = 'draft', template_name = NULL, approved_at = NULL, approved_by = NULL,
  send_at = CASE WHEN send_at <= now() THEN NULL ELSE send_at END, content_at = now(), updated_at = now()
WHERE kind = 'custom' AND status IN ('draft', 'in-review', 'awaiting-approval', 'scheduled');
`;
