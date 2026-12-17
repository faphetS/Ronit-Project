import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { adFooter } from "./custom-text.js";
import { MESSAGE_TOKENS } from "./greetings.tokens.js";
import { MEDIA_COLUMNS, mediaLink, storeMedia, type MediaKind, type MediaRow, type MediaType } from "./message-media.js";
import { applyTemplateStatus, moveOnDecidedCampaigns, refreshWaitingTemplates, templateValue } from "./whatsapp-templates.js";
import type { TemplateStatus, ZernioClient } from "./zernio.client.js";

/**
 * Ready templates: 8 WhatsApp templates Meta approves once, each with a slot for the office's text, so a custom
 * message never waits on Meta again. Two wordings, an advertisement and a plain update, each as text only and with a
 * picture, a video or a PDF above the text. Meta approved these exact words: a new wording gets new names
 * (READY_VERSION "v2") and one new review, never an edit.
 * Spec: docs/superpowers/specs/2026-12-17-ready-templates-design.md
 */

/** In every ready template's name. */
export const READY_VERSION = "v1";

/**
 * The most a message's text may hold, counted as written: flattened, placeholders not yet filled. With the wording
 * around it, it stays within WhatsApp's 1,024 characters for any normal name.
 */
export const READY_TEXT_LIMIT = 800;

/** {{1}} for someone without a first name: "שלום רב,". */
export const NO_NAME_GREETING = "רב";

/** The first name Meta's reviewers see, and the office's tests. */
export const READY_SAMPLE_NAME = "שרה";

/** One of the 8: the wording, and the kind of file above the text (null for text only). */
export interface ReadyVariant {
  isAd: boolean;
  kind: MediaKind | null;
}

export const READY_VARIANTS: readonly ReadyVariant[] = [
  { isAd: true, kind: null },
  { isAd: true, kind: "image" },
  { isAd: true, kind: "video" },
  { isAd: true, kind: "document" },
  { isAd: false, kind: null },
  { isAd: false, kind: "image" },
  { isAd: false, kind: "video" },
  { isAd: false, kind: "document" },
];

/** ready_v1_ad_text, ready_v1_plain_document… */
export function readyTemplateName(variant: ReadyVariant): string {
  return `ready_${READY_VERSION}_${variant.isAd ? "ad" : "plain"}_${variant.kind ?? "text"}`;
}

/**
 * What Meta reviews: {{1}} is the first name and {{2}} the office's text. An advertisement opens with "פרסומת" and
 * names its sender (Israel's spam law; see custom-text.ts).
 */
export function readyBody(isAd: boolean, senderName: string): string {
  const s = senderName.trim();
  return isAd
    ? `פרסומת\nשלום {{1}}, יש עדכון מ${s} (אור הצדיק) על הנסיעות לאומן:\n{{2}}\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.`
    : `שלום {{1}}, עדכון מ${s} (אור הצדיק) לגבי הנסיעה לאומן:\n{{2}}\nלשאלות אפשר להשיב להודעה הזאת.`;
}

/** An advertisement's footer: who sent it and how to stop. A plain update has none. */
export function readyFooter(isAd: boolean, senderName: string): string | null {
  return isAd ? adFooter(senderName) : null;
}

/** The values Meta's reviewers see for {{1}} and {{2}}. */
export function readyExamples(isAd: boolean): [string, string] {
  return [
    READY_SAMPLE_NAME,
    isAd ? "ההרשמה לטיסה לראש השנה נפתחה, ומספר המקומות מוגבל." : "שעת ההמראה עודכנה ל-06:30. נא להגיע לשדה שלוש שעות לפני.",
  ];
}

/** The office's text as it goes into {{2}}: one paragraph (Meta refuses line breaks in a value), or "" when there's nothing. */
export function readyText(text: string): string {
  return templateValue(text) ?? "";
}

/**
 * One person's two values: the first name, or רב without one, and the text with its placeholders already filled
 * (fillMessage), flattened. Null when the text flattens to nothing, which Meta refuses.
 */
export function readyParams(firstName: string | null | undefined, filledText: string): [string, string] | null {
  const text = templateValue(filledText);
  return text ? [templateValue(firstName) ?? NO_NAME_GREETING, text] : null;
}

/** The message as the person got it, for the history (messages.body): the wording with both values, without the footer. */
export function readyFilledBody(isAd: boolean, senderName: string, params: readonly [string, string]): string {
  // One pass with a function: a "$&" in the text, or a "{{2}}" in a name, stays as written.
  return readyBody(isAd, senderName).replace(/\{\{([12])\}\}/g, (_match, n: string) => (n === "1" ? params[0] : params[1]));
}

/** The wording around the office's text, for the dashboard's preview. */
export interface ReadyFrame {
  /** The lines before the text, with {{1}} as {שם פרטי}, so the preview fills the sample name like any placeholder. */
  before: string;
  /** The lines after the text. */
  after: string;
  footer: string | null;
}

export function readyFrame(isAd: boolean, senderName: string): ReadyFrame {
  const [before, after] = readyBody(isAd, senderName).split("\n{{2}}\n");
  return { before: before.replace("{{1}}", MESSAGE_TOKENS.firstName), after, footer: readyFooter(isAd, senderName) };
}

/**
 * The sample files Meta's reviewers see, committed in Server/public/ready-samples. Resolved from this file, as app.ts
 * does for public/, never from the working directory (the sandbox's start.ts moves it): Server/public/ready-samples
 * from src/, and /app/public/ready-samples from the Docker image's dist/, which has public/ beside it.
 */
export const READY_SAMPLES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "ready-samples");

/** Each kind's sample: the committed file, and the name of its message_media row, which finds it again. */
const READY_SAMPLES: Record<MediaKind, { file: string; type: MediaType; fileName: string }> = {
  image: { file: "sample.jpg", type: "image/jpeg", fileName: "ready-sample.jpg" },
  video: { file: "sample.mp4", type: "video/mp4", fileName: "ready-sample.mp4" },
  document: { file: "sample.pdf", type: "application/pdf", fileName: "ready-sample.pdf" },
};

export interface ReadyTemplateDeps {
  db: Db;
  zernio: ZernioClient;
  /** ZERNIO_TEMPLATE_LANGUAGE. */
  language: string;
  /** MESSAGES_SENDER_NAME. */
  senderName: string;
  /** MESSAGE_MEDIA_DIR: the samples are stored there like any message file. */
  mediaDir: string;
  /** MEDIA_PUBLIC_URL: where Zernio fetches a sample from. Unset: the picture, video and PDF versions wait. */
  mediaPublicUrl: string | undefined;
  /** READY_SAMPLES_DIR, or a test's own folder. */
  samplesDir: string;
  now: () => Date;
}

/** The kind's sample as a message file, served at MEDIA_PUBLIC_URL/<token>. Stored the first time it's needed, then found again. */
async function readySample(deps: ReadyTemplateDeps, kind: MediaKind): Promise<MediaRow> {
  const sample = READY_SAMPLES[kind];
  const { rows } = await deps.db.query<MediaRow>(
    `SELECT ${MEDIA_COLUMNS} FROM message_media WHERE file_name = $1 AND created_by IS NULL ORDER BY created_at LIMIT 1`,
    [sample.fileName],
  );
  if (rows[0]) return rows[0];
  const bytes = await readFile(join(deps.samplesDir, sample.file));
  return storeMedia(deps.db, deps.mediaDir, { bytes, type: sample.type, fileName: sample.fileName, createdBy: null, now: deps.now() });
}

/**
 * Asks Zernio for one ready template and records it. When Zernio refuses, the name may already be Meta's: a run that
 * stopped before recording it. Zernio's real answer to that isn't known (the sandbox's stand-in says 409), so any
 * refusal asks, and a template Zernio knows is adopted with its status. Throws when it's neither.
 */
async function addReadyTemplate(deps: ReadyTemplateDeps, variant: ReadyVariant, name: string): Promise<"created" | "adopted"> {
  const sample = variant.kind ? await readySample(deps, variant.kind) : null;
  const body = readyBody(variant.isAd, deps.senderName);
  const footer = readyFooter(variant.isAd, deps.senderName);
  let status: TemplateStatus;
  let outcome: "created" | "adopted" = "created";
  try {
    ({ status } = await deps.zernio.createTemplate({
      name,
      language: deps.language,
      body,
      examples: readyExamples(variant.isAd),
      // The caller skips a file's versions while MEDIA_PUBLIC_URL is unset, so there is a link.
      ...(sample ? { header: { kind: sample.kind, sampleLink: mediaLink(deps.mediaPublicUrl, sample.token)! } } : {}),
      ...(footer ? { footer } : {}),
    }));
  } catch (err) {
    const known = await deps.zernio.templateStatus(name, deps.language).catch(() => null);
    if (!known) throw err;
    status = known;
    outcome = "adopted";
  }
  const now = deps.now();
  // DO NOTHING: another server process (during a deploy) may have recorded it a moment ago.
  await deps.db.query(
    `INSERT INTO whatsapp_templates (name, language, purpose, ready_ad, source_text, body, tokens, status, header_kind, header_media_id, footer,
       created_by, created_at, status_at, checked_at)
     VALUES ($1, $2, 'ready', $3, $4, $4, '{}', $5, $6, $7, $8, NULL, $9, $9, $9)
     ON CONFLICT (name) DO NOTHING`,
    [name, deps.language, variant.isAd, body, status, variant.kind, sample?.id ?? null, footer, now],
  );
  return outcome;
}

/**
 * Creates the ready templates that have no row yet, at Zernio and here: the first step of the 5-minute "WhatsApp
 * templates" job. The picture, video and PDF versions wait while MEDIA_PUBLIC_URL is unset, since Zernio fetches their
 * sample from it. Each version is tried on its own; a failure is logged and left for the next run.
 */
export async function ensureReadyTemplates(
  deps: ReadyTemplateDeps,
): Promise<{ created: string[]; adopted: string[]; skipped: string[]; failed: string[] }> {
  const result: { created: string[]; adopted: string[]; skipped: string[]; failed: string[] } = { created: [], adopted: [], skipped: [], failed: [] };
  const { rows } = await deps.db.query<{ name: string }>("SELECT name FROM whatsapp_templates WHERE name = ANY($1::text[])", [
    READY_VARIANTS.map(readyTemplateName),
  ]);
  const recorded = new Set(rows.map((row) => row.name));
  for (const variant of READY_VARIANTS) {
    const name = readyTemplateName(variant);
    if (recorded.has(name)) continue;
    if (variant.kind && !deps.mediaPublicUrl) {
      result.skipped.push(name);
      continue;
    }
    try {
      const outcome = await addReadyTemplate(deps, variant, name);
      result[outcome].push(name);
    } catch (err) {
      logger.error({ err, template: name }, "Couldn't add a ready WhatsApp template; the next run tries again");
      result.failed.push(name);
    }
  }
  if (result.skipped.length > 0) logger.info({ skipped: result.skipped }, "Ready WhatsApp templates with a file wait for MEDIA_PUBLIC_URL");
  if (result.created.length > 0 || result.adopted.length > 0) {
    logger.info({ created: result.created, adopted: result.adopted }, "Ready WhatsApp templates added");
  }
  return result;
}

/** The verdicts a message may still go on with: approved, or waiting for Meta (a verdict that lands later moves it on). */
export const READY_USABLE_STATUSES = ["APPROVED", "PENDING", "IN_APPEAL"] as const satisfies readonly TemplateStatus[];

/** The ready template for a message's wording and file (kind null: text only), as it stands; null before it's made. */
export async function readyTemplateFor(
  db: Queryable,
  isAd: boolean,
  kind: MediaKind | null,
): Promise<{ name: string; status: TemplateStatus } | null> {
  const { rows } = await db.query<{ name: string; status: TemplateStatus }>(
    "SELECT name, status FROM whatsapp_templates WHERE name = $1 AND purpose = 'ready'",
    [readyTemplateName({ isAd, kind })],
  );
  return rows[0] ?? null;
}

/** How long a ready template's status is trusted before Zernio is asked again. */
const READY_RECHECK_MS = 3_600_000;

/**
 * Re-reads the ready templates Zernio hasn't been asked about for an hour, so a PAUSED or DISABLED verdict lands even
 * when the webhook missed it: approved templates are otherwise never asked about again. Returns how many changed.
 */
export async function recheckReadyTemplates(
  deps: { db: Db; zernio: ZernioClient; now: () => Date },
  olderThanMs = READY_RECHECK_MS,
): Promise<number> {
  const { rows } = await deps.db.query<{ name: string; language: string }>(
    `SELECT name, language FROM whatsapp_templates
     WHERE purpose = 'ready' AND (checked_at IS NULL OR checked_at < $1)
     ORDER BY checked_at NULLS FIRST, name`,
    [new Date(deps.now().getTime() - olderThanMs)],
  );
  let changed = 0;
  for (const template of rows) {
    const now = deps.now();
    try {
      const status = await deps.zernio.templateStatus(template.name, template.language);
      if (status && (await applyTemplateStatus(deps.db, template.name, status, undefined, now))) {
        changed += 1;
        if (!(READY_USABLE_STATUSES as readonly TemplateStatus[]).includes(status)) {
          logger.error(
            { template: template.name, status },
            "A ready WhatsApp template can't be used any more; messages on it wait until a developer acts",
          );
        }
        continue;
      }
      // No status means it was deleted at Meta, or Zernio answered one we don't know: sends on it may fail, and a developer needs to know.
      if (!status) {
        logger.warn({ template: template.name }, "Zernio has no usable status for a ready WhatsApp template (deleted, or a status we don't know)");
      }
      await deps.db.query("UPDATE whatsapp_templates SET checked_at = $2 WHERE name = $1", [template.name, now]);
    } catch (err) {
      logger.warn({ err, template: template.name }, "Couldn't re-check a ready WhatsApp template");
    }
  }
  return changed;
}

/**
 * One run of the "WhatsApp templates" job (every 5 minutes on the server, every 10 seconds in the sandbox): add the
 * ready templates still missing, re-read the ready ones checked over an hour ago, read Meta's verdicts on every
 * template in review, then move on any message a verdict has passed by (a safety net: the verdict and a message
 * going on can land in the same instant). Each step's failure is logged on its own, so one failing step never stops the next.
 */
export async function runTemplateChecks(deps: ReadyTemplateDeps): Promise<void> {
  try {
    await ensureReadyTemplates(deps);
  } catch (err) {
    logger.error({ err }, "Couldn't add the ready WhatsApp templates");
  }
  try {
    const changed = await recheckReadyTemplates(deps);
    if (changed > 0) logger.info({ changed }, "Ready WhatsApp templates re-checked");
  } catch (err) {
    logger.error({ err }, "Couldn't re-check the ready WhatsApp templates");
  }
  try {
    const changed = await refreshWaitingTemplates(deps);
    if (changed > 0) logger.info({ changed }, "WhatsApp template verdicts");
  } catch (err) {
    logger.error({ err }, "Couldn't read the verdicts on WhatsApp templates in review");
  }
  try {
    const moved = await moveOnDecidedCampaigns(deps.db, deps.now());
    if (moved > 0) logger.info({ moved }, "Moved on the messages WhatsApp has decided on");
  } catch (err) {
    logger.error({ err }, "Couldn't move on the messages WhatsApp has decided on");
  }
}
