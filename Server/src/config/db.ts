import Database from "better-sqlite3";
import { dirname } from "node:path";
import { mkdirSync } from "node:fs";
import { env } from "./env.js";
import { logger } from "./logger.js";
import type { Trip } from "../lib/trip.js";
import { appendLeadMessages, parseIgLeadPayload, stringifyIgLeadPayload } from "../lib/ig-lead-payload.js";

let db: Database.Database | null = null;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS processed_webhooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, external_id)
);

CREATE TABLE IF NOT EXISTS known_senders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  sender_username TEXT,
  monday_item_id TEXT NOT NULL,
  phone TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(platform, sender_id)
);

CREATE TABLE IF NOT EXISTS followup_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  monday_item_id TEXT NOT NULL,
  phone TEXT NOT NULL,
  lead_name TEXT,
  last_call_date TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(monday_item_id, last_call_date)
);

CREATE TABLE IF NOT EXISTS holiday_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  holiday_date TEXT NOT NULL UNIQUE,
  holiday_name TEXT NOT NULL,
  holiday_hebrew TEXT,
  prompt_sent_at TEXT,
  prompt_message_id TEXT,
  reply_text TEXT,
  reply_received_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending_prompt',
  broadcast_started_at TEXT,
  broadcast_finished_at TEXT,
  total_recipients INTEGER DEFAULT 0,
  total_sent INTEGER DEFAULT 0,
  total_failed INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  form_token TEXT,
  send_date TEXT
);

CREATE TABLE IF NOT EXISTS holiday_campaign_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES holiday_campaigns(id),
  monday_item_id TEXT,
  phone TEXT NOT NULL,
  lead_name TEXT,
  status TEXT NOT NULL,
  sent_at TEXT,
  error_message TEXT,
  UNIQUE(campaign_id, phone)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pending_clarifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  monday_item_id TEXT NOT NULL,
  phone TEXT,
  reask_count INTEGER NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT 'service',
  trip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(platform, sender_id)
);

CREATE TABLE IF NOT EXISTS pending_recordings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  call_id TEXT NOT NULL UNIQUE,
  item_id TEXT NOT NULL,
  call_time TEXT NOT NULL,
  summary TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS wa_followup_state (
  monday_item_id      TEXT PRIMARY KEY,
  phone               TEXT,
  group_first_seen_at TEXT,
  replied_at          TEXT,
  sent_3d_at          TEXT,
  sent_10d_at         TEXT,
  sent_flight_at      TEXT,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Overflow buffer for the IG comment → Private-Reply funnel. When the hourly
-- send cap is reached, comments are parked here and drained at the capped rate
-- by the meta cron, so a burst on a viral post never blasts DMs and no lead is lost.
CREATE TABLE IF NOT EXISTS ig_comment_queue (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id         TEXT NOT NULL UNIQUE,
  commenter_id       TEXT NOT NULL,
  commenter_username TEXT,
  recipient_id       TEXT,
  comment_text       TEXT NOT NULL,
  kind               TEXT NOT NULL DEFAULT 'uman',
  attempt_count      INTEGER NOT NULL DEFAULT 0,
  last_error         TEXT,
  next_attempt_at    TEXT NOT NULL DEFAULT (datetime('now')),
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Durable retry queue for Monday lead creation that hit a 429 (daily or minute
-- rate limit). Queues the business intent (sender/name/phone/service/message),
-- not raw gql payloads — the drain must redo dedup, create, upsertKnownSender,
-- pending-clarification, and updateLastIgMessage from scratch. UNIQUE(platform,
-- sender_id) means a second message from the same sender mid-outage MERGES into
-- the existing row instead of creating a second queue entry.
CREATE TABLE IF NOT EXISTS monday_lead_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL DEFAULT 'instagram',
  sender_id TEXT NOT NULL,
  sender_username TEXT,
  display_name TEXT NOT NULL,
  phone TEXT,
  service TEXT,
  message_text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'instagram',
  payload TEXT,
  open_clarification INTEGER NOT NULL DEFAULT 0,
  open_clarification_stage TEXT NOT NULL DEFAULT 'service',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(platform, sender_id)
);

-- An Instagram lead who is interested but has not given a phone number. Monday only gets her
-- once she does (and the bot would not know her again if the no-phone group were deleted, as it
-- was on 2026-12-06), so until then she lives here only. A row is removed whenever the sender is
-- written to known_senders. messages is a JSON array of what she wrote, oldest first.
CREATE TABLE IF NOT EXISTS held_leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL DEFAULT 'instagram',
  sender_id TEXT NOT NULL,
  sender_username TEXT,
  display_name TEXT NOT NULL,
  service TEXT,
  messages TEXT NOT NULL,
  first_contact_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(platform, sender_id)
);

-- Bot-owned mirror of the rendered "הודעה אחרונה באינסטגרם" column text, keyed
-- by Monday item id. Lets updateLastIgMessage skip the read-before-write gql
-- call on a cache hit (only this function ever writes that column).
CREATE TABLE IF NOT EXISTS ig_message_mirror (
  monday_item_id TEXT PRIMARY KEY,
  messages TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_processed_webhooks_lookup ON processed_webhooks(source, external_id);
CREATE INDEX IF NOT EXISTS idx_ig_comment_queue_order ON ig_comment_queue(created_at, id);
CREATE INDEX IF NOT EXISTS idx_pending_clar_lookup ON pending_clarifications(platform, sender_id);
CREATE INDEX IF NOT EXISTS idx_known_senders_lookup ON known_senders(platform, sender_id);
CREATE INDEX IF NOT EXISTS idx_followup_log_lookup ON followup_log(monday_item_id, last_call_date);
CREATE INDEX IF NOT EXISTS idx_holiday_campaigns_form_token ON holiday_campaigns(form_token);
CREATE INDEX IF NOT EXISTS idx_holiday_campaigns_send_date ON holiday_campaigns(send_date);
CREATE INDEX IF NOT EXISTS idx_monday_lead_queue_due ON monday_lead_queue(next_attempt_at, created_at);
`;

export function getDb(): Database.Database {
  if (db) return db;

  mkdirSync(dirname(env.DB_FILE_PATH), { recursive: true });
  db = new Database(env.DB_FILE_PATH);
  db.exec(SCHEMA);
  const pendingCols = db.prepare("PRAGMA table_info(pending_recordings)").all() as Array<{ name: string }>;
  if (!pendingCols.some((c) => c.name === "summary")) {
    db.exec("ALTER TABLE pending_recordings ADD COLUMN summary TEXT");
  }
  const commentQueueCols = db.prepare("PRAGMA table_info(ig_comment_queue)").all() as Array<{ name: string }>;
  if (!commentQueueCols.some((c) => c.name === "kind")) {
    db.exec("ALTER TABLE ig_comment_queue ADD COLUMN kind TEXT NOT NULL DEFAULT 'uman'");
  }
  if (!commentQueueCols.some((c) => c.name === "next_attempt_at")) {
    // ADD COLUMN cannot take a non-constant default such as datetime('now') — and SQLite only
    // objects once the table has rows, so that form passes on an empty dev database and then
    // fails at boot in production. Existing rows get a constant in the past instead = due
    // immediately. New rows are stamped by enqueueComment itself; only fresh databases use
    // the datetime('now') default in the CREATE TABLE above.
    db.exec(
      "ALTER TABLE ig_comment_queue ADD COLUMN next_attempt_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00'",
    );
  }
  // Must run AFTER the migration above and never inside SCHEMA: SCHEMA executes before the
  // ALTER, and on an existing database the column is not there yet — an index on it in
  // SCHEMA would throw "no such column" at boot.
  db.exec("CREATE INDEX IF NOT EXISTS idx_ig_comment_queue_due ON ig_comment_queue(next_attempt_at, created_at)");
  const pendingClarCols = db.prepare("PRAGMA table_info(pending_clarifications)").all() as Array<{ name: string }>;
  if (!pendingClarCols.some((c) => c.name === "stage")) {
    db.exec("ALTER TABLE pending_clarifications ADD COLUMN stage TEXT NOT NULL DEFAULT 'service'");
  }
  if (!pendingClarCols.some((c) => c.name === "trip")) {
    db.exec("ALTER TABLE pending_clarifications ADD COLUMN trip TEXT");
  }
  const leadQueueCols = db.prepare("PRAGMA table_info(monday_lead_queue)").all() as Array<{ name: string }>;
  if (!leadQueueCols.some((c) => c.name === "open_clarification_stage")) {
    db.exec("ALTER TABLE monday_lead_queue ADD COLUMN open_clarification_stage TEXT NOT NULL DEFAULT 'service'");
  }
  applyLeadIntakeSchema(db);
  logger.info({ path: env.DB_FILE_PATH }, "SQLite DB opened and schema applied");
  return db;
}

/**
 * The CRM intake's retry list (leads-intake/lead-intake.retry-list.ts): leads and calls the CRM couldn't take wait here
 * until the worker replays them. Safe on every start. The Instagram memory above keeps its Monday row ids: the CRM's own
 * copy of each lead is written beside Monday's, not instead of it.
 */
export function applyLeadIntakeSchema(target: Database.Database): void {
  target.exec(`
CREATE TABLE IF NOT EXISTS lead_intake_retry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('receive','call','summary','no-summary')),
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  gave_up_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_lead_intake_retry_due ON lead_intake_retry(gave_up_at, next_attempt_at, id);
`);
}

export function getSetting(key: string): string | null {
  const row = getDb()
    .prepare<[string], { value: string }>("SELECT value FROM settings WHERE key = ?")
    .get(key);
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    )
    .run(key, value);
}

export interface PendingRecording {
  id: number;
  call_id: string;
  item_id: string;
  call_time: string;
  summary: string | null;
  attempt_count: number;
  created_at: string;
}

const PENDING_COLS = "id, call_id, item_id, call_time, summary, attempt_count, created_at";

export function enqueuePendingRecording(callId: string, itemId: string, callTime: string): void {
  getDb()
    .prepare(
      "INSERT OR IGNORE INTO pending_recordings (call_id, item_id, call_time) VALUES (?, ?, ?)",
    )
    .run(callId, itemId, callTime);
}

// Fast checker: rows from the last 3h (the normal case — recording ready in seconds).
export function getRecentPendingRecordings(limit: number): PendingRecording[] {
  return getDb()
    .prepare(
      `SELECT ${PENDING_COLS} FROM pending_recordings
       WHERE created_at >= datetime('now','-3 hours')
       ORDER BY created_at ASC LIMIT ?`,
    )
    .all(limit) as PendingRecording[];
}

// Catch-up sweep: rows 3h–7d old (phone was offline; recording uploaded late).
export function getCatchupPendingRecordings(limit: number): PendingRecording[] {
  return getDb()
    .prepare(
      `SELECT ${PENDING_COLS} FROM pending_recordings
       WHERE created_at < datetime('now','-3 hours')
         AND created_at >= datetime('now','-7 days')
       ORDER BY created_at ASC LIMIT ?`,
    )
    .all(limit) as PendingRecording[];
}

export function getPendingRecordingByCallId(callId: string): PendingRecording | null {
  const row = getDb()
    .prepare(`SELECT ${PENDING_COLS} FROM pending_recordings WHERE call_id = ?`)
    .get(callId) as PendingRecording | undefined;
  return row ?? null;
}

export function deletePendingRecording(id: number): void {
  getDb().prepare("DELETE FROM pending_recordings WHERE id = ?").run(id);
}

export function bumpPendingRecording(id: number, error: string): void {
  getDb()
    .prepare(
      `UPDATE pending_recordings
       SET attempt_count = attempt_count + 1, last_error = ?, updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(error, id);
}

export function saveRecordingSummary(id: number, summary: string): void {
  getDb()
    .prepare(
      `UPDATE pending_recordings
       SET summary = ?, updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(summary, id);
}

// Final give-up: rows older than 7 days. Returns the call_ids it removed so the
// caller can log each permanently-missed recording.
export function expireOldPendingRecordings(): string[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT call_id FROM pending_recordings WHERE created_at < datetime('now','-7 days')")
    .all() as Array<{ call_id: string }>;
  if (rows.length > 0) {
    db.prepare("DELETE FROM pending_recordings WHERE created_at < datetime('now','-7 days')").run();
  }
  return rows.map((r) => r.call_id);
}

// ---------------------------------------------------------------------------
// WhatsApp Uman follow-up state — per-lead inactivity clock + per-stage send
// flags. Timestamps are SQLite UTC strings ("YYYY-MM-DD HH:MM:SS"); the cron
// parses them as UTC. The inactivity anchor is max(group_first_seen, last_wa_inbound).
// ---------------------------------------------------------------------------

export interface WaFollowupState {
  monday_item_id: string;
  phone: string | null;
  group_first_seen_at: string | null;
  replied_at: string | null;
  sent_3d_at: string | null;
  sent_10d_at: string | null;
  sent_flight_at: string | null;
}

const WA_FOLLOWUP_COLS =
  "monday_item_id, phone, group_first_seen_at, replied_at, sent_3d_at, sent_10d_at, sent_flight_at";

export function getWaFollowupState(itemId: string): WaFollowupState | null {
  const row = getDb()
    .prepare(`SELECT ${WA_FOLLOWUP_COLS} FROM wa_followup_state WHERE monday_item_id = ?`)
    .get(itemId) as WaFollowupState | undefined;
  return row ?? null;
}

// Cron observation: ensure a row exists and stamp group_first_seen_at the FIRST
// time we see this lead in the follow-up group. The inactivity clock counts from
// here for leads who never reply. Idempotent — never overwrites the stamp.
export function markSeenInFollowupGroup(itemId: string, phone: string | null): void {
  getDb()
    .prepare(
      `INSERT INTO wa_followup_state (monday_item_id, phone, group_first_seen_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(monday_item_id) DO UPDATE SET
         phone = excluded.phone,
         group_first_seen_at = COALESCE(wa_followup_state.group_first_seen_at, datetime('now')),
         updated_at = datetime('now')`,
    )
    .run(itemId, phone);
}

// Drag-in / re-entry: a lead (re)added to the follow-up group starts a FRESH
// follow-up cycle — the clock restarts now and all halt/sent flags clear, so the
// 3d → 10d → flight sequence runs again until she replies. Called for leads seen in
// the group this run that were absent on the previous run (and first-time entries).
export function resetFollowupState(
  itemId: string,
  phone: string | null,
  firstSeenAt: string,
): void {
  getDb()
    .prepare(
      `INSERT INTO wa_followup_state
         (monday_item_id, phone, group_first_seen_at, replied_at, sent_3d_at, sent_10d_at, sent_flight_at)
       VALUES (?, ?, ?, NULL, NULL, NULL, NULL)
       ON CONFLICT(monday_item_id) DO UPDATE SET
         phone = excluded.phone,
         group_first_seen_at = excluded.group_first_seen_at,
         replied_at = NULL,
         sent_3d_at = NULL,
         sent_10d_at = NULL,
         sent_flight_at = NULL,
         updated_at = datetime('now')`,
    )
    .run(itemId, phone, firstSeenAt);
}

// A lead's inbound reply: they are engaged now, so the follow-up funnel HALTS —
// no further 3d/10d/flight messages fire (the cron skips any lead with replied_at
// set). Records the first-reply time; never touches the send flags.
export function markLeadReplied(itemId: string, phone: string | null): void {
  getDb()
    .prepare(
      `INSERT INTO wa_followup_state (monday_item_id, phone, replied_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(monday_item_id) DO UPDATE SET
         phone = COALESCE(excluded.phone, wa_followup_state.phone),
         replied_at = COALESCE(wa_followup_state.replied_at, datetime('now')),
         updated_at = datetime('now')`,
    )
    .run(itemId, phone);
}

export function markFollowupStageSent(itemId: string, stage: "3d" | "10d" | "flight"): void {
  const col =
    stage === "3d" ? "sent_3d_at" : stage === "10d" ? "sent_10d_at" : "sent_flight_at";
  // Upsert (not a bare UPDATE): a successful send must ALWAYS be recorded, even in
  // the unlikely case the state row is missing — otherwise the next run re-sends.
  getDb()
    .prepare(
      `INSERT INTO wa_followup_state (monday_item_id, ${col}) VALUES (?, datetime('now'))
       ON CONFLICT(monday_item_id) DO UPDATE SET ${col} = datetime('now'), updated_at = datetime('now')`,
    )
    .run(itemId);
}

// ---------------------------------------------------------------------------
// IG comment → Private-Reply overflow queue. The hourly send rate is read off
// the `ig_comment` processed_webhooks marks (one is written per actual send), so
// there is no separate counter to keep in sync.
// ---------------------------------------------------------------------------

export interface QueuedComment {
  id: number;
  comment_id: string;
  commenter_id: string;
  commenter_username: string | null;
  recipient_id: string | null;
  comment_text: string;
  kind: "uman" | "knife" | "trip";
  attempt_count: number;
  created_at: string;
}

const IG_COMMENT_QUEUE_COLS =
  "id, comment_id, commenter_id, commenter_username, recipient_id, comment_text, kind, attempt_count, created_at";

export function enqueueComment(input: {
  commentId: string;
  commenterId: string;
  commenterUsername?: string;
  recipientId?: string;
  commentText: string;
  kind?: "uman" | "knife" | "trip";
  // SQLite UTC "YYYY-MM-DD HH:MM:SS". Lets a backfilled comment keep its real age, so the
  // 6-day expiry (which counts from created_at) still protects the 7-day Private-Reply window.
  createdAt?: string;
}): void {
  // next_attempt_at is stamped explicitly: on a migrated table the column default is the
  // 1970 constant, which would sort every new row ahead of the whole queue.
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO ig_comment_queue
         (comment_id, commenter_id, commenter_username, recipient_id, comment_text, kind, created_at, next_attempt_at)
       VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), datetime('now'))`,
    )
    .run(
      input.commentId,
      input.commenterId,
      input.commenterUsername ?? null,
      input.recipientId ?? null,
      input.commentText,
      input.kind ?? "uman",
      input.createdAt ?? null,
    );
}

export function isCommentQueued(commentId: string): boolean {
  const row = getDb()
    .prepare("SELECT id FROM ig_comment_queue WHERE comment_id = ?")
    .get(commentId);
  return row !== undefined;
}

// Only rows whose backoff has lapsed, soonest-due first: a row that keeps failing sinks
// behind everything else instead of being re-fetched every tick and starving the queue.
export function getQueuedComments(limit: number): QueuedComment[] {
  return getDb()
    .prepare(
      `SELECT ${IG_COMMENT_QUEUE_COLS} FROM ig_comment_queue
       WHERE next_attempt_at <= datetime('now')
       ORDER BY next_attempt_at ASC, created_at ASC, id ASC LIMIT ?`,
    )
    .all(limit) as QueuedComment[];
}

export function deleteQueuedComment(id: number): void {
  getDb().prepare("DELETE FROM ig_comment_queue WHERE id = ?").run(id);
}

export function bumpQueuedComment(id: number, error: string, delaySeconds: number): void {
  getDb()
    .prepare(
      `UPDATE ig_comment_queue
       SET attempt_count = attempt_count + 1,
           last_error = ?,
           next_attempt_at = datetime('now', '+' || ? || ' seconds')
       WHERE id = ?`,
    )
    .run(error, delaySeconds, id);
}

// Count of comment DMs actually sent in the last hour (one ig_comment mark per
// send) — the governor for the hourly cap.
export function countCommentDmsSentLastHour(): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS c FROM processed_webhooks
       WHERE source = 'ig_comment' AND processed_at >= datetime('now','-1 hour')`,
    )
    .get() as { c: number };
  return row.c;
}

// Suppresses the vague-lead "challah or uman?" ask-service question for someone
// who was just DMed the knife-sale pitch — a vague follow-up right after that DM
// is far more likely to be about the knife order than a fresh service inquiry.
export function wasKnifeDmSentRecently(commenterId: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT id FROM processed_webhooks
       WHERE source = 'ig_knife_recipient' AND external_id = ?
         AND processed_at >= datetime('now','-14 days')`,
    )
    .get(commenterId);
  return row !== undefined;
}

// One "אומן" comment reply per person per 7 days: everyone who comments gets it, but a
// second comment (same post or another) inside the window must not DM her again.
const UMAN_COMMENT_DM_SOURCE = "ig_uman_comment_dm";

export function wasUmanCommentDmSentRecently(commenterId: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT id FROM processed_webhooks
       WHERE source = ? AND external_id = ?
         AND processed_at >= datetime('now','-7 days')`,
    )
    .get(UMAN_COMMENT_DM_SOURCE, commenterId);
  return row !== undefined;
}

export function markUmanCommentDm(commenterId: string): void {
  getDb()
    .prepare(
      `INSERT INTO processed_webhooks (source, external_id) VALUES (?, ?)
       ON CONFLICT(source, external_id) DO UPDATE SET processed_at = datetime('now')`,
    )
    .run(UMAN_COMMENT_DM_SOURCE, commenterId);
}

// The paused-mode phone ask in a DM uses the SAME mark as the אומן comment DM, so a person gets
// that text once per 7 days whichever way she reached us (the DM sender id and the commenter id
// are the same IGSID). Claimed before the send like claimTripReply; a row older than 7 days is
// taken over in place. If the send fails, hand the slot back with releaseUmanPhoneAsk.
export function claimUmanPhoneAsk(senderId: string): boolean {
  const { changes } = getDb()
    .prepare(
      `INSERT INTO processed_webhooks (source, external_id) VALUES (?, ?)
       ON CONFLICT(source, external_id) DO UPDATE SET processed_at = datetime('now')
         WHERE processed_at < datetime('now','-7 days')`,
    )
    .run(UMAN_COMMENT_DM_SOURCE, senderId);
  return changes > 0;
}

export function releaseUmanPhoneAsk(senderId: string): void {
  getDb()
    .prepare("DELETE FROM processed_webhooks WHERE source = ? AND external_id = ?")
    .run(UMAN_COMMENT_DM_SOURCE, senderId);
}

// Whether she was EVER sent the Uman text, however long ago: a bare phone number from someone
// we have no record of is saved as an Uman lead only when she was.
export function wasUmanTextEverSent(senderId: string): boolean {
  const row = getDb()
    .prepare("SELECT id FROM processed_webhooks WHERE source = ? AND external_id = ?")
    .get(UMAN_COMMENT_DM_SOURCE, senderId);
  return row !== undefined;
}

// A DM that hands over a phone number. For 7 days after it, an Uman message must not ask her for
// the number she just gave. Only the DM side reads this; the comment flow never does.
const PHONE_GIVEN_SOURCE = "ig_phone_given";

export function markPhoneGivenByDm(senderId: string): void {
  getDb()
    .prepare(
      `INSERT INTO processed_webhooks (source, external_id) VALUES (?, ?)
       ON CONFLICT(source, external_id) DO UPDATE SET processed_at = datetime('now')`,
    )
    .run(PHONE_GIVEN_SOURCE, senderId);
}

export function wasPhoneGivenByDmRecently(senderId: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT id FROM processed_webhooks
       WHERE source = ? AND external_id = ?
         AND processed_at >= datetime('now','-7 days')`,
    )
    .get(PHONE_GIVEN_SOURCE, senderId);
  return row !== undefined;
}

// One trip reply per person per trip per 24h — a double-tapped trigger word
// ("כסלו" twice in a minute) must not send the flyer twice. The slot is held from
// the moment it is claimed, so this is true while a reply is being sent too.
export function wasTripReplySentRecently(senderId: string, trip: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT id FROM processed_webhooks
       WHERE source = ? AND external_id = ?
         AND processed_at >= datetime('now','-24 hours')`,
    )
    .get(`ig_trip_reply:${trip}`, senderId);
  return row !== undefined;
}

// Claims the slot BEFORE the send, in a single statement. better-sqlite3 is
// synchronous, so claiming before the caller's first await is an atomic
// check-and-mark for concurrent webhooks in this process — checking first and
// marking after the send would let a second message that arrives mid-send send
// again. True means the caller owns the send; a row older than 24h is taken over
// in place. If the send fails, hand the slot back with releaseTripReply.
export function claimTripReply(senderId: string, trip: string): boolean {
  const { changes } = getDb()
    .prepare(
      `INSERT INTO processed_webhooks (source, external_id) VALUES (?, ?)
       ON CONFLICT(source, external_id) DO UPDATE SET processed_at = datetime('now')
         WHERE processed_at < datetime('now','-24 hours')`,
    )
    .run(`ig_trip_reply:${trip}`, senderId);
  return changes > 0;
}

export function releaseTripReply(senderId: string, trip: string): void {
  getDb()
    .prepare("DELETE FROM processed_webhooks WHERE source = ? AND external_id = ?")
    .run(`ig_trip_reply:${trip}`, senderId);
}

// A trip-word comment's private reply is text only — Meta allows no image there — so the
// flyer is "owed" until she answers and the 24h messaging window opens. One mark per
// (sender, trip); it lives 7 days, the same as the private-reply window itself.
const OWED_FLYER_PREFIX = "ig_comment_flyer:";

// Compile-time exhaustive: adding a trip to the Trip union breaks this until it is listed.
const KNOWN_TRIPS: Record<Trip, true> = { kislev: true, hanukkah: true };
const isTrip = (value: string): value is Trip => Object.hasOwn(KNOWN_TRIPS, value);

export function markOwedCommentFlyer(senderId: string, trip: Trip): void {
  getDb()
    .prepare(
      `INSERT INTO processed_webhooks (source, external_id) VALUES (?, ?)
       ON CONFLICT(source, external_id) DO UPDATE SET processed_at = datetime('now')`,
    )
    .run(`${OWED_FLYER_PREFIX}${trip}`, senderId);
}

// Peek, never consume: the caller decides what her message is before anything is spent.
export function getOwedCommentTrips(senderId: string): Trip[] {
  const rows = getDb()
    .prepare(
      `SELECT source FROM processed_webhooks
       WHERE source LIKE 'ig_comment_flyer:%' AND external_id = ?
         AND processed_at >= datetime('now','-7 days')
       ORDER BY id ASC`,
    )
    .all(senderId) as Array<{ source: string }>;
  return rows.map((row) => row.source.slice(OWED_FLYER_PREFIX.length)).filter(isTrip);
}

// True only for the caller that actually removed the mark: with two phone messages in
// flight, exactly one wins, so the flyer and the thank-you go out once.
export function consumeOwedCommentFlyer(senderId: string, trip: Trip): boolean {
  const { changes } = getDb()
    .prepare(
      `DELETE FROM processed_webhooks
       WHERE source = ? AND external_id = ?
         AND processed_at >= datetime('now','-7 days')`,
    )
    .run(`${OWED_FLYER_PREFIX}${trip}`, senderId);
  return changes > 0;
}

// Drop queued comments older than the ~7-day Private-Reply window (the DM would
// fail anyway). Returns the comment_ids removed so the caller can log them.
export function expireOldQueuedComments(): string[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT comment_id FROM ig_comment_queue WHERE created_at < datetime('now','-6 days')")
    .all() as Array<{ comment_id: string }>;
  if (rows.length > 0) {
    db.prepare("DELETE FROM ig_comment_queue WHERE created_at < datetime('now','-6 days')").run();
  }
  return rows.map((r) => r.comment_id);
}

// ---------------------------------------------------------------------------
// Monday lead retry queue — never lose a lead to a 429. See monday.queue.service.ts.
// ---------------------------------------------------------------------------

export interface QueuedLead {
  id: number;
  platform: string;
  sender_id: string;
  sender_username: string | null;
  display_name: string;
  phone: string | null;
  service: "uman" | "challah" | null;
  message_text: string;
  source: string;
  payload: string | null;
  open_clarification: number;
  open_clarification_stage: "service" | "trip";
  attempt_count: number;
  last_error: string | null;
  next_attempt_at: string;
  created_at: string;
}

const MONDAY_LEAD_QUEUE_COLS =
  "id, platform, sender_id, sender_username, display_name, phone, service, message_text, source, payload, open_clarification, open_clarification_stage, attempt_count, last_error, next_attempt_at, created_at";

export interface EnqueueMondayLeadInput {
  platform: string;
  senderId: string;
  senderUsername?: string | null;
  displayName: string;
  phone?: string | null;
  service?: "uman" | "challah" | null;
  messageText: string;
  source?: string;
  payload?: string | null;
  openClarification?: boolean;
  openClarificationStage?: "service" | "trip";
  // An Instagram lead's messages (oldest first, appended to any already queued) and the day she
  // first wrote, kept in `payload` so the drain can create her row exactly as it would have been.
  igMessages?: string[];
  inquiryDate?: string;
}

function igPayloadFor(input: EnqueueMondayLeadInput): string | null {
  if (!input.igMessages && !input.inquiryDate) return input.payload ?? null;
  const queued = getDb()
    .prepare("SELECT payload, message_text FROM monday_lead_queue WHERE platform = ? AND sender_id = ?")
    .get(input.platform, input.senderId) as { payload: string | null; message_text: string } | undefined;
  const before = parseIgLeadPayload(queued?.payload ?? null);
  const earlier = before?.messages ?? (queued ? [queued.message_text] : []);
  return stringifyIgLeadPayload({
    messages: appendLeadMessages(earlier, input.igMessages ?? []),
    inquiryDate: before?.inquiryDate ?? input.inquiryDate ?? null,
  });
}

// Upsert on (platform, sender_id): a second message from an already-queued
// sender merges its phone/service into the row via COALESCE and refreshes
// message_text — it must NOT touch next_attempt_at/attempt_count, since a
// merged message is no reason to poll a still-exhausted rate limit sooner.
// open_clarification(_stage) is intentionally NOT touched on merge — it is
// decided once, by the first message that triggered the enqueue.
export function enqueueMondayLead(input: EnqueueMondayLeadInput): void {
  getDb()
    .prepare(
      `INSERT INTO monday_lead_queue
         (platform, sender_id, sender_username, display_name, phone, service, message_text, source, payload, open_clarification, open_clarification_stage)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(platform, sender_id) DO UPDATE SET
         sender_username = COALESCE(excluded.sender_username, monday_lead_queue.sender_username),
         phone = COALESCE(excluded.phone, monday_lead_queue.phone),
         service = COALESCE(excluded.service, monday_lead_queue.service),
         message_text = excluded.message_text,
         payload = COALESCE(excluded.payload, monday_lead_queue.payload),
         updated_at = datetime('now')`,
    )
    .run(
      input.platform,
      input.senderId,
      input.senderUsername ?? null,
      input.displayName,
      input.phone ?? null,
      input.service ?? null,
      input.messageText,
      input.source ?? "instagram",
      igPayloadFor(input),
      input.openClarification ? 1 : 0,
      input.openClarificationStage ?? "service",
    );
}

export function findQueuedLeadBySender(platform: string, senderId: string): QueuedLead | null {
  const row = getDb()
    .prepare(
      `SELECT ${MONDAY_LEAD_QUEUE_COLS} FROM monday_lead_queue WHERE platform = ? AND sender_id = ?`,
    )
    .get(platform, senderId) as QueuedLead | undefined;
  return row ?? null;
}

export function getDueQueuedLeads(limit: number): QueuedLead[] {
  return getDb()
    .prepare(
      `SELECT ${MONDAY_LEAD_QUEUE_COLS} FROM monday_lead_queue
       WHERE next_attempt_at <= datetime('now')
       ORDER BY created_at ASC LIMIT ?`,
    )
    .all(limit) as QueuedLead[];
}

export function deleteQueuedLead(id: number): void {
  getDb().prepare("DELETE FROM monday_lead_queue WHERE id = ?").run(id);
}

export function bumpQueuedLead(id: number, error: string, delaySeconds: number): void {
  getDb()
    .prepare(
      `UPDATE monday_lead_queue
       SET attempt_count = attempt_count + 1,
           last_error = ?,
           next_attempt_at = datetime('now', '+' || ? || ' seconds'),
           updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(error, delaySeconds, id);
}

// Final give-up: rows older than 7 days. Returns the full rows removed so the
// caller can log each permanently-abandoned lead (sender/phone/service) at error level.
export function expireOldQueuedLeads(): QueuedLead[] {
  return getDb()
    .prepare(
      `DELETE FROM monday_lead_queue WHERE created_at < datetime('now','-7 days')
       RETURNING ${MONDAY_LEAD_QUEUE_COLS}`,
    )
    .all() as QueuedLead[];
}

// ---------------------------------------------------------------------------
// IG message mirror — bot-owned copy of the rendered last-IG-message column
// text, so updateLastIgMessage can skip the read-before-write gql on a hit.
// ---------------------------------------------------------------------------

// Monday is the client's UI — cells are human-editable, so a mirror older than
// 6h is treated as a miss (forces a fresh read) rather than trusted forever;
// this bounds how long a manual edit on the board can be silently clobbered.
export function getIgMessageMirror(itemId: string): string | null {
  const row = getDb()
    .prepare(
      `SELECT messages FROM ig_message_mirror
       WHERE monday_item_id = ? AND updated_at > datetime('now','-6 hours')`,
    )
    .get(itemId) as { messages: string } | undefined;
  return row?.messages ?? null;
}

export function setIgMessageMirror(itemId: string, messages: string): void {
  getDb()
    .prepare(
      `INSERT INTO ig_message_mirror (monday_item_id, messages, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(monday_item_id) DO UPDATE SET messages = excluded.messages, updated_at = datetime('now')`,
    )
    .run(itemId, messages);
}

export function deleteIgMessageMirror(itemId: string): void {
  getDb().prepare("DELETE FROM ig_message_mirror WHERE monday_item_id = ?").run(itemId);
}
