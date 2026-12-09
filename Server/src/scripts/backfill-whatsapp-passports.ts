/**
 * One-off: files the passport photos customers sent on Ronit's WhatsApp before the passport intake was
 * linked, as far back as WhatsApp still keeps the files (about 30 days). Read-only on WhatsApp: it lists
 * the chats, reads their history and downloads photos. Nothing is sent, marked read or changed there.
 *
 *   docker compose exec crm node dist/scripts/backfill-whatsapp-passports.js --since 2026-11-10 --dry-run
 *   docker compose exec crm node dist/scripts/backfill-whatsapp-passports.js --since 2026-11-10
 *
 * --since    the first day to read, in Israel time
 * --until    read up to this moment (ISO time); at most 10 minutes before the run, since newer photos
 *            are the live intake's
 * --dry-run  count only: nothing downloaded, read or changed
 * --chats N  only the first N chats of the list
 *
 * Prints counts only: never a name, a number or a passport's details. Needs what the live intake needs
 * (PASSPORTS_ENABLED, PASSPORTS_WHATSAPP test or live, PASSPORT_FILES_KEY, GREENAPI_*, DATABASE_URL,
 * OPENROUTER_API_KEY), a linked phone, and GreenAPI's settings right.
 * Spec: docs/superpowers/specs/2026-12-10-passport-whatsapp-backfill-design.md
 *
 * Lives in src/ because only src/ is compiled into the Docker image. It must not import server.ts or
 * anything that starts a cron or a listener.
 */
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { logger } from "../config/logger.js";
import { closeCrmDb, getCrmDb } from "../config/pg.js";
import { greenApiFromEnv } from "../domains/passports/greenapi-client.js";
import { createGreenApiPhotoSource, greenApiPhotoSettingsFromEnv } from "../domains/passports/greenapi-photos.js";
import { settingsProblems } from "../domains/passports/greenapi-puller.js";
import { intakeDepsFromEnv } from "../domains/passports/passport.intake.service.js";
import { runBackfill } from "../domains/passports/whatsapp-backfill.js";
import { AppError, ValidationError } from "../lib/errors.js";
import { israelMoment } from "../lib/israel-time.js";

/** Photos newer than this are the live intake's to read. */
const LIVE_MARGIN_MS = 10 * 60_000;
const USAGE = "Usage: backfill-whatsapp-passports --since <YYYY-MM-DD> [--until <ISO time>] [--dry-run] [--chats <N>]";

export interface BackfillCliOptions {
  since: Date;
  until: Date;
  dryRun: boolean;
  maxChats: number | undefined;
}

export function parseCliArgs(argv: string[], now: Date): BackfillCliOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      since: { type: "string" },
      until: { type: "string" },
      "dry-run": { type: "boolean" },
      chats: { type: "string" },
    },
    strict: true,
  });
  if (!values.since || !/^\d{4}-\d{2}-\d{2}$/.test(values.since)) throw new ValidationError(`${USAGE} (--since is a day: 2026-11-10)`);
  const since = israelMoment(values.since, "00:00");
  const latest = new Date(now.getTime() - LIVE_MARGIN_MS);
  const asked = values.until === undefined ? latest : new Date(values.until);
  if (Number.isNaN(asked.getTime())) throw new ValidationError(`${USAGE} (--until is an ISO time)`);
  const until = asked > latest ? latest : asked;
  if (Number.isNaN(since.getTime()) || since >= until) throw new ValidationError(`${USAGE} (--since must be before --until)`);
  let maxChats: number | undefined;
  if (values.chats !== undefined) {
    maxChats = Number(values.chats);
    if (!Number.isInteger(maxChats) || maxChats < 1) throw new ValidationError(`${USAGE} (--chats is a whole number from 1)`);
  }
  return { since, until, dryRun: values["dry-run"] === true, maxChats };
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2), new Date());
  const settings = greenApiPhotoSettingsFromEnv();
  if (!settings) {
    throw new AppError(503, "The WhatsApp passport intake is off (PASSPORTS_ENABLED, PASSPORTS_WHATSAPP, PASSPORT_FILES_KEY, GREENAPI_*)", "INTAKE_OFF");
  }
  const client = greenApiFromEnv();
  if (!client) throw new AppError(503, "GREENAPI_* is not set", "GREENAPI_NOT_CONFIGURED");
  const state = await client.getStateInstance();
  if (state !== "authorized") throw new AppError(503, `GreenAPI isn't linked to the phone (${state})`, "GREENAPI_NOT_LINKED");
  const problems = settingsProblems(await client.getSettings());
  if (problems.length > 0) throw new AppError(503, `GreenAPI's settings would show on WhatsApp: ${problems.join("; ")}`, "GREENAPI_SETTINGS");
  const db = getCrmDb();
  if (!db) throw new AppError(503, "DATABASE_URL is not set", "CRM_DB_NOT_CONFIGURED");
  try {
    logger.info(
      { since: options.since.toISOString(), until: options.until.toISOString(), dryRun: options.dryRun, maxChats: options.maxChats ?? null },
      "WhatsApp passport import starting: read-only on WhatsApp",
    );
    const counts = await runBackfill(
      {
        intake: intakeDepsFromEnv(db),
        client,
        source: createGreenApiPhotoSource(client),
        allowedNumbers: settings.allowedNumbers,
        report: (progress) => logger.info(progress, "WhatsApp passport import: progress"),
      },
      options,
    );
    if (counts.stoppedEarly) {
      logger.warn(counts, "WhatsApp passport import: stopped early, readings kept failing; run it again once the AI answers");
      process.exitCode = 1;
    } else {
      logger.info(counts, options.dryRun ? "WhatsApp passport import: dry run done, nothing changed" : "WhatsApp passport import: done");
    }
  } finally {
    await closeCrmDb();
  }
}

// Only when run directly (node dist/scripts/backfill-whatsapp-passports.js), never on import.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    logger.error({ err }, "WhatsApp passport import failed");
    process.exitCode = 1;
  });
}
