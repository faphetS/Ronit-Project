/**
 * One-off recovery of the leads lost while the outside board refused them: Instagram comments
 * and DMs from 6 Dec, and Salestrail calls from 10 Dec 21:30 Israel time.
 *
 *   node dist/scripts/recover-lost-leads.js --file <jsonl> [--file <jsonl> …] [--logs-dir <dir>]
 *     [--since 2026-12-06] [--calls-since 2026-12-10T21:30:00+02:00] [--apply]
 *
 * It reads pino JSON lines (the saved file, and the daily crm-YYYY-MM-DD.log files still on the
 * server), merged so each comment, message and call is read once, and asks Instagram for what the
 * logs don't hold. Dry run by default: it reads and counts, and writes nothing. --apply writes
 * through the CRM's intake with quiet: true. It never sends anything: no DM, no reply, no WhatsApp.
 * A second run adds nothing twice: every comment, message and call it saved is marked.
 *
 * Lives in src/ because only src/ is compiled into the Docker image. It must not import
 * server.ts or anything that starts a cron or a listener.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { closeCrmDb, getCrmDb } from "../config/pg.js";
import { isMessageProcessed, markMessageProcessed } from "../lib/dedup.js";
import { extractPhoneFallback } from "../lib/classify.js";
import { addDays, israelDay, israelMoment } from "../lib/israel-time.js";
import { AppError, ValidationError } from "../lib/errors.js";
import { receiveLead, recordCall } from "../domains/leads-intake/lead-intake.service.js";
import { findLiveLeadId } from "../domains/leads-intake/lead-intake.repository.js";
import { PLACEHOLDER_NAME } from "../domains/leads-intake/lead-intake.text.js";
import type {
  CallInput,
  ReceiveLeadInput,
  ReceiveLeadResult,
  RecordCallResult,
} from "../domains/leads-intake/lead-intake.types.js";
import { normalizePhone } from "../domains/monday-copy/monday-copy.mapping.js";
import { toEpochMs } from "../domains/calls/calls.service.js";
import { CRM_CALL_MARK } from "../domains/calls/calls.crm.js";
import { getCurrentIgToken } from "../domains/meta/meta.token.service.js";
import { fetchIgProfile } from "../domains/meta/meta.profile.service.js";
import { igTimestampToMs } from "./backfill-trip-comments.js";

const GRAPH = "https://graph.instagram.com/v23.0";

// The mark each recovered item gets, so a second run skips it. A call gets the CRM's call mark, the one the live
// webhook's CRM write uses, so neither records it twice. MONDAY_CALL_MARK: the live webhook put the call on Monday,
// and the copy of Monday brings it to the CRM.
export const COMMENT_MARK = "lead_recovery_comment";
export const DM_MARK = "lead_recovery_dm";
export const CALL_MARK = CRM_CALL_MARK;
export const MONDAY_CALL_MARK = "salestrail_call";

// The log lines it reads. The second and third comment lines are the old flow's other two ways
// of losing a commenter's lead: both parked it on the outside board's queue, which kept failing.
export const COMMENT_FAILED_LINES = [
  "IG comment DM sent but Monday row creation failed — manual recovery needed",
  "IG comment DM sent but Monday row creation rate-limited — deferred to monday_lead_queue",
  "IG trip comment DM sent but lead bookkeeping failed — deferred to monday_lead_queue",
];
export const DM_FAILED_LINE = "Failed to process Instagram DM — continuing";
export const DM_SENT_LINE = "IG DM sent";
export const CALL_LINE = "Processing Salestrail call";

// ---------------------------------------------------------------------------
// Log lines — pure
// ---------------------------------------------------------------------------

export interface LogLine {
  msg: string;
  /** Epoch ms. */
  time: number;
  fields: Record<string, unknown>;
}

function toLogLine(value: unknown): LogLine | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  // docker's json-file driver wraps each line: {"log":"<the pino line>\n","stream":…,"time":…}
  if (typeof record.log === "string") return parseLogLine(record.log);
  if (typeof record.msg !== "string") return null;
  const time =
    typeof record.time === "number" ? record.time : typeof record.time === "string" ? Date.parse(record.time) : NaN;
  return Number.isFinite(time) ? { msg: record.msg, time, fields: record } : null;
}

function parseLogLine(raw: string): LogLine | null {
  const line = raw.trim();
  if (!line.startsWith("{")) return null;
  try {
    return toLogLine(JSON.parse(line));
  } catch {
    return null;
  }
}

/** Every pino line in a file's text. NULs (a log cut mid-write) and any other noise are skipped. */
export function parseLogText(text: string): LogLine[] {
  return text
    .replaceAll("\u0000", "")
    .split(/\r?\n/)
    .flatMap((raw) => {
      const line = parseLogLine(raw);
      return line ? [line] : [];
    });
}

/** The daily logs (crm-YYYY-MM-DD.log) that can hold lines from `sinceDay` on, oldest first. */
export function logFilesSince(names: string[], sinceDay: string): string[] {
  const dayBefore = addDays(sinceDay, -1); // a file's day may be UTC while `sinceDay` is Israel's
  return names
    .filter((name) => {
      const day = /^crm-(\d{4}-\d{2}-\d{2})\.log$/.exec(name)?.[1];
      return day !== undefined && day >= dayBefore;
    })
    .sort();
}

export interface CommentEvent {
  commentId: string;
  commenterId: string;
  username: string | null;
  at: number;
}

export interface DmEvent {
  senderId: string;
  messageId: string;
  at: number;
}

export interface CallEvent {
  callId: string;
  phone: string;
  startTime: string;
  durationSec: number;
  answered: boolean;
  inbound: boolean;
  agentName: string | null;
  at: number;
}

export interface LostEvents {
  comments: CommentEvent[];
  dms: DmEvent[];
  calls: CallEvent[];
  /** When an "IG DM sent" went to each Instagram id. */
  dmsSentTo: Map<string, number[]>;
}

const textOf = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

/**
 * The lost comments, messages and calls in the lines, each once (the saved file and the live logs
 * overlap; the earliest line wins). Comments and messages count from `since`, calls from
 * `callsSince`. Every "IG DM sent" is kept, whatever its time.
 */
export function collectEvents(lines: LogLine[], range: { since: Date; callsSince: Date }): LostEvents {
  const comments = new Map<string, CommentEvent>();
  const dms = new Map<string, DmEvent>();
  const calls = new Map<string, CallEvent>();
  const dmsSentTo = new Map<string, number[]>();
  const since = range.since.getTime();
  const callsSince = range.callsSince.getTime();

  for (const { msg, time, fields } of [...lines].sort((a, b) => a.time - b.time)) {
    if (COMMENT_FAILED_LINES.includes(msg)) {
      const commentId = textOf(fields.commentId);
      const commenterId = textOf(fields.commenterId);
      if (time >= since && commentId && commenterId && !comments.has(commentId)) {
        comments.set(commentId, { commentId, commenterId, username: textOf(fields.commenterUsername), at: time });
      }
    } else if (msg === DM_FAILED_LINE) {
      const senderId = textOf(fields.senderId);
      const messageId = textOf(fields.messageId);
      if (time >= since && senderId && messageId && !dms.has(messageId)) {
        dms.set(messageId, { senderId, messageId, at: time });
      }
    } else if (msg === DM_SENT_LINE) {
      const recipient = textOf(fields.recipientIgsid);
      if (recipient) dmsSentTo.set(recipient, [...(dmsSentTo.get(recipient) ?? []), time]);
    } else if (msg === CALL_LINE) {
      const callId = textOf(fields.callId);
      const phone = textOf(fields.phone);
      const startTime = textOf(fields.startTime);
      if (time >= callsSince && callId && phone && startTime && !calls.has(callId)) {
        calls.set(callId, {
          callId,
          phone,
          startTime,
          durationSec: typeof fields.duration === "number" ? fields.duration : 0,
          answered: fields.answered === true,
          inbound: fields.inbound === true,
          agentName: textOf(fields.userName)?.trim() ?? null,
          at: time,
        });
      }
    }
  }
  return { comments: [...comments.values()], dms: [...dms.values()], calls: [...calls.values()], dmsSentTo };
}

/** The Israel date as D.M (6.12), for the recovery notes. */
export function israelDayMonth(ms: number): string {
  const [, month, day] = israelDay(new Date(ms)).split("-");
  return `${Number(day)}.${Number(month)}`;
}

/**
 * What a log line may say about an error: its message and code, never the whole object. A Postgres error's `detail`
 * can hold a full phone number ("Key (phone)=(...) already exists"), so the detail is left out and any long run of
 * digits in the message is hidden too.
 */
export function safeError(err: unknown): { message: string; code?: string } {
  const source = err as { message?: unknown; code?: unknown } | null;
  const raw = typeof source?.message === "string" ? source.message : String(err);
  const out: { message: string; code?: string } = { message: raw.replace(/\+?\d[\d\s().-]{5,}\d/g, "[number]") };
  if (typeof source?.code === "string" || typeof source?.code === "number") out.code = String(source.code);
  return out;
}

/** A phone for the logs and the report: its first three and last two digits only. */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length <= 5 ? "***" : `${digits.slice(0, 3)}${"*".repeat(digits.length - 5)}${digits.slice(-2)}`;
}

// ---------------------------------------------------------------------------
// Instagram reads
// ---------------------------------------------------------------------------

export interface IgText {
  text: string | null;
  at: number | null;
}

export interface IgPerson {
  name: string | null;
  username: string | null;
}

/** What the recovery asks Instagram. Each read throws when Instagram doesn't answer. */
export interface InstagramReads {
  comment(commentId: string): Promise<IgText>;
  message(messageId: string): Promise<IgText>;
  profile(igId: string): Promise<IgPerson>;
}

async function graphGet(id: string, fields: string): Promise<Record<string, unknown>> {
  const url = new URL(`${GRAPH}/${encodeURIComponent(id)}`);
  url.searchParams.set("fields", fields);
  url.searchParams.set("access_token", await getCurrentIgToken());
  const res = await fetch(url);
  // The URL carries the token, so it is never part of the error.
  if (!res.ok) throw new AppError(502, `Instagram Graph request failed with ${res.status}`, "IG_GRAPH_ERROR");
  return (await res.json()) as Record<string, unknown>;
}

export const graphReads: InstagramReads = {
  async comment(commentId) {
    const body = await graphGet(commentId, "text,timestamp");
    return { text: textOf(body.text), at: igTimestampToMs(textOf(body.timestamp) ?? undefined) };
  },
  async message(messageId) {
    const body = await graphGet(messageId, "message,created_time");
    return { text: textOf(body.message), at: igTimestampToMs(textOf(body.created_time) ?? undefined) };
  },
  async profile(igId) {
    const profile = await fetchIgProfile(igId);
    if (!profile) throw new AppError(502, "Instagram did not return her profile", "IG_PROFILE_MISSING");
    return { name: textOf(profile.name), username: textOf(profile.username) };
  },
};

// ---------------------------------------------------------------------------
// The recovery
// ---------------------------------------------------------------------------

export interface RecoveryDeps {
  reads: InstagramReads;
  /** A live lead with this Instagram id or phone: the dry run's "already a lead". */
  findLead(contact: { instagramId?: string | null; phone?: string | null }): Promise<string | null>;
  receiveLead(input: ReceiveLeadInput): Promise<ReceiveLeadResult>;
  recordCall(call: CallInput): Promise<RecordCallResult>;
  isProcessed(source: string, id: string): boolean;
  markProcessed(source: string, id: string): void;
}

export interface KindCounts {
  /** In the logs for the range. */
  found: number;
  /** A new lead (in a dry run: would be one). */
  added: number;
  /** Already a lead (in a dry run: would go onto one). */
  updated: number;
  /** Recovered by an earlier run, or a call no lead has the number of. */
  skipped: number;
  /** The save threw: nothing was written, a later run tries again. */
  failed: number;
  /** The CRM could not be reached: the save waits on the intake's retry list. */
  queued: number;
}

export interface RecoveryReport {
  apply: boolean;
  comments: KindCounts;
  /** Counted per sender; `noReply` = senders the logs show no "IG DM sent" to after her message. */
  dms: KindCounts & { noReply: number };
  /** A recovered call's note has no AI summary: the recording pipeline writes summaries for Monday's calls. */
  calls: KindCounts;
  igReadFailed: number;
}

type SaveOutcome = { kind: "dry-run" } | { kind: "failed" } | { kind: "queued" } | { kind: "saved"; leadId: string };

const emptyCounts = (): KindCounts => ({ found: 0, added: 0, updated: 0, skipped: 0, failed: 0, queued: 0 });

export async function recoverLostLeads(
  events: LostEvents,
  deps: RecoveryDeps,
  apply: boolean,
): Promise<RecoveryReport> {
  const report: RecoveryReport = {
    apply,
    comments: emptyCounts(),
    dms: { ...emptyCounts(), noReply: 0 },
    calls: emptyCounts(),
    igReadFailed: 0,
  };

  // An Instagram read never stops the recovery: she is added with what is known, and it is counted.
  async function read<T>(what: string, id: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      report.igReadFailed += 1;
      logger.warn({ err: safeError(err), what, id }, "Lost-leads recovery: Instagram read failed — going on with what the logs hold");
      return null;
    }
  }

  // Her first save, a new inquiry. A dry run only looks her up.
  async function saveFirst(counts: KindCounts, input: ReceiveLeadInput, label: Record<string, unknown>): Promise<SaveOutcome> {
    const logged = { ...label, phone: maskPhone(input.phone ?? null) };
    try {
      if (!apply) {
        const existing = await deps.findLead({ instagramId: input.instagram?.id ?? null, phone: input.phone ?? null });
        if (existing) counts.updated += 1;
        else counts.added += 1;
        logger.info({ ...logged, existing: existing !== null }, "Lost-leads recovery (dry run)");
        return { kind: "dry-run" };
      }
      const result = await deps.receiveLead(input);
      if (result.queued) {
        counts.queued += 1;
        logger.warn(logged, "Lost-leads recovery: the CRM could not be reached — the save waits on the retry list");
        return { kind: "queued" };
      }
      if (result.created) counts.added += 1;
      else counts.updated += 1;
      logger.info({ ...logged, leadId: result.leadId, created: result.created }, "Lost-leads recovery: saved");
      return { kind: "saved", leadId: result.leadId };
    } catch (err) {
      counts.failed += 1;
      logger.error({ err: safeError(err), ...logged }, "Lost-leads recovery: the save failed — a later run tries again");
      return { kind: "failed" };
    }
  }

  // 1. Comments.
  for (const event of [...events.comments].sort((a, b) => a.at - b.at)) {
    report.comments.found += 1;
    if (deps.isProcessed(COMMENT_MARK, event.commentId)) {
      report.comments.skipped += 1;
      continue;
    }
    const comment = await read("comment", event.commentId, () => deps.reads.comment(event.commentId));
    const at = comment?.at ?? event.at;
    const outcome = await saveFirst(
      report.comments,
      {
        source: "instagram",
        name: event.username ?? PLACEHOLDER_NAME,
        instagram: { id: event.commenterId, username: event.username },
        service: "uman",
        message: comment?.text ?? null,
        note: `נוסף בשחזור: הגיבה על פוסט ב-${israelDayMonth(at)}`,
        arrivedAt: new Date(at),
        inquiry: true,
        quiet: true,
      },
      { kind: "comment", commentId: event.commentId, commenterId: event.commenterId },
    );
    if (outcome.kind === "saved" || outcome.kind === "queued") deps.markProcessed(COMMENT_MARK, event.commentId);
  }

  // 2. DMs, one person at a time.
  const bySender = new Map<string, DmEvent[]>();
  for (const event of [...events.dms].sort((a, b) => a.at - b.at)) {
    bySender.set(event.senderId, [...(bySender.get(event.senderId) ?? []), event]);
  }
  for (const [senderId, all] of bySender) {
    report.dms.found += 1;
    const pending = all.filter((event) => !deps.isProcessed(DM_MARK, event.messageId));
    if (pending.length === 0) {
      report.dms.skipped += 1;
      continue;
    }

    const person = await read("profile", senderId, () => deps.reads.profile(senderId));
    const messages: Array<{ text: string | null; at: number }> = [];
    for (const event of pending) {
      // A message the webhook gave no id has a made-up one (sender:timestamp): Instagram can't look it up.
      const fromInstagram = event.messageId.startsWith(`${senderId}:`)
        ? null
        : await read("message", event.messageId, () => deps.reads.message(event.messageId));
      messages.push({ text: fromInstagram?.text ?? null, at: fromInstagram?.at ?? event.at });
    }
    messages.sort((a, b) => a.at - b.at);

    const firstAt = Math.min(...messages.map((message) => message.at));
    const texts = messages.flatMap((message) => (message.text ? [message.text] : []));
    const lastThree = texts.slice(-3); // oldest first, so her lead's last messages end newest first
    const phone = [...texts].reverse().map(extractPhoneFallback).find((found) => found !== null) ?? null;
    const replied = (events.dmsSentTo.get(senderId) ?? []).some((sentAt) => sentAt > firstAt);
    if (!replied) report.dms.noReply += 1;
    const day = israelDayMonth(firstAt);
    const instagram = { id: senderId, username: person?.username ?? null };

    const outcome = await saveFirst(
      report.dms,
      {
        source: "instagram",
        name: person?.name ?? person?.username ?? PLACEHOLDER_NAME,
        phone,
        instagram,
        message: lastThree[0] ?? null,
        note: replied ? `נוסף בשחזור: כתבה ב-${day}` : `נוסף בשחזור: כתבה ב-${day} ולא קיבלה מענה`,
        arrivedAt: new Date(firstAt),
        inquiry: true,
        quiet: true,
      },
      { kind: "dm", senderId, messages: pending.length, replied },
    );
    if (outcome.kind === "saved" || outcome.kind === "queued") {
      for (const event of pending) deps.markProcessed(DM_MARK, event.messageId);
      for (const message of lastThree.slice(1)) {
        try {
          await deps.receiveLead({ source: "instagram", instagram, message, quiet: true });
        } catch (err) {
          logger.warn({ err: safeError(err), senderId }, "Lost-leads recovery: adding one of her messages failed (non-fatal)");
        }
      }
    }
  }

  // 3. Calls, last: a lead saved above can take its calls.
  for (const event of [...events.calls].sort((a, b) => a.at - b.at)) {
    const counts = report.calls;
    counts.found += 1;
    if (deps.isProcessed(CALL_MARK, event.callId) || deps.isProcessed(MONDAY_CALL_MARK, event.callId)) {
      counts.skipped += 1;
      continue;
    }
    const logged = { kind: "call", callId: event.callId, phone: maskPhone(event.phone), answered: event.answered };
    // The live webhook's 48-hour rule, as of when the call arrived: a Salestrail backsync replays old calls,
    // which are history, not activity.
    const startMs = toEpochMs(event.startTime);
    if (startMs !== null && event.at - startMs > env.SALESTRAIL_MAX_CALL_AGE_HOURS * 3_600_000) {
      counts.skipped += 1;
      logger.info(logged, "Lost-leads recovery: an old call Salestrail replayed — skipped");
      continue;
    }
    try {
      if (!apply) {
        const leadId = await deps.findLead({ phone: event.phone });
        if (leadId) counts.updated += 1;
        else counts.skipped += 1;
        logger.info({ ...logged, matched: leadId !== null }, "Lost-leads recovery (dry run)");
        continue;
      }
      // recordCall has no 48-hour rule (that is the live webhook's); a call id is only ever noted once.
      const result = await deps.recordCall({
        callId: event.callId,
        phone: event.phone,
        at: new Date(startMs ?? event.at),
        inbound: event.inbound,
        answered: event.answered,
        durationSec: event.durationSec,
        agentName: event.agentName,
      });
      if (!result.queued && result.leadId === null) {
        counts.skipped += 1;
        logger.info(logged, "Lost-leads recovery: no lead has that number — call skipped");
        continue;
      }
      // Marked either way, so it is counted once. A queued call is counted by the retry list later.
      if (result.queued) {
        counts.queued += 1;
        logger.warn(logged, "Lost-leads recovery: the CRM could not be reached — the call waits on the retry list");
      } else {
        counts.updated += 1;
        logger.info({ ...logged, leadId: result.leadId }, "Lost-leads recovery: call recorded");
      }
      deps.markProcessed(CALL_MARK, event.callId);
    } catch (err) {
      counts.failed += 1;
      logger.error({ err: safeError(err), ...logged }, "Lost-leads recovery: the call failed — a later run tries again");
    }
  }

  return report;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export const DEFAULT_SINCE = "2026-12-06";
export const DEFAULT_CALLS_SINCE = "2026-12-10T21:30:00+02:00";

export interface CliOptions {
  files: string[];
  logsDir: string | null;
  since: Date;
  callsSince: Date;
  apply: boolean;
}

/** A day (YYYY-MM-DD) means its midnight in Israel; anything else must be an ISO time. */
function parseWhen(flag: string, value: string): Date {
  const when = /^\d{4}-\d{2}-\d{2}$/.test(value) ? israelMoment(value, "00:00") : new Date(value);
  if (Number.isNaN(when.getTime())) {
    throw new ValidationError(`${flag} must be a day (YYYY-MM-DD) or an ISO time, got "${value}"`);
  }
  return when;
}

export function parseCliArgs(argv: string[]): CliOptions {
  let values: { file?: string[]; "logs-dir"?: string; since?: string; "calls-since"?: string; apply?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        file: { type: "string", multiple: true },
        "logs-dir": { type: "string" },
        since: { type: "string" },
        "calls-since": { type: "string" },
        apply: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    throw new ValidationError(err instanceof Error ? err.message : String(err));
  }

  const files = values.file ?? [];
  const logsDir = values["logs-dir"]?.trim() || null;
  if (files.length === 0 && logsDir === null) throw new ValidationError("give --file <jsonl> and/or --logs-dir <dir>");
  return {
    files,
    logsDir,
    since: parseWhen("--since", values.since ?? DEFAULT_SINCE),
    callsSince: parseWhen("--calls-since", values["calls-since"] ?? DEFAULT_CALLS_SINCE),
    apply: values.apply === true,
  };
}

/** Every pino line in the files, and in the daily logs that can hold lines from `since` on. */
export function readLogLines(options: Pick<CliOptions, "files" | "logsDir" | "since">): LogLine[] {
  const paths = [...options.files];
  const dir = options.logsDir;
  if (dir !== null) paths.push(...logFilesSince(readdirSync(dir), israelDay(options.since)).map((name) => join(dir, name)));
  return paths.flatMap((path) => parseLogText(readFileSync(path, "utf8")));
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const db = getCrmDb();
  if (!db) throw new AppError(503, "DATABASE_URL is not set", "CRM_DB_NOT_CONFIGURED");
  try {
    const lines = readLogLines(options);
    const events = collectEvents(lines, options);
    logger.info(
      {
        lines: lines.length,
        comments: events.comments.length,
        dmMessages: events.dms.length,
        calls: events.calls.length,
        apply: options.apply,
      },
      "Lost-leads recovery starting — it never sends anything",
    );
    const report = await recoverLostLeads(
      events,
      {
        reads: graphReads,
        findLead: (contact) =>
          findLiveLeadId(db, {
            instagramId: contact.instagramId ?? null,
            phone: contact.phone ? normalizePhone(contact.phone) : null,
          }),
        receiveLead: (input) => receiveLead(input, { db }),
        recordCall: (call) => recordCall(call, { db }),
        isProcessed: isMessageProcessed,
        markProcessed: markMessageProcessed,
      },
      options.apply,
    );
    logger.info(
      report,
      options.apply
        ? "Lost-leads recovery: done"
        : "Lost-leads recovery: dry run done, nothing written — re-run with --apply to save",
    );
  } finally {
    await closeCrmDb();
  }
}

// Only when run directly (node dist/scripts/recover-lost-leads.js), never on import.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    logger.error({ err: safeError(err) }, "Lost-leads recovery failed");
    process.exitCode = 1;
  });
}
