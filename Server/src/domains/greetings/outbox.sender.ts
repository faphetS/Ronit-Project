import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { optedOutNumbers } from "./opt-outs.js";
import { campaignStopped, claimDueMessages, markFailed, markSent, markSkipped, requeue } from "./outbox.repository.js";

/** `retry`: nothing went out (WhatsApp's API was busy), so the message can wait its turn again. */
export type SendResult = { ok: true; providerMessageId: string | null } | { ok: false; error: string; retry?: boolean };

/** A template Meta approved, with one value per {{n}}. */
export interface TemplateMessage {
  name: string;
  language: string;
  params: string[];
  /** The public link of the template's picture, video or PDF, for a template that has one. */
  headerLink?: string;
}

/** How a greeting leaves: as text (the gateway), or as an approved template (Zernio). */
export interface WhatsAppChannel {
  name: string;
  /** A dry-run channel sends nothing: its messages are logged and marked skipped. */
  dryRun: boolean;
  /** Plain text. Missing on a channel that sends only templates. */
  sendText?(to: string, text: string): Promise<SendResult>;
  sendTemplate?(to: string, template: TemplateMessage): Promise<SendResult>;
}

/** WhatsApp's own API sends only approved templates: greetings are queued for it only once theirs is approved. */
export function needsTemplates(channel: WhatsAppChannel): boolean {
  return !channel.dryRun && !channel.sendText;
}

export interface SenderDeps {
  db: Db;
  channel: WhatsAppChannel;
  /** RONIT_WA_ALLOWED_NUMBERS: the one switch for every real WhatsApp send. */
  isAllowed: (msisdn: string) => boolean;
  maxPerRun: number;
  pacingMs: number;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  /** Quiet times, when nothing goes out (isQuietTime). */
  quiet: (at: Date) => boolean;
  /** GREETINGS_DAILY_LIMIT: different numbers messaged in any 24 hours, across every kind. */
  dailyLimit: number;
  /** A file's public link from its token (MEDIA_PUBLIC_URL), or null when this server can't serve files. */
  mediaLink: (token: string) => string | null;
}

export interface SendRunResult {
  sent: number;
  failed: number;
  skipped: number;
  /** Put back in the queue, nothing sent: WhatsApp's API was busy, or a quiet time started mid-run. */
  retried: number;
}

/** How long a message waits when WhatsApp's API was busy. */
export const RETRY_AFTER_MS = 10 * 60_000;

async function birthdaysEnabled(db: Db): Promise<boolean> {
  const { rows } = await db.query<{ enabled: boolean }>("SELECT enabled FROM birthday_settings");
  return rows[0]?.enabled ?? false;
}

/** Sends the messages that are due, at most maxPerRun, pausing pacingMs between real sends. */
export async function sendDueMessages(deps: SenderDeps): Promise<SendRunResult> {
  const claimed = await claimDueMessages(deps.db, deps.now(), deps.maxPerRun, { quiet: deps.quiet, dailyLimit: deps.dailyLimit });
  const result: SendRunResult = { sent: 0, failed: 0, skipped: 0, retried: 0 };
  if (claimed.length === 0) return result;

  // Birthdays switched off after a greeting was queued: it doesn't go out.
  const birthdaysOn = claimed.some((message) => message.kind === "birthday") ? await birthdaysEnabled(deps.db) : true;

  // Someone who opted out after their message was queued gets nothing, ads and greetings alike.
  const optedOut = await optedOutNumbers(deps.db);

  let sentBefore = false;
  for (const message of claimed) {
    if (message.kind === "birthday" && !birthdaysOn) {
      await markSkipped(deps.db, message.id, "birthdays-off");
      result.skipped += 1;
      continue;
    }
    if (optedOut.has(message.to_phone)) {
      await markSkipped(deps.db, message.id, "opted-out");
      result.skipped += 1;
      continue;
    }
    if (deps.channel.dryRun) {
      logger.info({ messageId: message.id, to: message.to_phone, textLen: message.body.length }, "Greeting dry run — not sent");
      await markSkipped(deps.db, message.id, "dry-run");
      result.skipped += 1;
      continue;
    }
    // Custom messages only ever go out as approved templates on WhatsApp's own API: never as plain text.
    if (message.kind === "custom" && !(message.template && deps.channel.sendTemplate)) {
      await markSkipped(deps.db, message.id, "needs-zernio");
      result.skipped += 1;
      continue;
    }
    if (!deps.isAllowed(message.to_phone)) {
      await markSkipped(deps.db, message.id, "not-allowed");
      result.skipped += 1;
      continue;
    }

    let template = message.template;
    if (template && message.mediaToken) {
      const link = deps.mediaLink(message.mediaToken);
      if (!link) {
        await markFailed(deps.db, message.id, "no-media-link");
        result.failed += 1;
        continue;
      }
      template = { ...template, headerLink: link };
    }

    if (sentBefore && deps.pacingMs > 0) await deps.sleep(deps.pacingMs);
    // A message skipped or put back below costs no pause; the next real send waits after the last real one.
    sentBefore = false;

    // Time passed since the claim: a Stop or a quiet time may have arrived. Re-check right before sending.
    if (message.kind === "custom" && (await campaignStopped(deps.db, message.id))) {
      await markSkipped(deps.db, message.id, "stopped");
      result.skipped += 1;
      continue;
    }
    if (deps.quiet(deps.now())) {
      await requeue(deps.db, message.id, deps.now(), "quiet-time");
      result.retried += 1;
      continue;
    }
    sentBefore = true;

    let outcome: SendResult;
    try {
      const { channel } = deps;
      outcome =
        template && channel.sendTemplate
          ? await channel.sendTemplate(message.to_phone, template)
          : channel.sendText
            ? await channel.sendText(message.to_phone, message.body)
            : { ok: false, error: "no-template" };
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (outcome.ok) {
      await markSent(deps.db, message.id, outcome.providerMessageId, deps.now());
      result.sent += 1;
    } else if (outcome.retry) {
      // Nothing went out: it waits its turn again, never twice in the same run.
      await requeue(deps.db, message.id, new Date(deps.now().getTime() + RETRY_AFTER_MS), outcome.error);
      result.retried += 1;
    } else {
      await markFailed(deps.db, message.id, outcome.error);
      result.failed += 1;
      logger.warn({ messageId: message.id, channel: deps.channel.name, error: outcome.error }, "Greeting send failed");
    }
  }
  return result;
}
