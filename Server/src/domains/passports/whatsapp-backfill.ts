import { logger } from "../../config/logger.js";
import type { Queryable } from "../../config/pg.js";
import type { GreenApiClient, GreenApiHistoryMessage } from "./greenapi-client.js";
import { photosFromHistory, type HistoryWindow } from "./greenapi-history.js";
import { PRIVATE_CHAT, type GreenApiPhoto } from "./greenapi-photos.js";
import { processIntake, receivePassportPhoto, type IntakeDeps, type IntakeOutcome } from "./passport.intake.service.js";
import type { PhotoSource } from "./photo-worker.js";

/**
 * The one-off import of passports that customers sent on WhatsApp before the intake was linked: every
 * private chat's history, the photos sent inside the window, filed through the live intake. Read-only
 * on WhatsApp: it lists chats, reads their history and downloads photos, and nothing else.
 * Spec: docs/superpowers/specs/2026-12-10-passport-whatsapp-backfill-design.md
 */

export interface BackfillDeps {
  /** The live intake's dependencies. The import records no reply and files without the sender's number. */
  intake: IntakeDeps;
  client: Pick<GreenApiClient, "getChats" | "getChatHistory">;
  source: PhotoSource;
  /** Test mode's senders (digits with the country code); null reads everyone, as in live mode. */
  allowedNumbers: ReadonlySet<string> | null;
  /** Waits between GreenAPI calls and before retries. Tests pass one that doesn't wait. */
  sleep?: (ms: number) => Promise<void>;
  /** Progress every 100 chats: counts only. */
  report?: (counts: BackfillCounts) => void;
}

export interface BackfillOptions extends HistoryWindow {
  /** Count only: nothing downloaded, read or changed. */
  dryRun: boolean;
  /** Only the first chats of the list. */
  maxChats?: number;
}

export interface BackfillCounts {
  /** Private chats whose history was read. */
  chats: number;
  /** Chats whose history couldn't be read, three times over. */
  chatErrors: number;
  chatsWithPhotos: number;
  /** Photos sent inside the window. */
  photos: number;
  /** Stored or filed before: not read again. */
  known: number;
  /** Not downloaded (WhatsApp no longer has the file, or the download failed): nothing stored, so a later run tries again. */
  notDownloaded: number;
  matched: number;
  newCards: number;
  needsReview: number;
  unreadable: number;
  notPassport: number;
  /** Readings that still failed after two more tries: left for the server's retries. */
  readingFailed: number;
  /** Numbers whose passports were all one person's: that card got the number. */
  numbersAdded: number;
  /** Numbers that sent several people's passports: no card got them. */
  sharedNumbers: number;
}

/** A pause between GreenAPI calls, so the import never crowds the live intake's pulls. */
const PAUSE_MS = 300;
const FIRST_PAGE = 500;
const LARGEST_PAGE = 16_000;
const HISTORY_TRIES = 3;
/** More tries for a reading that failed (the AI didn't answer), right away. */
const MORE_READING_TRIES = 2;
const READING_RETRY_MS = 10_000;
const REPORT_EVERY = 100;

function emptyCounts(): BackfillCounts {
  return {
    chats: 0,
    chatErrors: 0,
    chatsWithPhotos: 0,
    photos: 0,
    known: 0,
    notDownloaded: 0,
    matched: 0,
    newCards: 0,
    needsReview: 0,
    unreadable: 0,
    notPassport: 0,
    readingFailed: 0,
    numbersAdded: 0,
    sharedNumbers: 0,
  };
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Goes through the chats in the list's order, and through each chat's photos oldest first. */
export async function runBackfill(deps: BackfillDeps, options: BackfillOptions): Promise<BackfillCounts> {
  const sleep = deps.sleep ?? wait;
  const counts = emptyCounts();
  const chats = (await deps.client.getChats()).flatMap((chat) => {
    const phone = PRIVATE_CHAT.exec(chat.id)?.[1];
    // Groups, statuses and anything else are never read.
    if (!phone) return [];
    if (deps.allowedNumbers && !deps.allowedNumbers.has(phone)) return [];
    return [{ chatId: chat.id, phone }];
  });

  for (const chat of chats.slice(0, options.maxChats ?? chats.length)) {
    await sleep(PAUSE_MS);
    const history = await readHistory(deps, chat.chatId, options.since, sleep);
    if (!history) {
      counts.chatErrors += 1;
      continue;
    }
    counts.chats += 1;
    const photos = photosFromHistory(chat.chatId, history, options);
    if (photos.length > 0) {
      counts.chatsWithPhotos += 1;
      counts.photos += photos.length;
      if (options.dryRun) {
        for (const photo of photos) if (await isKnown(deps.intake.db, photo.messageKey)) counts.known += 1;
      } else {
        await importChat(deps, chat.phone, photos, counts, sleep);
      }
    }
    if (counts.chats % REPORT_EVERY === 0) deps.report?.({ ...counts });
  }
  return counts;
}

/** A chat's history back to the window's start: a bigger page while the page is full and still inside the window. Null after three failures. */
async function readHistory(
  deps: BackfillDeps,
  chatId: string,
  since: Date,
  sleep: (ms: number) => Promise<void>,
): Promise<GreenApiHistoryMessage[] | null> {
  for (let count = FIRST_PAGE; ; count *= 2) {
    const messages = await withTries(() => deps.client.getChatHistory(chatId, count), sleep);
    if (!messages) return null;
    const oldest = messages.reduce((min, message) => (typeof message.timestamp === "number" && message.timestamp < min ? message.timestamp : min), Infinity);
    const more = messages.length >= count && oldest * 1000 >= since.getTime() && count < LARGEST_PAGE;
    if (!more) return messages;
  }
}

async function withTries<T>(call: () => Promise<T>, sleep: (ms: number) => Promise<void>): Promise<T | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call();
    } catch (err) {
      // The code only: the chat's id is a phone number.
      const code = (err as { code?: unknown } | null)?.code;
      if (attempt >= HISTORY_TRIES) {
        logger.warn({ code: typeof code === "string" ? code : "unknown" }, "A chat's history wasn't read — skipped");
        return null;
      }
      await sleep(5_000 * attempt);
    }
  }
}

/** Files one chat's photos, then gives its number to the card when all its passports are one person's. */
async function importChat(
  deps: BackfillDeps,
  phone: string,
  photos: GreenApiPhoto[],
  counts: BackfillCounts,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  const intake: IntakeDeps = { ...deps.intake, recordReplies: false, fillSenderPhone: false };
  let filed = false;
  // A photo still to read may be someone else's passport: then the number waits for a later run.
  let unfinished = false;
  for (const photo of photos) {
    if (await isKnown(intake.db, photo.messageKey)) {
      counts.known += 1;
      continue;
    }
    let download: Awaited<ReturnType<PhotoSource["downloadPhoto"]>>;
    try {
      download = await deps.source.downloadPhoto({ mediaRef: photo.downloadUrl, chatId: photo.chatId, messageId: photo.messageId });
    } catch {
      counts.notDownloaded += 1;
      unfinished = true;
      continue;
    }
    let outcome = await receivePassportPhoto(intake, {
      source: "whatsapp",
      externalId: photo.messageKey,
      senderPhone: photo.senderPhone,
      senderName: photo.senderName,
      receivedAt: photo.sentAt,
      image: download.bytes,
      mimeType: download.mimeType,
    });
    for (let retry = 0; outcome.status === "failed" && retry < MORE_READING_TRIES; retry += 1) {
      await sleep(READING_RETRY_MS);
      outcome = await processIntake(intake, outcome.intakeId);
    }
    await recordPhoto(intake.db, photo, outcome.intakeId, intake.now());
    tally(counts, outcome);
    if (outcome.status === "matched" || outcome.status === "new-card") filed = true;
    // A reading still to come, or a passport the office has to place, may be someone else's.
    if (outcome.status === "failed" || outcome.status === "received" || outcome.status === "needs-review") unfinished = true;
  }
  if (filed && !unfinished) await giveNumber(intake.db, phone, counts);
}

/** Stored by the live intake, or filed already. */
async function isKnown(db: Queryable, messageKey: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM whatsapp_photos WHERE message_key = $1
     UNION ALL
     SELECT 1 FROM passport_intakes WHERE source = 'whatsapp' AND external_id = $1
     LIMIT 1`,
    [messageKey],
  );
  return rows.length > 0;
}

/**
 * The photo's row, as the live intake keeps one: done, with its intake, and no link. It's dated by when
 * the photo was sent, so the live intake's limit of photos per chat per hour never counts imported ones.
 */
async function recordPhoto(db: Queryable, photo: GreenApiPhoto, intakeId: string, at: Date): Promise<void> {
  await db.query(
    `INSERT INTO whatsapp_photos (message_key, channel, chat_id, message_id, sender_phone, sender_name, media_ref, mime_type, sent_at, status, attempts, next_try_at, intake_id, created_at, updated_at)
     VALUES ($1, 'greenapi', $2, $3, $4, $5, '', $6, $7, 'done', 1, $8, $9, $7, $8)
     ON CONFLICT (message_key) DO NOTHING`,
    [photo.messageKey, photo.chatId, photo.messageId, photo.senderPhone, photo.senderName, photo.mimeType, photo.sentAt, at, intakeId],
  );
}

function tally(counts: BackfillCounts, outcome: IntakeOutcome): void {
  switch (outcome.status) {
    case "matched":
      counts.matched += 1;
      break;
    case "new-card":
      counts.newCards += 1;
      break;
    case "needs-review":
      counts.needsReview += 1;
      break;
    case "unreadable":
      counts.unreadable += 1;
      break;
    case "not-passport":
      counts.notPassport += 1;
      break;
    default:
      counts.readingFailed += 1;
  }
}

/**
 * When every passport ever filed from this number (by the import or the live intake) is one person's,
 * that card gets the number if it has none. A number that sent several people's passports goes on no card.
 */
async function giveNumber(db: Queryable, phone: string, counts: BackfillCounts): Promise<void> {
  const { rows } = await db.query<{ customer_id: string }>(
    `SELECT DISTINCT customer_id FROM passport_intakes
     WHERE source = 'whatsapp' AND sender_phone = $1 AND status IN ('matched', 'new-card') AND customer_id IS NOT NULL`,
    [phone],
  );
  if (rows.length !== 1) {
    counts.sharedNumbers += 1;
    return;
  }
  const updated = await db.query("UPDATE customers SET phone = $2, updated_at = now() WHERE id = $1 AND phone IS NULL RETURNING id", [rows[0]!.customer_id, phone]);
  counts.numbersAdded += updated.rows.length;
}
