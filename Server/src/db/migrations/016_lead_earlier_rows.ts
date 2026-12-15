/**
 * The outside board's rows a lead followed before (spec 2026-12-15, "The CRM follows the leads board"): her old board
 * row when a new row of the leads board joined her lead, and her leads board row when the close flow moved her into a
 * trip. Their notes still show in her history, and the copy never makes a second lead from them.
 */
export const LEAD_EARLIER_ROWS = `
ALTER TABLE leads ADD COLUMN earlier_monday_item_ids text[] NOT NULL DEFAULT '{}';
`;
