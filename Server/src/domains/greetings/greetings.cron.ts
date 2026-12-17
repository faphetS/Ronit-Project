import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { isAllowed } from "../whatsapp/uman-welcome.service.js";
import { queueBirthdayGreetings } from "./birthdays.service.js";
import { greetingsChannelFromEnv } from "./greetings.channels.js";
import { completeFinishedCampaigns, queueDueCampaigns } from "./holidays.service.js";
import { mediaLink } from "./message-media.js";
import { dropLateBirthdayGreetings, dropLateHolidayGreetings, failInterruptedSends } from "./outbox.repository.js";
import { needsTemplates, sendDueMessages, type SenderDeps } from "./outbox.sender.js";
import { isQuietTime } from "./quiet-times.js";
import { READY_SAMPLES_DIR, runTemplateChecks, type ReadyTemplateDeps } from "./ready-templates.js";
import { zernioFromEnv } from "./zernio.client.js";

/**
 * One minute's work: queue campaigns whose time has come, fail sends a dead run left behind, drop
 * holiday and birthday greetings whose day is over, send what's due, and close campaigns with nothing left.
 * senderName is the ready templates' sender (MESSAGES_SENDER_NAME), for the history of what each custom message said.
 */
export async function runGreetingsTick(deps: SenderDeps, senderName = env.MESSAGES_SENDER_NAME): Promise<void> {
  const queued = await queueDueCampaigns(deps.db, deps.now(), senderName);
  const interrupted = await failInterruptedSends(deps.db, deps.now());
  const late = (await dropLateHolidayGreetings(deps.db, deps.now())) + (await dropLateBirthdayGreetings(deps.db, deps.now()));
  const sends = await sendDueMessages(deps);
  const completed = await completeFinishedCampaigns(deps.db, deps.now());
  if (queued || interrupted || late || sends.sent || sends.failed || sends.skipped || sends.retried || completed) {
    logger.info({ queued, interrupted, late, ...sends, completed, channel: deps.channel.name }, "Greetings tick");
  }
}

export function startGreetingsCrons(db: Db): void {
  startTemplateChecks(db);
  if (!env.GREETINGS_ENABLED) {
    logger.info("Greetings off (GREETINGS_ENABLED=false)");
    return;
  }
  const deps: SenderDeps = {
    db,
    channel: greetingsChannelFromEnv(),
    isAllowed,
    maxPerRun: env.GREETINGS_MAX_PER_RUN,
    pacingMs: env.GREETINGS_PACING_MS,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    quiet: isQuietTime,
    dailyLimit: env.GREETINGS_DAILY_LIMIT,
    mediaLink: (token) => mediaLink(env.MEDIA_PUBLIC_URL, token),
  };

  scheduleExclusive("* * * * *", "greetings tick", () => runGreetingsTick(deps));
  scheduleExclusive("5 * * * *", "birthday greetings", async () => {
    const queued = await queueBirthdayGreetings(db, new Date(), { templates: needsTemplates(deps.channel) });
    if (queued > 0) logger.info({ queued }, "Birthday greetings queued");
  });

  logger.info(
    { channel: deps.channel.name },
    "Greetings crons scheduled (every minute: holiday queue + outbox; hourly at :05: birthdays) Asia/Jerusalem",
  );
}

/**
 * WhatsApp's templates, every 5 minutes, whenever Zernio is connected: the 8 ready templates are made and re-read
 * hourly, and Meta's verdicts on templates in review are read. Ronit prepares and approves messages before sending is
 * switched on. The webhook usually says first.
 */
function startTemplateChecks(db: Db): void {
  const zernio = zernioFromEnv();
  if (!zernio) {
    logger.info("WhatsApp templates off (ZERNIO_API_KEY or ZERNIO_WHATSAPP_ACCOUNT_ID not set)");
    return;
  }
  const deps: ReadyTemplateDeps = {
    db,
    zernio,
    language: env.ZERNIO_TEMPLATE_LANGUAGE,
    senderName: env.MESSAGES_SENDER_NAME,
    mediaDir: env.MESSAGE_MEDIA_DIR,
    mediaPublicUrl: env.MEDIA_PUBLIC_URL,
    samplesDir: READY_SAMPLES_DIR,
    now: () => new Date(),
  };
  scheduleExclusive("*/5 * * * *", "WhatsApp templates", () => runTemplateChecks(deps));
}
