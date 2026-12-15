/**
 * A lead's last messages, as one text: "הודעה 1: …\nהודעה 2: …", with the newest first and at most 3. This is the format
 * the leads already have, so old leads read the same. Moved here from monday.service.ts.
 */
export const MAX_LAST_MESSAGES = 3;
const PREFIX = /^הודעה \d+: /;

export function parseLastMessages(text: string): string[] {
  if (!text.trim()) return [];
  return text
    .split("\n")
    .filter((line) => PREFIX.test(line))
    .map((line) => line.replace(PREFIX, ""));
}

export function formatLastMessages(messages: string[]): string {
  return messages
    .slice(0, MAX_LAST_MESSAGES)
    .map((message, i) => `הודעה ${i + 1}: ${message}`)
    .join("\n");
}

/** Her newest message on top. Its line breaks become spaces, so it stays one line. */
export function addLastMessage(existing: string | null, message: string): string {
  const line = message.replace(/\s*[\r\n]+\s*/g, " ").trim();
  return formatLastMessages([line, ...parseLastMessages(existing ?? "")]);
}

/** Two leads' last messages as one: the first one's on top, a message both have once, at most 3. */
export function mergeLastMessages(first: string | null, second: string | null): string | null {
  const messages = [...new Set([...parseLastMessages(first ?? ""), ...parseLastMessages(second ?? "")])];
  return messages.length > 0 ? formatLastMessages(messages) : null;
}
