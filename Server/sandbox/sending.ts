/**
 * The sandbox's sending, in place of the server's greetings crons (src/domains/greetings/greetings.cron.ts):
 * the same tick every 5 seconds instead of every minute, and the WhatsApp templates job every 10 seconds
 * instead of every 5 minutes. That job makes the 8 ready templates at the stand-in Zernio (on the first start
 * and after "Reset everything"), re-checks them, and asks after templates in review; the stand-in's webhook
 * usually says first. Built from the server's own pieces, so a message goes out here the way it goes out
 * there, through the channel the settings give, which run.ts checked is the stand-in Zernio.
 */
import { env } from "../src/config/env.js";
import { logger } from "../src/config/logger.js";
import type { Db } from "../src/config/pg.js";
import { greetingsChannelFromEnv } from "../src/domains/greetings/greetings.channels.js";
import { runGreetingsTick } from "../src/domains/greetings/greetings.cron.js";
import { mediaLink } from "../src/domains/greetings/message-media.js";
import type { SenderDeps } from "../src/domains/greetings/outbox.sender.js";
import { isQuietTime } from "../src/domains/greetings/quiet-times.js";
import { runTemplateChecks, type ReadyTemplateDeps } from "../src/domains/greetings/ready-templates.js";
import { zernioFromEnv } from "../src/domains/greetings/zernio.client.js";
import { isAllowed } from "../src/domains/whatsapp/uman-welcome.service.js";
import { SAMPLE_FILES_DIR } from "./config.js";

export const TICK_MS = 5_000;
export const TEMPLATE_CHECK_MS = 10_000;

export interface SandboxSending {
  /**
   * keepQuietTimes off (the default): messages go out at any hour, so the flow can be tried whenever.
   * On: Israel's quiet times hold them, as on the server.
   */
  toggles: { keepQuietTimes: boolean };
  /** Whether it's a quiet time in Israel now. */
  quietNow(): boolean;
  /**
   * Runs work between two runs of the WhatsApp templates job, never during one. "Reset everything" goes
   * through it, so no run makes or adopts templates against a CRM and a stand-in that are half reset.
   */
  betweenTemplateChecks<T>(work: () => Promise<T>): Promise<T>;
}

/** Runs one piece of work at a time, in the order asked. A failure goes to its own caller and doesn't stop the next. */
export function oneAtATime(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const run = last.then(work);
    last = run.catch(() => undefined);
    return run;
  };
}

/** Runs a job, waits, and runs it again: never two at once. A failure is logged, and the next run goes ahead. */
function repeat(label: string, ms: number, job: () => Promise<unknown>): void {
  const run = async () => {
    try {
      await job();
    } catch (err) {
      logger.error({ err }, `Sandbox: ${label} failed`);
    }
    setTimeout(() => void run(), ms);
  };
  setTimeout(() => void run(), ms);
}

export function startSandboxSending(db: Db): SandboxSending {
  const zernio = zernioFromEnv();
  const channel = greetingsChannelFromEnv();
  // run.ts checked the settings; this makes sure they gave the stand-in Zernio, not a dry run or the gateway.
  if (!zernio || channel.name !== "zernio") throw new Error("the stand-in Zernio isn't the greetings channel");
  const toggles = { keepQuietTimes: false };
  const deps: SenderDeps = {
    db,
    channel,
    isAllowed,
    maxPerRun: env.GREETINGS_MAX_PER_RUN,
    pacingMs: env.GREETINGS_PACING_MS,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    quiet: (at) => toggles.keepQuietTimes && isQuietTime(at),
    dailyLimit: env.GREETINGS_DAILY_LIMIT,
    mediaLink: (token) => mediaLink(env.MEDIA_PUBLIC_URL, token),
  };
  // The server's templates job, with the sandbox's files: the samples from the repo, stored in the sandbox's
  // media folder and served at its own address, where the stand-in fetches them.
  const ready: ReadyTemplateDeps = {
    db,
    zernio,
    language: env.ZERNIO_TEMPLATE_LANGUAGE,
    senderName: env.MESSAGES_SENDER_NAME,
    mediaDir: env.MESSAGE_MEDIA_DIR,
    mediaPublicUrl: env.MEDIA_PUBLIC_URL,
    samplesDir: SAMPLE_FILES_DIR,
    now: () => new Date(),
  };
  const templateChecks = oneAtATime();
  repeat("greetings tick", TICK_MS, () => runGreetingsTick(deps));
  repeat("WhatsApp templates", TEMPLATE_CHECK_MS, () => templateChecks(() => runTemplateChecks(ready)));
  return { toggles, quietNow: () => isQuietTime(new Date()), betweenTemplateChecks: templateChecks };
}
