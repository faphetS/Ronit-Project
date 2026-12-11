/**
 * Israel's spam law (section 30A of the Communications Law): an advertisement opens with "פרסומת",
 * names its sender and says how to stop. A custom message's Advertisement switch adds both lines;
 * neither can be edited. Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

export const AD_LINE = "פרסומת";

/** The text WhatsApp reviews for a custom message: the advertisement's first line, then the office's text. */
export function customTemplateText(message: string, isAd: boolean): string {
  const text = message.trim();
  return isAd ? `${AD_LINE}\n${text}` : text;
}

/** An advertisement's footer: who sent it and how to stop. MESSAGES_SENDER_NAME is at most 40 characters, so it fits WhatsApp's 60. */
export function adFooter(senderName: string): string {
  return `${senderName.trim()}. להסרה השיבו הסר`;
}
