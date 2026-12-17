import { adFooter } from "./custom-text.js";
import { MESSAGE_TOKENS } from "./greetings.tokens.js";
import type { MediaKind } from "./message-media.js";
import { templateValue } from "./whatsapp-templates.js";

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
