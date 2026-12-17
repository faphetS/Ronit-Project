import type { Db, Queryable } from "../../config/pg.js";
import { AppError, NotFoundError } from "../../lib/errors.js";
import { EMPTY_AUDIENCE, resolveAudience, singleGroupId, type Audience, type AudienceLeadStatus, type LeftOut } from "../greetings/audience.js";
import { MESSAGE_TOKENS } from "../greetings/greetings.tokens.js";
import { MediaError, removeMediaIfUnused, storeMedia, type FileProblem, type MediaKind, type MediaRow, type MediaType } from "../greetings/message-media.js";
import { isQuietTime, quietEndsAt } from "../greetings/quiet-times.js";
import { adFooter } from "../greetings/custom-text.js";
import { readyFrame, type ReadyFrame } from "../greetings/ready-templates.js";
import { discardTemplate } from "../greetings/whatsapp-templates.js";
import type { TemplateStatus, ZernioClient } from "../greetings/zernio.client.js";
import { noAccess } from "./dashboard.access.js";
import { localPhone } from "./dashboard.format.js";
import type { TemplateReviewDto } from "./greetings.service.js";

/**
 * Custom messages on the dashboard: the office's own WhatsApp text, with an optional picture, video
 * or PDF, to people it picks. A custom message is a campaigns row with kind 'custom'. This file reads
 * and changes them; messages.steps.ts moves them on to approval on a ready template, tests, approves,
 * stops and sends again.
 * Specs: docs/superpowers/specs/2026-12-10-custom-messages-design.md, docs/superpowers/specs/2026-12-17-ready-templates-design.md
 */

export type MessageStatus = "draft" | "in-review" | "awaiting-approval" | "scheduled" | "sending" | "completed" | "stopped";
export type MessageStage = "write" | "review" | "approve" | "track";

const STAGE: Record<MessageStatus, MessageStage> = {
  draft: "write",
  "in-review": "review",
  "awaiting-approval": "approve",
  scheduled: "track",
  sending: "track",
  completed: "track",
  stopped: "track",
};

/** A message can change until sending starts. */
export const OPEN_STATUSES: readonly MessageStatus[] = ["draft", "in-review", "awaiting-approval", "scheduled"];
/** And can be deleted until it's approved. */
const DELETABLE: readonly MessageStatus[] = ["draft", "in-review", "awaiting-approval"];

/** A person picked by hand, as the editor lists them. */
export interface NamedDto {
  id: string;
  name: string;
  phone: string;
}

export interface AudienceDto extends Audience {
  /** The chosen trips and groups, with their names. */
  groups: { id: string; name: string }[];
}

export interface MessageStatsDto {
  /** Queued, or going out right now. */
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
}

export interface MessageMediaDto {
  id: string;
  kind: MediaKind;
  type: MediaType;
  fileName: string;
  sizeBytes: number;
}

export interface AudienceCountDto {
  recipients: number;
  leftOut: LeftOut;
}

export interface MessageSummaryDto {
  id: string;
  title: string;
  status: MessageStatus;
  stage: MessageStage;
  audience: AudienceDto;
  /** Null: as soon as it's approved. */
  sendAt: string | null;
  savedAt: string;
  template: TemplateReviewDto | null;
  /** Once sending starts (or it was stopped). */
  stats: MessageStatsDto | null;
}

export interface MessageDto extends MessageSummaryDto {
  message: string;
  isAd: boolean;
  /** The ready template's wording around the text, for the editor's preview: the lines before and after it, and the footer. */
  frame: ReadyFrame;
  /** @deprecated The dashboard before the ready templates reads this; remove it in the next release. */
  ad: { firstLine: string; footer: string };
  media: MessageMediaDto | null;
  /** The people picked by hand, for roles that see them; null where the role doesn't. */
  picked: { customers: NamedDto[] | null; leads: NamedDto[] | null };
  /** {שם הקבוצה} can be used: it goes to one trip or group and nothing else. */
  groupNameAllowed: boolean;
  /** The send time (or now) falls in a quiet time: when sending really starts. */
  quietUntil: string | null;
  /** Who it would go to now; null once sending starts (the list was fixed then). */
  count: AudienceCountDto | null;
  rate: { messages: number; everyMinutes: number };
  dailyLimit: number;
  /** About how many days sending takes: recipients over the daily limit, rounded up. */
  estimatedDays: number | null;
  savedByUserId: string;
  approvedAt: string | null;
  approvedByUserId: string | null;
  lastTest: { at: string; toUserId: string } | null;
  /** The person asking had a test of this text, file and advertisement switch: they may approve it. */
  testedByYou: boolean;
  stoppedAt: string | null;
  stoppedByUserId: string | null;
  /** Files can be attached on this server (MEDIA_PUBLIC_URL is set). */
  filesReady: boolean;
}

export interface MessagesDeps {
  db: Db;
  /** Null while WhatsApp isn't connected (no Zernio key): messages can be written, not sent for review. */
  zernio: ZernioClient | null;
  /** The templates' language as Meta knows it. */
  language: string;
  /** Whether a staff number may get WhatsApp messages (RONIT_WA_ALLOWED_NUMBERS). */
  isAllowed: (msisdn: string) => boolean;
  now: () => Date;
  /** Different numbers a day the sending number may start chats with (GREETINGS_DAILY_LIMIT). */
  dailyLimit: number;
  /** Where files are stored (MESSAGE_MEDIA_DIR). */
  mediaDir: string;
  /** Where WhatsApp fetches files from (MEDIA_PUBLIC_URL); without it, files can't be attached. */
  mediaPublicUrl: string | undefined;
  /** The sender the ready templates' wording and the advertisement footer name (MESSAGES_SENDER_NAME). */
  senderName: string;
}

/** The signed-in person, and whom their role may see. */
export interface MessagesViewer {
  userId: string;
  showsCustomers: boolean;
  showsLeads: boolean;
}

interface AudienceColumns {
  audience_all_customers: boolean;
  audience_group_ids: string[];
  audience_lead_statuses: AudienceLeadStatus[];
  audience_customer_ids: string[];
  audience_lead_ids: string[];
}

const AUDIENCE_COLUMNS = `c.audience_all_customers, c.audience_group_ids::text[] AS audience_group_ids, c.audience_lead_statuses,
    c.audience_customer_ids::text[] AS audience_customer_ids, c.audience_lead_ids::text[] AS audience_lead_ids`;

export interface MessageRow extends AudienceColumns {
  id: string;
  title: string;
  message: string;
  is_ad: boolean;
  status: MessageStatus;
  send_at: Date | null;
  rate_messages: number;
  rate_every_minutes: number;
  media_id: string | null;
  media_token: string | null;
  media_kind: MediaKind | null;
  media_type: MediaType | null;
  media_file_name: string | null;
  media_size_bytes: number | null;
  template_name: string | null;
  template_status: TemplateStatus | null;
  template_reason: string | null;
  approved_at: Date | null;
  approved_by: string | null;
  saved_by: string | null;
  updated_at: Date;
  /** When the text, the advertisement switch or the file last changed: only a test sent since counts. */
  content_at: Date;
  last_test_at: Date | null;
  last_test_by: string | null;
  stopped_at: Date | null;
  stopped_by: string | null;
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
}

const MESSAGE_SELECT = `
  SELECT c.id, c.title, c.message, c.is_ad, c.status, c.send_at, ${AUDIENCE_COLUMNS},
    c.rate_messages, c.rate_every_minutes, c.media_id,
    x.token AS media_token, x.kind AS media_kind, x.mime_type AS media_type, x.file_name AS media_file_name, x.size_bytes AS media_size_bytes,
    c.template_name, t.status AS template_status, t.reason AS template_reason,
    c.approved_at, c.approved_by, c.saved_by, c.updated_at, c.content_at, c.last_test_at, c.last_test_by, c.stopped_at, c.stopped_by,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status IN ('queued', 'sending')) AS waiting,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status IN ('sent', 'delivered', 'read')) AS sent,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status IN ('delivered', 'read')) AS delivered,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status = 'read') AS read,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status = 'failed') AS failed,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status = 'skipped') AS skipped
  FROM campaigns c
  LEFT JOIN whatsapp_templates t ON t.name = c.template_name
  LEFT JOIN message_media x ON x.id = c.media_id
  WHERE c.kind = 'custom'`;

export function audienceOf(row: AudienceColumns): Audience {
  return {
    allCustomers: row.audience_all_customers,
    groupIds: row.audience_group_ids,
    leadStatuses: row.audience_lead_statuses,
    customerIds: row.audience_customer_ids,
    leadIds: row.audience_lead_ids,
  };
}

/** Ids once each, in lower case and a steady order, so an unchanged audience compares equal. */
function normalizeAudience(audience: Audience): Audience {
  const ids = (list: string[]) => [...new Set(list.map((id) => id.toLowerCase()))].sort();
  return {
    allCustomers: audience.allCustomers,
    groupIds: ids(audience.groupIds),
    leadStatuses: [...new Set(audience.leadStatuses)].sort(),
    customerIds: ids(audience.customerIds),
    leadIds: ids(audience.leadIds),
  };
}

function sameAudience(a: Audience, b: Audience): boolean {
  return JSON.stringify(normalizeAudience(a)) === JSON.stringify(normalizeAudience(b));
}

export async function messageRow(db: Queryable, id: string): Promise<MessageRow> {
  const { rows } = await db.query<MessageRow>(`${MESSAGE_SELECT} AND c.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundError("Message");
  return rows[0];
}

async function groupNames(db: Queryable, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; name: string }>("SELECT id, name FROM groups WHERE id = ANY($1::uuid[])", [ids]);
  return new Map(rows.map((row) => [row.id, row.name]));
}

function toSummary(row: MessageRow, names: Map<string, string>): MessageSummaryDto {
  const audience = audienceOf(row);
  const started = row.status === "sending" || row.status === "completed" || row.status === "stopped";
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    stage: STAGE[row.status],
    audience: { ...audience, groups: audience.groupIds.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])) },
    sendAt: row.send_at?.toISOString() ?? null,
    savedAt: row.updated_at.toISOString(),
    template: row.template_name && row.template_status ? { status: row.template_status, reason: row.template_reason } : null,
    stats: started ? { waiting: row.waiting, sent: row.sent, delivered: row.delivered, read: row.read, failed: row.failed, skipped: row.skipped } : null,
  };
}

/** Every custom message, newest first. */
export async function listMessages(db: Queryable): Promise<MessageSummaryDto[]> {
  const { rows } = await db.query<MessageRow>(`${MESSAGE_SELECT} ORDER BY c.created_at DESC, c.id LIMIT 200`);
  const names = await groupNames(db, [...new Set(rows.flatMap((row) => row.audience_group_ids))]);
  return rows.map((row) => toSummary(row, names));
}

/** Who a message would go to now, and who's left out. {שם פרטי} in the text leaves out people without a first name. */
export async function countAudience(db: Queryable, audience: Audience, message: string): Promise<AudienceCountDto> {
  const { recipients, leftOut } = await resolveAudience(db, audience, { needsFirstName: message.includes(MESSAGE_TOKENS.firstName) });
  return { recipients: recipients.length, leftOut };
}

/** The editor's live count, for an audience and text that may not be saved yet. */
export async function audienceCount(db: Queryable, audience: Audience, message: string): Promise<AudienceCountDto> {
  return countAudience(db, normalizeAudience(audience), message);
}

async function pickedCustomers(db: Queryable, ids: string[]): Promise<NamedDto[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query<{ id: string; first_name: string; last_name: string; phone: string | null }>(
    "SELECT id, first_name, last_name, phone FROM customers WHERE id = ANY($1::uuid[]) ORDER BY first_name, last_name, id",
    [ids],
  );
  return rows.map((row) => ({ id: row.id, name: `${row.first_name} ${row.last_name}`.trim(), phone: localPhone(row.phone) }));
}

async function pickedLeads(db: Queryable, ids: string[]): Promise<NamedDto[]> {
  if (ids.length === 0) return [];
  // localPhone shows a lead without a phone as "".
  const { rows } = await db.query<{ id: string; name: string; phone: string | null }>("SELECT id, name, phone FROM leads WHERE id = ANY($1::uuid[]) ORDER BY name, id", [
    ids,
  ]);
  return rows.map((row) => ({ id: row.id, name: row.name, phone: localPhone(row.phone) }));
}

/** Someone may approve only once a test of this very text, file and advertisement switch went to them. */
export function testedBy(row: MessageRow, userId: string): boolean {
  return row.last_test_by === userId && row.last_test_at !== null && row.last_test_at >= row.content_at;
}

export async function getMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const row = await messageRow(deps.db, id);
  const audience = audienceOf(row);
  const names = await groupNames(deps.db, audience.groupIds);
  const open = OPEN_STATUSES.includes(row.status);
  const count = open ? await countAudience(deps.db, audience, row.message) : null;
  const start = row.send_at ?? deps.now();
  return {
    ...toSummary(row, names),
    message: row.message,
    isAd: row.is_ad,
    frame: readyFrame(row.is_ad, deps.senderName),
    ad: { firstLine: "פרסומת", footer: adFooter(deps.senderName) },
    media: row.media_id
      ? { id: row.media_id, kind: row.media_kind!, type: row.media_type!, fileName: row.media_file_name!, sizeBytes: row.media_size_bytes! }
      : null,
    picked: {
      customers: viewer.showsCustomers ? await pickedCustomers(deps.db, audience.customerIds) : null,
      leads: viewer.showsLeads ? await pickedLeads(deps.db, audience.leadIds) : null,
    },
    groupNameAllowed: singleGroupId(audience) !== null,
    quietUntil: open && isQuietTime(start) ? quietEndsAt(start).toISOString() : null,
    count,
    rate: { messages: row.rate_messages, everyMinutes: row.rate_every_minutes },
    dailyLimit: deps.dailyLimit,
    estimatedDays: count ? Math.ceil(count.recipients / deps.dailyLimit) : null,
    savedByUserId: row.saved_by ?? "",
    approvedAt: row.approved_at?.toISOString() ?? null,
    approvedByUserId: row.approved_by,
    lastTest: row.last_test_at && row.last_test_by ? { at: row.last_test_at.toISOString(), toUserId: row.last_test_by } : null,
    testedByYou: testedBy(row, viewer.userId),
    stoppedAt: row.stopped_at?.toISOString() ?? null,
    stoppedByUserId: row.stopped_by,
    filesReady: Boolean(deps.mediaPublicUrl),
  };
}

// ---- Changing a message ----

export type MessageAuditAction =
  | "message-edit"
  | "message-approve"
  | "message-test"
  | "message-stop"
  | "message-resend"
  | "message-delete"
  | "message-opt-out";

/** The security log. Each message entry carries the title, so a deleted message is still named. */
export async function recordMessageAudit(
  db: Queryable,
  at: Date,
  action: MessageAuditAction,
  byUserId: string,
  campaignId: string | null,
  details: Record<string, unknown>,
): Promise<void> {
  await db.query("INSERT INTO audit_log (at, by_user_id, action, campaign_id, details) VALUES ($1, $2, $3, $4, $5::text::jsonb)", [
    at,
    byUserId,
    action,
    campaignId,
    JSON.stringify(details),
  ]);
}

export function filesOff(): AppError {
  return new AppError(503, "Files can't be attached on this server yet", "FILES_OFF");
}

const FILE_ERRORS: Record<FileProblem, [status: number, message: string, code: string]> = {
  "unsupported-type": [415, "Pictures (JPEG or PNG), videos (MP4) and PDFs only", "UNSUPPORTED_FILE"],
  empty: [400, "The file is empty", "EMPTY_FILE"],
  "too-large": [413, "The file is too large: pictures up to 5 MB, videos and PDFs up to 16 MB", "FILE_TOO_LARGE"],
  "not-what-it-says": [400, "The file isn't the kind of file it says it is", "FILE_NOT_WHAT_IT_SAYS"],
};

export function fileError(problem: FileProblem): AppError {
  const [status, message, code] = FILE_ERRORS[problem];
  return new AppError(status, message, code);
}

async function mustExist(db: Queryable, sql: string, ids: string[], what: string): Promise<void> {
  if (ids.length === 0) return;
  const { rows } = await db.query<{ n: number }>(sql, [ids]);
  if (rows[0].n !== ids.length) throw new NotFoundError(what);
}

/**
 * Changing who's picked by hand needs a role that sees them. Only people and groups added now must
 * exist: one removed since it was saved stays harmless (the queue skips it).
 */
async function checkAudienceChange(db: Queryable, viewer: MessagesViewer, before: Audience, after: Audience): Promise<void> {
  const added = (next: string[], prev: string[]) => next.filter((id) => !prev.includes(id));
  const changed = (next: string[], prev: string[]) => next.length !== prev.length || added(next, prev).length > 0;
  if (changed(after.customerIds, before.customerIds) && !viewer.showsCustomers) throw noAccess();
  if (changed(after.leadIds, before.leadIds) && !viewer.showsLeads) throw noAccess();
  await mustExist(db, "SELECT count(*)::int AS n FROM customers WHERE id = ANY($1::uuid[])", added(after.customerIds, before.customerIds), "Customer");
  await mustExist(
    db,
    "SELECT count(*)::int AS n FROM leads WHERE id = ANY($1::uuid[]) AND NOT archived AND removed_at IS NULL",
    added(after.leadIds, before.leadIds),
    "Lead",
  );
  await mustExist(db, "SELECT count(*)::int AS n FROM groups WHERE id = ANY($1::uuid[]) AND removed_at IS NULL", added(after.groupIds, before.groupIds), "Group");
}

interface OpenRow extends AudienceColumns {
  title: string;
  message: string;
  is_ad: boolean;
  status: MessageStatus;
  send_at: Date | null;
  media_id: string | null;
  template_name: string | null;
}

/** A message that can still change, locked for the change. Nothing changes once sending starts. */
async function openMessage(db: Queryable, id: string): Promise<OpenRow> {
  const { rows } = await db.query<OpenRow>(
    `SELECT c.title, c.message, c.is_ad, c.status, c.send_at, c.media_id, c.template_name, ${AUDIENCE_COLUMNS}
     FROM campaigns c WHERE c.id = $1 AND c.kind = 'custom' FOR UPDATE`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Message");
  if (!OPEN_STATUSES.includes(row.status)) throw new AppError(409, "This message can't change once sending starts", "MESSAGE_SENT");
  return row;
}

interface Leftovers {
  templateName: string | null;
  mediaId: string | null;
}

/**
 * After a change: the template it had, if nothing uses it any more (discardTemplate never deletes a ready one), and a
 * file nothing uses any more.
 */
async function dropLeftovers(deps: MessagesDeps, leftovers: Leftovers): Promise<void> {
  if (deps.zernio) await discardTemplate({ db: deps.db, zernio: deps.zernio, now: deps.now }, leftovers.templateName);
  await removeMediaIfUnused(deps.db, deps.mediaDir, leftovers.mediaId);
}

export interface NewMessageInput {
  title: string;
  /** People picked on another screen (the leads board's "Send a message"). */
  customerIds?: string[];
  leadIds?: string[];
}

/** A new, empty draft: an advertisement, to go as soon as it's approved. */
export async function createMessage(deps: MessagesDeps, viewer: MessagesViewer, input: NewMessageInput): Promise<MessageDto> {
  const audience = normalizeAudience({ ...EMPTY_AUDIENCE, customerIds: input.customerIds ?? [], leadIds: input.leadIds ?? [] });
  await checkAudienceChange(deps.db, viewer, EMPTY_AUDIENCE, audience);
  const now = deps.now();
  const { rows } = await deps.db.query<{ id: string }>(
    `INSERT INTO campaigns (kind, title, message, audience_kind, audience_customer_ids, audience_lead_ids, saved_by, created_at, updated_at, content_at)
     VALUES ('custom', $1, '', 'mixed', $2::uuid[], $3::uuid[], $4, $5, $5, $5) RETURNING id`,
    [input.title, audience.customerIds, audience.leadIds, viewer.userId, now],
  );
  return getMessage(deps, viewer, rows[0].id);
}

export interface MessagePatch {
  title?: string;
  message?: string;
  isAd?: boolean;
  audience?: Audience;
  /** An ISO time, or null for "as soon as it's approved". */
  sendAt?: string | null;
  /** Takes the file off. */
  removeMedia?: true;
}

/**
 * Saves the editor. What WhatsApp gets (the text, the advertisement switch, the file) going new sends it back to
 * writing and records when (content_at): a test from before no longer counts, even one that was claimed while this
 * save was still going (the test keeps its time, which the cooldown reads, but loses its tester). New people or a new time after
 * approval send it back to approval.
 */
export async function updateMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string, patch: MessagePatch): Promise<MessageDto> {
  const now = deps.now();
  const leftovers = await deps.db.transaction(async (tx): Promise<Leftovers> => {
    const current = await openMessage(tx, id);
    const message = patch.message?.trim();
    const textChanged = message !== undefined && message !== current.message;
    const adChanged = patch.isAd !== undefined && patch.isAd !== current.is_ad;
    const fileRemoved = patch.removeMedia === true && current.media_id !== null;
    const contentChanged = textChanged || adChanged || fileRemoved;

    const before = audienceOf(current);
    const audience = patch.audience ? normalizeAudience(patch.audience) : null;
    if (audience) await checkAudienceChange(tx, viewer, before, audience);
    const audienceChanged = audience !== null && !sameAudience(audience, before);

    const sendAt = patch.sendAt === undefined ? undefined : patch.sendAt === null ? null : new Date(patch.sendAt);
    if (sendAt && sendAt <= now) throw new AppError(400, "That time has passed; pick a later one", "SEND_TIME_PASSED");
    const timeChanged = sendAt !== undefined && sendAt?.getTime() !== current.send_at?.getTime();

    // {שם הקבוצה} is filled only for one trip or group: once WhatsApp has the text, the audience stays one.
    const text = message ?? current.message;
    if (audience && !contentChanged && current.status !== "draft" && singleGroupId(audience) === null && text.includes(MESSAGE_TOKENS.groupName)) {
      throw new AppError(400, "The group's name needs a message to one trip or group", "PLACEHOLDER_NOT_ALLOWED");
    }

    const status: MessageStatus = contentChanged
      ? "draft"
      : (audienceChanged || timeChanged) && current.status === "scheduled"
        ? "awaiting-approval"
        : current.status;
    // A time that came while it was scheduled means nothing once it waits again: it goes as soon as it's approved.
    const leftSchedule = current.status === "scheduled" && status !== "scheduled";
    const nextSendAt = sendAt !== undefined ? sendAt : leftSchedule && current.send_at && current.send_at <= now ? null : current.send_at;

    await tx.query(
      `UPDATE campaigns SET
         title = COALESCE($2, title),
         message = COALESCE($3, message),
         is_ad = COALESCE($4, is_ad),
         audience_all_customers = COALESCE($5, audience_all_customers),
         audience_group_ids = COALESCE($6::uuid[], audience_group_ids),
         audience_lead_statuses = COALESCE($7::text[], audience_lead_statuses),
         audience_customer_ids = COALESCE($8::uuid[], audience_customer_ids),
         audience_lead_ids = COALESCE($9::uuid[], audience_lead_ids),
         send_at = $10,
         media_id = CASE WHEN $11 THEN NULL ELSE media_id END,
         status = $12,
         template_name = CASE WHEN $13 THEN NULL ELSE template_name END,
         approved_at = CASE WHEN $12 IN ('draft', 'in-review', 'awaiting-approval') THEN NULL ELSE approved_at END,
         approved_by = CASE WHEN $12 IN ('draft', 'in-review', 'awaiting-approval') THEN NULL ELSE approved_by END,
         content_at = CASE WHEN $13 THEN $15 ELSE content_at END,
         last_test_by = CASE WHEN $13 THEN NULL ELSE last_test_by END,
         saved_by = $14, updated_at = $15
       WHERE id = $1`,
      [
        id,
        patch.title ?? null,
        message ?? null,
        patch.isAd ?? null,
        audience?.allCustomers ?? null,
        audience?.groupIds ?? null,
        audience?.leadStatuses ?? null,
        audience?.customerIds ?? null,
        audience?.leadIds ?? null,
        nextSendAt,
        fileRemoved,
        status,
        contentChanged,
        viewer.userId,
        now,
      ],
    );
    await recordMessageAudit(tx, now, "message-edit", viewer.userId, id, {
      title: patch.title ?? current.title,
      text: textChanged || adChanged,
      file: fileRemoved,
      audience: audienceChanged,
      time: timeChanged,
    });
    return { templateName: contentChanged ? current.template_name : null, mediaId: fileRemoved ? current.media_id : null };
  });
  await dropLeftovers(deps, leftovers);
  return getMessage(deps, viewer, id);
}

/** Attaches a file, in place of any file it had. The message goes back to writing: WhatsApp gets the file too, so it needs a new test, and a test claimed while the file was being stored no longer counts. */
export async function attachMedia(
  deps: MessagesDeps,
  viewer: MessagesViewer,
  id: string,
  file: { bytes: Buffer; type: string; fileName: string | undefined },
): Promise<MessageDto> {
  if (!deps.mediaPublicUrl) throw filesOff();
  const now = deps.now();
  // A message that can't change takes no file: nothing is stored for it.
  await openMessage(deps.db, id);
  let media: MediaRow;
  try {
    media = await storeMedia(deps.db, deps.mediaDir, { ...file, createdBy: viewer.userId, now });
  } catch (err) {
    if (err instanceof MediaError) throw fileError(err.problem);
    throw err;
  }
  let leftovers: Leftovers;
  try {
    leftovers = await deps.db.transaction(async (tx): Promise<Leftovers> => {
      const current = await openMessage(tx, id);
      await tx.query(
        `UPDATE campaigns SET media_id = $2, status = 'draft', template_name = NULL, approved_at = NULL, approved_by = NULL,
           saved_by = $3, updated_at = $4, content_at = $4, last_test_by = NULL
         WHERE id = $1`,
        [id, media.id, viewer.userId, now],
      );
      await recordMessageAudit(tx, now, "message-edit", viewer.userId, id, { title: current.title, file: true });
      return { templateName: current.template_name, mediaId: current.media_id };
    });
  } catch (err) {
    // Sending started meanwhile: the new file isn't used.
    await removeMediaIfUnused(deps.db, deps.mediaDir, media.id);
    throw err;
  }
  await dropLeftovers(deps, leftovers);
  return getMessage(deps, viewer, id);
}

/** Deletes a message nobody approved yet, with its file. The log keeps its title. */
export async function deleteMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<void> {
  const now = deps.now();
  const leftovers = await deps.db.transaction(async (tx): Promise<Leftovers> => {
    const { rows } = await tx.query<{ title: string; status: MessageStatus; template_name: string | null; media_id: string | null }>(
      "SELECT title, status, template_name, media_id FROM campaigns WHERE id = $1 AND kind = 'custom' FOR UPDATE",
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("Message");
    if (!DELETABLE.includes(row.status)) throw new AppError(409, "Only a message that isn't approved yet can be deleted", "CANT_DELETE");
    await recordMessageAudit(tx, now, "message-delete", viewer.userId, null, { title: row.title });
    await tx.query("DELETE FROM campaigns WHERE id = $1", [id]);
    return { templateName: row.template_name, mediaId: row.media_id };
  });
  await dropLeftovers(deps, leftovers);
}

/** A message's file, for the editor's preview. */
export async function messageMedia(db: Queryable, id: string): Promise<MediaRow> {
  const { rows } = await db.query<MediaRow>(
    `SELECT x.id, x.token, x.kind, x.mime_type, x.file_name, x.size_bytes
     FROM campaigns c JOIN message_media x ON x.id = c.media_id
     WHERE c.id = $1 AND c.kind = 'custom'`,
    [id],
  );
  if (!rows[0]) throw new NotFoundError("File");
  return rows[0];
}
