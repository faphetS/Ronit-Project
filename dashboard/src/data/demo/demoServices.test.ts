import { describe, expect, it } from "vitest";
import { ApiError } from "../http/client";
import { EMPTY_AUDIENCE } from "../rules";
import { NotFoundError, type NewLead } from "../services";
import type { LeadEvent, MessageAudience } from "../types";
import { createDemoServices } from "./demoServices";

const ME = { id: "demo-user", name: "חשבון הדגמה", initial: "ח", role: "admin" as const, passportAccess: true, demo: true };

describe("the demo's sample data", () => {
  it("fills every screen, and every lead, customer and group opens", async () => {
    const demo = createDemoServices(ME);
    const leads = await demo.leads.list();
    expect(leads.length).toBeGreaterThan(50);
    expect((await demo.leads.counts()).all).toBeGreaterThan(0);
    expect((await demo.leads.days()).length).toBeGreaterThan(20);
    for (const lead of leads) expect((await demo.leads.get(lead.id)).history.length).toBeGreaterThan(0);

    const customers = await demo.customers.list({ pageSize: 100 });
    expect(customers.total).toBe(20);
    const counts = await demo.customers.counts();
    for (const filter of ["whatsapp-today", "expiring", "missing-passport"] as const) {
      expect(counts[filter]).toBeGreaterThan(0);
      expect((await demo.customers.list({ filter, pageSize: 100 })).total).toBe(counts[filter]);
    }
    for (const customer of customers.items) {
      await demo.customers.get(customer.id);
      expect((await demo.customers.messages(customer.id)).length).toBeGreaterThan(0);
      await demo.customers.accessLog(customer.id);
    }
    expect(await demo.customers.intakes()).toHaveLength(3);

    const groups = await demo.groups.list();
    expect(groups.length).toBeGreaterThanOrEqual(4);
    for (const group of groups) {
      await demo.groups.get(group.id);
      expect(await demo.groups.participants(group.id)).toHaveLength(group.registered);
    }

    const stats = await demo.overview.stats();
    expect(stats.customers).toBe(20);
    expect(stats.weeklyLeads).toHaveLength(8);
    expect((await demo.overview.activity()).length).toBeGreaterThan(5);

    const birthdays = await demo.birthdays.overview();
    expect(birthdays.today).toHaveLength(1);
    expect(birthdays.upcoming).toHaveLength(4);
    expect(birthdays.recent).toHaveLength(5);
    expect((await demo.users.list()).users.some((user) => user.id === ME.id)).toBe(true);
    // The copy reads the trip and challah boards only, and its totals count them as the server does.
    const copied = await demo.imports.latest();
    expect(copied.boards.map((board) => board.kind)).toEqual(["flight", "challah"]);
    expect(copied.totals.itemsFound).toBe(copied.boards.reduce((sum, board) => sum + board.items, 0));
    expect(copied.totals.withoutPhone).toBe(3);
  });

  it("keeps notes on a lead in memory: add, edit, delete", async () => {
    const demo = createDemoServices(ME);
    const [lead] = await demo.leads.list();
    const before = (await demo.leads.get(lead.id)).history.length;
    const note = await demo.leads.addNote(lead.id, "התקשרתי, תחזור אליי");
    expect(note).toMatchObject({ text: "התקשרתי, תחזור אליי", byUserId: ME.id, source: "crm", editedAt: null });
    let history = (await demo.leads.get(lead.id)).history;
    expect(history).toHaveLength(before + 1);
    expect(history[0].id).toBe(note.id);
    const edited = await demo.leads.editNote(lead.id, note.id, "שיחה נוספת מחר");
    expect(edited.text).toBe("שיחה נוספת מחר");
    expect(edited.editedAt).not.toBeNull();
    expect((await demo.leads.get(lead.id)).history[0].text).toBe("שיחה נוספת מחר");
    await demo.leads.deleteNote(lead.id, note.id);
    history = (await demo.leads.get(lead.id)).history;
    expect(history).toHaveLength(before);
    await expect(demo.leads.editNote(lead.id, note.id, "x")).rejects.toThrow();
    await expect(demo.leads.addNote("nope", "x")).rejects.toThrow();
  });

  it("rings the bell once: a teammate tagged the demo user, and it can be read", async () => {
    const demo = createDemoServices(ME);
    const feed = await demo.leads.mentions();
    expect(feed.unread).toBe(1);
    expect(feed.items).toHaveLength(1);
    const [mention] = feed.items;
    expect(mention).toMatchObject({ byUserId: "u-michal", seen: false });
    expect(mention.text.startsWith(`@${ME.name} `)).toBe(true);
    const lead = await demo.leads.get(mention.leadId);
    expect(mention.leadName).toBe(lead.name);
    expect(lead.history[0]).toMatchObject({ id: mention.noteId, byUserId: "u-michal", mentions: [ME.id] });

    expect(await demo.leads.markMentionsSeen(["another-note"])).toEqual({ unread: 1 });
    expect(await demo.leads.markMentionsSeen()).toEqual({ unread: 0 });
    expect((await demo.leads.mentions()).items[0].seen).toBe(true);
  });

  it("keeps a note's tags: each once, kept by an edit without them, replaced by one with them", async () => {
    const demo = createDemoServices(ME);
    const [lead] = await demo.leads.list();
    const note = await demo.leads.addNote(lead.id, "@מיכל לוי אפשר לחזור אליה?", ["u-michal", "u-michal", "u-noa"]);
    expect(note.mentions).toEqual(["u-michal", "u-noa"]);
    expect((await demo.leads.editNote(lead.id, note.id, "@מיכל לוי @נועה כהן אפשר לחזור אליה מחר?")).mentions).toEqual(["u-michal", "u-noa"]);
    expect((await demo.leads.editNote(lead.id, note.id, "בלי תיוג", [])).mentions).toEqual([]);
    expect((await demo.leads.get(lead.id)).history[0].mentions).toEqual([]);
    // The demo user's own notes never ring their bell.
    await demo.leads.addNote(lead.id, `@${ME.name}`, [ME.id]);
    expect((await demo.leads.mentions()).items).toHaveLength(1);
  });

  it("makes, changes and removes a group, and registers a lead in it", async () => {
    const demo = createDemoServices(ME);
    const group = await demo.groups.create({ name: "פרויקט בדיקה", type: "project", capacity: 10 });
    expect(group).toMatchObject({ name: "פרויקט בדיקה", type: "project", fromCrm: true, registered: 0, capacity: 10 });
    expect((await demo.groups.list()).some((entry) => entry.id === group.id)).toBe(true);
    const renamed = await demo.groups.update(group.id, { name: "שם חדש", startsOn: "2027-01-05" });
    expect(renamed).toMatchObject({ name: "שם חדש", startsOn: "2027-01-05", fromCrm: true });

    const lead = (await demo.leads.list()).find((entry) => entry.status !== "registered")!;
    const customersBefore = (await demo.customers.list({ pageSize: 100 })).total;
    const added = await demo.groups.addLead(group.id, lead.id);
    expect(added.alreadyMember).toBe(false);
    expect((await demo.customers.list({ pageSize: 100 })).total).toBe(customersBefore + 1);
    const participants = await demo.groups.participants(group.id);
    expect(participants).toHaveLength(1);
    expect(participants[0]).toMatchObject({ customerId: added.customerId, addedInCrm: true });
    expect((await demo.groups.get(group.id)).registered).toBe(1);
    const saved = await demo.leads.get(lead.id);
    expect(saved).toMatchObject({ status: "registered", customerId: added.customerId });
    expect(saved.groups).toEqual([{ id: group.id, name: "שם חדש", type: "project" }]);

    expect(await demo.groups.addLead(group.id, lead.id)).toEqual({ customerId: added.customerId, alreadyMember: true });
    expect(await demo.groups.participants(group.id)).toHaveLength(1);

    await demo.groups.removeMember(group.id, participants[0].id);
    expect(await demo.groups.participants(group.id)).toHaveLength(0);
    expect((await demo.leads.get(lead.id)).groups ?? []).toHaveLength(0);
    await demo.groups.addLead(group.id, lead.id);
    await demo.groups.remove(group.id);
    expect((await demo.groups.list()).some((entry) => entry.id === group.id)).toBe(false);
    await expect(demo.groups.get(group.id)).rejects.toThrow();
    await expect(demo.groups.addLead("nope", lead.id)).rejects.toThrow();
  });

  it("changes a lead's status in memory, so the demo board drags", async () => {
    const demo = createDemoServices(ME);
    const [lead] = await demo.leads.list({ status: "new" });
    expect(await demo.leads.setStatus(lead.id, "no-answer")).toMatchObject({ id: lead.id, status: "no-answer" });
    expect((await demo.leads.get(lead.id)).status).toBe("no-answer");
    await expect(demo.leads.setStatus("no-such-lead", "new")).rejects.toThrow();
  });

  it("takes a greeting through writing, WhatsApp's review, a test and approval", async () => {
    const demo = createDemoServices(ME);
    const current = await demo.greetings.current();
    expect(current).toMatchObject({ status: "draft", stage: "write" });
    if (!current) return;
    expect(await demo.greetings.whatsapp()).toEqual({ connected: true, sending: true, dailyLimit: 250, filesReady: true });
    const audiences = await demo.greetings.audiences();
    await demo.greetings.update(current.id, { message: "חג שמח {שם פרטי}!", audienceId: audiences[1].id });
    expect(await demo.greetings.submit(current.id)).toMatchObject({ status: "awaiting-approval", stage: "approve", template: { status: "APPROVED" } });
    expect((await demo.greetings.sendTest(current.id)).lastTest?.toUserId).toBe(ME.id);
    expect(await demo.greetings.approve(current.id)).toMatchObject({ status: "scheduled", stage: "track", approvedByUserId: ME.id });
    const history = await demo.greetings.history();
    expect(history.filter((campaign) => campaign.status === "completed").length).toBeGreaterThan(0);
    expect((await demo.greetings.create()).id).toBe(current.id);
    // Editing the text after approval sends it back to be written and reviewed again.
    expect(await demo.greetings.update(current.id, { message: "טקסט חדש" })).toMatchObject({ status: "draft", approvedAt: null });
  });

  it("opens passports, saves notes, and changes people, permissions, switches and birthdays", async () => {
    const demo = createDemoServices(ME);
    const withPassport = (await demo.customers.list({ pageSize: 100 })).items.find((customer) => customer.passport);
    if (!withPassport) throw new Error("no passport in the sample data");
    const reveal = await demo.customers.logPassportView(withPassport.id, "details");
    expect(reveal.number).toBe(withPassport.passport?.number);
    expect((await demo.customers.accessLog(withPassport.id))[0]).toMatchObject({ action: "passport-view", byUserId: ME.id });
    expect((await demo.customers.addNote(withPassport.id, "הערה לדוגמה")).notes[0]).toMatchObject({ text: "הערה לדוגמה", byUserId: ME.id });

    const team = await demo.users.list();
    const sales = team.users.find((user) => user.role === "sales");
    if (!sales) throw new Error("no sales user in the sample data");
    expect((await demo.users.changeAccess(sales.id, { role: "office", passportAccess: true })).users.find((user) => user.id === sales.id)).toMatchObject({
      role: "office",
      passportAccess: true,
    });
    expect((await demo.users.changeSignIn(sales.id, { username: "noa.k", password: "a-new-password" })).users.find((user) => user.id === sales.id)).toMatchObject({
      username: "noa.k",
      hasPassword: true,
    });
    const { invite } = await demo.users.invite({ email: "New@Example.com", name: "חדשה", role: "sales", passportAccess: true });
    expect(invite).toMatchObject({ email: "new@example.com", passportAccess: false });
    await demo.users.remove(invite.id);
    expect((await demo.users.list()).invites.some((entry) => entry.id === invite.id)).toBe(false);
    expect((await demo.users.changePermission({ role: "office", area: "import", access: "view" })).find((row) => row.area === "import")?.access.office).toBe("view");
    expect((await demo.users.updateSecurity("autoSignOut", false)).autoSignOut).toBe(false);
    expect((await demo.users.updateProfile({ name: "דמו", whatsappPhone: "0509999999" })).whatsappPhone).toBe("0509999999");
    expect((await demo.birthdays.updateSettings({ enabled: false, template: "מזל טוב {שם פרטי}" })).approvedTemplate).toBe("מזל טוב {שם פרטי}");

    const actions = (await demo.users.audit()).map((entry) => entry.action);
    for (const action of ["passport-view", "staff-access-changed", "username-changed", "password-set", "staff-invited", "staff-removed", "permission-change", "security-change", "staff-phone-changed"]) {
      expect(actions).toContain(action);
    }
  });

  it("keeps a number's opt-out on its cards, leaves it out of messages, and logs each change", async () => {
    const demo = createDemoServices(ME);
    const [lead] = await demo.leads.list();
    const toLead: MessageAudience = { ...EMPTY_AUDIENCE, leadIds: [lead.id] };
    expect((await demo.messages.count(toLead, "שלום")).recipients).toBe(1);
    expect(await demo.leads.setOptOut(lead.id, true)).toMatchObject({ id: lead.id, messagesOptOut: true });
    expect(await demo.messages.count(toLead, "שלום")).toMatchObject({ recipients: 0, leftOut: { optedOut: 1 } });
    expect((await demo.leads.get(lead.id)).messagesOptOut).toBe(true);

    const [customer] = (await demo.customers.list()).items;
    expect(await demo.customers.setOptOut(customer.id, true)).toMatchObject({ id: customer.id, messagesOptOut: true });
    expect((await demo.customers.get(customer.id)).messagesOptOut).toBe(true);
    expect((await demo.customers.setOptOut(customer.id, false)).messagesOptOut).toBe(false);
    const changes = (await demo.users.audit()).flatMap((entry) => (entry.action === "message-opt-out" ? [entry.optedOut] : []));
    expect(changes).toEqual([false, true, true]);
  });

  it("gives the Messages tab its samples, and lists a sent one in a customer's history", async () => {
    const demo = createDemoServices(ME);
    expect((await demo.messages.list()).map((message) => message.status)).toEqual(["draft", "awaiting-approval", "sending", "completed"]);
    const [customer] = (await demo.customers.list()).items;
    const custom = (await demo.customers.messages(customer.id)).filter((message) => message.kind === "custom");
    expect(custom.map((message) => message.title)).toContain("מקומות אחרונים לאומן בחנוכה");
  });

  it("runs a copy from Monday", async () => {
    const demo = createDemoServices(ME);
    expect(await demo.imports.copyNow()).toMatchObject({ status: "running", trigger: "manual", byUserId: ME.id });
    expect((await demo.imports.latest()).lastRun?.status).toBe("running");
  });
});

/** How a call was refused: its status, code and details; null when it went through. Anything but an API refusal is thrown on. */
async function refusal(call: Promise<unknown>): Promise<{ status: number; code: string; details: Record<string, unknown> } | null> {
  try {
    await call;
    return null;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { status: error.status, code: error.code, details: error.details };
  }
}

describe("adding leads and phones in the demo", () => {
  /** The demo with one lead added by hand: she wrote only on Instagram. */
  async function withAddedLead() {
    const demo = createDemoServices(ME);
    const lead = await demo.leads.add({ name: "  דנה טסט  ", instagramUsername: "@Test.User1", note: " פנתה בטלפון למשרד " });
    return { demo, lead };
  }

  it("adds a lead with only an Instagram username, first among the new leads, with her first note", async () => {
    const { demo, lead } = await withAddedLead();
    expect(lead).toMatchObject({ name: "דנה טסט", phone: null, instagramUsername: "test.user1", source: "manual", status: "new", service: null });
    expect(lead.history.map((note) => [note.text, note.byUserId])).toEqual([["פנתה בטלפון למשרד", ME.id]]);
    expect((await demo.leads.list({ status: "new" }))[0].id).toBe(lead.id);
  });

  it("refuses a form the API would refuse", async () => {
    const demo = createDemoServices(ME);
    const forms: NewLead[] = [
      { name: " ", phone: "0500000101" },
      { name: "דנה טסט" },
      { name: "דנה טסט", phone: "050" },
      { name: "דנה טסט", instagramUsername: "דנה טסט" },
    ];
    for (const form of forms) expect(await refusal(demo.leads.add(form))).toEqual({ status: 400, code: "VALIDATION_ERROR", details: {} });
  });

  it("keeps a lead with no phone out of groups and opt-outs until she has a number, then lets her join", async () => {
    const { demo, lead } = await withAddedLead();
    const [group] = await demo.groups.list();
    expect(await refusal(demo.groups.addLead(group.id, lead.id))).toMatchObject({ status: 409, code: "PHONE_REQUIRED" });
    expect(await refusal(demo.leads.setOptOut(lead.id, true))).toMatchObject({ status: 400, code: "NO_NUMBER" });
    expect(await refusal(demo.leads.addPhone(lead.id, "050"))).toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
    expect(await demo.leads.addPhone(lead.id, "050-000-0101")).toMatchObject({ id: lead.id, phone: "0500000101" });
    expect(await refusal(demo.leads.addPhone(lead.id, "0500000102"))).toMatchObject({ status: 409, code: "HAS_PHONE" });
    expect((await demo.groups.addLead(group.id, lead.id)).alreadyMember).toBe(false);
  });

  it("answers LEAD_EXISTS, with the lead's id, for a phone or a username another lead has", async () => {
    const { demo, lead } = await withAddedLead();
    await demo.leads.addPhone(lead.id, "0500000101");
    const exists = { status: 409, code: "LEAD_EXISTS", details: { leadId: lead.id } };
    expect(await refusal(demo.leads.add({ name: "אחרת", phone: "+972 50-000-0101" }))).toEqual(exists);
    expect(await refusal(demo.leads.add({ name: "אחרת", instagramUsername: "TEST.USER1" }))).toEqual(exists);
    const other = await demo.leads.add({ name: "אחרת", instagramUsername: "test.user2" });
    expect(await refusal(demo.leads.addPhone(other.id, "0500000101"))).toEqual(exists);
  });

  it("doesn't find a lead that isn't there", async () => {
    const demo = createDemoServices(ME);
    await expect(demo.leads.addPhone("no-such-lead", "0500000101")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("leads without a phone, and the notes the CRM writes, in the demo", () => {
  it("has three leads who wrote only on Instagram, each with the CRM's automatic note", async () => {
    const demo = createDemoServices(ME);
    const phoneless = (await demo.leads.list()).filter((lead) => lead.phone === null);
    expect(phoneless.map((lead) => lead.instagramUsername).sort()).toEqual(["demo.roni.a", "demo.shira.k", null]);
    for (const lead of phoneless) expect((await demo.leads.get(lead.id)).history.map((note) => note.category)).toEqual(["auto"]);
  });

  it("keeps two calls with their summaries, which nobody edits or deletes", async () => {
    const demo = createDemoServices(ME);
    const calls: Array<{ leadId: string; note: LeadEvent }> = [];
    for (const lead of await demo.leads.list()) {
      for (const note of (await demo.leads.get(lead.id)).history) if (note.category === "call") calls.push({ leadId: lead.id, note });
    }
    expect(calls).toHaveLength(2);
    const locked = { status: 403, code: "NOTE_LOCKED", details: {} };
    for (const { leadId, note } of calls) {
      expect(note.text).toMatch(/^שיחה (נכנסת|יוצאת) · \d+:\d{2}/);
      expect(note).toMatchObject({ byUserId: null, author: null, source: "crm" });
      expect(await refusal(demo.leads.editNote(leadId, note.id, "שיניתי"))).toEqual(locked);
      expect(await refusal(demo.leads.deleteNote(leadId, note.id))).toEqual(locked);
    }
  });

  it("finds a lead by her Instagram username, with or without the @", async () => {
    const demo = createDemoServices(ME);
    expect((await demo.leads.list({ search: "@Demo.Roni" })).map((lead) => lead.instagramUsername)).toEqual(["demo.roni.a"]);
    expect((await demo.leads.list({ search: "demo.shira" })).map((lead) => lead.name)).toEqual(["שירה קליין"]);
  });
});
