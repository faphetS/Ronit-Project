/**
 * The sandbox's sending, in place of the server's greetings crons (src/domains/greetings/greetings.cron.ts):
 * the same tick every 5 seconds instead of every minute, and WhatsApp's verdicts checked every 10 seconds
 * instead of every 5 minutes (the stand-in's webhook usually says first). Built from the server's own
 * pieces, so a message goes out here the way it goes out there, through the channel the settings give,
 * which run.ts checked is the stand-in Zernio.
 */
import { env } from "../src/config/env.js";
import { logger } from "../src/config/logger.js";
import type { Db } from "../src/config/pg.js";
import { greetingsChannelFromEnv } from "../src/domains/greetings/greetings.channels.js";
import { runGreetingsTick } from "../src/domains/greetings/greetings.cron.js";
import { mediaLink } from "../src/domains/greetings/message-media.js";
import type { SenderDeps } from "../src/domains/greetings/outbox.sender.js";
import { isQuietTime } from "../src/domains/greetings/quiet-times.js";
import { refreshWaitingTemplates } from "../src/domains/greetings/whatsapp-templates.js";
import { zernioFromEnv } from "../src/domains/greetings/zernio.client.js";
import { isAllowed } from "../src/domains/whatsapp/uman-welcome.service.js";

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
  repeat("greetings tick", TICK_MS, () => runGreetingsTick(deps));
  repeat("WhatsApp templates", TEMPLATE_CHECK_MS, () => refreshWaitingTemplates({ db, zernio, now: () => new Date() }));
  return { toggles, quietNow: () => isQuietTime(new Date()) };
}
