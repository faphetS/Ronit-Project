import { getDb } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import type { CallInput, ReceiveLeadInput } from "./lead-intake.types.js";

/**
 * Saves the CRM couldn't take, kept in the server's local SQLite until the worker replays them (spec 2026-12-14, "When
 * the CRM can't be reached"). Storage only, so the intake service and the worker can both use it without a cycle.
 */
export type IntakeKind = "receive" | "call" | "summary" | "no-summary";

/** A call's AI summary for its note ("summary"), or the word that none came ("no-summary"). */
export interface SummaryInput {
  callId: string;
  summary?: string;
}

export interface RetryRow {
  id: number;
  kind: IntakeKind;
  payload: string;
  attempts: number;
  created_at: string;
}

const ERROR_MAX = 500;

/** SQLite's own time text (UTC "YYYY-MM-DD HH:MM:SS"), so it compares as text with datetime('now'). */
export function sqliteTime(at: Date): string {
  return at.toISOString().slice(0, 19).replace("T", " ");
}

export function queueIntake(kind: IntakeKind, payload: ReceiveLeadInput | CallInput | SummaryInput, error: string): void {
  const result = getDb()
    .prepare("INSERT INTO lead_intake_retry (kind, payload, last_error) VALUES (?, ?, ?)")
    .run(kind, JSON.stringify(payload), error.slice(0, ERROR_MAX));
  logger.warn({ kind, retryId: Number(result.lastInsertRowid) }, "Lead saved for retry");
}

/** Rows due by now that haven't been given up, oldest first. */
export function dueRetries(now: Date, limit: number): RetryRow[] {
  return getDb()
    .prepare(
      `SELECT id, kind, payload, attempts, created_at FROM lead_intake_retry
       WHERE gave_up_at IS NULL AND next_attempt_at <= ?
       ORDER BY id LIMIT ?`,
    )
    .all(sqliteTime(now), limit) as RetryRow[];
}

export function retryDone(id: number): void {
  getDb().prepare("DELETE FROM lead_intake_retry WHERE id = ?").run(id);
}

export function retryFailed(id: number, error: string, nextAttemptAt: Date): void {
  getDb()
    .prepare("UPDATE lead_intake_retry SET attempts = attempts + 1, last_error = ?, next_attempt_at = ? WHERE id = ?")
    .run(error.slice(0, ERROR_MAX), sqliteTime(nextAttemptAt), id);
}

/** Kept, not deleted: a person recovers it by hand. */
export function retryGaveUp(id: number, error: string, now: Date): void {
  getDb()
    .prepare("UPDATE lead_intake_retry SET attempts = attempts + 1, last_error = ?, gave_up_at = ? WHERE id = ?")
    .run(error.slice(0, ERROR_MAX), sqliteTime(now), id);
}

/** A call still on the list has no note yet, so its summary has to wait too. */
export function isCallQueued(callId: string): boolean {
  const row = getDb()
    .prepare(
      "SELECT 1 FROM lead_intake_retry WHERE kind = 'call' AND gave_up_at IS NULL AND json_extract(payload, '$.callId') = ? LIMIT 1",
    )
    .get(callId);
  return row !== undefined;
}
