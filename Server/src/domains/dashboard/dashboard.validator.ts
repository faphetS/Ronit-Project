import { z } from "zod";
import { ACCESS_LEVELS, PERMISSION_AREAS, ROLES } from "./dashboard.access.js";
import { SECURITY_SWITCHES } from "./users.service.js";
import { SETTABLE_STATUSES } from "./lead-status.service.js";
import { LEAD_STATUSES as AUDIENCE_LEAD_STATUSES } from "../greetings/audience.js";
import { READY_TEXT_LIMIT } from "../greetings/ready-templates.js";
import { normalizePhone } from "../monday-copy/monday-copy.mapping.js";

// Query strings are parsed in the handlers: Express 5 makes req.query read-only.

const LEAD_STATUSES = ["all", "new", "no-answer", "talking", "details-sent", "registered", "not-relevant"] as const;
const LEAD_SOURCES = ["landing-page", "instagram", "facebook", "whatsapp", "referral", "manual"] as const;

/** A real calendar day as YYYY-MM-DD: "2026-02-30" is refused, not rolled over into March. */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export const LeadListQuerySchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  service: z.enum(["uman", "challah"]).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  search: z.string().max(100).optional(),
  day: z.string().refine(isDay, "Expected a day as YYYY-MM-DD").optional(),
  /** "me": only the leads whose notes tag the person asking. */
  tagged: z.literal("me").optional(),
});

/** A status someone gives a lead: the board's five columns. "details-sent" stays Monday's own. */
export const LeadStatusSchema = z.object({ status: z.enum(SETTABLE_STATUSES) }).strict();

/** Staff tagged in a note (@-mentions): each one once, at most 20. Ids that can't be tagged are dropped by the service. */
const MentionsSchema = z
  .array(z.string().uuid())
  .max(20)
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, "Each person can be tagged once");

/** A plain note, a question, or an answer. */
export const NoteCategorySchema = z.enum(["note", "question", "answer"]);

/** On an edit, `mentions` replaces the note's tags and `category` its kind; left out, they stay. */
export const LeadNoteSchema = z
  .object({ text: z.string().trim().min(1).max(2000), mentions: MentionsSchema.optional(), category: NoteCategorySchema.optional() })
  .strict();

/** A blank optional text counts as left out, so a form can send its empty fields. */
const optionalText = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), schema.optional());

/** A phone as people type it (05…, 972…, +972 …): at least 7 digits. */
const PhoneSchema = z
  .string()
  .max(40)
  .refine((value) => normalizePhone(value) !== null, "Expected a phone number with at least 7 digits");

/** An Instagram username, a leading "@" dropped. */
const InstagramUsernameSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/^@/, ""))
  .pipe(z.string().regex(/^[A-Za-z0-9._]{1,30}$/, "Expected an Instagram username"));

/** Add lead: a name, and a phone or an Instagram username (or both). */
export const NewLeadSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: optionalText(PhoneSchema),
    instagramUsername: optionalText(InstagramUsernameSchema),
    service: optionalText(z.enum(["uman", "challah"])),
    source: z.enum(LEAD_SOURCES).default("manual"),
    note: optionalText(z.string().trim().min(1).max(2000)),
  })
  .strict()
  .refine((lead) => lead.phone !== undefined || lead.instagramUsername !== undefined, {
    message: "Add a phone or an Instagram username",
    path: ["phone"],
  });

/** Add phone: the number for a lead that has none. */
export const LeadPhoneSchema = z.object({ phone: PhoneSchema }).strict();

/** The notes whose mentions you've seen; without a list, all of yours. */
export const MentionsSeenSchema = z.object({ noteIds: z.array(z.string().uuid()).max(100).optional() }).strict();

export const CustomerListQuerySchema = z.object({
  filter: z.enum(["all", "whatsapp-today", "expiring", "missing-passport"]).optional(),
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const GroupDay = z.string().refine(isDay, "Expected a day as YYYY-MM-DD").nullable().optional();
const GROUP_FIELDS = {
  startsOn: GroupDay,
  endsOn: GroupDay,
  capacity: z.number().int().min(1).max(1000).nullable().optional(),
};
const endNotBeforeStart = (v: { startsOn?: string | null; endsOn?: string | null }) => !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn;
const END_MESSAGE = { message: "The end is before the start", path: ["endsOn"] };

export const NewGroupSchema = z
  .object({ name: z.string().trim().min(1).max(80), type: z.enum(["flight", "event", "project"]), ...GROUP_FIELDS })
  .strict()
  .refine(endNotBeforeStart, END_MESSAGE);

export const GroupPatchSchema = z
  .object({ name: z.string().trim().min(1).max(80).optional(), ...GROUP_FIELDS })
  .strict()
  .refine(endNotBeforeStart, END_MESSAGE);

export const JoinGroupSchema = z.object({ leadId: z.string().uuid() }).strict();

export const NoteSchema = z.object({ text: z.string().trim().min(1).max(2000) });

export const PassportViewSchema = z.object({ part: z.enum(["details", "photo"]) });

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const BirthdaySettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    sendTime: z.string().regex(HH_MM).optional(),
    shabbatRule: z.enum(["after-shabbat", "before-shabbat"]).optional(),
    template: z.string().max(2000).optional(),
  })
  .strict();

export const ProfileSchema = z.object({ name: z.string().trim().min(1).max(80), whatsappPhone: z.string().max(20).optional() }).strict();

export const CampaignPatchSchema = z
  .object({ message: z.string().max(4096).optional(), audienceId: z.union([z.literal("all"), z.string().uuid()]).optional() })
  .strict();

export const SecuritySchema = z.object({ setting: z.enum(SECURITY_SWITCHES), enabled: z.boolean() });

// Usernames and passwords are only bounded here; their rules (and the errors the dashboard
// shows for them) live in staff-accounts.service.ts.
const USERNAME_INPUT = z.string().trim().max(64);
const PASSWORD_INPUT = z.string().max(256);

export const InviteSchema = z.object({
  email: z.string().trim().email().max(200),
  name: z.string().trim().min(1).max(80),
  role: z.enum(ROLES),
  passportAccess: z.boolean().default(false),
  username: USERNAME_INPUT.optional(),
  password: PASSWORD_INPUT.optional(),
});

/** An admin's change to someone's sign-in: the username ("" takes it off), a new password, or both. */
export const SignInChangeSchema = z
  .object({ username: USERNAME_INPUT.optional(), password: PASSWORD_INPUT.optional() })
  .strict()
  .refine((change) => change.username !== undefined || Boolean(change.password), "Nothing to change");

/** Your own password: the current one, then the new one. */
export const OwnPasswordSchema = z.object({ current: PASSWORD_INPUT.min(1), next: PASSWORD_INPUT }).strict();

export const AccessSchema = z.object({ role: z.enum(ROLES), passportAccess: z.boolean() }).strict();

export const PermissionChangeSchema = z.object({ role: z.enum(ROLES), area: z.enum(PERMISSION_AREAS), access: z.enum(ACCESS_LEVELS) }).strict();

const Ids = (max: number) => z.array(z.string().uuid()).max(max);
const MessageTitle = z.string().trim().min(1).max(80);

/** Who a custom message goes to: any mix of all customers, groups, leads by status and people picked by hand. */
export const AudienceSchema = z
  .object({
    allCustomers: z.boolean(),
    groupIds: Ids(50),
    leadStatuses: z.array(z.enum(AUDIENCE_LEAD_STATUSES)).max(AUDIENCE_LEAD_STATUSES.length),
    customerIds: Ids(2000),
    leadIds: Ids(2000),
  })
  .strict();

/** A new custom message: its title, and people already picked (the leads board's "Send a message"). */
export const NewMessageSchema = z.object({ title: MessageTitle, customerIds: Ids(2000).optional(), leadIds: Ids(2000).optional() }).strict();

/**
 * The editor's save. The text is at most READY_TEXT_LIMIT (800) characters, so with a ready template's wording
 * around it, it stays within WhatsApp's 1,024.
 */
export const MessagePatchSchema = z
  .object({
    title: MessageTitle.optional(),
    message: z.string().max(READY_TEXT_LIMIT).optional(),
    isAd: z.boolean().optional(),
    audience: AudienceSchema.optional(),
    sendAt: z.string().datetime({ offset: true }).nullable().optional(),
    removeMedia: z.literal(true).optional(),
  })
  .strict();

export const AudienceCountSchema = z.object({ audience: AudienceSchema, message: z.string().max(READY_TEXT_LIMIT).default("") }).strict();

/** A card's "Don't send messages" switch. */
export const OptOutSchema = z.object({ optedOut: z.boolean() }).strict();
