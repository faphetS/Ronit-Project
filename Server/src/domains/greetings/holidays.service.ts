import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { resolveAudience, singleGroupId, type Audience, type AudienceLeadStatus } from "./audience.js";
import { customTemplateText } from "./custom-text.js";
import { fillMessage, type MessageToken } from "./greetings.tokens.js";
import { isMessageable, numberOf } from "./numbers.js";
import { optedOutNumbers } from "./opt-outs.js";
import { templateParams } from "./whatsapp-templates.js";

interface CampaignRow {
  id: string;
  kind: "holiday" | "custom";
  message: string;
  is_ad: boolean;
  media_id: string | null;
  audience_kind: "all" | "groups" | "mixed";
  audience_group_ids: string[];
  audience_all_customers: boolean;
  audience_lead_statuses: AudienceLeadStatus[];
  audience_customer_ids: string[];
  audience_lead_ids: string[];
  rate_messages: number;
  rate_every_minutes: number;
  /** The approved WhatsApp template of its text; null when there's none (the queue then puts it back to writing). */
  template_name: string | null;
  template_language: string | null;
  template_tokens: MessageToken[] | null;
  template_source: string | null;
  template_media_id: string | null;
}

/** One message to queue: its number, the values for its placeholders, and whose card it is. */
interface Outgoing {
  dedupKey: string;
  phone: string;
  values: { firstName: string; groupName: string };
  customerId: string | null;
  leadId: string | null;
}

/**
 * Queues every scheduled campaign whose send time has come, holiday greetings and custom messages
 * alike: one message per recipient, staggered at the campaign's rate (50 every 10 minutes by
 * default), then moves the campaign to 'sending'. Returns how many messages it queued.
 */
export async function queueDueCampaigns(db: Db, now: Date): Promise<number> {
  const { rows: due } = await db.query<{ id: string }>(
    "SELECT id FROM campaigns WHERE status = 'scheduled' AND send_at <= $1 ORDER BY send_at",
    [now],
  );
  let queued = 0;
  for (const { id } of due) queued += await db.transaction((tx) => queueCampaign(tx, id, now));
  return queued;
}

/** The text WhatsApp must have approved: a custom message's carries the advertisement's first line. */
function reviewedText(campaign: CampaignRow): string {
  return campaign.kind === "custom" ? customTemplateText(campaign.message, campaign.is_ad) : campaign.message;
}

async function queueCampaign(tx: Queryable, campaignId: string, now: Date): Promise<number> {
  // Re-read under a row lock: another run may have queued it in the meantime.
  const { rows: campaigns } = await tx.query<CampaignRow>(
    `SELECT c.id, c.kind, c.message, c.is_ad, c.media_id, c.audience_kind, c.audience_group_ids::text[] AS audience_group_ids,
       c.audience_all_customers, c.audience_lead_statuses, c.audience_customer_ids::text[] AS audience_customer_ids,
       c.audience_lead_ids::text[] AS audience_lead_ids, c.rate_messages, c.rate_every_minutes,
       t.name AS template_name, t.language AS template_language, t.tokens AS template_tokens,
       t.source_text AS template_source, t.header_media_id AS template_media_id
     FROM campaigns c
     LEFT JOIN whatsapp_templates t ON t.name = c.template_name AND t.status = 'APPROVED'
     WHERE c.id = $1 AND c.status = 'scheduled' FOR UPDATE OF c`,
    [campaignId],
  );
  const campaign = campaigns[0];
  if (!campaign) return 0;
  // Only the text (and file) WhatsApp approved goes out. A scheduled campaign without it (Meta paused
  // or disabled the template since, or it changed behind the screens' back) goes back to writing.
  const approved =
    campaign.template_name !== null &&
    campaign.template_source === reviewedText(campaign) &&
    (campaign.kind === "holiday" || campaign.template_media_id === campaign.media_id);
  if (!approved) {
    await tx.query("UPDATE campaigns SET status = 'draft', approved_at = NULL, approved_by = NULL, updated_at = now() WHERE id = $1", [campaign.id]);
    logger.warn({ campaignId: campaign.id, kind: campaign.kind }, "A scheduled campaign's text isn't approved on WhatsApp now: back to writing");
    return 0;
  }

  const outgoing = campaign.kind === "custom" ? await customRecipients(tx, campaign) : await holidayRecipients(tx, campaign);
  const text = reviewedText(campaign);
  let queued = 0;
  for (const [index, person] of outgoing.entries()) {
    const batch = Math.floor(index / campaign.rate_messages);
    const sendAt = new Date(now.getTime() + batch * campaign.rate_every_minutes * 60_000);
    const body = fillMessage(text, person.values);
    // A template needs every value: someone without one is skipped, not sent a gap.
    const params = templateParams(campaign.template_tokens ?? [], person.values);
    const missing = params === null;
    const { rows } = await tx.query(
      `INSERT INTO messages (kind, dedup_key, customer_id, lead_id, campaign_id, to_phone, body, send_at,
         template_name, template_language, template_params, media_id, status, failure)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text::jsonb, $12, $13, $14)
       ON CONFLICT (dedup_key) DO NOTHING
       RETURNING id`,
      [
        campaign.kind,
        person.dedupKey,
        person.customerId,
        person.leadId,
        campaign.id,
        person.phone,
        body,
        sendAt,
        campaign.template_name,
        campaign.template_language,
        params ? JSON.stringify(params) : null,
        campaign.kind === "custom" ? campaign.media_id : null,
        missing ? "skipped" : "queued",
        missing ? "missing-value" : null,
      ],
    );
    queued += rows.length;
  }

  await tx.query("UPDATE campaigns SET status = 'sending', queued_at = $2, updated_at = now() WHERE id = $1", [campaign.id, now]);
  return queued;
}

/**
 * A holiday greeting's customers: everyone with a phone ("all"), or those registered to the chosen
 * groups; never an opted-out number. {שם הקבוצה} is their latest trip among the audience's groups
 * (any trip for "all"). One greeting per customer card, as before.
 */
async function holidayRecipients(tx: Queryable, campaign: CampaignRow): Promise<Outgoing[]> {
  const { rows } = await tx.query<{ id: string; first_name: string; phone: string; group_name: string | null }>(
    `SELECT c.id, c.first_name, c.phone,
       (SELECT g.name FROM group_members gm JOIN groups g ON g.id = gm.group_id
        WHERE gm.customer_id = c.id AND g.removed_at IS NULL AND ($1 = 'all' OR gm.group_id = ANY($2::uuid[]))
        ORDER BY g.starts_on DESC NULLS LAST LIMIT 1) AS group_name
     FROM customers c
     WHERE c.phone IS NOT NULL AND NOT c.greetings_opt_out
       AND ($1 = 'all' OR EXISTS (
         SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.customer_id = c.id AND g.removed_at IS NULL AND gm.group_id = ANY($2::uuid[])))
     ORDER BY c.created_at, c.id`,
    [campaign.audience_kind, campaign.audience_group_ids],
  );
  const optedOut = await optedOutNumbers(tx);
  const outgoing: Outgoing[] = [];
  for (const row of rows) {
    const phone = numberOf(row.phone);
    if (!phone || !isMessageable(phone) || optedOut.has(phone)) continue;
    outgoing.push({
      dedupKey: `holiday:${campaign.id}:${row.id}`,
      phone,
      values: { firstName: row.first_name, groupName: row.group_name ?? "" },
      customerId: row.id,
      leadId: null,
    });
  }
  return outgoing;
}

/** A custom message's audience, once per number; the trip's name when it goes to one trip. */
async function customRecipients(tx: Queryable, campaign: CampaignRow): Promise<Outgoing[]> {
  const audience: Audience = {
    allCustomers: campaign.audience_all_customers,
    groupIds: campaign.audience_group_ids,
    leadStatuses: campaign.audience_lead_statuses,
    customerIds: campaign.audience_customer_ids,
    leadIds: campaign.audience_lead_ids,
  };
  const tokens = campaign.template_tokens ?? [];
  const { recipients } = await resolveAudience(tx, audience, { needsFirstName: tokens.includes("firstName") });
  const groupId = singleGroupId(audience);
  const { rows: groups } = groupId ? await tx.query<{ name: string }>("SELECT name FROM groups WHERE id = $1", [groupId]) : { rows: [] };
  const groupName = groups[0]?.name ?? "";
  return recipients.map((recipient) => ({
    dedupKey: `custom:${campaign.id}:${recipient.phone}`,
    phone: recipient.phone,
    values: { firstName: recipient.firstName ?? "", groupName },
    customerId: recipient.customerId,
    leadId: recipient.leadId,
  }));
}

/** Moves campaigns with nothing left to send to 'completed'. Returns how many. */
export async function completeFinishedCampaigns(db: Db, now: Date): Promise<number> {
  const { rows } = await db.query(
    `UPDATE campaigns c SET status = 'completed', completed_at = $1, updated_at = now()
     WHERE c.status = 'sending'
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.campaign_id = c.id AND m.status IN ('queued', 'sending'))
     RETURNING c.id`,
    [now],
  );
  return rows.length;
}
