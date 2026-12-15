// What an Instagram lead carries besides its phone while it waits to be saved: the messages she
// wrote and the day she first wrote. Held leads keep the messages in their own table; a queue row
// keeps them in `payload`. Monday's "last Instagram message" column shows three at most.
export const MAX_LEAD_MESSAGES = 3;

export interface IgLeadPayload {
  /** Oldest first. */
  messages: string[];
  /** YYYY-MM-DD in Israel: the day she first wrote. */
  inquiryDate: string | null;
}

export function appendLeadMessages(existing: string[], added: string[]): string[] {
  return [...existing, ...added].slice(-MAX_LEAD_MESSAGES);
}

export function parseIgLeadPayload(payload: string | null): IgLeadPayload | null {
  if (!payload) return null;
  try {
    const parsed: unknown = JSON.parse(payload);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { messages, inquiryDate } = parsed as { messages?: unknown; inquiryDate?: unknown };
    if (!Array.isArray(messages) || !messages.every((m): m is string => typeof m === "string")) return null;
    return { messages, inquiryDate: typeof inquiryDate === "string" ? inquiryDate : null };
  } catch {
    return null;
  }
}

export function stringifyIgLeadPayload(payload: IgLeadPayload): string {
  return JSON.stringify(payload);
}
