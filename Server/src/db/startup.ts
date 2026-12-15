import { logger } from "../config/logger.js";
import { getCrmDb, type Db } from "../config/pg.js";
import { startGreetingsCrons } from "../domains/greetings/greetings.cron.js";
import { carryOverInstagramMemory } from "../domains/leads-intake/lead-intake.carry-over.js";
import { startMondayCopy } from "../domains/monday-copy/monday-copy.cron.js";
import { startPassportCrons } from "../domains/passports/passports.cron.js";
import { migrate } from "./migrate.js";

let ready: Promise<Db | null> | null = null;
/** When the CRM last couldn't be reached or a migration failed; null otherwise. */
let failedAt: number | null = null;

/** After a failure, the first call this long after it tries the CRM again, so a CRM that's down at boot isn't off until a restart. */
export const CRM_RETRY_AFTER_MS = 60_000;

/**
 * The one-time carry-over (lead-intake.carry-over.ts): Instagram ids onto CRM leads, and the held Instagram leads into
 * the CRM; the server's own Instagram memory stays as it is. A failure is logged
 * and the database is still handed out; the carry-over isn't marked done, so it runs again at the next start.
 */
async function carryOverOnce(db: Db): Promise<void> {
  try {
    await carryOverInstagramMemory(db);
  } catch (err) {
    logger.error({ err }, "CRM leads carry-over failed; it runs again at the next start");
  }
}

/**
 * The CRM database once its migrations are applied and the carry-over has run, or null when DATABASE_URL is not set,
 * the database is down or a migration failed. Never rejects. Both run once per process; anything that needs the CRM
 * tables (the crons, sign-in, the lead intake) waits on the same promise, so no lead is read or written before the
 * carry-over is done. When the database was down or a migration failed, the first call a minute later tries again
 * (without DATABASE_URL it stays off).
 */
export function crmDatabase(): Promise<Db | null> {
  if (failedAt !== null && Date.now() - failedAt >= CRM_RETRY_AFTER_MS) {
    failedAt = null;
    ready = null;
  }
  ready ??= (async () => {
    const db = getCrmDb();
    if (!db) {
      logger.info("CRM database off — DATABASE_URL not set");
      return null;
    }
    try {
      const applied = await migrate(db);
      logger.info({ applied }, "CRM database ready");
    } catch (err) {
      logger.error(
        { err },
        "CRM database unavailable or a migration failed — tried again in a minute; the passport, greeting and copy crons wait for a restart",
      );
      failedAt = Date.now();
      return null;
    }
    await carryOverOnce(db);
    return db;
  })();
  return ready;
}

/**
 * Uses this database instead of DATABASE_URL's: for the passport sandbox, which keeps its CRM in
 * PGlite. Call it before anything asks crmDatabase() for the database. The carry-over runs here too.
 */
export function useCrmDatabase(db: Db): void {
  failedAt = null;
  ready = migrate(db).then(
    async () => {
      await carryOverOnce(db);
      return db;
    },
    (err: unknown) => {
      logger.error({ err }, "CRM database migration failed");
      return null;
    },
  );
}

/**
 * Brings up the CRM database and its automations. Never throws: without the database, the
 * passport and greeting crons simply don't start, and every other flow in the server runs
 * as before.
 */
export async function startCrmAutomations(): Promise<void> {
  const db = await crmDatabase();
  if (!db) return;
  startPassportCrons(db);
  startGreetingsCrons(db);
  startMondayCopy(db);
}
