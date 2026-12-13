import type { Queryable } from "../../config/pg.js";
import { israelDay, israelMoment } from "../../lib/israel-time.js";
import { numbersInWindow } from "./daily-limit.js";
import type { TemplateMessage } from "./outbox.sender.js";

/** A message the sender has claimed and must now send. */
export interface ClaimedMessage {
  id: string;
  kind: "holiday" | "birthday" | "custom";
  to_phone: string;
  /** The text as it reads, filled for this recipient. */
  body: string;
  /** The approved template it goes out as, on WhatsApp's own API. */
  template: TemplateMessage | null;
  /** The token of a custom message's file; the sender turns it into the public link. */
  mediaToken: string | null;
}

export interface ClaimRules {
  /** Nothing is claimed while it's quiet: night, Shabbat and holidays (isQuietTime). */
  quiet: (at: Date) => boolean;
  /** GREETINGS_DAILY_LIMIT: different numbers messaged in any 24 hours, across every kind. */
  dailyLimit: number;
}

/** Birthdays first, then holiday greetings, then custom messages; each in the order they were due. */
const CLAIM_ORDER = "CASE m.kind WHEN 'birthday' THEN 0 WHEN 'holiday' THEN 1 ELSE 2 END, m.send_at, m.id";

/**
 * Claims up to `limit` messages that are due, by marking them 'sending'. Only messages whose
 * template WhatsApp approves now are taken: a paused template holds its messages. The daily limit
 * holds new numbers once the window is full; a number already messaged takes no room. Nothing is
 * claimed in a quiet time. The claim re-checks 'queued' under the row lock, so two overlapping runs
 * never claim the same message.
 */
export async function claimDueMessages(db: Queryable, now: Date, limit: number, rules: ClaimRules): Promise<ClaimedMessage[]> {
  if (limit <= 0 || rules.quiet(now)) return [];
  const { rows: due } = await db.query<{ id: string; to_phone: string }>(
    `SELECT m.id, m.to_phone FROM messages m
     LEFT JOIN whatsapp_templates t ON t.name = m.template_name
     WHERE m.status = 'queued' AND m.send_at <= $1 AND (m.template_name IS NULL OR t.status = 'APPROVED')
       AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.id = m.campaign_id AND c.status = 'stopped')
     ORDER BY ${CLAIM_ORDER}`,
    [now],
  );
  if (due.length === 0) return [];

  const window = await numbersInWindow(db, now);
  const picked: string[] = [];
  for (const message of due) {
    if (picked.length === limit) break;
    if (!window.has(message.to_phone)) {
      if (window.size >= rules.dailyLimit) continue;
      window.add(message.to_phone);
    }
    picked.push(message.id);
  }
  if (picked.length === 0) return [];

  const { rows } = await db.query<{
    id: string;
    kind: ClaimedMessage["kind"];
    to_phone: string;
    body: string;
    template_name: string | null;
    template_language: string | null;
    template_params: string[] | null;
    media_token: string | null;
  }>(
    `UPDATE messages m SET status = 'sending', claimed_at = $1, attempts = attempts + 1, updated_at = now()
     WHERE m.id = ANY($2::uuid[]) AND m.status = 'queued' AND m.send_at <= $1
     RETURNING m.id, m.kind, m.to_phone, m.body, m.template_name, m.template_language, m.template_params,
       (SELECT x.token FROM message_media x WHERE x.id = m.media_id) AS media_token`,
    [now, picked],
  );
  const position = new Map(picked.map((id, index) => [id, index]));
  return rows
    .sort((a, b) => position.get(a.id)! - position.get(b.id)!)
    .map(({ id, kind, to_phone, body, template_name, template_language, template_params, media_token }) => ({
      id,
      kind,
      to_phone,
      body,
      template: template_name && template_language ? { name: template_name, language: template_language, params: template_params ?? [] } : null,
      mediaToken: media_token,
    }));
}

export async function markSent(db: Queryable, id: string, providerMessageId: string | null, at: Date): Promise<void> {
  await db.query(
    `UPDATE messages SET status = 'sent', provider_message_id = $2, sent_at = $3, failure = NULL, updated_at = now()
     WHERE id = $1`,
    [id, providerMessageId, at],
  );
}

export async function markFailed(db: Queryable, id: string, failure: string): Promise<void> {
  await db.query(`UPDATE messages SET status = 'failed', failure = $2, updated_at = now() WHERE id = $1`, [
    id,
    failure.slice(0, 200),
  ]);
}

/** Not sent on purpose: the number isn't on the allowlist ('not-allowed'), birthdays are off, the number opted out since it was queued ('opted-out'), a dry run, a custom message on a channel without templates ('needs-zernio'), or its campaign was stopped ('stopped'). */
export async function markSkipped(db: Queryable, id: string, reason: string): Promise<void> {
  await db.query(`UPDATE messages SET status = 'skipped', failure = $2, updated_at = now() WHERE id = $1`, [id, reason]);
}

/**
 * Messages still 'sending' long after they were claimed belong to a run that died mid-send.
 * They are marked failed and never sent again, not even by Send again: the send may have gone
 * out, and a double message can't be undone.
 */
export async function failInterruptedSends(db: Queryable, now: Date, staleMinutes = 15): Promise<number> {
  const cutoff = new Date(now.getTime() - staleMinutes * 60_000);
  const { rows } = await db.query(
    `UPDATE messages SET status = 'failed', failure = 'interrupted', updated_at = now()
     WHERE status = 'sending' AND claimed_at < $1
     RETURNING id`,
    [cutoff],
  );
  return rows.length;
}

/**
 * Puts a message back in the queue for later: nothing went out (WhatsApp's API was busy, or a quiet time started mid-run). If the
 * office stopped its campaign meanwhile, it is skipped instead, so it never goes out after the Stop.
 */
export async function requeue(db: Queryable, id: string, sendAt: Date, reason: string): Promise<void> {
  await db.query(
    `UPDATE messages m SET
       status = CASE WHEN EXISTS (SELECT 1 FROM campaigns c WHERE c.id = m.campaign_id AND c.status = 'stopped') THEN 'skipped' ELSE 'queued' END,
       send_at = $2, claimed_at = NULL,
       failure = CASE WHEN EXISTS (SELECT 1 FROM campaigns c WHERE c.id = m.campaign_id AND c.status = 'stopped') THEN 'stopped' ELSE $3 END,
       updated_at = now()
     WHERE m.id = $1`,
    [id, sendAt, reason],
  );
}

/** Whether the office stopped the campaign a message belongs to (false for a message with no campaign). */
export async function campaignStopped(db: Queryable, messageId: string): Promise<boolean> {
  const { rows } = await db.query<{ stopped: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM messages m JOIN campaigns c ON c.id = m.campaign_id WHERE m.id = $1 AND c.status = 'stopped') AS stopped",
    [messageId],
  );
  return rows[0]?.stopped ?? false;
}

/**
 * Holiday greetings go out only on the day they're due: the eve, or the Friday before. Any still
 * queued once that day is over (a quiet time or the daily limit held them) are dropped as
 * 'too-late', never sent during or after the holiday.
 */
export async function dropLateHolidayGreetings(db: Queryable, now: Date): Promise<number> {
  const { rows } = await db.query(
    `UPDATE messages m SET status = 'skipped', failure = 'too-late', updated_at = now()
     FROM campaigns c
     WHERE c.id = m.campaign_id AND m.kind = 'holiday' AND m.status = 'queued' AND c.send_at < $1
     RETURNING m.id`,
    [israelMoment(israelDay(now), "00:00")],
  );
  return rows.length;
}

/**
 * Birthday greetings too go out only on their day: the birthday, or the Friday before when a
 * Shabbat birthday goes before Shabbat. Any still queued once that day is over (a quiet time held
 * them) are dropped as 'too-late', never sent after the birthday. A greeting's send time stays on
 * its day: it is queued that day, and a requeue moves it by minutes at most, within sending hours.
 */
export async function dropLateBirthdayGreetings(db: Queryable, now: Date): Promise<number> {
  const { rows } = await db.query(
    `UPDATE messages SET status = 'skipped', failure = 'too-late', updated_at = now()
     WHERE kind = 'birthday' AND status = 'queued' AND send_at < $1
     RETURNING id`,
    [israelMoment(israelDay(now), "00:00")],
  );
  return rows.length;
}
