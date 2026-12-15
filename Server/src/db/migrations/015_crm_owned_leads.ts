/**
 * Leads become the CRM's own (spec 2026-12-14). New leads come straight in, with no row on the outside board. A lead can
 * have an Instagram id instead of a phone. Notes can be calls or automatic, one note per call. The board's "נוצר קשר"
 * label is no longer written, so labels still waiting are cleared.
 * Spec: docs/superpowers/specs/2026-12-14-leads-direct-design.md
 */
export const CRM_OWNED_LEADS = `
ALTER TABLE leads ALTER COLUMN monday_item_id DROP NOT NULL;
ALTER TABLE leads ALTER COLUMN monday_board_id DROP NOT NULL;
ALTER TABLE leads ALTER COLUMN monday_group DROP NOT NULL;
ALTER TABLE leads ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE leads ADD COLUMN instagram_id text;
ALTER TABLE leads ADD COLUMN instagram_username text;
ALTER TABLE leads ADD CONSTRAINT leads_contact_check CHECK (phone IS NOT NULL OR instagram_id IS NOT NULL);
CREATE UNIQUE INDEX leads_instagram_id_key ON leads (instagram_id) WHERE instagram_id IS NOT NULL AND removed_at IS NULL;
ALTER TABLE leads ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE leads ALTER COLUMN updated_at SET DEFAULT now();
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'leads'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%source%' LOOP
    EXECUTE format('ALTER TABLE leads DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE leads ADD CONSTRAINT leads_source_check CHECK (source IN ('landing-page','instagram','facebook','whatsapp','referral','manual'));
UPDATE leads SET monday_label_pending = NULL, monday_sync_next_at = NULL WHERE monday_label_pending IS NOT NULL;
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'lead_notes'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%category%' LOOP
    EXECUTE format('ALTER TABLE lead_notes DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE lead_notes ADD CONSTRAINT lead_notes_category_check CHECK (category IN ('note','question','answer','call','auto'));
ALTER TABLE lead_notes ADD COLUMN call_id text;
CREATE UNIQUE INDEX lead_notes_call_id_key ON lead_notes (call_id) WHERE call_id IS NOT NULL;
`;
