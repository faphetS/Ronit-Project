import express, { type NextFunction, type Request, type Response, type Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { env } from "../../config/env.js";
import type { Db } from "../../config/pg.js";
import { AppError } from "../../lib/errors.js";
import { validate } from "../../middleware/validate.js";
import { hashToken } from "../../lib/tokens.js";
import { DEVICE_COOKIE, SESSION_COOKIE, readCookie } from "../auth/auth.cookies.js";
import { authDeps, authDepsFromEnv, requireDashboardOrigin, requireStaff, withAuthDeps, type AuthDepsResolver } from "../auth/auth.middleware.js";
import { changeOwnPassword } from "../auth/staff-accounts.service.js";
import { needsTemplates } from "../greetings/outbox.sender.js";
import { greetingsChannelFromEnv } from "../greetings/greetings.channels.js";
import { zernioFromEnv, type ZernioClient } from "../greetings/zernio.client.js";
import { sendMediaFile } from "../greetings/message-media.js";
import { copyDepsFromEnv } from "../monday-copy/monday-copy.cron.js";
import { isAllowed } from "../whatsapp/uman-welcome.service.js";
import { startManualCopy, type CopyDeps } from "../monday-copy/monday-copy.service.js";
import {
  addCustomerNote,
  customerCounts,
  customerMessages,
  getCustomer,
  listCustomers,
  listIntakes,
  passportAccessLog,
  revealPassport,
  type Viewer,
} from "./customers.service.js";
import { can, loadAccess, requireAccess, staffOf } from "./dashboard.access.js";
import { idParam, sendData } from "./dashboard.format.js";
import { addLead, addLeadPhone } from "./lead-add.service.js";
import { addLeadNote, deleteLeadNote, editLeadNote } from "./lead-notes.service.js";
import { setLeadStatus } from "./lead-status.service.js";
import {
  AccessSchema,
  AudienceCountSchema,
  BirthdaySettingsSchema,
  CampaignPatchSchema,
  CustomerListQuerySchema,
  InviteSchema,
  LeadListQuerySchema,
  LeadNoteSchema,
  LeadPhoneSchema,
  GroupPatchSchema,
  JoinGroupSchema,
  LeadStatusSchema,
  MentionsSeenSchema,
  MessagePatchSchema,
  NewGroupSchema,
  NewLeadSchema,
  NewMessageSchema,
  NoteSchema,
  OptOutSchema,
  OwnPasswordSchema,
  PassportViewSchema,
  PermissionChangeSchema,
  ProfileSchema,
  SecuritySchema,
  SignInChangeSchema,
} from "./dashboard.validator.js";
import {
  approveCampaign,
  audiences,
  birthdaySettings,
  birthdaysOverview,
  campaignHistory,
  createCampaign,
  currentCampaign,
  sendCampaignTest,
  submitCampaign,
  updateBirthdaySettings,
  updateCampaign,
  type GreetingsDeps,
  type WhatsAppStatusDto,
} from "./greetings.service.js";
import { createGroup, joinGroup, removeGroup, removeMember, updateGroup } from "./crm-groups.service.js";
import { getGroup, groupParticipants, listGroups } from "./groups.service.js";
import { mondayCopyStatus } from "./imports.service.js";
import { getLead, leadCounts, leadDays, listLeads } from "./leads.service.js";
import { listMentions, markMentionsSeen } from "./mentions.service.js";
import {
  attachMedia,
  audienceCount,
  createMessage,
  deleteMessage,
  getMessage,
  listMessages,
  messageMedia,
  updateMessage,
  type MessagesDeps,
  type MessagesViewer,
} from "./messages.service.js";
import { approveMessage, resendFailed, sendMessageTest, stopMessage, submitMessage } from "./messages.steps.js";
import { setCustomerOptOut, setLeadOptOut } from "./opt-out.service.js";
import { overviewStats, recentActivity } from "./overview.service.js";
import { rawFile, uploadedFile } from "./upload.js";
import {
  auditLog,
  changeAccess,
  changePermission,
  changeSignIn,
  directory,
  invite,
  permissions,
  removeUser,
  securitySettings,
  updateProfile,
  updateSecurity,
} from "./users.service.js";

function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.set("Cache-Control", "no-store");
  next();
}

/**
 * Requests per minute for one signed-in session (a screen makes 8 to 15). Keyed by the session, not
 * the address: everyone reaches the server through Vercel's. Without a session, by address.
 *
 * Not also per address: staff share Vercel's few addresses, so a flood of signed-out requests sent
 * through the dashboard's own address would fill them and lock every staff member out. Requests
 * without a session are already counted per address here, apart from staff.
 */
export const DASHBOARD_REQUESTS_PER_MINUTE = 600;

function dashboardLimiter(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
      const session = readCookie(req, SESSION_COOKIE);
      return session ? `session:${hashToken(session)}` : `ip:${ipKeyGenerator(req.ip ?? "")}`;
    },
    message: { status: "error", code: "RATE_LIMITED", message: "Too many requests" },
  });
}

/**
 * Password changes per session in 15 minutes. Each one runs a deliberately slow hash or two,
 * so a signed-in session can't loop them and keep the server's hashing busy for everyone.
 */
export const PASSWORD_CHANGES_PER_WINDOW = 10;

function passwordChangeLimiter() {
  return rateLimit({
    windowMs: 15 * 60_000,
    limit: PASSWORD_CHANGES_PER_WINDOW,
    standardHeaders: true,
    legacyHeaders: false,
    // requireStaff has run: every request here has a session.
    keyGenerator: (req) => `session:${hashToken(readCookie(req, SESSION_COOKIE) ?? "")}`,
    message: { status: "error", code: "TOO_MANY_ATTEMPTS", message: "Too many password changes — try again in 15 minutes" },
  });
}

/** A demo account sees the dashboard's sample data only: none of Ronit's real data, and no changes to it. */
function refuseDemo(req: Request, _res: Response, next: NextFunction): void {
  if (staffOf(req).user.demo) throw new AppError(403, "Demo accounts see sample data only", "DEMO_ACCOUNT");
  next();
}

export interface DashboardOptions {
  /** The copy from Monday: whether it's on, and how to reach Monday. Tests pass a fake. */
  copy?: { enabled: boolean; deps: (db: Db) => CopyDeps };
  /** Requests per minute per session. */
  requestsPerMinute?: number;
  /** WhatsApp for greetings: Zernio (null while it isn't connected), and whether greetings go out. Tests pass a fake. */
  whatsapp?: { zernio: () => ZernioClient | null; sending: () => boolean; isAllowed: (msisdn: string) => boolean; language: string };
  /** Custom messages: the daily limit, where files are kept and served from, and the advertisement's sender. Tests pass their own. */
  messages?: { dailyLimit: number; mediaDir: string; mediaPublicUrl: string | undefined; senderName: string };
}

const whatsappFromEnv: NonNullable<DashboardOptions["whatsapp"]> = {
  zernio: zernioFromEnv,
  sending: () => env.GREETINGS_ENABLED && env.GREETINGS_CHANNEL === "zernio" && needsTemplates(greetingsChannelFromEnv()),
  isAllowed,
  language: env.ZERNIO_TEMPLATE_LANGUAGE,
};

const messagesFromEnv: NonNullable<DashboardOptions["messages"]> = {
  dailyLimit: env.GREETINGS_DAILY_LIMIT,
  mediaDir: env.MESSAGE_MEDIA_DIR,
  mediaPublicUrl: env.MEDIA_PUBLIC_URL,
  senderName: env.MESSAGES_SENDER_NAME,
};

/**
 * /api/dashboard: everything the dashboard's screens read and change, for signed-in staff, by
 * the permission table. Design: docs/superpowers/specs/2026-11-02-dashboard-data-design.md
 */
export function createDashboardRouter(resolveDeps: AuthDepsResolver, options: DashboardOptions = {}): Router {
  const copy = options.copy ?? { enabled: env.MONDAY_COPY_ENABLED, deps: copyDepsFromEnv };
  const whatsapp = options.whatsapp ?? whatsappFromEnv;
  const messages = options.messages ?? messagesFromEnv;
  const router = express.Router();
  router.use(
    noStore,
    dashboardLimiter(options.requestsPerMinute ?? DASHBOARD_REQUESTS_PER_MINUTE),
    withAuthDeps(resolveDeps),
    requireDashboardOrigin,
    requireStaff,
    refuseDemo,
    loadAccess,
  );

  const db = (res: Response) => authDeps(res).db;
  const now = (res: Response) => authDeps(res).now();
  const viewer = (req: Request): Viewer => ({ userId: staffOf(req).user.id, passports: can(req, "passports", "view") });
  const greetings = (req: Request, res: Response): GreetingsDeps => ({
    db: db(res),
    zernio: whatsapp.zernio(),
    language: whatsapp.language,
    isAllowed: whatsapp.isAllowed,
    showsCustomers: can(req, "customers", "view"),
    now: () => now(res),
  });
  const messagesDeps = (res: Response): MessagesDeps => ({
    db: db(res),
    zernio: whatsapp.zernio(),
    language: whatsapp.language,
    isAllowed: whatsapp.isAllowed,
    now: () => now(res),
    ...messages,
  });
  const messagesViewer = (req: Request): MessagesViewer => ({
    userId: staffOf(req).user.id,
    showsCustomers: can(req, "customers", "view"),
    showsLeads: can(req, "leads", "view"),
  });

  // ---- Leads (copied from Monday, and written by the intake; a status changed here stays in the CRM) ----
  router.get("/leads", requireAccess("leads", "view"), async (req, res) => {
    const { tagged, ...filters } = LeadListQuerySchema.parse(req.query);
    sendData(res, await listLeads(db(res), { ...filters, taggedUserId: tagged === "me" ? staffOf(req).user.id : undefined }));
  });
  router.get("/leads/counts", requireAccess("leads", "view"), async (_req, res) => {
    sendData(res, await leadCounts(db(res)));
  });
  router.get("/leads/days", requireAccess("leads", "view"), async (_req, res) => {
    sendData(res, await leadDays(db(res)));
  });
  router.get("/leads/:id", requireAccess("leads", "view"), async (req, res) => {
    sendData(res, await getLead(db(res), idParam(req.params.id, "Lead")));
  });
  // Add lead: for people who phone or walk in. LEAD_EXISTS carries the lead that already has her details.
  router.post("/leads", requireAccess("leads", "full"), validate({ body: NewLeadSchema }), async (req, res) => {
    const id = await addLead(db(res), req.body, staffOf(req).user.id, now(res));
    sendData(res, { lead: await getLead(db(res), id) }, 201);
  });
  // Add phone: only for a lead without one.
  router.post("/leads/:id/phone", requireAccess("leads", "full"), validate({ body: LeadPhoneSchema }), async (req, res) => {
    const id = idParam(req.params.id, "Lead");
    await addLeadPhone(db(res), id, req.body.phone, staffOf(req).user.id, now(res));
    sendData(res, { lead: await getLead(db(res), id) });
  });
  router.post("/leads/:id/status", requireAccess("leads", "full"), validate({ body: LeadStatusSchema }), async (req, res) => {
    const id = idParam(req.params.id, "Lead");
    await setLeadStatus(db(res), { leadId: id, status: req.body.status, byUserId: staffOf(req).user.id }, now(res));
    sendData(res, await getLead(db(res), id));
  });
  // "Don't send messages": by number, for every kind of message.
  router.post("/leads/:id/opt-out", requireAccess("leads", "full"), validate({ body: OptOutSchema }), async (req, res) => {
    const id = idParam(req.params.id, "Lead");
    await setLeadOptOut(db(res), id, { optedOut: req.body.optedOut, byUserId: staffOf(req).user.id, at: now(res) });
    sendData(res, await getLead(db(res), id));
  });
  // Notes are kept in the CRM only. Only the author or an admin edits or deletes one. A note can tag staff (mentions).
  const editorOf = (req: Request) => ({ id: staffOf(req).user.id, role: staffOf(req).user.role });
  router.post("/leads/:id/notes", requireAccess("leads", "full"), validate({ body: LeadNoteSchema }), async (req, res) => {
    const note = await addLeadNote(
      db(res),
      idParam(req.params.id, "Lead"),
      staffOf(req).user.id,
      req.body.text,
      now(res),
      req.body.mentions,
      req.body.category,
    );
    sendData(res, note, 201);
  });
  router.post("/leads/:id/notes/:noteId", requireAccess("leads", "full"), validate({ body: LeadNoteSchema }), async (req, res) => {
    const leadId = idParam(req.params.id, "Lead");
    sendData(
      res,
      await editLeadNote(db(res), editorOf(req), leadId, idParam(req.params.noteId, "Note"), req.body.text, now(res), req.body.mentions, req.body.category),
    );
  });
  router.post("/leads/:id/notes/:noteId/delete", requireAccess("leads", "full"), async (req, res) => {
    await deleteLeadNote(db(res), editorOf(req), idParam(req.params.id, "Lead"), idParam(req.params.noteId, "Note"));
    sendData(res, { deleted: true });
  });

  // ---- Mentions: the notes you were tagged in ----
  router.get("/mentions", requireAccess("leads", "view"), async (req, res) => {
    sendData(res, await listMentions(db(res), staffOf(req).user.id));
  });
  router.post("/mentions/seen", requireAccess("leads", "view"), validate({ body: MentionsSeenSchema }), async (req, res) => {
    sendData(res, await markMentionsSeen(db(res), staffOf(req).user.id, req.body.noteIds, now(res)));
  });

  // ---- Customers and passports ----
  router.get("/customers", requireAccess("customers", "view"), async (req, res) => {
    sendData(res, await listCustomers(db(res), viewer(req), CustomerListQuerySchema.parse(req.query), now(res)));
  });
  router.get("/customers/counts", requireAccess("customers", "view"), async (_req, res) => {
    sendData(res, await customerCounts(db(res), now(res)));
  });
  router.get("/customers/intakes", requireAccess("passports", "view"), async (_req, res) => {
    sendData(res, await listIntakes(db(res)));
  });
  router.get("/customers/:id", requireAccess("customers", "view"), async (req, res) => {
    sendData(res, await getCustomer(db(res), viewer(req), idParam(req.params.id, "Customer")));
  });
  router.get("/customers/:id/messages", requireAccess("customers", "view"), async (req, res) => {
    sendData(res, await customerMessages(db(res), idParam(req.params.id, "Customer")));
  });
  router.get("/customers/:id/access-log", requireAccess("passports", "view"), async (req, res) => {
    sendData(res, await passportAccessLog(db(res), idParam(req.params.id, "Customer")));
  });
  router.post("/customers/:id/notes", requireAccess("customers", "full"), validate({ body: NoteSchema }), async (req, res) => {
    sendData(res, await addCustomerNote(db(res), viewer(req), idParam(req.params.id, "Customer"), req.body.text, now(res)), 201);
  });
  router.post("/customers/:id/opt-out", requireAccess("customers", "full"), validate({ body: OptOutSchema }), async (req, res) => {
    const id = idParam(req.params.id, "Customer");
    await setCustomerOptOut(db(res), id, { optedOut: req.body.optedOut, byUserId: staffOf(req).user.id, at: now(res) });
    sendData(res, await getCustomer(db(res), viewer(req), id));
  });
  router.post("/customers/:id/passport-views", requireAccess("passports", "view"), validate({ body: PassportViewSchema }), async (req, res) => {
    sendData(res, await revealPassport(db(res), viewer(req), idParam(req.params.id, "Passport"), req.body.part, now(res)));
  });

  // ---- Trips and events ----
  router.get("/groups", requireAccess("customers", "view"), async (_req, res) => {
    sendData(res, await listGroups(db(res)));
  });
  router.get("/groups/:id", requireAccess("customers", "view"), async (req, res) => {
    sendData(res, await getGroup(db(res), idParam(req.params.id, "Group")));
  });
  router.get("/groups/:id/participants", requireAccess("customers", "view"), async (req, res) => {
    sendData(res, await groupParticipants(db(res), viewer(req), idParam(req.params.id, "Group"), now(res)));
  });
  // Groups made here can be edited and removed here; Monday groups cannot. Joining also changes the lead, so it needs leads full too.
  router.post("/groups", requireAccess("customers", "full"), validate({ body: NewGroupSchema }), async (req, res) => {
    const id = await createGroup(db(res), req.body, now(res));
    sendData(res, await getGroup(db(res), id), 201);
  });
  router.post("/groups/:id", requireAccess("customers", "full"), validate({ body: GroupPatchSchema }), async (req, res) => {
    const id = idParam(req.params.id, "Group");
    await updateGroup(db(res), id, req.body, now(res));
    sendData(res, await getGroup(db(res), id));
  });
  router.post("/groups/:id/remove", requireAccess("customers", "full"), async (req, res) => {
    await removeGroup(db(res), idParam(req.params.id, "Group"), now(res));
    sendData(res, { removed: true });
  });
  router.post("/groups/:id/members", requireAccess("customers", "full"), requireAccess("leads", "full"), validate({ body: JoinGroupSchema }), async (req, res) => {
    const joined = await joinGroup(db(res), idParam(req.params.id, "Group"), req.body.leadId, staffOf(req).user.id, now(res));
    sendData(res, { customerId: joined.customerId, alreadyMember: joined.alreadyMember });
  });
  router.post("/groups/:id/members/:memberId/remove", requireAccess("customers", "full"), async (req, res) => {
    await removeMember(db(res), idParam(req.params.id, "Group"), idParam(req.params.memberId, "Member"));
    sendData(res, { removed: true });
  });

  // ---- Overview: for everyone signed in ----
  router.get("/overview/stats", async (_req, res) => {
    sendData(res, await overviewStats(db(res), now(res)));
  });
  router.get("/overview/activity", async (req, res) => {
    const access = { leads: can(req, "leads", "view"), customers: can(req, "customers", "view"), passports: can(req, "passports", "view") };
    sendData(res, await recentActivity(db(res), now(res), access));
  });

  // ---- Greetings and birthdays ----
  router.get("/greetings/current", requireAccess("greetings", "view"), async (req, res) => {
    sendData(res, await currentCampaign(db(res), can(req, "customers", "view")));
  });
  router.get("/greetings/history", requireAccess("greetings", "view"), async (_req, res) => {
    sendData(res, await campaignHistory(db(res)));
  });
  router.get("/greetings/audiences", requireAccess("greetings", "view"), async (_req, res) => {
    sendData(res, await audiences(db(res), now(res)));
  });
  router.get("/greetings/whatsapp", requireAccess("greetings", "view"), (_req, res) => {
    const status: WhatsAppStatusDto = {
      connected: whatsapp.zernio() !== null,
      sending: whatsapp.sending(),
      dailyLimit: messages.dailyLimit,
      filesReady: Boolean(messages.mediaPublicUrl),
    };
    sendData(res, status);
  });
  // A greeting for the next holiday, then its text and audience, WhatsApp's review, Ronit's approval and a test.
  router.post("/greetings", requireAccess("greetings", "full"), async (req, res) => {
    sendData(res, await createCampaign(greetings(req, res), staffOf(req)), 201);
  });
  router.post("/greetings/:id", requireAccess("greetings", "full"), validate({ body: CampaignPatchSchema }), async (req, res) => {
    sendData(res, await updateCampaign(greetings(req, res), staffOf(req), idParam(req.params.id, "Campaign"), req.body));
  });
  router.post("/greetings/:id/submit", requireAccess("greetings", "full"), async (req, res) => {
    sendData(res, await submitCampaign(greetings(req, res), staffOf(req), idParam(req.params.id, "Campaign")));
  });
  router.post("/greetings/:id/approve", requireAccess("greetings", "full"), async (req, res) => {
    sendData(res, await approveCampaign(greetings(req, res), staffOf(req), idParam(req.params.id, "Campaign")));
  });
  router.post("/greetings/:id/test", requireAccess("greetings", "full"), async (req, res) => {
    sendData(res, await sendCampaignTest(greetings(req, res), staffOf(req), idParam(req.params.id, "Campaign")));
  });
  router.get("/birthdays/settings", requireAccess("greetings", "view"), async (_req, res) => {
    sendData(res, await birthdaySettings(db(res)));
  });
  router.post("/birthdays/settings", requireAccess("greetings", "full"), validate({ body: BirthdaySettingsSchema }), async (req, res) => {
    sendData(res, await updateBirthdaySettings(greetings(req, res), staffOf(req), req.body));
  });
  router.get("/birthdays/overview", requireAccess("greetings", "view"), async (req, res) => {
    sendData(res, await birthdaysOverview(db(res), now(res), can(req, "customers", "view")));
  });

  // ---- Custom messages: the office's own text, to people it picks ----
  router.get("/messages", requireAccess("greetings", "view"), async (_req, res) => {
    sendData(res, await listMessages(db(res)));
  });
  // Before /messages/:id: "audience-count" is no message.
  router.post("/messages/audience-count", requireAccess("greetings", "view"), validate({ body: AudienceCountSchema }), async (req, res) => {
    sendData(res, await audienceCount(db(res), req.body.audience, req.body.message));
  });
  router.post("/messages", requireAccess("greetings", "full"), validate({ body: NewMessageSchema }), async (req, res) => {
    sendData(res, await createMessage(messagesDeps(res), messagesViewer(req), req.body), 201);
  });
  router.get("/messages/:id", requireAccess("greetings", "view"), async (req, res) => {
    sendData(res, await getMessage(messagesDeps(res), messagesViewer(req), idParam(req.params.id, "Message")));
  });
  router.get("/messages/:id/media", requireAccess("greetings", "view"), async (req, res) => {
    sendMediaFile(res, messages.mediaDir, await messageMedia(db(res), idParam(req.params.id, "Message")), "private, no-store");
  });
  router.post("/messages/:id", requireAccess("greetings", "full"), validate({ body: MessagePatchSchema }), async (req, res) => {
    sendData(res, await updateMessage(messagesDeps(res), messagesViewer(req), idParam(req.params.id, "Message"), req.body));
  });
  router.post("/messages/:id/media", requireAccess("greetings", "full"), rawFile, async (req, res) => {
    sendData(res, await attachMedia(messagesDeps(res), messagesViewer(req), idParam(req.params.id, "Message"), uploadedFile(req)));
  });
  router.post("/messages/:id/delete", requireAccess("greetings", "full"), async (req, res) => {
    await deleteMessage(messagesDeps(res), messagesViewer(req), idParam(req.params.id, "Message"));
    sendData(res, { deleted: true });
  });
  // WhatsApp's review, a test to your own WhatsApp, the approval; then stopping, or sending the failed ones again.
  const messageStep = (path: string, step: typeof submitMessage) =>
    router.post(`/messages/:id/${path}`, requireAccess("greetings", "full"), async (req, res) => {
      sendData(res, await step(messagesDeps(res), messagesViewer(req), idParam(req.params.id, "Message")));
    });
  messageStep("submit", submitMessage);
  messageStep("test", sendMessageTest);
  messageStep("approve", approveMessage);
  messageStep("stop", stopMessage);
  messageStep("resend-failed", resendFailed);

  // ---- Users and access ----
  // Everyone reads the team (for "who did it" lines), the permission table and the switches.
  router.get("/users", async (req, res) => {
    sendData(res, await directory(db(res), staffOf(req), can(req, "users", "full")));
  });
  router.post("/users/me", validate({ body: ProfileSchema }), async (req, res) => {
    sendData(res, await updateProfile(db(res), staffOf(req), req.body, now(res)));
  });
  // Your own password; requireStaff has checked the session cookie, so it's there.
  const passwordChanges = passwordChangeLimiter();
  router.post("/users/me/password", passwordChanges, validate({ body: OwnPasswordSchema }), async (req, res) => {
    const session = { sessionToken: readCookie(req, SESSION_COOKIE) ?? "", deviceToken: readCookie(req, DEVICE_COOKIE) };
    await changeOwnPassword(authDeps(res), staffOf(req).user.id, session, req.body);
    sendData(res, null);
  });
  router.get("/users/permissions", async (_req, res) => {
    sendData(res, await permissions(db(res)));
  });
  router.post("/users/permissions", requireAccess("users", "full"), validate({ body: PermissionChangeSchema }), async (req, res) => {
    sendData(res, await changePermission(db(res), staffOf(req), req.body, now(res)));
  });
  router.get("/users/security", async (_req, res) => {
    sendData(res, await securitySettings(db(res)));
  });
  router.post("/users/security", requireAccess("users", "full"), validate({ body: SecuritySchema }), async (req, res) => {
    sendData(res, await updateSecurity(db(res), staffOf(req), req.body.setting, req.body.enabled, now(res)));
  });
  router.get("/users/audit", requireAccess("users", "full"), async (_req, res) => {
    sendData(res, await auditLog(db(res)));
  });
  router.post("/users/invites", requireAccess("users", "full"), validate({ body: InviteSchema }), async (req, res) => {
    sendData(res, await invite(authDeps(res), staffOf(req), req.body), 201);
  });
  router.post("/users/:id/access", requireAccess("users", "full"), validate({ body: AccessSchema }), async (req, res) => {
    sendData(res, await changeAccess(authDeps(res), staffOf(req), idParam(req.params.id, "Staff user"), req.body));
  });
  router.post("/users/:id/sign-in", requireAccess("users", "full"), passwordChanges, validate({ body: SignInChangeSchema }), async (req, res) => {
    const userId = idParam(req.params.id, "Staff user");
    sendData(res, await changeSignIn(authDeps(res), staffOf(req), userId, req.body, readCookie(req, SESSION_COOKIE)));
  });
  router.post("/users/:id/remove", requireAccess("users", "full"), async (req, res) => {
    await removeUser(authDeps(res), staffOf(req), idParam(req.params.id, "Staff user"));
    sendData(res, null);
  });

  // ---- The copy from Monday ----
  // Everyone sees when the data was copied (the leads screen says so); admins can copy now.
  router.get("/imports/latest", async (_req, res) => {
    sendData(res, await mondayCopyStatus(db(res), copy.enabled, now(res)));
  });
  router.post("/imports/run", requireAccess("import", "full"), async (req, res) => {
    if (!copy.enabled) throw new AppError(503, "The copy from Monday is switched off on this server", "COPY_OFF");
    sendData(res, await startManualCopy(copy.deps(db(res)), staffOf(req).user.id), 202);
  });

  return router;
}

export default createDashboardRouter(authDepsFromEnv);
