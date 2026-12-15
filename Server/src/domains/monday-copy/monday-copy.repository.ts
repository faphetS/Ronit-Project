import type { Db, Queryable } from "../../config/pg.js";
import { lockIntakeKeys, phoneLockKey } from "../leads-intake/lead-intake.repository.js";
import {
  BOARD_SOURCES,
  splitName,
  type BoardKind,
  type LeadRecord,
  type MemberRecord,
  type MondayBoardInfo,
  type MondayNote,
  type TripRecord,
} from "./monday-copy.mapping.js";

/**
 * The copy's writes. Each copy runs them in one transaction, so the dashboard never sees half
 * a copy. Bulk rows go in as one JSON parameter (jsonb_to_recordset), one statement per board.
 */

export interface StoredBoard {
  id: string;
  name: string;
  kind: BoardKind;
  items: number;
  copiedAt: Date | null;
  notesThrough: Date | null;
  notesRefreshedAt: Date | null;
  removedAt: Date | null;
}

export async function storedBoards(db: Queryable): Promise<Map<string, StoredBoard>> {
  const { rows } = await db.query<{
    id: string;
    name: string;
    kind: BoardKind;
    items: number;
    copied_at: Date | null;
    notes_through: Date | null;
    notes_refreshed_at: Date | null;
    removed_at: Date | null;
  }>("SELECT id, name, kind, items, copied_at, notes_through, notes_refreshed_at, removed_at FROM monday_boards");
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        kind: row.kind,
        items: row.items,
        copiedAt: row.copied_at,
        notesThrough: row.notes_through,
        notesRefreshedAt: row.notes_refreshed_at,
        removedAt: row.removed_at,
      },
    ]),
  );
}

export interface BoardUpdate {
  info: MondayBoardInfo;
  kind: BoardKind;
  /** Set when the board's rows were read in this copy. */
  read: { rows: number; groups: number } | null;
  /** Set when its notes were read through to the end. */
  notesThrough: Date | null;
  /** Set when every row's notes were read one by one. */
  notesRefreshedAt: Date | null;
}

export async function saveBoard(tx: Queryable, update: BoardUpdate, now: Date): Promise<void> {
  const { info, kind, read } = update;
  await tx.query(
    `INSERT INTO monday_boards (id, name, kind, items, groups, monday_updated_at, copied_at, notes_through, notes_refreshed_at, removed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $10, NULL)
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       kind = EXCLUDED.kind,
       items = EXCLUDED.items,
       groups = CASE WHEN $9 THEN EXCLUDED.groups ELSE monday_boards.groups END,
       monday_updated_at = EXCLUDED.monday_updated_at,
       copied_at = COALESCE(EXCLUDED.copied_at, monday_boards.copied_at),
       notes_through = COALESCE(EXCLUDED.notes_through, monday_boards.notes_through),
       notes_refreshed_at = COALESCE(EXCLUDED.notes_refreshed_at, monday_boards.notes_refreshed_at),
       removed_at = NULL`,
    [info.id, info.name, kind, read?.rows ?? info.items, read?.groups ?? 0, info.updatedAt, read ? now : null, update.notesThrough, read !== null, update.notesRefreshedAt],
  );
}

/**
 * A board gone from the account (archived, deleted, or past the first 200 boards): its trips are hidden, and its
 * leads stop following it but stay, as when their row goes (R1 M3). A past flight archived on Monday keeps its
 * customers' leads, registered, with their notes. If the board returns, the copy gives them their board again.
 */
export async function removeBoard(tx: Queryable, boardId: string, now: Date): Promise<void> {
  await tx.query("UPDATE monday_boards SET removed_at = $2 WHERE id = $1 AND removed_at IS NULL", [boardId, now]);
  await tx.query("UPDATE leads SET monday_board_id = NULL WHERE monday_board_id = $1 AND removed_at IS NULL", [boardId]);
  await removeTripsExcept(tx, boardId, [], now);
}

// ---- Leads ----

/**
 * The CRM's own change to a lead is on its way to Monday, or was made, or was taken by Monday, after this copy began
 * reading ($2 is the copy's start). What the copy read may predate it, so the copy leaves the lead's status, label
 * and group as they are, and the next copy compares again (spec 2026-11-24). A label Monday took counts for 2 more
 * minutes: Monday's reads can lag its own write for a moment, so a read just after could still show the old label.
 */
const CRM_CHANGE_IN_FLIGHT = `(leads.monday_label_pending IS NOT NULL
  OR leads.status_changed_at > $2
  OR leads.monday_label_sent_at > $2 - interval '2 minutes')`;

/**
 * A lead the CRM changed, with nothing status-related changed in Monday since: the same group and the same label.
 * Leads the CRM never changed always take Monday's status, as before this feature.
 */
const UNCHANGED_SINCE_CRM = `(leads.status_changed_at IS NOT NULL
  AND leads.monday_group = EXCLUDED.monday_group
  AND leads.contact_status IS NOT DISTINCT FROM EXCLUDED.contact_status)`;

/**
 * Adds these leads, or updates them. Every other lead stays as it is. `now` is when the copy began reading. A lead keeps
 * what the CRM knows and her row doesn't (R1 M1): her email and last message while her row has none, and a source the
 * board never gives (BOARD_SOURCES), which the intake or Add lead gave her.
 */
export async function upsertLeads(tx: Queryable, leads: LeadRecord[], now: Date): Promise<void> {
  const rows = leads.map((lead) => ({
    monday_item_id: lead.mondayItemId,
    monday_board_id: lead.mondayBoardId,
    monday_group: lead.mondayGroup,
    name: lead.name,
    phone: lead.phone,
    email: lead.email,
    service: lead.service,
    status: lead.status,
    contact_status: lead.contactStatus,
    source: lead.source,
    calls: lead.calls,
    last_call_on: lead.lastCallOn,
    inquiry_on: lead.inquiryOn,
    last_message: lead.lastMessage,
    next_step: lead.nextStep,
    archived: lead.archived,
    created_at: lead.createdAt,
    updated_at: lead.updatedAt,
  }));
  if (rows.length > 0) {
    await tx.query(
      `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, email, service, status,
         contact_status, source, calls, last_call_on, inquiry_on, last_message, next_step, archived,
         created_at, updated_at, removed_at, copied_at)
       SELECT r.monday_item_id, r.monday_board_id, r.monday_group, r.name, r.phone, r.email, r.service, r.status,
         r.contact_status, r.source, r.calls, r.last_call_on, r.inquiry_on, r.last_message, r.next_step, r.archived,
         r.created_at, r.updated_at, NULL, $2
       FROM jsonb_to_recordset($1::jsonb) AS r(
         monday_item_id text, monday_board_id text, monday_group text, name text, phone text, email text,
         service text, status text, contact_status text, source text, calls integer, last_call_on date,
         inquiry_on date, last_message text, next_step text, archived boolean, created_at timestamptz,
         updated_at timestamptz)
       ON CONFLICT (monday_item_id) DO UPDATE SET
         monday_board_id = EXCLUDED.monday_board_id,
         monday_group = CASE WHEN ${CRM_CHANGE_IN_FLIGHT} THEN leads.monday_group ELSE EXCLUDED.monday_group END,
         name = EXCLUDED.name,
         phone = EXCLUDED.phone, email = COALESCE(EXCLUDED.email, leads.email), service = EXCLUDED.service,
         status = CASE WHEN ${CRM_CHANGE_IN_FLIGHT} OR ${UNCHANGED_SINCE_CRM} THEN leads.status ELSE EXCLUDED.status END,
         contact_status = CASE WHEN ${CRM_CHANGE_IN_FLIGHT} THEN leads.contact_status ELSE EXCLUDED.contact_status END,
         source = CASE WHEN leads.source = ANY($3::text[]) THEN EXCLUDED.source ELSE leads.source END, calls = EXCLUDED.calls,
         last_call_on = EXCLUDED.last_call_on, inquiry_on = EXCLUDED.inquiry_on,
         last_message = COALESCE(EXCLUDED.last_message, leads.last_message),
         next_step = EXCLUDED.next_step, archived = EXCLUDED.archived, created_at = EXCLUDED.created_at,
         updated_at = EXCLUDED.updated_at, removed_at = NULL, copied_at = EXCLUDED.copied_at`,
      [JSON.stringify(rows), now, BOARD_SOURCES],
    );
  }
}

/**
 * Upserts every lead of a CRM board (but the rows leads followed before). A lead whose row is no longer on it (or has
 * no phone now) stops following the board: its board is cleared, and it keeps its row id, so its notes still show.
 * If nobody worked on her in the CRM, she is hidden too (hideUnworked). Leads with no row are never touched.
 */
export async function saveLeads(tx: Queryable, boardId: string, leads: LeadRecord[], now: Date): Promise<void> {
  await upsertLeads(tx, await withoutEarlierRows(tx, leads), now);
  await hideUnworked(tx, await clearGoneRows(tx, boardId, leads), now);
}

/**
 * Leads whose row is not among these, every row of the board with a phone now, stop following the board. Returns
 * their ids.
 */
async function clearGoneRows(tx: Queryable, boardId: string, leads: LeadRecord[]): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    "UPDATE leads SET monday_board_id = NULL WHERE monday_board_id = $1 AND removed_at IS NULL AND monday_item_id <> ALL($2::text[]) RETURNING id",
    [boardId, leads.map((lead) => lead.mondayItemId)],
  );
  return rows.map((row) => row.id);
}

/**
 * Nobody worked on the lead in the CRM: no note a person wrote (call and automatic notes are the server's; a person's
 * note keeps its kind when its writer's account is gone), no status set in the CRM, no group, and nothing the office
 * did to her in the log (Add lead, a phone added). Whether the intake made her is kept nowhere once a row joined her,
 * so that can't count.
 */
const NOBODY_WORKED_ON_IT = `(leads.status_changed_at IS NULL AND leads.customer_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM lead_notes n
                  WHERE n.lead_id = leads.id AND (n.by_user_id IS NOT NULL OR n.category NOT IN ('auto', 'call')))
  AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.details->>'leadId' = leads.id::text))`;

/**
 * Of these leads, whose row just went, the ones still without a board (no new row of hers joined them) that nobody
 * worked on in the CRM are hidden: the office deleted a junk, test or duplicate row on Monday, and it leaves the CRM
 * too (R1 M5). A lead someone worked on stays, without a board. Her row coming back brings her back (the upsert).
 */
async function hideUnworked(tx: Queryable, leadIds: string[], now: Date): Promise<void> {
  if (leadIds.length === 0) return;
  await tx.query(
    `UPDATE leads SET removed_at = $2
     WHERE id = ANY($1::uuid[]) AND removed_at IS NULL AND monday_board_id IS NULL AND ${NOBODY_WORKED_ON_IT}`,
    [leadIds, now],
  );
}

// ---- One person, one lead (spec 2026-12-15, "The CRM follows the leads board") ----

/** The key of the copy's lock on writing leads: not one of the intake's keys (lead-phone:…, lead-ig:…). */
export const LEAD_WRITES_LOCK = "monday-copy-leads";

/**
 * "The copy is writing leads", until the transaction ends (R1 M2). Both copies take it first, before the intake's phone
 * locks, and the close flow's CRM write takes it alone, so that write never lands between a copy's read of the rows
 * leads followed before (withoutEarlierRows) and its insert, which would add a second lead for her closed row. The
 * intake never takes it, so it never waits in a circle with the phone locks.
 */
export async function lockLeadWrites(tx: Queryable): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [LEAD_WRITES_LOCK]);
}

/**
 * These rows without the ones a lead followed before (her old board row, or the row the close flow moved into a
 * trip): those are never a lead again. Run it after linkNewRows, which can make a row an earlier one.
 */
export async function withoutEarlierRows(tx: Queryable, leads: LeadRecord[]): Promise<LeadRecord[]> {
  if (leads.length === 0) return leads;
  const { rows } = await tx.query<{ id: string }>(
    "SELECT DISTINCT e AS id FROM leads, unnest(earlier_monday_item_ids) AS e WHERE e = ANY($1::text[])",
    [leads.map((lead) => lead.mondayItemId)],
  );
  const earlier = new Set(rows.map((row) => row.id));
  return leads.filter((lead) => !earlier.has(lead.mondayItemId));
}

/**
 * At linking, whether the office's status on her lead still counts for her new row: any change on a lead with no row
 * (the intake made her, and the row is the server's copy of the same arrival), but on a lead that followed a row
 * before (old board, row gone, or a trip) only a change made after the new row. A returning person's new row resets an
 * older one. $7 is the new row's created_at; column names are the lead's values before the UPDATE.
 */
const OFFICE_STATUS_STAYS = `(status_changed_at IS NOT NULL AND (monday_item_id IS NULL OR status_changed_at > $7::timestamptz))`;

/**
 * Joins each new row of the leads board (one no lead follows now or followed before) to the lead of the same person,
 * so the upsert updates her lead instead of adding a second one. Her lead is a live lead with the row's phone that
 * follows no row of the leads board, in this order: one with no row (the intake made her), one whose row is gone (no
 * board), one on the old board, one in a trip (a booked customer who comes back, R1 I1). Within each, the intake's
 * choice (lockLiveLeadByPhone): not archived first, then the one touched last (R1 M9). All but the first keep their
 * old row as an earlier one. Otherwise nothing: the upsert adds a lead, as before. A lead that follows another row of
 * the leads board keeps it, so two rows there with one phone are two leads.
 *
 * When the office's status stays (OFFICE_STATUS_STAYS), her row's group and label are copied onto her lead, so the
 * upsert keeps her status (UNCHANGED_SINCE_CRM) until either changes on the board. Otherwise her group is cleared, so
 * her row's status wins.
 *
 * Run it in the copy's transaction before anything else is written there. It first takes the intake's lock on every
 * new row's phone, all of them, in the intake's order (lead-intake.repository.ts). The intake takes the same lock
 * before any row lock, so an arrival at the same moment either is joined here or finds this lead, and the two never
 * wait on each other in a circle. `wholeBoard`: these are all the board's rows with a phone (the full copy, which
 * began reading at `at`), so leads whose row went are cleared first, after the locks, and a new row of hers joins her
 * lead in this same copy; those no row joined are then hidden if nobody worked on them (hideUnworked). The recent copy
 * can't see a row go; the next full copy clears it. Returns how many rows joined a lead.
 */
export async function linkNewRows(
  tx: Queryable,
  rows: LeadRecord[],
  archiveBoardId: string,
  { wholeBoard }: { wholeBoard?: { at: Date } } = {},
): Promise<number> {
  if (rows.length === 0) return 0;
  const { rows: known } = await tx.query<{ id: string }>(
    `SELECT monday_item_id AS id FROM leads WHERE monday_item_id = ANY($1::text[])
     UNION SELECT e FROM leads, unnest(earlier_monday_item_ids) AS e WHERE e = ANY($1::text[])`,
    [rows.map((row) => row.mondayItemId)],
  );
  const followed = new Set(known.map((row) => row.id));
  // A person with several new rows: her first row joins her lead.
  const fresh = rows
    .filter((row) => !followed.has(row.mondayItemId))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.mondayItemId.localeCompare(b.mondayItemId));
  await lockIntakeKeys(tx, fresh.map((row) => phoneLockKey(row.phone)));
  const gone = wholeBoard ? await clearGoneRows(tx, rows[0].mondayBoardId, rows) : [];
  let linked = 0;
  for (const row of fresh) {
    const { rows: joined } = await tx.query(
      `UPDATE leads SET
         earlier_monday_item_ids = CASE WHEN monday_item_id IS NULL THEN earlier_monday_item_ids
                                        ELSE array_append(earlier_monday_item_ids, monday_item_id) END,
         monday_group = CASE WHEN ${OFFICE_STATUS_STAYS} THEN $5::text ELSE NULL END,
         contact_status = CASE WHEN ${OFFICE_STATUS_STAYS} THEN $6::text ELSE contact_status END,
         monday_item_id = $3, monday_board_id = $4
       WHERE id = (
         SELECT id FROM leads
         WHERE phone = $1 AND removed_at IS NULL AND monday_board_id IS DISTINCT FROM $4
         ORDER BY CASE WHEN monday_item_id IS NULL THEN 0 WHEN monday_board_id IS NULL THEN 1 WHEN monday_board_id = $2 THEN 2 ELSE 3 END,
                  archived, updated_at DESC, id DESC
         LIMIT 1
       )
       RETURNING id`,
      [row.phone, archiveBoardId, row.mondayItemId, row.mondayBoardId, row.mondayGroup, row.contactStatus, row.createdAt],
    );
    linked += joined.length;
  }
  if (wholeBoard) await hideUnworked(tx, gone, wholeBoard.at);
  return linked;
}

/**
 * The close flow moved her row into a trip (a new row on the trip board; the old one is deleted): her lead follows
 * the new row, as registered, and keeps the old one as an earlier row, so its notes still show and it is never a lead
 * again. Returns her lead's id, or null when no lead follows the old row.
 *
 * It runs after Monday's delete, never waited for (monday.webhook.service.ts), so a full copy may have seen her row
 * gone first and hidden her lead (hideUnworked): she's booked, so she comes back. It takes the copy's lock alone
 * (lockLeadWrites), so it can't land between a copy's read of the earlier rows and its insert, and it gives up within
 * seconds rather than hold a connection: a lock that isn't free in 5 s, or a statement that takes 15 s, fails it. The
 * close flow then tries again a little later (CRM_FOLLOW_RETRY in monday.webhook.service.ts).
 */
export async function followClosedRow(db: Db, fromItemId: string, toItemId: string, toBoardId: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.query("SET LOCAL lock_timeout = '5s'");
    await tx.query("SET LOCAL statement_timeout = '15s'");
    await lockLeadWrites(tx);
    const { rows } = await tx.query<{ id: string }>(
      `UPDATE leads SET earlier_monday_item_ids = array_append(earlier_monday_item_ids, monday_item_id),
              monday_item_id = $2, monday_board_id = $3, status = 'registered', removed_at = NULL
       WHERE monday_item_id = $1
       RETURNING id`,
      [fromItemId, toItemId, toBoardId],
    );
    return rows[0]?.id ?? null;
  });
}

/** Adds the notes that are on these rows, and returns them. A note already saved stays, or takes the new text with `overwrite`. */
export async function addNotes(tx: Queryable, boardId: string, notes: MondayNote[], rowIds: string[], overwrite = false): Promise<MondayNote[]> {
  const onBoard = new Set(rowIds);
  const kept = notes.filter((note) => onBoard.has(note.itemId));
  if (kept.length > 0) {
    await tx.query(
      `INSERT INTO monday_notes (id, monday_item_id, board_id, at, author, body)
       SELECT r.id, r.item_id, $2, r.at, r.author, r.body
       FROM jsonb_to_recordset($1::jsonb) AS r(id text, item_id text, at timestamptz, author text, body text)
       ON CONFLICT (id) DO ${overwrite ? "UPDATE SET monday_item_id = EXCLUDED.monday_item_id, board_id = EXCLUDED.board_id, at = EXCLUDED.at, author = EXCLUDED.author, body = EXCLUDED.body" : "NOTHING"}`,
      [JSON.stringify(kept.map((note) => ({ id: note.id, item_id: note.itemId, at: note.at, author: note.author, body: note.body }))), boardId],
    );
  }
  return kept;
}

/** The note's row is a lead's, now or before: a lead stays when its row leaves the board, and so do the row's notes. */
const ROW_OF_A_LEAD = `EXISTS (SELECT 1 FROM leads l
  WHERE l.monday_item_id = monday_notes.monday_item_id OR monday_notes.monday_item_id = ANY(l.earlier_monday_item_ids))`;

/**
 * Saves the notes of rows on the board, and forgets the notes of rows no longer on it, but a lead's. Monday's
 * board feed also returns notes of rows deleted or moved off the board (leads closed into a trip):
 * those aren't added. `everyNote` is a read of every row's own notes: notes edited in Monday take
 * the new text, and notes deleted there go, on rows still on the board.
 */
export async function saveNotes(tx: Queryable, boardId: string, notes: MondayNote[], rowIds: string[], everyNote: boolean): Promise<void> {
  const kept = await addNotes(tx, boardId, notes, rowIds, everyNote);
  if (everyNote) {
    await tx.query(
      `DELETE FROM monday_notes WHERE board_id = $1 AND id <> ALL($2::text[]) AND (monday_item_id = ANY($3::text[]) OR NOT ${ROW_OF_A_LEAD})`,
      [boardId, kept.map((note) => note.id), rowIds],
    );
  } else {
    await tx.query(`DELETE FROM monday_notes WHERE board_id = $1 AND monday_item_id <> ALL($2::text[]) AND NOT ${ROW_OF_A_LEAD}`, [boardId, rowIds]);
  }
}

// ---- Trips, events and their people ----

function tripKeysOf(boardId: string): string[] {
  return [`board:${boardId}`, `month:${boardId}:%`];
}

/** Hides a board's trips that aren't in `keep`, and takes their Monday people off them (people added in the CRM stay, and return with the trip). */
async function removeTripsExcept(tx: Queryable, boardId: string, keep: string[], now: Date): Promise<void> {
  const [boardKey, monthPattern] = tripKeysOf(boardId);
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE groups SET removed_at = $4, updated_at = $4
     WHERE (monday_key = $1 OR monday_key LIKE $2) AND removed_at IS NULL AND monday_key <> ALL($3::text[])
     RETURNING id`,
    [boardKey, monthPattern, keep, now],
  );
  if (rows.length > 0) await tx.query("DELETE FROM group_members WHERE group_id = ANY($1::uuid[]) AND monday_item_id IS NOT NULL", [rows.map((row) => row.id)]);
}

/** "שרה  כהן " and "שרה כהן" are the same name. */
const sameName = "regexp_replace(btrim(first_name || ' ' || last_name), '\\s+', ' ', 'g')";

/**
 * The customer a Monday row belongs to. A row keeps the customer it was first linked to (so a
 * rename or a new phone in Monday follows her). A new row is the same person as a customer with the
 * same phone and the same name; a phone shared under another name (a mother and her daughter) is
 * someone else. Customers the copy created take the name and phone of their newest row.
 */
async function customerFor(tx: Queryable, member: MemberRecord): Promise<{ id: string; created: boolean }> {
  const { firstName, lastName } = splitName(member.name);
  const name = [firstName, lastName].filter(Boolean).join(" ");
  let id = (await tx.query<{ customer_id: string }>("SELECT customer_id FROM group_members WHERE monday_item_id = $1", [member.itemId])).rows[0]?.customer_id;
  if (!id && member.phone) {
    id = (
      await tx.query<{ id: string }>(`SELECT id FROM customers WHERE phone = $1 AND ${sameName} = $2 ORDER BY created_at, id LIMIT 1`, [member.phone, name])
    ).rows[0]?.id;
  }
  if (id) {
    await tx.query(
      `UPDATE customers SET
         first_name = CASE WHEN $4 >= updated_at THEN $2 ELSE first_name END,
         last_name = CASE WHEN $4 >= updated_at THEN $3 ELSE last_name END,
         phone = CASE WHEN $4 >= updated_at THEN COALESCE($6, phone) ELSE phone END,
         updated_at = GREATEST(updated_at, $4),
         created_at = LEAST(created_at, $5)
       WHERE id = $1 AND from_monday`,
      [id, firstName, lastName, member.updatedAt, member.createdAt, member.phone],
    );
    return { id, created: false };
  }
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO customers (first_name, last_name, phone, source, from_monday, created_at, updated_at)
     VALUES ($1, $2, $3, 'monday', true, $4, $5) RETURNING id`,
    [firstName, lastName, member.phone, member.createdAt, member.updatedAt],
  );
  return { id: rows[0].id, created: true };
}

/** Upserts a trip board's trips and their people (one membership per row), and removes what's gone from the board. Returns customers created. */
export async function saveTrips(tx: Queryable, boardId: string, trips: TripRecord[], members: MemberRecord[], now: Date): Promise<number> {
  const groupIds = new Map<string, string>();
  for (const trip of trips) {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO groups (name, short_name, kind, starts_on, ends_on, date_label, monday_key, monday_board_name, removed_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9)
       ON CONFLICT (monday_key) DO UPDATE SET
         name = EXCLUDED.name, short_name = EXCLUDED.short_name, kind = EXCLUDED.kind, starts_on = EXCLUDED.starts_on,
         ends_on = EXCLUDED.ends_on, date_label = EXCLUDED.date_label, monday_board_name = EXCLUDED.monday_board_name,
         removed_at = NULL, updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [trip.name, trip.shortName, trip.kind, trip.startsOn, trip.endsOn, trip.dateLabel, trip.mondayKey, trip.boardName, now],
    );
    groupIds.set(trip.mondayKey, rows[0].id);
  }
  await removeTripsExcept(tx, boardId, [...groupIds.keys()], now);

  let created = 0;
  const kept: string[] = [];
  for (const member of members) {
    const groupId = groupIds.get(member.tripKey);
    if (!groupId) continue;
    const customer = await customerFor(tx, member);
    if (customer.created) created += 1;
    await tx.query(
      `INSERT INTO group_members (group_id, customer_id, note, added_at, monday_item_id, monday_status, monday_passport, event_on)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (monday_item_id) WHERE monday_item_id IS NOT NULL DO UPDATE SET
         group_id = EXCLUDED.group_id, customer_id = EXCLUDED.customer_id, note = EXCLUDED.note, added_at = EXCLUDED.added_at,
         monday_status = EXCLUDED.monday_status, monday_passport = EXCLUDED.monday_passport, event_on = EXCLUDED.event_on`,
      [groupId, customer.id, member.note, member.createdAt, member.itemId, member.mondayStatus, member.mondayPassport, member.eventOn],
    );
    kept.push(member.itemId);
  }
  const [boardKey, monthPattern] = tripKeysOf(boardId);
  await tx.query(
    `DELETE FROM group_members m USING groups g
     WHERE m.group_id = g.id AND (g.monday_key = $1 OR g.monday_key LIKE $2)
       AND m.monday_item_id IS NOT NULL AND m.monday_item_id <> ALL($3::text[])`,
    [boardKey, monthPattern, kept],
  );
  return created;
}

/**
 * After a copy: customers the copy made take their lead's source (by phone), and the ones
 * Monday no longer has, with nothing of their own in the dashboard, are removed.
 */
export async function tidyCustomers(tx: Queryable): Promise<void> {
  await tx.query(
    `UPDATE customers c SET source = COALESCE(
       (SELECT l.source FROM leads l WHERE l.phone = c.phone AND l.removed_at IS NULL ORDER BY l.created_at DESC LIMIT 1),
       'monday')
     WHERE c.from_monday`,
  );
  await tx.query(
    `DELETE FROM customers c
     WHERE c.from_monday
       AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.customer_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM passports p WHERE p.customer_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM customer_notes n WHERE n.customer_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.customer_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM passport_intakes i WHERE i.customer_id = c.id)`,
  );
}

// ---- What the Import page shows ----

export interface CopyTotals {
  /** Rows on the boards the copy reads. */
  itemsFound: number;
  /** Leads from the live CRM board (every status). */
  leads: number;
  archivedLeads: number;
  /**
   * CRM rows without a phone: Instagram chats that never left a number. Rows on the lead boards that no lead follows
   * now: an old-board row whose lead moved to a new row counts here too while it is still on the old board.
   */
  withoutPhone: number;
  customers: number;
  /** Trips and challah months. */
  groups: number;
  /** Monday rows of a customer already counted (the same phone and name on another row). */
  duplicatesMerged: number;
  notes: number;
}

export async function copyTotals(db: Queryable): Promise<CopyTotals> {
  const { rows } = await db.query<Record<keyof CopyTotals, string | number>>(
    `SELECT
       (SELECT COALESCE(sum(items), 0) FROM monday_boards WHERE removed_at IS NULL) AS "itemsFound",
       (SELECT count(*) FROM leads WHERE removed_at IS NULL AND NOT archived) AS leads,
       (SELECT count(*) FROM leads WHERE removed_at IS NULL AND archived) AS "archivedLeads",
       (SELECT COALESCE(sum(items), 0) FROM monday_boards WHERE removed_at IS NULL AND kind IN ('crm', 'crm-archive'))
         - (SELECT count(*) FROM leads l JOIN monday_boards b ON b.id = l.monday_board_id
            WHERE l.removed_at IS NULL AND b.removed_at IS NULL AND b.kind IN ('crm', 'crm-archive')) AS "withoutPhone",
       (SELECT count(*) FROM customers) AS customers,
       (SELECT count(*) FROM groups WHERE monday_key IS NOT NULL AND removed_at IS NULL) AS groups,
       (SELECT count(*) - count(DISTINCT customer_id) FROM group_members WHERE monday_item_id IS NOT NULL) AS "duplicatesMerged",
       (SELECT count(*) FROM monday_notes) AS notes`,
  );
  const totals = rows[0];
  return Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, Math.max(0, Number(value))])) as unknown as CopyTotals;
}
