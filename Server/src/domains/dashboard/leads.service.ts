import type { Queryable } from "../../config/pg.js";
import { NotFoundError } from "../../lib/errors.js";
import { isOptedOut } from "../greetings/opt-outs.js";
import { NO_SUMMARY } from "../leads-intake/lead-intake.text.js";
import type { LeadSource, LeadStatus, Service } from "../monday-copy/monday-copy.mapping.js";
import { localPhone, phoneSearchDigits } from "./dashboard.format.js";
import type { NoteCategory } from "./lead-notes.service.js";
import { mentionsByNote } from "./mentions.service.js";

/**
 * The CRM's leads. Every source adds them through the intake (leads-intake/), and the office through Add lead. A status
 * changes in the CRM only (lead-status.service.ts). Leads copied from the old board keep the notes copied with them.
 */

export interface LeadEventDto {
  id: string;
  at: string;
  text: string;
  source: "crm" | "monday";
  /** A staff note has the staff member's id; an old board note has an author's name instead; call and automatic notes have neither. */
  byUserId: string | null;
  author: string | null;
  mondayBoard: string | null;
  editedAt: string | null;
  /** The staff tagged in a CRM note (@-mentions); the old board's notes have none. */
  mentions: string[];
  /** A CRM note's kind; the old board's notes are plain notes. */
  category: NoteCategory;
}

export interface LeadDto {
  id: string;
  name: string;
  /** In the local form (0501234567); null for a lead known only on Instagram. */
  phone: string | null;
  /** Her Instagram username without "@", when she came from Instagram or was added with one. */
  instagramUsername: string | null;
  source: LeadSource;
  status: LeadStatus;
  service: Service | null;
  /** Which trip, and which dashboard user: not kept yet, so these stay empty. */
  groupId: null;
  assigneeId: null;
  createdAt: string;
  updatedAt: string;
  lastNote: string;
  /** The kind of the newest note, when lastNote is one ("note" for the old board's notes and for the fallbacks). */
  lastNoteCategory: NoteCategory;
  archived: boolean;
  calls: number;
  lastCallOn: string | null;
  inquiryOn: string | null;
  lastMessage: string | null;
  nextStep: string | null;
  /** The customer card this lead is linked to, once it joined a group. */
  customerId: string | null;
  /** The staff tagged in the lead's CRM notes, each once, the most recently tagged first. Lists fill it too (the board marks these cards). */
  tagged: string[];
  /** The active groups this lead's customer is in. Only getLead fills it; lists leave it out. */
  groups?: Array<{ id: string; name: string; type: string }>;
  /** The number is on the opt-out list: no messages or greetings go to it. Only getLead fills it. */
  messagesOptOut?: boolean;
  /** Newest first. Empty in lists; filled by getLead. */
  history: LeadEventDto[];
}

export type LeadStatusFilter = LeadStatus | "all";

export interface LeadFilters {
  status?: LeadStatusFilter;
  service?: Service;
  source?: LeadSource;
  search?: string;
  /** Only the leads that came in on this day (YYYY-MM-DD in Israel), archived ones too. */
  day?: string;
  /** Only the leads whose CRM notes tag this staff member: "tagged=me" on the route, for the person asking. */
  taggedUserId?: string;
}

export type LeadCounts = Record<LeadStatusFilter, number>;

/** How many leads came in on one day. */
export interface LeadDayDto {
  /** YYYY-MM-DD, in Israel. */
  day: string;
  count: number;
}

/** The day a lead came in (the old board's "תאריך פנייה", or the day the intake got her), else the day its row was made, in Israel. */
const ARRIVED_ON = "coalesce(l.inquiry_on, (l.created_at AT TIME ZONE 'Asia/Jerusalem')::date)";

interface LeadRow {
  id: string;
  /** The outside board's row id: only leads copied from it have one, and their old notes hang on it. */
  monday_item_id: string | null;
  /** The rows it followed before (an old board row, or a row closed into a trip): their notes are hers too. */
  earlier_monday_item_ids: string[];
  name: string;
  phone: string | null;
  instagram_username: string | null;
  source: LeadSource;
  status: LeadStatus;
  service: Service | null;
  calls: number;
  last_call_on: string | null;
  inquiry_on: string | null;
  last_message: string | null;
  next_step: string | null;
  archived: boolean;
  created_at: Date;
  updated_at: Date;
  last_note: string | null;
  last_note_category: NoteCategory | null;
  /** Where the newest note is: a Monday update, or the CRM's own. */
  last_note_source: "monday" | "crm" | null;
  customer_id: string | null;
  tagged: string[];
}

/** A note copied from the old board, with the name of the board it was written on. */
interface OldNote {
  id: string;
  at: Date;
  author: string | null;
  body: string;
  board_name: string | null;
}

/** Leads whose CRM notes tag this staff member ($n). */
const TAGS = (n: number) =>
  `EXISTS (SELECT 1 FROM lead_notes c JOIN lead_note_mentions m ON m.note_id = c.id WHERE c.lead_id = l.id AND m.user_id = $${n})`;

const LEAD_SELECT = `
  SELECT l.id, l.monday_item_id, l.earlier_monday_item_ids, l.name, l.phone, l.instagram_username, l.source,
         l.status, l.service, l.calls, l.last_call_on, l.inquiry_on, l.last_message, l.next_step, l.archived,
         l.created_at, l.updated_at, l.customer_id,
         ln.body AS last_note, ln.category AS last_note_category, ln.source AS last_note_source,
         (SELECT coalesce(array_agg(t.user_id::text ORDER BY t.last_at DESC, t.user_id), '{}') FROM (
            SELECT m.user_id, max(m.created_at) AS last_at
            FROM lead_notes c JOIN lead_note_mentions m ON m.note_id = c.id
            WHERE c.lead_id = l.id GROUP BY m.user_id
          ) t) AS tagged
  FROM leads l
  LEFT JOIN LATERAL (
    SELECT t.body, t.category, t.source FROM (
      SELECT n.body, n.at, 'note'::text AS category, 'monday'::text AS source FROM monday_notes n
      WHERE n.monday_item_id = ANY(array_prepend(l.monday_item_id, l.earlier_monday_item_ids))
      UNION ALL SELECT c.text, c.at, c.category, 'crm'::text FROM lead_notes c WHERE c.lead_id = l.id
    ) t ORDER BY t.at DESC LIMIT 1
  ) ln ON true`;

function toLead(row: LeadRow): LeadDto {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone ? localPhone(row.phone) : null,
    instagramUsername: row.instagram_username,
    source: row.source,
    status: row.status,
    service: row.service,
    groupId: null,
    assigneeId: null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    lastNote: row.last_note ?? row.next_step ?? row.last_message ?? "",
    lastNoteCategory: row.last_note !== null ? (row.last_note_category ?? "note") : "note",
    archived: row.archived,
    calls: row.calls,
    lastCallOn: row.last_call_on,
    inquiryOn: row.inquiry_on,
    lastMessage: row.last_message,
    nextStep: row.next_step,
    customerId: row.customer_id,
    tagged: row.tagged,
    history: [],
  };
}

// ---- A call summary Monday has too shows once (R2 I4) ----
// Main writes each call's summary into her Monday row's "שלב הבא" column (the copy's next step), and a summary can also
// sit on the row as an update, which the copy brings in. The CRM call note keeps its own copy (the CRM's, for when
// Monday is down), so Monday's copies are left out of the panel and the card.

/** Main's label on a summary ("משתמש 1:"), or a name before a colon ("Ronit:"). */
const LABEL = /^(?:משתמש\s*\d+|\p{L}[\p{L}\p{M}'’".\- ]{0,29})\s*:\s*/u;

/**
 * A note's text as the summary check compares it: no HTML, spaces collapsed, no leading "name:" or "משתמש N:" label,
 * and no "…" where the CRM cut a long note.
 */
function comparableText(text: string): string {
  let plain = text
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
  // A name, then main's label.
  for (let i = 0; i < 2; i += 1) plain = plain.replace(LABEL, "");
  return plain.replace(/…$/u, "").trim();
}

/** A copy that holds a summary, or that a summary holds, counts from this length: a short note of hers is no copy. */
const MIN_HELD = 30;

/** Whether a Monday text repeats one of her call summaries (comparable texts): the same text, or one holds the other. */
function repeatsSummary(text: string, summaries: readonly string[]): boolean {
  if (summaries.length === 0) return false;
  const mine = comparableText(text);
  if (!mine) return false;
  return summaries.some((summary) => {
    if (mine === summary) return true;
    const [shorter, longer] = mine.length <= summary.length ? [mine, summary] : [summary, mine];
    return shorter.length >= MIN_HELD && longer.includes(shorter);
  });
}

/** A call note's summary, comparable: what's under its header line. None yet, or "(ללא סיכום)", gives "". */
function callSummary(note: string): string {
  const cut = note.indexOf("\n");
  if (cut < 0) return "";
  const summary = comparableText(note.slice(cut + 1));
  return summary === NO_SUMMARY ? "" : summary;
}

/** The summaries on these leads' CRM call notes, comparable, by lead. */
async function callSummaries(db: Queryable, leadIds: string[]): Promise<Map<string, string[]>> {
  const byLead = new Map<string, string[]>();
  if (leadIds.length === 0) return byLead;
  const { rows } = await db.query<{ lead_id: string; text: string }>(
    "SELECT lead_id, text FROM lead_notes WHERE category = 'call' AND lead_id = ANY($1::uuid[])",
    [leadIds],
  );
  for (const row of rows) {
    const summary = callSummary(row.text);
    if (summary) byLead.set(row.lead_id, [...(byLead.get(row.lead_id) ?? []), summary]);
  }
  return byLead;
}

/** How many of a lead's newest notes a card looks through for one that isn't Monday's copy of a summary. */
const PREVIEW_DEPTH = 50;

/**
 * Leaves Monday's copies of her call summaries off these rows: a next step that is one goes, and a card whose newest
 * note is one shows the newest note that isn't (her CRM call note is such a note, so there always is). Changes the
 * rows; summaries by lead, else read here.
 */
async function withoutRepeatedSummaries(db: Queryable, rows: LeadRow[], summaries?: Map<string, string[]>): Promise<void> {
  const fromMonday = rows.filter((row) => row.last_note_source === "monday" && row.last_note !== null);
  const withNextStep = rows.filter((row) => row.next_step !== null);
  if (fromMonday.length === 0 && withNextStep.length === 0) return;
  const known = summaries ?? (await callSummaries(db, [...new Set([...fromMonday, ...withNextStep].map((row) => row.id))]));
  for (const row of withNextStep) {
    if (repeatsSummary(row.next_step ?? "", known.get(row.id) ?? [])) row.next_step = null;
  }
  const repeated = fromMonday.filter((row) => repeatsSummary(row.last_note ?? "", known.get(row.id) ?? []));
  if (repeated.length === 0) return;
  const { rows: notes } = await db.query<{ lead_id: string; body: string; category: NoteCategory; source: "monday" | "crm" }>(
    `SELECT lead_id, body, category, source FROM (
       SELECT t.lead_id, t.body, t.category, t.source, row_number() OVER (PARTITION BY t.lead_id ORDER BY t.at DESC) AS k FROM (
         SELECT l.id AS lead_id, n.body, n.at, 'note'::text AS category, 'monday'::text AS source
         FROM leads l JOIN monday_notes n ON n.monday_item_id = ANY(array_prepend(l.monday_item_id, l.earlier_monday_item_ids))
         WHERE l.id = ANY($1::uuid[])
         UNION ALL
         SELECT c.lead_id, c.text, c.at, c.category, 'crm'::text FROM lead_notes c WHERE c.lead_id = ANY($1::uuid[])
       ) t
     ) r WHERE k <= ${PREVIEW_DEPTH} ORDER BY lead_id, k`,
    [repeated.map((row) => row.id)],
  );
  for (const row of repeated) {
    const mine = known.get(row.id) ?? [];
    const shown = notes.find((note) => note.lead_id === row.id && (note.source === "crm" || !repeatsSummary(note.body, mine)));
    row.last_note = shown?.body ?? null;
    row.last_note_category = shown?.category ?? null;
    row.last_note_source = shown?.source ?? null;
  }
}

/** A list never runs away: the pipeline is a few hundred leads. */
const LIST_LIMIT = 500;

/**
 * The open pipeline (not archived, not "not relevant"), the most recently updated first; "not-relevant" lists those
 * instead. A search (a name, phone digits or an Instagram username), or a day, also finds archived leads, after the open ones.
 */
export async function listLeads(db: Queryable, filters: LeadFilters = {}): Promise<LeadDto[]> {
  const where = ["l.removed_at IS NULL"];
  const values: unknown[] = [];
  const add = (sql: (n: number) => string, value: unknown) => {
    values.push(value);
    where.push(sql(values.length));
  };
  const status = filters.status ?? "all";
  if (status === "all") where.push("l.status <> 'not-relevant'");
  else add((n) => `l.status = $${n}`, status);
  if (filters.service) add((n) => `l.service = $${n}`, filters.service);
  if (filters.source) add((n) => `l.source = $${n}`, filters.source);
  if (filters.day) add((n) => `${ARRIVED_ON} = $${n}::date`, filters.day);
  if (filters.taggedUserId) add(TAGS, filters.taggedUserId);
  const term = filters.search?.trim();
  if (term) {
    /** A LIKE pattern for the text, anywhere in the column; returns its parameter's number. */
    const like = (text: string) => {
      values.push(`%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      return values.length;
    };
    const matches = [`l.name ILIKE $${like(term)}`];
    const username = term.replace(/^@/, "");
    if (username) matches.push(`l.instagram_username ILIKE $${like(username)}`);
    const digits = phoneSearchDigits(term);
    if (digits) matches.push(`l.phone LIKE $${like(digits)}`);
    where.push(`(${matches.join(" OR ")})`);
  } else if (!filters.day) {
    where.push("NOT l.archived");
  }
  const { rows } = await db.query<LeadRow>(
    `${LEAD_SELECT} WHERE ${where.join(" AND ")} ORDER BY l.archived, l.updated_at DESC LIMIT ${LIST_LIMIT}`,
    values,
  );
  await withoutRepeatedSummaries(db, rows);
  return rows.map(toLead);
}

/** Open leads by status ("all" is the open pipeline), and the not-relevant ones apart. */
export async function leadCounts(db: Queryable): Promise<LeadCounts> {
  const { rows } = await db.query<{ status: LeadStatus; n: number }>(
    "SELECT status, count(*)::int AS n FROM leads WHERE removed_at IS NULL AND NOT archived GROUP BY status",
  );
  const counts: LeadCounts = { all: 0, new: 0, "no-answer": 0, talking: 0, "details-sent": 0, registered: 0, "not-relevant": 0 };
  for (const row of rows) {
    counts[row.status] = row.n;
    if (row.status !== "not-relevant") counts.all += row.n;
  }
  return counts;
}

/** How many leads came in on each day, oldest day first: every lead, archived and not-relevant ones too. */
export async function leadDays(db: Queryable): Promise<LeadDayDto[]> {
  const { rows } = await db.query<LeadDayDto>(
    `SELECT to_char(${ARRIVED_ON}, 'YYYY-MM-DD') AS day, count(*)::int AS count
     FROM leads l WHERE l.removed_at IS NULL GROUP BY 1 ORDER BY 1`,
  );
  return rows;
}

/**
 * A lead with its notes, newest first: the CRM's own, and the old board's for a lead copied from it, without Monday's
 * copies of her call summaries. Archived leads too.
 */
export async function getLead(db: Queryable, id: string): Promise<LeadDto> {
  const { rows } = await db.query<LeadRow>(`${LEAD_SELECT} WHERE l.id = $1 AND l.removed_at IS NULL`, [id]);
  const row = rows[0];
  if (!row) throw new NotFoundError("Lead");
  const summaries = await callSummaries(db, [id]);
  await withoutRepeatedSummaries(db, rows, summaries);
  const lead = toLead(row);
  // Her row's notes, and those of the rows she followed before, each with its own board (an old board row's, a trip's).
  const rowIds = [...(row.monday_item_id ? [row.monday_item_id] : []), ...row.earlier_monday_item_ids];
  const old =
    rowIds.length > 0
      ? await db.query<OldNote>(
          `SELECT n.id, n.at, n.author, n.body, b.name AS board_name
           FROM monday_notes n LEFT JOIN monday_boards b ON b.id = n.board_id
           WHERE n.monday_item_id = ANY($1::text[]) ORDER BY n.at DESC LIMIT 200`,
          [rowIds],
        )
      : { rows: [] as OldNote[] };
  const crm = await db.query<{ id: string; at: Date; text: string; by_user_id: string | null; edited_at: Date | null; category: NoteCategory }>(
    "SELECT id, at, text, by_user_id, edited_at, category FROM lead_notes WHERE lead_id = $1 ORDER BY at DESC LIMIT 200",
    [id],
  );
  const tagged = await mentionsByNote(db, crm.rows.map((note) => note.id));
  const events: LeadEventDto[] = [
    ...crm.rows.map((note) => ({
      id: note.id,
      at: note.at.toISOString(),
      text: note.text,
      source: "crm" as const,
      byUserId: note.by_user_id,
      author: null,
      mondayBoard: null,
      editedAt: note.edited_at ? note.edited_at.toISOString() : null,
      mentions: tagged.get(note.id) ?? [],
      category: note.category,
    })),
    ...old.rows
      .filter((note) => !repeatsSummary(note.body, summaries.get(id) ?? []))
      .map((note) => ({
        id: note.id,
        at: note.at.toISOString(),
        text: note.body,
        source: "monday" as const,
        byUserId: null,
        author: note.author,
        mondayBoard: note.board_name || null,
        editedAt: null,
        mentions: [],
        category: "note" as const,
      })),
  ];
  lead.history = events.sort((x, y) => y.at.localeCompare(x.at));
  const groups = lead.customerId
    ? await db.query<{ id: string; name: string; type: string }>(
        `SELECT DISTINCT g.id, g.name, g.kind AS type FROM group_members m JOIN groups g ON g.id = m.group_id
         WHERE m.customer_id = $1 AND g.removed_at IS NULL ORDER BY g.name, g.id`,
        [lead.customerId],
      )
    : { rows: [] };
  lead.groups = groups.rows;
  lead.messagesOptOut = await isOptedOut(db, row.phone);
  return lead;
}
