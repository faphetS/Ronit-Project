import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../http/client";
import { MESSAGE_TOKENS } from "../messages";
import { EMPTY_AUDIENCE } from "../rules";
import { NotFoundError, type MessagesService } from "../services";
import type { AuditEntry, MessageAudience } from "../types";
import { createDemoMessages, createOptOuts, phoneKey, type DemoPeople } from "./demoMessages";

const ME = { id: "u-me", name: "חשבון הדגמה", initial: "ח", role: "admin" as const, passportAccess: true, demo: true };
const { firstName, groupName } = MESSAGE_TOKENS;
/** The ready templates' lines as the server sends them for the sender רונית ברש (the contract's demo strings). */
const AD_FRAME = {
  before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
  after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
  footer: "רונית ברש. להסרה השיבו הסר",
};
const PLAIN_FRAME = { before: "שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:", after: "לשאלות אפשר להשיב להודעה הזאת.", footer: null };

/** The demo's messages over three made-up customers, four leads and two groups; `log` is the security log, newest first. */
function setup() {
  const log: AuditEntry[] = [];
  const people: DemoPeople = {
    me: ME,
    customers: [
      { id: "c-1", firstName: "דנה", lastName: "לוי", phone: "0501112233", groupIds: ["g-trip"], whatsappConnected: true },
      { id: "c-2", firstName: "מאיה", lastName: "כהן", phone: "0501112244", groupIds: ["g-trip"], whatsappConnected: false },
      { id: "c-3", firstName: "רות", lastName: "אברהם", phone: "", groupIds: [], whatsappConnected: true },
    ],
    leads: [
      { id: "l-1", name: "שירה בן דוד", phone: "0501112255", status: "new", archived: false },
      { id: "l-2", name: "123", phone: "0501112266", status: "new", archived: false },
      { id: "l-3", name: "נועה מזרחי", phone: "+972501112233", status: "talking", archived: false },
      { id: "l-4", name: "אור שלום", phone: "0501112277", status: "new", archived: true },
    ],
    groups: () => [
      { id: "g-trip", name: "אומן · טיסה לדוגמה" },
      { id: "g-event", name: "ערב הפרשת חלה" },
    ],
    optOuts: createOptOuts(),
    log: (entry) => {
      log.unshift(entry);
    },
    testPhone: () => "0501112299",
  };
  return { ...createDemoMessages(people), people, log };
}

/** The API code a call was refused with; null when it went through. */
async function code(call: Promise<unknown>): Promise<string | null> {
  try {
    await call;
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.code : String(error);
  }
}

// The clock stands at 2026-10-28 13:30 UTC (src/test/setup.ts); a test that moves it puts it back.
afterEach(() => {
  vi.setSystemTime(new Date("2026-10-28T13:30:00Z"));
});

/** A message to the trip, through Continue to approval, a test and the approval: scheduled, tested at 13:30. */
async function approvedMessage(service: MessagesService): Promise<string> {
  const { id } = await service.create({ title: "עדכון לנוסעים" });
  await service.update(id, { message: `שלום ${firstName}, יש עדכון`, audience: { ...EMPTY_AUDIENCE, groupIds: ["g-trip"] } });
  await service.submit(id);
  await service.sendTest(id);
  await service.approve(id);
  return id;
}

describe("the demo's custom messages", () => {
  it("starts with a message at each step", async () => {
    const { service } = setup();
    const list = await service.list();
    expect(list.map((message) => message.status)).toEqual(["draft", "awaiting-approval", "sending", "completed"]);
    expect(await service.get(list[2].id)).toMatchObject({
      groupNameAllowed: true,
      count: null,
      stats: { waiting: 3, failed: 1 },
      audience: { groups: [{ id: "g-trip", name: "אומן · טיסה לדוגמה" }] },
    });
    expect((await service.get(list[0].id)).audience.leadIds).toEqual(["l-3"]);
    expect((await service.get(list[3].id)).media).toMatchObject({ kind: "document", fileName: "תוכנית הטיסה.pdf" });
  });

  it("frames a message in its wording's ready template lines, and follows the saved switch", async () => {
    const { service } = setup();
    const list = await service.list();
    expect((await service.get(list[1].id)).frame).toEqual(AD_FRAME);
    expect((await service.get(list[2].id)).frame).toEqual(PLAIN_FRAME);
    const { id } = await service.create({ title: "עדכון לנוסעים" });
    expect((await service.update(id, { isAd: false })).frame).toEqual(PLAIN_FRAME);
    expect((await service.update(id, { isAd: true })).frame).toEqual(AD_FRAME);
  });

  it("writes its samples to sit inside the ready template, which greets by name", async () => {
    const { service } = setup();
    for (const { id } of await service.list()) expect((await service.get(id)).message).not.toMatch(/^שלום/);
  });

  it("counts each number once, and says why the others are left out", async () => {
    const { service, people } = setup();
    const everyone: MessageAudience = { ...EMPTY_AUDIENCE, allCustomers: true, leadStatuses: ["new", "talking"] };
    expect(await service.count(everyone, `שלום ${firstName}`)).toEqual({
      recipients: 3,
      leftOut: { noPhone: 1, optedOut: 0, noFirstName: 1, duplicates: 1 },
    });
    expect(await service.count(everyone, "שלום")).toEqual({ recipients: 4, leftOut: { noPhone: 1, optedOut: 0, noFirstName: 0, duplicates: 1 } });
    people.optOuts.set("972501112255", true);
    expect(await service.count(everyone, "שלום")).toEqual({ recipients: 3, leftOut: { noPhone: 1, optedOut: 1, noFirstName: 0, duplicates: 1 } });
    expect(phoneKey("+972-50-111-2255")).toBe("0501112255");
  });

  it("goes from writing straight to approval, and approves only after a test", async () => {
    const { service, log } = setup();
    const created = await service.create({ title: "  עדכון לנוסעים  " });
    expect(created).toMatchObject({ title: "עדכון לנוסעים", status: "draft", count: { recipients: 0 } });
    expect(await code(service.submit(created.id))).toBe("EMPTY_MESSAGE");
    expect(await service.update(created.id, { message: `שלום ${firstName}, יש עדכון`, audience: { ...EMPTY_AUDIENCE, groupIds: ["g-trip"] } })).toMatchObject({
      count: { recipients: 2 },
      estimatedDays: 1,
      groupNameAllowed: true,
    });
    expect(await service.submit(created.id)).toMatchObject({ status: "awaiting-approval", stage: "approve", template: { status: "APPROVED" }, testedByYou: false });
    expect(await code(service.approve(created.id))).toBe("NEEDS_TEST");
    expect((await service.sendTest(created.id)).testedByYou).toBe(true);
    expect(await service.approve(created.id)).toMatchObject({ status: "scheduled", stage: "track", sendAt: "2026-10-28T13:30:00.000Z", approvedByUserId: "u-me" });
    expect(await code(service.approve(created.id))).toBe("WRONG_STAGE");
    expect(log[0]).toMatchObject({ action: "message-approve", campaignId: created.id, title: "עדכון לנוסעים" });
    expect(log[1]).toMatchObject({ action: "message-test", to: "0501112299" });
  });

  it("sends an approved message back to approval for a new time, and keeps its test", async () => {
    const { service } = setup();
    const id = await approvedMessage(service);
    expect(await service.update(id, { sendAt: "2026-11-02T08:00:00.000Z" })).toMatchObject({ status: "awaiting-approval", testedByYou: true, approvedAt: null });
    expect(await code(service.update(id, { sendAt: "2026-10-28T13:00:00.000Z" }))).toBe("SEND_TIME_PASSED");
  });

  it("sends a message back to writing for a new text, switch or file, and asks for a new test", async () => {
    const { service } = setup();
    const id = await approvedMessage(service);
    // The clock stands still in tests: move it, so the changes come after the test.
    vi.setSystemTime(new Date("2026-10-28T13:40:00Z"));
    expect(await service.update(id, { isAd: false })).toMatchObject({ status: "draft", template: null, testedByYou: false, frame: { footer: null } });
    expect(await service.submit(id)).toMatchObject({ status: "awaiting-approval", template: { status: "APPROVED" }, testedByYou: false });
    expect(await code(service.approve(id))).toBe("NEEDS_TEST");
    expect((await service.sendTest(id)).testedByYou).toBe(true);
    vi.setSystemTime(new Date("2026-10-28T13:50:00Z"));
    expect(await service.attach(id, new File(["%PDF-1.7"], "תוכנית.pdf", { type: "application/pdf" }))).toMatchObject({ status: "draft", testedByYou: false });
    expect((await service.submit(id)).testedByYou).toBe(false);
    expect((await service.sendTest(id)).testedByYou).toBe(true);
    expect(await service.approve(id)).toMatchObject({ status: "scheduled", sendAt: "2026-10-28T13:50:00.000Z" });
  });

  it("takes up to 800 characters, counted as one paragraph, and a text that opens or closes with a field", async () => {
    const { service } = setup();
    const trip: MessageAudience = { ...EMPTY_AUDIENCE, groupIds: ["g-trip"] };
    const { id } = await service.create({ title: "עדכון לנוסעים" });
    await service.update(id, { message: "א".repeat(801), audience: trip });
    expect(await code(service.submit(id))).toBe("TOO_LONG");
    await service.update(id, { message: "א".repeat(800) });
    expect(await service.submit(id)).toMatchObject({ status: "awaiting-approval" });
    const other = await service.create({ title: "לנוסעים" });
    await service.update(other.id, { message: `${firstName}, נתראה ב${groupName}`, audience: trip });
    expect(await service.submit(other.id)).toMatchObject({ status: "awaiting-approval", template: { status: "APPROVED" } });
  });

  it("keeps the group's name to a message for one trip or group alone", async () => {
    const { service } = setup();
    const { id } = await service.create({ title: "לנוסעים" });
    await service.update(id, { message: `שלום ${firstName}, עדכון ל${groupName} בהמשך.`, audience: { ...EMPTY_AUDIENCE, groupIds: ["g-trip"] } });
    await service.submit(id);
    const both: MessageAudience = { ...EMPTY_AUDIENCE, groupIds: ["g-trip", "g-event"] };
    expect(await code(service.update(id, { audience: both }))).toBe("PLACEHOLDER_NOT_ALLOWED");
    expect(await service.update(id, { message: `שלום ${firstName}, יש עדכון`, audience: both })).toMatchObject({ status: "draft", groupNameAllowed: false });
  });

  it("takes one file of the right type and size, and sends the message back to writing", async () => {
    const { service } = setup();
    const id = await approvedMessage(service);
    expect(await service.attach(id, new File(["%PDF-1.7"], "תוכנית.pdf", { type: "application/pdf" }))).toMatchObject({
      status: "draft",
      media: { kind: "document", type: "application/pdf", fileName: "תוכנית.pdf", sizeBytes: 8 },
    });
    // Where the browser can't make an address for a file: none, and the preview shows the file's tile.
    const makeUrl = URL.createObjectURL;
    URL.createObjectURL = undefined as never;
    try {
      expect(service.mediaUrl(id, "any")).toBe("");
    } finally {
      URL.createObjectURL = makeUrl;
    }
    expect(await code(service.attach(id, new File(["GIF89a"], "תמונה.gif", { type: "image/gif" })))).toBe("UNSUPPORTED_FILE");
    expect(await code(service.attach(id, new File([], "ריק.png", { type: "image/png" })))).toBe("EMPTY_FILE");
    expect(await code(service.attach(id, new File([new Uint8Array(5 * 1024 * 1024 + 1)], "גדול.jpg", { type: "image/jpeg" })))).toBe("FILE_TOO_LARGE");
    expect((await service.attach(id, new File(["video"], "סרטון.mp4", { type: "video/mp4" }))).media).toMatchObject({ kind: "video" });
    expect((await service.update(id, { removeMedia: true })).media).toBeNull();
  });

  it("stops, sends again to the ones that failed, and deletes only what isn't approved", async () => {
    const { service, log } = setup();
    const [draft, awaiting, sending, completed] = await service.list();
    expect(await service.stop(sending.id)).toMatchObject({ status: "stopped", stats: { waiting: 0, skipped: 3 } });
    expect(await code(service.stop(completed.id))).toBe("NOT_SENDING");
    expect(await service.resendFailed(completed.id)).toMatchObject({ status: "sending", stats: { waiting: 2, failed: 0 } });
    expect(await code(service.resendFailed(completed.id))).toBe("NOTHING_TO_RESEND");
    expect(await code(service.remove(completed.id))).toBe("CANT_DELETE");
    await service.remove(draft.id);
    await expect(service.get(draft.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(log[0]).toMatchObject({ action: "message-delete", campaignId: null, title: "שיעור הפרשת חלה" });
    expect(await code(service.remove(awaiting.id))).toBeNull();
  });

  it("lists the messages that went to a customer in her history", () => {
    const { historyFor } = setup();
    expect(
      historyFor({ id: "c-2", groupIds: ["g-trip"], whatsappConnected: false }).map((message) => [message.kind, message.title, message.status, message.failure]),
    ).toEqual([
      ["custom", "עדכון שעת טיסה לנוסעים", "sent", null],
      ["custom", "מקומות אחרונים לאומן בחנוכה", "failed", "blocked"],
    ]);
    expect(historyFor({ id: "c-3", groupIds: [], whatsappConnected: true }).map((message) => message.title)).toEqual(["מקומות אחרונים לאומן בחנוכה"]);
  });
});

describe("leads with no phone in messages", () => {
  /** The demo's messages with one more lead: she wrote only on Instagram, so she has no number. */
  function withPhonelessLead() {
    const { people } = setup();
    const noPhone = { id: "l-5", name: "פנייה מאינסטגרם", phone: null, status: "no-answer" as const, archived: false };
    return createDemoMessages({ ...people, leads: [...people.leads, noPhone] }).service;
  }

  it("leaves her out of every audience, as having no phone", async () => {
    const service = withPhonelessLead();
    const leftOut = { noPhone: 1, optedOut: 0, noFirstName: 0, duplicates: 0 };
    expect(await service.count({ ...EMPTY_AUDIENCE, leadIds: ["l-5"] }, "שלום")).toEqual({ recipients: 0, leftOut });
    expect(await service.count({ ...EMPTY_AUDIENCE, leadStatuses: ["no-answer"] }, "שלום")).toEqual({ recipients: 0, leftOut });
  });

  it("keeps her on a message picked by hand, with no number", async () => {
    const service = withPhonelessLead();
    const message = await service.create({ title: "בדיקה", leadIds: ["l-5"] });
    expect(message.picked.leads).toEqual([{ id: "l-5", name: "פנייה מאינסטגרם", phone: "" }]);
  });
});
