import { MESSAGE_TOKENS } from "../../data/messages";
import { LEAD_STATUSES, normalizeAudience, readyText, sameAudience, singleGroupId } from "../../data/rules";
import type { MessagePatch } from "../../data/services";
import type { CustomMessage, LeadStatus, MessageAudience, MessageFrame, MessageStats, MessageStatus, WhatsAppStatus } from "../../data/types";
import { addDays, isoDay, TIME_ZONE } from "../../lib/clock";
import type { StatusTone } from "../../ui/StatusTag";
import type { StepItem } from "../../ui/Steps";
import { errorCode } from "./greetings-model";

// ---- Steps and statuses ----

/**
 * The steps a message shows: Write, Approve, Sending, Sent. A message waiting for WhatsApp's first approval of the
 * ready templates ("in-review") is on Approve already, and moves on by itself.
 */
export const MESSAGE_STEPS = ["write", "approve", "sending", "sent"] as const;
export type MessageStepName = (typeof MESSAGE_STEPS)[number];

const STEP_AT: Record<MessageStatus, number> = {
  draft: 0,
  "in-review": 1,
  "awaiting-approval": 1,
  scheduled: 2,
  sending: 2,
  stopped: 2,
  completed: 3,
};

/** The message's own step, from 0: what the phone's StageBar marks. */
export function messageStepIndex(status: MessageStatus): number {
  return STEP_AT[status];
}

/** The steps for the pill: earlier ones done, the message's own current, all done once it's sent; a stopped one says so at Sending. */
export function messageSteps(status: MessageStatus, labels: Record<MessageStepName, string>, stoppedLabel: string): StepItem[] {
  const at = messageStepIndex(status);
  return MESSAGE_STEPS.map(
    (key, index): StepItem => ({
      key,
      label: status === "stopped" && index === at ? stoppedLabel : labels[key],
      state: status === "completed" || index < at ? "done" : index === at ? "current" : "upcoming",
    }),
  );
}

/** The holiday greetings' tones: waiting gold, moving taupe, done green, stopped grey. */
export const MESSAGE_TONE: Record<MessageStatus, StatusTone> = {
  draft: "neutral",
  "in-review": "talking",
  "awaiting-approval": "new",
  scheduled: "registered",
  sending: "talking",
  completed: "registered",
  stopped: "irrelevant",
};

/** Before sending starts: the text, file, audience and time can change, and the audience is counted live. */
export function isOpen(status: MessageStatus): boolean {
  return status === "draft" || status === "in-review" || status === "awaiting-approval" || status === "scheduled";
}

/** Not approved yet: it can be deleted. */
export function canDelete(status: MessageStatus): boolean {
  return status === "draft" || status === "in-review" || status === "awaiting-approval";
}

/** Approved and not done: it can be stopped. */
export function canStop(status: MessageStatus): boolean {
  return status === "scheduled" || status === "sending";
}

/** Some sends failed: they can go again (the server leaves out the ones whose failure can't change). */
export function canResend(message: { status: MessageStatus; stats: MessageStats | null }): boolean {
  return (message.status === "sending" || message.status === "completed") && (message.stats?.failed ?? 0) > 0;
}

/** What the send card says when something stands in the way of sending. */
export type SendNotice = "rejected" | "paused" | "disabled" | "not-connected" | "not-sending" | "nobody";

export function sendNotice(message: Pick<CustomMessage, "status" | "template" | "count">, whatsapp: WhatsAppStatus | undefined): SendNotice | null {
  const template = message.template?.status;
  const waiting = message.status === "awaiting-approval" || message.status === "scheduled" || message.status === "sending";
  // Back in writing because its ready template isn't approved now: refused by Meta, or paused or disabled before the
  // message went out (queueing sends it back then). The words speak of the template that messages like it share.
  if (message.status === "draft" && (template === "REJECTED" || template === "PAUSED" || template === "DISABLED")) return "rejected";
  if (waiting && template === "PAUSED") return "paused";
  if (waiting && template === "DISABLED") return "disabled";
  if (whatsapp && !whatsapp.connected && isOpen(message.status)) return "not-connected";
  if (whatsapp?.connected && !whatsapp.sending && (message.status === "scheduled" || message.status === "sending")) return "not-sending";
  if (message.status === "awaiting-approval" && message.count?.recipients === 0) return "nobody";
  return null;
}

// ---- Who gets it, in one line ----

/** The words audienceLine uses: messagesCopy.audience.words. */
export interface AudienceWords {
  allCustomers: string;
  leads: (statuses: string) => string;
  people: (count: number) => string;
  nobody: string;
}

/**
 * Who a message goes to, in one line: "אומן · ראש השנה + לידים: חדש + 3 אנשים". Groups by name (one deleted since drops
 * out), lead stages by the board's names in the board's order, and the people picked by hand as a count.
 */
export function audienceLine(
  audience: MessageAudience,
  groups: ReadonlyArray<{ id: string; name: string }>,
  words: AudienceWords,
  statusNames: Record<LeadStatus, string>,
): string {
  const names = new Map(groups.map((group) => [group.id.toLowerCase(), group.name]));
  const parts: string[] = [];
  if (audience.allCustomers) parts.push(words.allCustomers);
  for (const id of audience.groupIds) {
    const name = names.get(id.toLowerCase());
    if (name) parts.push(name);
  }
  const statuses = LEAD_STATUSES.filter((status) => audience.leadStatuses.includes(status));
  if (statuses.length > 0) parts.push(words.leads(statuses.map((status) => statusNames[status]).join(", ")));
  const people = audience.customerIds.length + audience.leadIds.length;
  if (people > 0) parts.push(words.people(people));
  return parts.length > 0 ? parts.join(" + ") : words.nobody;
}

// ---- The editor's draft ----

/** What the editor holds. Save sends the text, the advertisement switch, the audience and the time; the title saves on its own. */
export interface Draft {
  title: string;
  message: string;
  isAd: boolean;
  /** As normalizeAudience keeps it. */
  audience: MessageAudience;
  /** "approved": as soon as it's approved; "at": on `day` at `time`, Israel time. */
  when: "approved" | "at";
  /** YYYY-MM-DD, Israel's calendar. */
  day: string;
  /** HH:MM, Israel's clock. */
  time: string;
}

/** A new date starts from tomorrow at this time. */
export const SUGGESTED_TIME = "10:00";

export function draftFrom(message: CustomMessage, reference: Date): Draft {
  const at = message.sendAt ? israelParts(message.sendAt) : { day: isoDay(addDays(reference, 1)), time: SUGGESTED_TIME };
  return {
    title: message.title,
    message: message.message,
    isAd: message.isAd,
    audience: normalizeAudience(message.audience),
    when: message.sendAt ? "at" : "approved",
    day: at.day,
    time: at.time,
  };
}

/** The draft's time as the API takes it; null is "as soon as it's approved". */
export function sendAtOf(draft: Draft): string | null {
  return draft.when === "at" ? israelMoment(draft.day, draft.time).toISOString() : null;
}

const sameTime = (a: string | null, b: string | null) => (a === null || b === null ? a === b : new Date(a).getTime() === new Date(b).getTime());

/** What Save sends: only what changed from the saved message, the text trimmed. Never the title: it saves on its own. */
export function patchFrom(draft: Draft, saved: CustomMessage): MessagePatch {
  const patch: MessagePatch = {};
  const message = draft.message.trim();
  if (message !== saved.message.trim()) patch.message = message;
  if (draft.isAd !== saved.isAd) patch.isAd = draft.isAd;
  if (!sameAudience(draft.audience, saved.audience)) patch.audience = normalizeAudience(draft.audience);
  const sendAt = sendAtOf(draft);
  if (!sameTime(sendAt, saved.sendAt)) patch.sendAt = sendAt;
  return patch;
}

/**
 * The draft after the saved message changed under it (a save, a poll, a step on the send card): what the person hadn't
 * touched follows the new saved message, and what they had stays as they typed it.
 */
export function rebaseDraft(draft: Draft, before: CustomMessage, after: CustomMessage, reference: Date): Draft {
  const was = draftFrom(before, reference);
  const next = draftFrom(after, reference);
  const timeUntouched = draft.when === was.when && (draft.when === "approved" || (draft.day === was.day && draft.time === was.time));
  const clock = timeUntouched ? next : draft;
  return {
    title: draft.title === was.title ? next.title : draft.title,
    message: draft.message === was.message ? next.message : draft.message,
    isAd: draft.isAd === was.isAd ? next.isAd : draft.isAd,
    audience: sameAudience(draft.audience, was.audience) ? next.audience : draft.audience,
    when: clock.when,
    day: clock.day,
    time: clock.time,
  };
}

/** What a save did to the message's step: nothing, back to writing (Continue to approval again), or back to approval. */
export type SaveOutcome = "saved" | "back-to-writing" | "back-to-approval";

export function afterSave(before: Pick<CustomMessage, "status">, after: Pick<CustomMessage, "status">): SaveOutcome {
  if (before.status !== "draft" && after.status === "draft") return "back-to-writing";
  if (before.status === "scheduled" && after.status === "awaiting-approval") return "back-to-approval";
  return "saved";
}

/** Where Continue to approval took the message: on to the approval, or waiting for WhatsApp's first approval of the ready templates. */
export type SubmitOutcome = "ready" | "waiting";

export function afterSubmit(after: Pick<CustomMessage, "status">): SubmitOutcome {
  return after.status === "in-review" ? "waiting" : "ready";
}

/** The text greets by first name: people without one are left out. */
export function usesFirstName(text: string): boolean {
  return text.includes(MESSAGE_TOKENS.firstName);
}

/** {שם הקבוצה} in a message that isn't for one trip or group alone: the server refuses it. */
export function groupNameMisplaced(text: string, audience: MessageAudience): boolean {
  return text.includes(MESSAGE_TOKENS.groupName) && singleGroupId(audience) === null;
}

/**
 * The whole message as the preview shows it: the ready template's opening, the text as one paragraph the way WhatsApp
 * takes it (or `empty` while there's none), and the closing line. Without a frame, the text alone. The footer goes
 * under it, apart.
 */
export function previewText(frame: Pick<MessageFrame, "before" | "after"> | null, text: string, empty: string): string {
  const body = readyText(text) || empty;
  return frame ? `${frame.before}\n${body}\n${frame.after}` : body;
}

// ---- Israel's clock ----

const PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function partsOf(date: Date): Record<string, string> {
  return Object.fromEntries(PARTS.formatToParts(date).map((part) => [part.type, part.value]));
}

/** A moment as Israel's calendar day and clock: "2026-12-24T22:15:00Z" is { day: "2026-12-25", time: "00:15" }. */
export function israelParts(iso: string): { day: string; time: string } {
  const parts = partsOf(new Date(iso));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** Israel's offset from UTC at `date`, in minutes: 120 in winter, 180 in summer. */
function israelOffset(date: Date): number {
  const parts = partsOf(date);
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return Math.round((wall - Math.floor(date.getTime() / 60_000) * 60_000) / 60_000);
}

/** The moment Israel's clock shows `time` on `day`. Two passes find the offset on either side of a clock change. */
export function israelMoment(day: string, time: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, date, hour, minute);
  let guess = wall - 120 * 60_000;
  for (let pass = 0; pass < 2; pass += 1) guess = wall - israelOffset(new Date(guess)) * 60_000;
  return new Date(guess);
}

// ---- Small words ----

const MB = 1024 * 1024;

/** A file's size the way the limits are written: "402KB", "5.0MB". */
export function fileSize(bytes: number): string {
  return bytes < MB ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / MB).toFixed(1)}MB`;
}

/** The words for a refusal: the API's code ("EMPTY_FILE" is "empty-file") looked up in `errors`, or the fallback. */
export function errorText(errors: Record<string, string>, error: unknown, fallback: string): string {
  const code = errorCode(error);
  return code !== null && Object.hasOwn(errors, code) ? errors[code] : fallback;
}
