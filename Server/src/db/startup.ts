import { logger } from "../config/logger.js";
import { getCrmDb, type Db } from "../config/pg.js";
import { startGreetingsCrons } from "../domains/greetings/greetings.cron.js";
import { carryOverInstagramMemory } from "../domains/leads-intake/lead-intake.carry-over.js";
import { startMondayCopy } from "../domains/monday-copy/monday-copy.cron.js";
import { startPassportCrons } from "../domains/passports/passports.cron.js";
import { migrate } from "./migrate.js";

let ready: Promise<Db | null> | null = null;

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
 * carry-over is done.
 */
export function crmDatabase(): Promise<Db | null> {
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
      logger.error({ err }, "CRM database unavailable or a migration failed — passports, greetings and sign-in stay off");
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
