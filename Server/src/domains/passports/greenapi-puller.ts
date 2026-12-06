import { logger } from "../../config/logger.js";
import type { Queryable } from "../../config/pg.js";
import type { GreenApiClient, GreenApiSettings } from "./greenapi-client.js";
import { photoFromNotification, storeGreenApiPhoto, type GreenApiPhotoSettings, type PassReason } from "./greenapi-photos.js";

/**
 * Pulls GreenAPI's queue of notifications. Each photo to read is stored for the photo worker, and only
 * then is the notification deleted from the queue. Nothing is read while GreenAPI's settings would show
 * anything on WhatsApp, and the link to Ronit's phone is watched.
 * Spec: docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md ("How it works" 1 and 6).
 */

/** How long one pull waits for a notification. */
const WAIT_SECONDS = 20;
/** The waits after failed pulls in a row: 30 s, then 1, 2 and 5 minutes, 5 at most. */
export const BACKOFF_MS = [30_000, 60_000, 120_000, 300_000];
/** How often the link and the settings are checked. */
const CHECK_EVERY_MS = 10 * 60_000;
/** How often the counts of notifications passed over are logged. */
const COUNTS_EVERY_MS = 3_600_000;

/**
 * What's wrong with GreenAPI's settings, one line each; empty when nothing would show on WhatsApp.
 * The server only reads them: they're set by hand in GreenAPI's console.
 */
export function settingsProblems(settings: GreenApiSettings): string[] {
  const problems: string[] = [];
  if (settings.markIncomingMessagesReaded !== "no") problems.push('markIncomingMessagesReaded must be "no", or customers see blue ticks Ronit never gave');
  if (settings.keepOnlineStatus !== "no") problems.push('keepOnlineStatus must be "no", or Ronit shows as online all day');
  const webhookSet = typeof settings.webhookUrl === "string" ? settings.webhookUrl.trim() !== "" : settings.webhookUrl != null;
  if (webhookSet) problems.push("webhookUrl must be empty, or GreenAPI pushes notifications instead of queueing them");
  if (settings.incomingWebhook !== "yes") problems.push('incomingWebhook must be "yes", or no incoming message reaches the queue');
  return problems;
}

export type PullOutcome = "empty" | "stored" | "duplicate" | "hourly-cap" | PassReason;

export interface PullDeps {
  client: Pick<GreenApiClient, "receiveNotification" | "deleteNotification">;
  db: Queryable;
  settings: GreenApiPhotoSettings;
  now: () => Date;
  /** How long a pull waits for a notification; 20 s unless set. */
  waitSeconds?: number;
}

/**
 * One pull: waits for a notification, stores it when it's a photo to read, then deletes it from
 * GreenAPI's queue. When storing fails, the notification stays queued and comes back on a later pull.
 */
export async function pullOnce(deps: PullDeps): Promise<PullOutcome> {
  const notification = await deps.client.receiveNotification(deps.waitSeconds ?? WAIT_SECONDS);
  if (!notification) return "empty";
  const result = photoFromNotification(notification.body, deps.settings, deps.now());
  const outcome = "photo" in result ? await storeGreenApiPhoto(deps.db, result.photo, deps.now()) : result.passed;
  await deps.client.deleteNotification(notification.receiptId);
  return outcome;
}

export interface PullerDeps extends PullDeps {
  client: Pick<GreenApiClient, "receiveNotification" | "deleteNotification" | "getSettings" | "getStateInstance">;
  /** Starts the photo worker after a photo is stored. */
  photosArrived: () => void;
  /** Waits; it ends early when the puller stops. Tests pass their own. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface Puller {
  /** Resolves when the loop has ended. */
  ended: Promise<void>;
  /** Stops after the pull in progress; resolves when the loop has ended. */
  stop(): Promise<void>;
}

function sleepUnlessStopped(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

function codeOf(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : err instanceof Error ? err.name : "unknown";
}

/** Starts the pull loop. It reads only while GreenAPI's settings pass, and checks them and the link every 10 minutes. */
export function startGreenApiPuller(deps: PullerDeps): Puller {
  const sleep = deps.sleep ?? sleepUnlessStopped;
  const stopping = new AbortController();
  let settingsPass: boolean | null = null;
  let link: string | null = null;
  let checkedAt = Number.NEGATIVE_INFINITY;
  let failures = 0;
  const passedOver = new Map<string, number>();
  let countsAt = deps.now().getTime();

  async function check(): Promise<void> {
    const state = await deps.client.getStateInstance();
    if (state !== link) {
      if (state === "authorized") logger.info(link === null ? "GreenAPI is linked to Ronit's WhatsApp" : "GreenAPI is linked to Ronit's WhatsApp again");
      else logger.error({ state }, "GreenAPI is not linked to Ronit's WhatsApp: no passport photo arrives until the phone is linked again");
      link = state;
    }
    const problems = settingsProblems(await deps.client.getSettings());
    const pass = problems.length === 0;
    if (pass !== settingsPass) {
      if (pass) logger.info("GreenAPI settings checked, nothing shows on WhatsApp: reading passport photos, read-only");
      else logger.error({ problems }, "GreenAPI settings would show activity on WhatsApp: no passport photo is read until they're fixed in GreenAPI's console");
      settingsPass = pass;
    }
    checkedAt = deps.now().getTime();
  }

  function count(outcome: PullOutcome): void {
    if (outcome === "empty" || outcome === "stored") return;
    if (outcome === "hourly-cap") logger.warn("A chat sent over 20 photos this hour: the rest are passed over");
    passedOver.set(outcome, (passedOver.get(outcome) ?? 0) + 1);
    const at = deps.now().getTime();
    if (at - countsAt >= COUNTS_EVERY_MS) {
      logger.info({ passedOver: Object.fromEntries(passedOver) }, "GreenAPI notifications passed over (counts only)");
      passedOver.clear();
      countsAt = at;
    }
  }

  async function loop(): Promise<void> {
    while (!stopping.signal.aborted) {
      try {
        if (deps.now().getTime() - checkedAt >= CHECK_EVERY_MS) await check();
        if (!settingsPass) {
          await sleep(CHECK_EVERY_MS, stopping.signal);
          continue;
        }
        const outcome = await pullOnce(deps);
        failures = 0;
        if (outcome === "stored") deps.photosArrived();
        count(outcome);
      } catch (err) {
        const delay = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!;
        failures += 1;
        logger.warn({ code: codeOf(err), failures, retryInSeconds: delay / 1000 }, "GreenAPI pull failed: trying again");
        await sleep(delay, stopping.signal);
      }
    }
  }

  const ended = loop();
  return {
    ended,
    stop() {
      stopping.abort();
      return ended;
    },
  };
}
