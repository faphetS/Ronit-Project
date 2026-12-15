import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { gql } from "../monday/monday.client.js";
import { COPY_SCHEDULE, copyFromMonday, copyIfStale, copyRecentLeads, type CopyDeps } from "./monday-copy.service.js";

/** The recent leads: every 10 minutes, day and night, off the hour when the full copy runs. One Monday call each, of 1,000 a day. */
const RECENT_LEADS_SCHEDULE = "5-55/10 * * * *";
/** After Monday's notice, the row's phone, service and notes still come in one by one. */
const NOTICE_WAIT_MS = 5_000;

/** Set while the copy is on. */
let noticeDeps: CopyDeps | null = null;
let waiting = false;

/** The copy's dependencies on this server: the CRM database and Monday through monday.client.ts. */
export function copyDepsFromEnv(db: Db): CopyDeps {
  return {
    db,
    gql,
    boards: { crm: env.MONDAY_BOARD_CRM_ID, archive: env.MONDAY_BOARD_CRM_ARCHIVE_ID },
    now: () => new Date(),
  };
}

/**
 * Monday's notice that a lead was added, or that its phone or service changed: the recent leads are
 * copied a few seconds later, once for notices that come together. Nothing while the copy is off.
 */
export function leadChangedInMonday(): void {
  const deps = noticeDeps;
  if (!deps || waiting) return;
  waiting = true;
  setTimeout(() => {
    waiting = false;
    void copyRecentLeads(deps);
  }, NOTICE_WAIT_MS);
}

/**
 * Copies Monday every 2 hours from 07:00 to 23:00 Israel time, and at startup when the last copy is
 * stale; the recent leads every 10 minutes, and on Monday's notices.
 */
export function startMondayCopy(db: Db): void {
  if (!env.MONDAY_COPY_ENABLED) {
    logger.info("Monday copy off (MONDAY_COPY_ENABLED=false)");
    return;
  }
  const deps = copyDepsFromEnv(db);
  scheduleExclusive(COPY_SCHEDULE, "Monday copy", async () => {
    await copyFromMonday(deps, "schedule");
  });
  scheduleExclusive(RECENT_LEADS_SCHEDULE, "Monday copy of recent leads", async () => {
    await copyRecentLeads(deps);
  });
  noticeDeps = deps;
  void copyIfStale(deps).catch((err: unknown) => logger.error({ err }, "Monday copy at startup failed"));
  logger.info({ schedule: COPY_SCHEDULE, recentLeads: RECENT_LEADS_SCHEDULE }, "Monday copy scheduled (Asia/Jerusalem)");
}
