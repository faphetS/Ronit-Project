import { describe, expect, it } from "vitest";
import { COPY } from "../../content/copy";
import { ApiError } from "../../data/http/client";
import { EMPTY_AUDIENCE } from "../../data/rules";
import type { CustomMessage, MessageAudience, MessageStatus, WhatsAppStatus } from "../../data/types";
import {
  afterSave,
  afterSubmit,
  audienceLine,
  canDelete,
  canResend,
  canStop,
  draftFrom,
  errorText,
  fileSize,
  groupNameMisplaced,
  isOpen,
  israelMoment,
  israelParts,
  MESSAGE_STEPS,
  messageStepIndex,
  messageSteps,
  patchFrom,
  previewText,
  rebaseDraft,
  sendNotice,
  usesFirstName,
  type AudienceWords,
} from "./messages-model";

const NOW = new Date("2026-10-28T13:30:00Z");
const CONNECTED: WhatsAppStatus = { connected: true, sending: true, dailyLimit: 250, filesReady: true };
const STATUSES: MessageStatus[] = ["draft", "in-review", "awaiting-approval", "scheduled", "sending", "completed", "stopped"];
const STATUS_NAMES = COPY.he.leadsCopy.status;
const LABELS = { write: "כתיבה", approve: "אישור", sending: "שליחה", sent: "נשלחה" };
// Inline, so this test doesn't wait for Task 8's copy.
const WORDS: AudienceWords = {
  allCustomers: "כל הלקוחות",
  leads: (statuses) => `לידים: ${statuses}`,
  people: (count) => (count === 1 ? "אדם אחד" : `${count} אנשים`),
  nobody: "עוד לא נבחרו נמענים",
};

/** A saved message: a draft that greets by first name, to nobody yet, unless `fields` say otherwise. */
function saved(fields: Partial<CustomMessage> = {}): CustomMessage {
  return {
    id: "m-1",
    title: "עדכון לנוסעים",
    status: "draft",
    stage: "write",
    audience: { ...EMPTY_AUDIENCE, groups: [] },
    sendAt: null,
    savedAt: "2026-10-28T12:00:00.000Z",
    template: null,
    stats: null,
    message: "שלום {שם פרטי}",
    isAd: true,
    frame: {
      before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
      after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
      footer: "רונית ברש. להסרה השיבו הסר",
    },
    media: null,
    picked: { customers: [], leads: [] },
    groupNameAllowed: false,
    quietUntil: null,
    count: { recipients: 0, leftOut: { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 } },
    rate: { messages: 50, everyMinutes: 10 },
    dailyLimit: 250,
    estimatedDays: 0,
    savedByUserId: "u-me",
    approvedAt: null,
    approvedByUserId: null,
    lastTest: null,
    testedByYou: false,
    stoppedAt: null,
    stoppedByUserId: null,
    filesReady: true,
    ...fields,
  };
}

describe("the messages editor's model", () => {
  it("reads and writes Israel's clock, in winter and in summer", () => {
    expect(israelMoment("2026-12-24", "09:30").toISOString()).toBe("2026-12-24T07:30:00.000Z");
    expect(israelMoment("2026-07-01", "09:30").toISOString()).toBe("2026-07-01T06:30:00.000Z");
    expect(israelParts("2026-12-24T22:15:00.000Z")).toEqual({ day: "2026-12-25", time: "00:15" });
  });

  it("shows Write, Approve, Sending and Sent, with a message waiting for WhatsApp already on Approve", () => {
    expect(MESSAGE_STEPS).toEqual(["write", "approve", "sending", "sent"]);
    // draft, in-review, awaiting-approval, scheduled, sending, completed, stopped
    expect(STATUSES.map((status) => messageStepIndex(status))).toEqual([0, 1, 1, 2, 2, 3, 2]);
    expect(messageSteps("in-review", LABELS, "נעצרה").map((step) => step.state)).toEqual(["done", "current", "upcoming", "upcoming"]);
    expect(messageSteps("awaiting-approval", LABELS, "נעצרה").map((step) => step.state)).toEqual(["done", "current", "upcoming", "upcoming"]);
    expect(messageSteps("completed", LABELS, "נעצרה").every((step) => step.state === "done")).toBe(true);
    expect(messageSteps("stopped", LABELS, "נעצרה")[2]).toEqual({ key: "sending", label: "נעצרה", state: "current" });
  });

  it("knows which messages can change, be deleted, be stopped or go again to the ones that failed", () => {
    expect(STATUSES.filter((status) => isOpen(status))).toEqual(["draft", "in-review", "awaiting-approval", "scheduled"]);
    expect(STATUSES.filter((status) => canDelete(status))).toEqual(["draft", "in-review", "awaiting-approval"]);
    expect(STATUSES.filter((status) => canStop(status))).toEqual(["scheduled", "sending"]);
    const stats = { waiting: 0, sent: 10, delivered: 9, read: 5, failed: 1, skipped: 0 };
    expect(canResend({ status: "completed", stats })).toBe(true);
    expect(canResend({ status: "completed", stats: { ...stats, failed: 0 } })).toBe(false);
    expect(canResend({ status: "stopped", stats })).toBe(false);
  });

  it("says what stands in the way of sending", () => {
    const approved = { status: "APPROVED" as const, reason: null };
    expect(sendNotice(saved({ template: { status: "REJECTED", reason: "Spam" } }), CONNECTED)).toBe("rejected");
    expect(sendNotice(saved({ status: "sending", template: { status: "PAUSED", reason: null } }), CONNECTED)).toBe("paused");
    expect(sendNotice(saved({ status: "scheduled", template: { status: "DISABLED", reason: null } }), CONNECTED)).toBe("disabled");
    expect(sendNotice(saved(), { ...CONNECTED, connected: false, sending: false })).toBe("not-connected");
    expect(sendNotice(saved({ status: "scheduled", template: approved }), { ...CONNECTED, sending: false })).toBe("not-sending");
    expect(sendNotice(saved({ status: "awaiting-approval", template: approved }), CONNECTED)).toBe("nobody");
    expect(sendNotice(saved(), CONNECTED)).toBeNull();
  });

  it("names who gets it in one line", () => {
    const audience: MessageAudience = { ...EMPTY_AUDIENCE, groupIds: ["g-1", "g-gone"], leadStatuses: ["new"], customerIds: ["c-1", "c-2"], leadIds: ["l-1"] };
    expect(audienceLine(audience, [{ id: "G-1", name: "אומן · ראש השנה" }], WORDS, STATUS_NAMES)).toBe("אומן · ראש השנה + לידים: חדש + 3 אנשים");
    expect(audienceLine({ ...EMPTY_AUDIENCE, allCustomers: true }, [], WORDS, STATUS_NAMES)).toBe("כל הלקוחות");
    expect(audienceLine(EMPTY_AUDIENCE, [], WORDS, STATUS_NAMES)).toBe("עוד לא נבחרו נמענים");
  });

  it("opens the draft from the saved message, with tomorrow at 10:00 to start a date from", () => {
    expect(draftFrom(saved(), NOW)).toMatchObject({ when: "approved", day: "2026-10-29", time: "10:00" });
    expect(draftFrom(saved({ sendAt: "2026-12-24T07:30:00.000Z" }), NOW)).toMatchObject({ when: "at", day: "2026-12-24", time: "09:30" });
  });

  it("saves only what changed, the text trimmed, and never the title", () => {
    const message = saved();
    const draft = { ...draftFrom(message, NOW), title: "כותרת אחרת", message: " שלום {שם פרטי}, יש עדכון ", when: "at" as const, day: "2026-12-24", time: "09:30" };
    expect(patchFrom(draft, message)).toEqual({ message: "שלום {שם פרטי}, יש עדכון", sendAt: "2026-12-24T07:30:00.000Z" });
    expect(patchFrom(draftFrom(message, NOW), message)).toEqual({});
    const toGroup = { ...draftFrom(message, NOW), audience: { ...EMPTY_AUDIENCE, groupIds: ["G-1"] } };
    expect(patchFrom(toGroup, message)).toEqual({ audience: { ...EMPTY_AUDIENCE, groupIds: ["g-1"] } });
  });

  it("keeps what the person typed when the saved message changes under it, and takes the rest", () => {
    const before = saved();
    const after = saved({ audience: { ...EMPTY_AUDIENCE, groupIds: ["g-1"], groups: [] }, sendAt: "2026-12-24T07:30:00.000Z" });
    const typing = { ...draftFrom(before, NOW), message: "שלום {שם פרטי}, עוד רגע" };
    expect(rebaseDraft(typing, before, after, NOW)).toMatchObject({
      message: "שלום {שם פרטי}, עוד רגע",
      audience: { groupIds: ["g-1"] },
      when: "at",
      day: "2026-12-24",
      time: "09:30",
    });
  });

  it("tells a save that sent the message back a step from one that didn't", () => {
    expect(afterSave({ status: "awaiting-approval" }, { status: "draft" })).toBe("back-to-writing");
    expect(afterSave({ status: "scheduled" }, { status: "awaiting-approval" })).toBe("back-to-approval");
    expect(afterSave({ status: "draft" }, { status: "draft" })).toBe("saved");
  });

  it("tells a message that went on to approval from one that waits for WhatsApp", () => {
    expect(afterSubmit({ status: "awaiting-approval" })).toBe("ready");
    expect(afterSubmit({ status: "in-review" })).toBe("waiting");
  });

  it("shows the text as one paragraph between the ready template's lines", () => {
    const frame = { before: "שלום {שם פרטי}, עדכון לגבי הנסיעה:", after: "לשאלות אפשר להשיב להודעה הזאת." };
    expect(previewText(frame, " ההמראה בשמונה.\nנא להגיע מוקדם. ", "הנוסח יופיע כאן")).toBe(
      "שלום {שם פרטי}, עדכון לגבי הנסיעה:\nההמראה בשמונה. נא להגיע מוקדם.\nלשאלות אפשר להשיב להודעה הזאת.",
    );
    expect(previewText(frame, " \n ", "הנוסח יופיע כאן")).toBe("שלום {שם פרטי}, עדכון לגבי הנסיעה:\nהנוסח יופיע כאן\nלשאלות אפשר להשיב להודעה הזאת.");
    expect(previewText(null, "שורה\nושורה", "הנוסח יופיע כאן")).toBe("שורה ושורה");
  });

  it("knows a text that greets by first name, and a group's name out of place", () => {
    expect(usesFirstName("שלום {שם פרטי}")).toBe(true);
    expect(usesFirstName("שלום לכולם")).toBe(false);
    const text = "עדכון ל{שם הקבוצה}: ההמראה בשמונה.";
    expect(groupNameMisplaced(text, { ...EMPTY_AUDIENCE, groupIds: ["g-1"] })).toBe(false);
    expect(groupNameMisplaced(text, { ...EMPTY_AUDIENCE, groupIds: ["g-1"], leadStatuses: ["new"] })).toBe(true);
  });

  it("writes file sizes the way the limits do, and words a refusal by its code", () => {
    expect(fileSize(412_000)).toBe("402KB");
    expect(fileSize(5 * 1024 * 1024)).toBe("5.0MB");
    expect(fileSize(8)).toBe("1KB");
    const errors = { "empty-file": "הקובץ ריק." };
    expect(errorText(errors, new ApiError(400, "EMPTY_FILE", "EMPTY_FILE"), "לא הצליח")).toBe("הקובץ ריק.");
    expect(errorText(errors, new Error("constructor"), "לא הצליח")).toBe("לא הצליח");
  });
});
