import type { Db } from "../../config/pg.js";
import { logger } from "../../config/logger.js";
import { crmDatabase } from "../../db/startup.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import {
  dueRetries,
  isCallQueued,
  retryDone,
  retryFailed,
  retryGaveUp,
  type RetryRow,
  type SummaryInput,
} from "./lead-intake.retry-list.js";
import { addCallSummary, markCallSummaryMissing, saveCall, saveReceivedLead } from "./lead-intake.service.js";
import type { CallInput, ReceiveLeadInput } from "./lead-intake.types.js";

export { queueIntake } from "./lead-intake.retry-list.js";

/**
 * Replays what the CRM couldn't take (spec 2026-12-14, "When the CRM can't be reached"). Replaying is safe: receiveLead
 * finds the same person again by phone or Instagram id, and a call's note is unique by call id. The server's Instagram
 * memory keeps its Monday row ids, so a replay touches only the CRM.
 */

const BATCH = 100;
const GIVE_UP_MS = 7 * 24 * 60 * 60_000;
const MAX_WAIT_MINUTES = 60;

/** The wait after a row's n-th failure: 1, 2, 4 … minutes, at most an hour. */
export function retryWaitMinutes(attempts: number): number {
  return Math.min(2 ** Math.max(attempts - 1, 0), MAX_WAIT_MINUTES);
}

function sqliteDate(text: string): Date {
  return new Date(`${text.replace(" ", "T")}Z`);
}

async function replay(db: Db, row: RetryRow): Promise<void> {
  if (row.kind === "summary" || row.kind === "no-summary") {
    const { callId, summary } = JSON.parse(row.payload) as SummaryInput;
    // Each row backs off on its own clock, so a call that failed a few times can be due after its summary. Its note
    // comes with the call: until the call is written, the summary stays on the list (when both are due, id order runs
    // the call first).
    if (isCallQueued(callId)) throw new Error("Its call waits on the retry list");
    if (row.kind === "summary") await addCallSummary(callId, summary ?? "", { db });
    else await markCallSummaryMissing(callId, { db });
    return;
  }
  if (row.kind === "call") {
    const call = JSON.parse(row.payload) as Omit<CallInput, "at"> & { at: string };
    await saveCall(db, { ...call, at: new Date(call.at) });
    return;
  }
  const input = JSON.parse(row.payload) as Omit<ReceiveLeadInput, "arrivedAt"> & { arrivedAt?: string };
  await saveReceivedLead(db, { ...input, arrivedAt: input.arrivedAt ? new Date(input.arrivedAt) : undefined });
}

/** Replays the due rows, oldest first. A row still failing 7 days after it was saved is marked and kept for a person. */
export async function drainIntakeRetries(now: Date = new Date()): Promise<{ replayed: number; failed: number; gaveUp: number }> {
  const counts = { replayed: 0, failed: 0, gaveUp: 0 };
  const rows = dueRetries(now, BATCH);
  if (rows.length === 0) return counts;
  const db = await crmDatabase();
  for (const row of rows) {
    try {
      if (!db) throw new Error("CRM database unreachable");
      await replay(db, row);
      retryDone(row.id);
      counts.replayed++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (now.getTime() - sqliteDate(row.created_at).getTime() >= GIVE_UP_MS) {
        retryGaveUp(row.id, message, now);
        logger.error({ retryId: row.id }, "Lead could not be saved to the CRM after 7 days — manual recovery needed");
        counts.gaveUp++;
      } else {
        retryFailed(row.id, message, new Date(now.getTime() + retryWaitMinutes(row.attempts + 1) * 60_000));
        counts.failed++;
      }
    }
  }
  logger.info(counts, "Lead retry list replayed");
  return counts;
}

/** Every minute, whatever else is on. Started from src/server.ts. */
export function startLeadIntakeRetryCron(): void {
  scheduleExclusive("* * * * *", "Lead intake retry", async () => {
    await drainIntakeRetries();
  });
}
