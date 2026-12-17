/**
 * Israel's spam law (section 30A of the Communications Law): an advertisement opens with "פרסומת",
 * names its sender and says how to stop. The ready templates' advertisement wording opens with that
 * line and names the sender (ready-templates.ts); this footer says how to stop. None of it can be edited.
 * Specs: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2, and
 * docs/superpowers/specs/2026-12-17-ready-templates-design.md
 */

/** An advertisement's footer: who sent it and how to stop. MESSAGES_SENDER_NAME is at most 40 characters, so it fits WhatsApp's 60. */
export function adFooter(senderName: string): string {
  return `${senderName.trim()}. להסרה השיבו הסר`;
}
