import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { AppError, NotFoundError, ValidationError } from "../../lib/errors.js";
import { fileKeyFromBase64, openFile, sealFile } from "../../lib/file-box.js";
import { readPassportPhoto, type PassportReading } from "../../lib/passport-reader.js";
import { toMsisdn } from "../whatsapp/whatsapp.gateway.js";
import { decideMatch, type MatchCandidate, type MatchDecision } from "./passport.match.js";
import { verifyReading, type PersonName, type Verification, type VerifiedPassport } from "./passport.verify.js";

export type IntakeStatus = "received" | "matched" | "new-card" | "needs-review" | "unreadable" | "not-passport" | "failed";

/** What a WhatsApp sender is told: thanks, or a request for a clearer photo. */
export type IntakeReply = "received" | "unreadable";

/**
 * Thanks for a passport filed, or waiting for the office to say whose it is; a request for a
 * clearer photo when it can't be read; nothing for anything else, or for the ingest script.
 */
export function replyFor(source: PassportPhoto["source"], status: IntakeStatus): IntakeReply | null {
  if (source !== "whatsapp") return null;
  if (status === "matched" || status === "new-card" || status === "needs-review") return "received";
  if (status === "unreadable") return "unreadable";
  return null;
}

export interface IntakeDeps {
  db: Db;
  /** Where photos are kept, one encrypted file per intake (0600, in a 0700 folder). */
  filesDir: string;
  /** PASSPORT_FILES_KEY: photos are saved encrypted under it; without it none is saved. */
  filesKey: Buffer | null;
  readPhoto: (image: Buffer, mimeType: string) => Promise<PassportReading>;
  minConfidence: number;
  now: () => Date;
  /**
   * Whether a WhatsApp sender's reply is recorded (thanks, or a request for a clearer photo). Only true
   * records one: phase 1 reads through GreenAPI and sends nothing, so nothing waits to go out.
   */
  recordReplies?: boolean;
  /**
   * Whether a filed passport gives its card the sender's number: a missing number filled in, a new card
   * made with it. True unless false. The import of older photos files without it, then adds the number
   * only where one number sent one person's passports.
   */
  fillSenderPhone?: boolean;
  /**
   * The business's own WhatsApp numbers (Ronit's phones; digits with the country code). A passport she forwards
   * from one of them is filed like any other, but that number never goes on a card and never picks one.
   */
  ownNumbers?: ReadonlySet<string>;
}

/** A photo someone sent, as the WhatsApp connection (or the ingest script) hands it over. */
export interface PassportPhoto {
  source: "whatsapp" | "script";
  /** The provider's message id; a second delivery of the same id is ignored. */
  externalId: string | null;
  /** Digits with the country code, no plus, as toMsisdn gives. */
  senderPhone: string | null;
  senderName: string | null;
  receivedAt: Date;
  image: Buffer;
  mimeType: string;
}

export interface IntakeOutcome {
  intakeId: string;
  status: IntakeStatus;
  /** A code the dashboard words in Hebrew or English, e.g. "no-match" or "mrz-unverified". */
  reason: string | null;
  customerId: string | null;
}

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

// Serializes matching, so two photos of a new person processed at once make one card, not two.
const MATCH_LOCK_KEY = 4_215_012;

interface IntakeRow {
  id: string;
  source: "whatsapp" | "script";
  sender_phone: string | null;
  /** When the customer sent the photo. */
  received_at: Date;
  photo_path: string | null;
  photo_mime: string;
  status: IntakeStatus;
  reason: string | null;
  customer_id: string | null;
}

/**
 * An intake being filed, with whether its reply is recorded, whether its card gets the sender's number, and whether
 * it came from one of the business's own numbers (then the number neither goes on a card nor picks one).
 */
type FilingIntake = IntakeRow & { recordReply: boolean; fillPhone: boolean; fromOwnNumber: boolean };

/**
 * An intake's outcome, whether its photo stays (only a passport now on a card, or one waiting for the office),
 * and the photo of the passport it replaced on its card, which no card shows any more.
 */
interface Filed {
  outcome: IntakeOutcome;
  keepPhoto: boolean;
  replacedPhoto?: string | null;
}

let filesKey: Buffer | null | undefined;

/** PASSPORT_FILES_KEY, checked once: null (with an error in the log) when it's missing or not 32 bytes. */
export function passportFilesKeyFromEnv(): Buffer | null {
  if (filesKey !== undefined) return filesKey;
  filesKey = null;
  if (env.PASSPORT_FILES_KEY) {
    try {
      filesKey = fileKeyFromBase64(env.PASSPORT_FILES_KEY);
    } catch (err) {
      logger.error({ err }, "PASSPORT_FILES_KEY is not 32 bytes of base64 — no passport photo will be saved");
    }
  }
  return filesKey;
}

/**
 * PASSPORTS_OWN_NUMBERS as numbers the intake compares with a sender's (9725XXXXXXXX): separated by commas, each
 * written with or without +972, spaces, dashes or a leading 0. Anything that isn't a number is left out.
 */
export function parseOwnNumbers(raw: string): Set<string> {
  return new Set(
    raw
      .split(/[,;\n]+/)
      .filter((part) => /\d/.test(part))
      .map(toMsisdn)
      .filter((digits) => /^\d{6,15}$/.test(digits)),
  );
}

/** The dependencies the server and the ingest script use. */
export function intakeDepsFromEnv(db: Db): IntakeDeps {
  return {
    db,
    filesDir: env.PASSPORT_FILES_DIR,
    filesKey: passportFilesKeyFromEnv(),
    readPhoto: readPassportPhoto,
    minConfidence: env.PASSPORT_MIN_CONFIDENCE,
    now: () => new Date(),
    ownNumbers: parseOwnNumbers(env.PASSPORTS_OWN_NUMBERS),
  };
}

/**
 * Saves a photo and processes it: the AI reads it, the MRZ is checked, and the passport goes
 * into a customer card or to review. A photo whose message id was already received is not
 * processed again; its earlier outcome is returned.
 */
export async function receivePassportPhoto(deps: IntakeDeps, photo: PassportPhoto): Promise<IntakeOutcome> {
  if (!PHOTO_TYPES.has(photo.mimeType)) throw new ValidationError(`Unsupported passport photo type: ${photo.mimeType}`);
  if (!deps.filesKey) {
    throw new AppError(503, "PASSPORT_FILES_KEY is not set — passport photos are never saved unencrypted", "PASSPORT_FILES_KEY_MISSING");
  }

  if (photo.externalId) {
    const existing = await findIntakeByExternalId(deps.db, photo.source, photo.externalId);
    if (existing) return outcomeOf(existing);
  }

  const intakeId = randomUUID();
  // Encrypted at rest and keyed to this intake; decrypted only in memory, for the AI.
  const fileName = `${intakeId}.sealed`;
  await mkdir(deps.filesDir, { recursive: true, mode: 0o700 });
  await writeFile(join(deps.filesDir, fileName), sealFile(photo.image, deps.filesKey, intakeId), { mode: 0o600 });

  const inserted = await deps.db.query<{ id: string }>(
    `INSERT INTO passport_intakes (id, source, external_id, sender_phone, sender_name, received_at, photo_path, photo_mime)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (source, external_id) DO NOTHING
     RETURNING id`,
    [intakeId, photo.source, photo.externalId, photo.senderPhone, photo.senderName, photo.receivedAt, fileName, photo.mimeType],
  );
  if (inserted.rows.length === 0) {
    // The same message arrived twice at once and the other delivery won.
    await rm(join(deps.filesDir, fileName), { force: true });
    const existing = await findIntakeByExternalId(deps.db, photo.source, photo.externalId ?? "");
    if (!existing) throw new NotFoundError("Passport intake");
    return outcomeOf(existing);
  }

  return processIntake(deps, intakeId);
}

/** Reads and files one intake. A failure is recorded on the intake (retried later), not thrown. */
export async function processIntake(deps: IntakeDeps, intakeId: string): Promise<IntakeOutcome> {
  const { rows } = await deps.db.query<IntakeRow>(
    `UPDATE passport_intakes SET attempts = attempts + 1, updated_at = now()
     WHERE id = $1 AND status IN ('received', 'failed')
     RETURNING id, source, sender_phone, received_at, photo_path, photo_mime, status, reason, customer_id`,
    [intakeId],
  );
  const intake = rows[0];
  if (!intake) {
    // Already filed (or unknown): report what it is, don't process it again.
    const { rows: existing } = await deps.db.query<IntakeRow>(
      `SELECT id, source, sender_phone, received_at, photo_path, photo_mime, status, reason, customer_id
       FROM passport_intakes WHERE id = $1`,
      [intakeId],
    );
    if (!existing[0]) throw new NotFoundError("Passport intake");
    return outcomeOf(existing[0]);
  }

  let filed: Filed;
  try {
    if (!deps.filesKey) throw new Error("PASSPORT_FILES_KEY is not set");
    if (!intake.photo_path) throw new Error("The photo is no longer kept");
    const image = openFile(await readFile(join(deps.filesDir, intake.photo_path)), deps.filesKey, intake.id);
    const reading = await deps.readPhoto(image, intake.photo_mime);
    const verification = verifyReading(reading, deps.now(), deps.minConfidence);
    const fromOwnNumber = intake.sender_phone !== null && (deps.ownNumbers?.has(intake.sender_phone) ?? false);
    filed = await deps.db.transaction((tx) =>
      fileIntake(
        tx,
        { ...intake, recordReply: deps.recordReplies === true, fillPhone: deps.fillSenderPhone !== false, fromOwnNumber },
        reading,
        verification,
      ),
    );
    logger.info({ intakeId, status: filed.outcome.status, reason: filed.outcome.reason }, "Passport intake processed");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await deps.db.query(
      `UPDATE passport_intakes SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1`,
      [intakeId, message.slice(0, 500)],
    );
    logger.warn({ err, intakeId }, "Passport intake failed — will retry");
    return { intakeId, status: "failed", reason: null, customerId: null };
  }
  // The photo of an unreadable passport, of something else, or of a passport older than its card's isn't kept.
  if (!filed.keepPhoto) {
    await dropPhoto(deps, intake).catch((err: unknown) => logger.warn({ err, intakeId }, "Passport photo not deleted"));
  }
  // Nor is the photo of the passport this one replaced on its card.
  if (filed.replacedPhoto) {
    await dropReplacedPhoto(deps, filed.replacedPhoto).catch((err: unknown) => logger.warn({ err, intakeId }, "Replaced passport photo not deleted"));
  }
  return filed.outcome;
}

async function dropPhoto(deps: IntakeDeps, intake: IntakeRow): Promise<void> {
  if (intake.photo_path) await rm(join(deps.filesDir, intake.photo_path), { force: true });
  await deps.db.query("UPDATE passport_intakes SET photo_path = NULL, updated_at = now() WHERE id = $1", [intake.id]);
}

async function dropReplacedPhoto(deps: IntakeDeps, photoPath: string): Promise<void> {
  await rm(join(deps.filesDir, photoPath), { force: true });
  await deps.db.query("UPDATE passport_intakes SET photo_path = NULL, updated_at = now() WHERE photo_path = $1", [photoPath]);
}

/** How many times the server tries to read an intake. One still failed after that is left as failed. */
export const INTAKE_MAX_ATTEMPTS = 3;

/**
 * Processes intakes that failed, or that were saved but never finished (the process died),
 * up to maxAttempts each. Returns how many it tried.
 */
export async function retryPendingIntakes(
  deps: IntakeDeps,
  options: { maxAttempts?: number; olderThanMs?: number; limit?: number } = {},
): Promise<number> {
  const { maxAttempts = INTAKE_MAX_ATTEMPTS, olderThanMs = 120_000, limit = 10 } = options;
  const cutoff = new Date(deps.now().getTime() - olderThanMs);
  const { rows } = await deps.db.query<{ id: string }>(
    `SELECT id FROM passport_intakes
     WHERE status IN ('received', 'failed') AND attempts < $1 AND updated_at < $2
     ORDER BY updated_at
     LIMIT $3`,
    [maxAttempts, cutoff, limit],
  );
  for (const { id } of rows) await processIntake(deps, id);
  return rows.length;
}

async function findIntakeByExternalId(db: Queryable, source: string, externalId: string): Promise<IntakeRow | null> {
  const { rows } = await db.query<IntakeRow>(
    `SELECT id, source, sender_phone, received_at, photo_path, photo_mime, status, reason, customer_id
     FROM passport_intakes WHERE source = $1 AND external_id = $2`,
    [source, externalId],
  );
  return rows[0] ?? null;
}

function outcomeOf(intake: IntakeRow): IntakeOutcome {
  return { intakeId: intake.id, status: intake.status, reason: intake.reason, customerId: intake.customer_id };
}

async function fileIntake(tx: Queryable, intake: FilingIntake, reading: PassportReading, verification: Verification): Promise<Filed> {
  if (verification.kind === "not-passport") {
    // Nothing kept from the reading: a photo of an ID card would hold an ID number.
    return { outcome: await finishIntake(tx, intake, "not-passport", "not-a-passport", null, null), keepPhoto: false };
  }
  if (verification.kind === "review") {
    // Nothing kept from the reading either: it couldn't be read well enough to trust any of it.
    return { outcome: await finishIntake(tx, intake, "unreadable", verification.reason, null, null), keepPhoto: false };
  }

  await tx.query("SELECT pg_advisory_xact_lock($1)", [MATCH_LOCK_KEY]);
  const passport = verification.passport;
  const { rows: candidates } = await tx.query<MatchCandidate>(
    `SELECT id, first_name AS "firstName", last_name AS "lastName",
            first_name_latin AS "firstNameLatin", last_name_latin AS "lastNameLatin", phone
     FROM customers`,
  );
  const decision = decideMatch(
    { hebrewName: fullName(passport.hebrew), latinName: fullName(passport.latin) },
    // Ronit's own number says nothing about whose passport it is.
    intake.fromOwnNumber ? null : intake.sender_phone,
    candidates,
  );
  return applyDecision(tx, intake, reading, passport, decision);
}

async function applyDecision(
  tx: Queryable,
  intake: FilingIntake,
  reading: PassportReading,
  passport: VerifiedPassport,
  decision: MatchDecision,
): Promise<Filed> {
  if (decision.kind === "needs-review") {
    return { outcome: await finishIntake(tx, intake, "needs-review", decision.reason, null, { reading, candidateIds: decision.candidateIds }), keepPhoto: true };
  }

  // The sender's number goes on the card, unless this intake files without it (the import of older photos) or it is
  // one of the business's own numbers (Ronit forwarding someone's passport).
  const senderPhone = intake.fillPhone && !intake.fromOwnNumber ? intake.sender_phone : null;
  let customerId: string;
  if (decision.kind === "matched") {
    customerId = decision.customerId;
    // Fill in what the card lacks; never overwrite what the office entered.
    await tx.query(
      `UPDATE customers SET
         phone = COALESCE(phone, $2),
         first_name_latin = COALESCE(first_name_latin, $3),
         last_name_latin = COALESCE(last_name_latin, $4),
         updated_at = now()
       WHERE id = $1`,
      [customerId, senderPhone, passport.latin?.first ?? null, passport.latin?.last ?? null],
    );
  } else {
    const shown = shownName(passport);
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO customers (first_name, last_name, first_name_latin, last_name_latin, phone, source)
       VALUES ($1, $2, $3, $4, $5, 'whatsapp')
       RETURNING id`,
      [shown?.first ?? "", shown?.last ?? "", passport.latin?.first ?? null, passport.latin?.last ?? null, senderPhone],
    );
    customerId = rows[0]!.id;
  }

  // The card's photo now (the match lock keeps it from changing), deleted once a newer passport replaces it.
  const { rows: current } = await tx.query<{ photo_path: string | null }>("SELECT photo_path FROM passports WHERE customer_id = $1", [customerId]);
  const previousPhoto = current[0]?.photo_path ?? null;

  // Dated by when the customer sent it. A passport older than the card's (an older photo, imported late) doesn't replace it.
  const saved = await tx.query(
    `INSERT INTO passports (customer_id, number, nationality, sex, birth_date, issue_date, expiry_date, photo_path, received_via, received_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (customer_id) DO UPDATE SET
       number = EXCLUDED.number,
       nationality = EXCLUDED.nationality,
       sex = EXCLUDED.sex,
       birth_date = EXCLUDED.birth_date,
       issue_date = EXCLUDED.issue_date,
       expiry_date = EXCLUDED.expiry_date,
       photo_path = EXCLUDED.photo_path,
       received_via = EXCLUDED.received_via,
       received_at = EXCLUDED.received_at,
       updated_at = now()
     WHERE passports.received_at <= EXCLUDED.received_at
     RETURNING customer_id`,
    [
      customerId,
      passport.number,
      passport.nationality,
      passport.sex,
      passport.birthDate,
      passport.issueDate,
      passport.expiryDate,
      intake.photo_path,
      intake.source === "whatsapp" ? "whatsapp" : "manual",
      intake.received_at,
    ],
  );
  const onCard = saved.rows.length > 0;
  if (onCard) {
    await tx.query(
      `INSERT INTO audit_log (action, customer_id, details) VALUES ('passport-received', $1, $2::text::jsonb)`,
      [customerId, JSON.stringify({ via: intake.source, intakeId: intake.id })],
    );
  }

  const status = decision.kind === "matched" ? "matched" : "new-card";
  const extracted = decision.kind === "new-card" ? { reading, phoneOwnerId: decision.phoneOwnerId } : { reading };
  return {
    outcome: await finishIntake(tx, intake, status, decision.reason, customerId, extracted),
    keepPhoto: onCard,
    replacedPhoto: onCard && previousPhoto !== intake.photo_path ? previousPhoto : null,
  };
}

async function finishIntake(
  tx: Queryable,
  intake: FilingIntake,
  status: IntakeStatus,
  reason: string,
  customerId: string | null,
  extracted: Record<string, unknown> | null,
): Promise<IntakeOutcome> {
  // JSON passed as text and cast, which node-postgres and PGlite both read the same way.
  await tx.query(
    `UPDATE passport_intakes
     SET status = $2, reason = $3, customer_id = $4, extracted = $5::text::jsonb, reply = $6, last_error = NULL, updated_at = now()
     WHERE id = $1`,
    [intake.id, status, reason, customerId, extracted === null ? null : JSON.stringify(extracted), intake.recordReply ? replyFor(intake.source, status) : null],
  );
  return { intakeId: intake.id, status, reason, customerId };
}

/** The name a card shows for a passport: its Hebrew name, or its Latin name in title case. */
export function shownName(passport: VerifiedPassport): PersonName | null {
  return passport.hebrew ?? titleCaseName(passport.latin);
}

function fullName(name: PersonName | null): string | null {
  return name ? `${name.first} ${name.last}` : null;
}

/** "ANNA MARIA" → "Anna Maria", for a card that only has the passport's Latin name. */
function titleCaseName(name: PersonName | null): PersonName | null {
  if (!name) return null;
  const titleCase = (value: string) =>
    value.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_match, separator: string, letter: string) => separator + letter.toUpperCase());
  return { first: titleCase(name.first), last: titleCase(name.last) };
}
