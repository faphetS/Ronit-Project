import type { HolidayKey } from "../lib/holidays";

export type Role = "admin" | "office" | "sales";
/** "no-answer" is Monday's "אין מענה": called, and nobody answered yet. */
export type LeadStatus = "new" | "no-answer" | "talking" | "details-sent" | "registered" | "not-relevant";
/** The statuses a person can give a lead: the board's five columns. "details-sent" stays Monday's own, under In progress. */
export type SettableLeadStatus = Exclude<LeadStatus, "details-sent">;
/** Where a lead came from. "manual" is Add lead: someone who phoned or walked in. */
export type LeadSource = "landing-page" | "instagram" | "facebook" | "whatsapp" | "referral" | "manual";
/** What the lead asked about, from Monday's "שירות". Monday doesn't say which trip. */
export type LeadService = "uman" | "challah";

export interface StaffUser {
  id: string;
  name: string;
  initial: string;
  role: Role;
  passportAccess: boolean;
  /** A demo account: every screen shows sample data (the API refuses it Ronit's real data). */
  demo?: boolean;
}

export interface Session {
  userId: string;
  signedInAt: string;
}

/**
 * A lead note's kind. The team writes plain notes, questions and answers. The CRM writes a call (its header line, then
 * the call's summary) and an automatic note. Nobody edits or deletes those two.
 */
export type NoteCategory = "note" | "question" | "answer" | "call" | "auto";

/** A note on a lead: written in the CRM by the team or by the CRM itself, or copied from Monday before. */
export interface LeadEvent {
  id: string;
  at: string;
  text: string;
  /** A dashboard user; null for Monday's notes, calls and automatic notes. */
  byUserId: string | null;
  /** Who wrote it in Monday, as Monday names them. */
  author: string | null;
  /** The Monday board the note is on. */
  mondayBoard: string | null;
  /** Written here in the CRM, or copied from Monday. */
  source: "crm" | "monday";
  /** When a CRM note was last edited; null if never, and always null for Monday notes. */
  editedAt: string | null;
  /** The staff tagged in the note with "@", by user id. Empty for older notes and Monday's. */
  mentions: string[];
  /** Its kind; Monday's notes and notes from before kinds are plain notes. */
  category: NoteCategory;
}

/** A note that tagged the signed-in user. */
export interface Mention {
  noteId: string;
  leadId: string;
  leadName: string;
  /** Who wrote the note; null when the account is gone. */
  byUserId: string | null;
  at: string;
  text: string;
  /** Opened from the bell, or marked read. */
  seen: boolean;
}

/** The signed-in user's tags in notes: the newest 30, and how many of all of them are unread. */
export interface MentionFeed {
  unread: number;
  /** Newest first. */
  items: Mention[];
}

/** A lead: someone who asked about a trip or an evening. The CRM keeps her, and the team works her here. */
export interface Lead {
  id: string;
  name: string;
  /** Her number as the API keeps it ("0500000101"); null when she wrote only on Instagram. */
  phone: string | null;
  /** Her Instagram username, lowercase and without the "@"; null when it isn't known. */
  instagramUsername: string | null;
  source: LeadSource;
  status: LeadStatus;
  service: LeadService | null;
  /** Empty for leads from Monday, which doesn't say which trip or which dashboard user. */
  groupId: string | null;
  assigneeId: string | null;
  createdAt: string;
  updatedAt: string;
  lastNote: string;
  /** The kind of the newest note (a plain note when lastNote isn't a note). */
  lastNoteCategory: NoteCategory;
  /** Leads from the old CRM board: found by search, never in the pipeline. */
  archived: boolean;
  /** Calls made, from Salestrail. */
  calls: number;
  lastCallOn: string | null;
  inquiryOn: string | null;
  /** The last Instagram message, for leads that wrote on Instagram. */
  lastMessage: string | null;
  /** Monday's "שלב הבא": what the team said comes next. */
  nextStep: string | null;
  /** The customer card made for this lead once it joined a group. */
  customerId: string | null;
  /** The staff tagged in the lead's notes (their ids), each once, the most recently tagged first. Lists have it too. */
  tagged: string[];
  /** The CRM groups the lead was added to. */
  groups?: Array<{ id: string; name: string; type: GroupType }>;
  /** The number asked not to get messages. Only on the lead's own card (GET /leads/:id); lists leave it out. */
  messagesOptOut?: boolean;
  /** Newest first. Empty in lists. */
  history: LeadEvent[];
}

/** How many leads came in on one day: by Monday's "תאריך פנייה", or else the day the row was made. */
export interface LeadDay {
  /** YYYY-MM-DD, in Israel. */
  day: string;
  count: number;
}

export interface Passport {
  number: string;
  birthDate: string;
  issueDate: string;
  expiryDate: string;
  nationality: string;
  receivedVia: "whatsapp" | "monday" | "manual";
  receivedAt: string;
  photoAvailable: boolean;
}

export type PassportSource = Passport["receivedVia"];

/** Monday's own passport column on a trip ("יש" / "בהנפקה"), shown while no passport is on file. */
export type MondayPassport = "yes" | "in-progress";

/** Customers from Monday's trip boards have no lead source of their own unless a lead had their phone. */
export type CustomerSource = LeadSource | "monday" | "manual";

export interface Note {
  id: string;
  at: string;
  text: string;
  byUserId: string;
}

export interface Customer {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  whatsappConnected: boolean;
  groupIds: string[];
  source: CustomerSource;
  assigneeId: string | null;
  since: string;
  updatedAt: string;
  /** Null without one, and for people without passport access. */
  passport: Passport | null;
  mondayPassport: MondayPassport | null;
  /** Newest first. */
  notes: Note[];
  /** The lead this customer came from, when it is in the dashboard. */
  leadId: string | null;
  /** The Monday board of her newest row there, e.g. "טיסה טו באב 26". */
  mondayBoard: string | null;
  /** The number asked not to get messages. Only on the customer's own card (GET /customers/:id); lists leave it out. */
  messagesOptOut?: boolean;
}

export type IntakeResult = "matched" | "new-card" | "needs-review" | "unreadable";

/** Why an intake ended as it did, as the server's passport domain records it; the dashboard words it. */
export type IntakeReason =
  | "name"
  | "name-and-phone"
  | "no-match"
  | "phone-of-other-customer"
  | "several-name-matches"
  | "mrz-unverified"
  | "low-confidence"
  | "no-name";

export interface PassportIntake {
  id: string;
  name: string;
  phone: string;
  receivedAt: string;
  result: IntakeResult;
  reason: string;
  customerId: string | null;
  /** Whether the customer was really asked for a clearer photo: a reply went out. Phase 1 only reads, so never. */
  asked: boolean;
}

/** One flight of a trip. Date and time are the local departure time at the origin, as on the ticket. */
export interface FlightLeg {
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  time: string;
  /** Place names as the office writes them, e.g. "נתב״ג". */
  from: string;
  to: string;
}

/** Travel details of a trip. Every field is null until the real details exist; screens show a placeholder then. */
export interface Flight {
  outbound: FlightLeg | null;
  /** The flight home. */
  inbound: FlightLeg | null;
  airline: string | null;
  hotel: string | null;
  /** Who guides the group. */
  guide: string | null;
}

export type GroupType = "flight" | "event" | "project";

export interface Group {
  id: string;
  name: string;
  /** The name where space is tight, e.g. "אומן · ט״ו באב" for "אומן · ט״ו באב תשפ״ז". */
  shortName: string;
  type: GroupType;
  womenOnly: boolean;
  /** Null when nobody set one (Monday has none). */
  capacity: number | null;
  /** Null while the trip has no date. */
  startsOn: string | null;
  endsOn: string | null;
  /** Shown instead of exact dates while they are not fixed, or for a whole month ("נובמבר 2026"). */
  dateLabel: string | null;
  /** Null for events, which have no travel. */
  flight: Flight | null;
  /** The Monday board it's copied from. */
  mondayBoard: string | null;
  /** Made in the CRM rather than copied from Monday. */
  fromCrm: boolean;
}

export interface GroupSummary extends Group {
  registered: number;
  /** A passport on file, or Monday's "יש". */
  passportsReceived: number;
  /** registered − passportsReceived. */
  missingPassports: number;
  /** Flight readiness: the share of participants whose passport is in, 0–100, rounded. Null for events, which need no passports. */
  readiness: number | null;
}

export interface GroupParticipant {
  /** The row: a seat on a flight, a booking in a challah month. The same person can have two. */
  id: string;
  customerId: string;
  firstName: string;
  lastName: string;
  phone: string;
  passport: "received" | "missing";
  /** YYYY-MM-DD, or null while the passport is missing. */
  passportExpiry: string | null;
  /** The passport expires within EXPIRING_WITHIN_DAYS of today. */
  passportExpiringSoon: boolean;
  /** The office's note for this trip, e.g. "חדר: לבד", or a challah booking's type and city. */
  note: string | null;
  mondayPassport: MondayPassport | null;
  /** Monday's own status for her on a flight: תשלום חלקי, נסגר, צוות… */
  mondayStatus: string | null;
  /** A challah booking's date. */
  eventOn: string | null;
  /** Added here in the CRM rather than copied from Monday. */
  addedInCrm: boolean;
}

/** One line of the activity feed; the screen words each kind. */
export type Activity = { id: string; at: string } & (
  | { kind: "lead"; name: string; source: LeadSource; service: LeadService | null }
  | { kind: "registration"; name: string; group: string }
  | { kind: "passport"; name: string; result: IntakeResult }
  | { kind: "import"; leads: number; customers: number }
);

export type ActivityKind = Activity["kind"];

export interface WeeklyCount {
  weekStart: string;
  count: number;
}

export interface OverviewStats {
  openLeads: number;
  customers: number;
  activeGroups: number;
  newLeadsThisWeek: number;
  newLeadsLastWeek: number;
  thisWeekByStatus: { new: number; talking: number; registered: number };
  /** Oldest first, ending with this week. */
  weeklyLeads: WeeklyCount[];
}

// ---- Messages to customers ----

export type MessageKind = "holiday" | "birthday" | "custom";

/**
 * Where a WhatsApp message stands. "delivered" means delivered and not read yet.
 * "awaiting-approval" belongs to a holiday greeting nobody approved yet; "paused" to a birthday while the automation is off.
 */
export type DeliveryStatus = "awaiting-approval" | "scheduled" | "paused" | "sent" | "delivered" | "read" | "failed";

export type DeliveryFailure = "invalid-number" | "blocked";

export interface CustomerMessage {
  id: string;
  customerId: string;
  kind: MessageKind;
  /** Holiday greetings only. */
  holiday: HolidayKey | null;
  hebrewYear: number | null;
  /** Custom messages only: the title the office gave the message. */
  title: string | null;
  campaignId: string | null;
  /** When it went out, or when it is due to. */
  at: string;
  status: DeliveryStatus;
  failure: DeliveryFailure | null;
}

// ---- Holiday greetings ----

/** The four steps of a greeting, in order. */
export const CAMPAIGN_STAGES = ["write", "review", "approve", "track"] as const;
export type CampaignStage = (typeof CAMPAIGN_STAGES)[number];

/** "in-review": the text is with WhatsApp (Meta reviews every greeting template) before Ronit approves it. */
export type CampaignStatus = "draft" | "in-review" | "awaiting-approval" | "scheduled" | "sending" | "completed";

/** Meta's verdict on a greeting's text, as Zernio passes it on. Only APPROVED can be sent. */
export type TemplateStatus = "PENDING" | "APPROVED" | "REJECTED" | "PAUSED" | "DISABLED" | "IN_APPEAL" | "PENDING_DELETION";

export interface TemplateReview {
  status: TemplateStatus;
  /** Meta's reason, when it refused the text. */
  reason: string | null;
}

/** How the WhatsApp connection (Zernio) stands. */
export interface WhatsAppStatus {
  /** Greetings can go for WhatsApp's review, and tests go out. */
  connected: boolean;
  /** Approved greetings actually go out to customers. */
  sending: boolean;
  /** How many different numbers WhatsApp lets the sending number reach in 24 hours. */
  dailyLimit: number;
  /** Files can be attached to custom messages: the server has a public address for them. */
  filesReady: boolean;
}

export interface SendRate {
  messages: number;
  everyMinutes: number;
}

/** Who a greeting goes to. */
export interface Audience {
  id: string;
  /** "all" is every customer; "groups" is everyone registered to the groups in groupIds. */
  kind: "all" | "groups";
  /** The name Ronit uses, e.g. "פולין · נובמבר". Null for "all", which the screen names. */
  name: string | null;
  /** For tight spaces, e.g. "פולין". */
  shortName: string | null;
  groupIds: string[];
}

export interface AudienceOption extends Audience {
  recipients: number;
}

/** Counts after sending. delivered includes read; failed = sent − delivered. */
export interface CampaignStats {
  sent: number;
  delivered: number;
  read: number;
  failed: number;
}

/** The customer the WhatsApp preview is shown for. */
export interface CampaignPreview {
  customerId: string;
  firstName: string;
  lastName: string;
  groupName: string | null;
}

export interface HolidayCampaign {
  id: string;
  holiday: HolidayKey;
  /** 5787; the screen writes it as תשפ״ז. */
  hebrewYear: number;
  stage: CampaignStage;
  status: CampaignStatus;
  /** The evening the holiday starts, YYYY-MM-DD. Greetings go out then. */
  eve: string;
  /** When sending starts. */
  sendAt: string;
  /** The text, with tokens from MESSAGE_TOKENS (src/data/messages.ts). */
  message: string;
  audienceId: string;
  recipients: number;
  rate: SendRate;
  /** How long sending takes at the rate. */
  estimatedMinutes: number;
  /** Null for past greetings. */
  preview: CampaignPreview | null;
  savedAt: string;
  savedByUserId: string;
  approvedAt: string | null;
  approvedByUserId: string | null;
  /** The last "send a test to me". */
  lastTest: { at: string; toUserId: string } | null;
  /** The text's WhatsApp template, once it went for review. */
  template: TemplateReview | null;
  /** Null until sending starts. */
  stats: CampaignStats | null;
}

// ---- Custom messages ----

/** Where a custom message stands: written, with WhatsApp, waiting for approval, approved, going out, sent, or stopped. */
export type MessageStatus = "draft" | "in-review" | "awaiting-approval" | "scheduled" | "sending" | "completed" | "stopped";

/** Who a custom message goes to: any mix of these. The server keeps ids lowercase, each once and sorted (normalizeAudience). */
export interface MessageAudience {
  allCustomers: boolean;
  /** Everyone registered to these trips and groups. */
  groupIds: string[];
  /** Leads at these stages; archived leads are left out. */
  leadStatuses: LeadStatus[];
  /** People picked by hand. */
  customerIds: string[];
  leadIds: string[];
}

/** The audience as the API sends it: with the chosen groups' names, for roles that can't list groups. */
export interface MessageAudienceView extends MessageAudience {
  groups: Array<{ id: string; name: string }>;
}

/** Someone picked by hand, as the editor names them. */
export interface PickedPerson {
  id: string;
  name: string;
  phone: string;
}

/**
 * How a message's sends stand. `sent` counts every one that went out (delivered and read ones too), `delivered` counts
 * the read ones too; `skipped` never went (stopped, or too late).
 */
export interface MessageStats {
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
}

export type MediaKind = "image" | "video" | "document";
export type MediaType = "image/jpeg" | "image/png" | "video/mp4" | "application/pdf";

/** A message's one file. */
export interface MessageMedia {
  id: string;
  kind: MediaKind;
  type: MediaType;
  fileName: string;
  sizeBytes: number;
}

/**
 * A ready template's lines around the office's text, in one wording, as the server sends them: `before` greets with
 * {שם פרטי} where WhatsApp puts the first name, `after` closes, and `footer` is the advertisement's sender and how to
 * opt out (null for a plain update).
 */
export interface MessageFrame {
  before: string;
  after: string;
  footer: string | null;
}

/** Why some of the chosen people won't get the message. */
export interface LeftOut {
  /** No number WhatsApp can take. */
  noPhone: number;
  /** The number asked not to get messages. */
  optedOut: number;
  /** The text greets by first name and there is none. */
  noFirstName: number;
  /** The number is on the list already, through someone else. */
  duplicates: number;
}

export interface AudienceCount {
  recipients: number;
  leftOut: LeftOut;
}

/** A custom message in the list. */
export interface CustomMessageSummary {
  id: string;
  title: string;
  status: MessageStatus;
  stage: CampaignStage;
  audience: MessageAudienceView;
  /** When it goes or went out; null: as soon as it's approved. */
  sendAt: string | null;
  savedAt: string;
  template: TemplateReview | null;
  /** Once it starts going out, or was stopped. */
  stats: MessageStats | null;
}

/** A custom message, as its editor opens it. */
export interface CustomMessage extends CustomMessageSummary {
  message: string;
  /** Which ready template's wording it goes out in: the advertisement (פרסומת, how to sign up, how to opt out) or a plain update. */
  isAd: boolean;
  /** The saved wording's lines around the text, as the server sends them; the editor shows them and never edits them. */
  frame: MessageFrame;
  media: MessageMedia | null;
  /** The people picked by hand, for roles that see them; null for a role that doesn't. */
  picked: { customers: PickedPerson[] | null; leads: PickedPerson[] | null };
  /** {שם הקבוצה} can be used: the saved audience is one trip or group and nobody else. */
  groupNameAllowed: boolean;
  /** The saved time (or now) falls in a quiet time: when sending really starts. */
  quietUntil: string | null;
  /** Who it would go to now; null once sending starts. */
  count: AudienceCount | null;
  rate: SendRate;
  /** How many different numbers WhatsApp lets the sending number reach in 24 hours. */
  dailyLimit: number;
  /** About how many days sending takes; null without a count. */
  estimatedDays: number | null;
  /** "" before anyone saved it. */
  savedByUserId: string;
  approvedAt: string | null;
  approvedByUserId: string | null;
  lastTest: { at: string; toUserId: string } | null;
  /** The signed-in person had a test of this text, file and advertisement switch, as approving asks. */
  testedByYou: boolean;
  stoppedAt: string | null;
  stoppedByUserId: string | null;
  /** Files can be attached: the server has a public address for them. */
  filesReady: boolean;
}

// ---- Birthdays ----

/** What happens to a birthday that falls on Shabbat: wait until it ends, or go out on Friday. */
export type ShabbatRule = "after-shabbat" | "before-shabbat";

export interface BirthdaySettings {
  enabled: boolean;
  /** HH:mm, Israel time. */
  sendTime: string;
  channel: "whatsapp";
  /** Where birth dates come from. */
  birthDateSource: "passport";
  shabbatRule: ShabbatRule;
  /** The greeting, with tokens from MESSAGE_TOKENS. */
  template: string;
  templateUpdatedAt: string;
  /** The text WhatsApp approved, which is what goes out. Null until one is approved. */
  approvedTemplate: string | null;
  /** A newer text in WhatsApp's review, or refused there. */
  templateReview: TemplateReview | null;
}

/** One person's birthday and its greeting. */
export interface BirthdayEntry {
  customerId: string;
  firstName: string;
  lastName: string;
  /** The birthday, YYYY-MM-DD. */
  day: string;
  /** The age turned that day. */
  age: number;
  /** When the greeting went out, or goes out. */
  sendAt: string;
  /** The birthday falls on Shabbat, so the greeting moves by the Shabbat rule. */
  onShabbat: boolean;
  status: DeliveryStatus;
  failure: DeliveryFailure | null;
}

export interface BirthdaysOverview {
  today: BirthdayEntry[];
  /** The next seven days after today, soonest first. */
  upcoming: BirthdayEntry[];
  /** The latest greetings that went out, newest first. */
  recent: BirthdayEntry[];
  /** Greetings sent this calendar year, failures not counted. */
  sentThisYear: number;
}

// ---- Users and access ----

/** "off": a special account that never gets the emailed code (set on the server console). */
export type TwoStepStatus = "active" | "not-set" | "off";

export interface UserAccount extends StaffUser {
  email: string;
  /** What they type instead of the email; "" when none. Like the email, only admins see other people's. */
  username: string;
  /** Whether they can sign in with a password. Like the email, only admins see other people's. */
  hasPassword: boolean;
  /** Null until the first sign-in. */
  lastSignInAt: string | null;
  twoStep: TwoStepStatus;
  /** Their own WhatsApp number for test greetings ("050…"), on their own account only; "" when not set. */
  whatsappPhone: string;
}

/** Someone invited who has not signed in yet. */
export interface UserInvite {
  id: string;
  email: string;
  /** "" when none. */
  username: string;
  hasPassword: boolean;
  role: Role;
  passportAccess: boolean;
  sentAt: string;
  sentByUserId: string;
}

export interface UserDirectory {
  users: UserAccount[];
  invites: UserInvite[];
}

export type PermissionArea = "leads" | "customers" | "passports" | "greetings" | "import" | "users";
export type AccessLevel = "full" | "view" | "none";

/** What a role may do in one area. Admins change it on the users screen, except the fixed cells. */
export interface PermissionRow {
  area: PermissionArea;
  access: Record<Role, AccessLevel>;
  /** The roles whose cell can't change: admins (always full), sales on passports, and everyone on users. */
  fixed: Role[];
}

/** Rows in display order. */
export type PermissionMatrix = PermissionRow[];

/** The signed-in person's level in each area. */
export type StaffAccess = Record<PermissionArea, AccessLevel>;

/** The security switches, in display order. */
export const SECURITY_SWITCHES = ["twoStepRequired", "maskPassportNumbers", "autoSignOut", "passportAccessLog"] as const;
export type SecuritySwitch = (typeof SECURITY_SWITCHES)[number];

export type SecuritySettings = Record<SecuritySwitch, boolean> & {
  /** Minutes without activity before the automatic sign-out. */
  autoSignOutMinutes: number;
};

interface AuditBase {
  id: string;
  at: string;
  /** Who did it. Null for automatic actions. */
  byUserId: string | null;
}

/** One sensitive action. Each kind carries what its line needs; switch on `action`. */
export type AuditEntry = AuditBase &
  (
    | { action: "passport-view" | "passport-photo-view"; customerId: string; customerName: string }
    | { action: "passport-received"; customerId: string; customerName: string; via: PassportSource }
    | { action: "greeting-edit" | "greeting-approve"; campaignId: string; holiday: HolidayKey }
    /** A test greeting, and the number it went to ("050…"). */
    | { action: "greeting-test"; campaignId: string; holiday: HolidayKey; to: string }
    /** A custom message changed, approved, stopped, sent again to the ones that failed, or deleted (campaignId null then). */
    | { action: "message-edit" | "message-approve" | "message-stop" | "message-resend" | "message-delete"; campaignId: string | null; title: string }
    /** A test of a custom message, and the number it went to. */
    | { action: "message-test"; campaignId: string | null; title: string; to: string }
    /** A number stopped (`optedOut`) or started again getting messages, from a customer's or a lead's card. (A הסר reply isn't logged.) */
    | { action: "message-opt-out"; name: string; optedOut: boolean; customerId: string | null; leadId: string | null }
    /** Someone set their WhatsApp number for tests; "" when they cleared it. */
    | { action: "staff-phone-changed"; userId: string; userName: string; phone: string }
    | { action: "security-change"; setting: SecuritySwitch; enabled: boolean }
    /** A sign-in from a new device; an account locked after wrong codes, or after wrong passwords; a copy from Monday asked for now. */
    | { action: "new-device-sign-in" | "sign-in-locked" | "password-locked" | "monday-copy" }
    /** A password was set: by an admin, or `own` when people changed their own. */
    | { action: "password-set"; userId: string; userName: string; own: boolean }
    /** Someone's username changed; "" when it was taken off. */
    | { action: "username-changed"; userId: string; userName: string; username: string }
    /** An account stopped (`exempt`) or started again getting the emailed code. */
    | { action: "two-step-changed"; userId: string; userName: string; exempt: boolean }
    | { action: "staff-invited" | "staff-removed"; userId: string; userName: string }
    /** Someone's role or passport access changed: what they have now. */
    | { action: "staff-access-changed"; userId: string; userName: string; role: Role; passportAccess: boolean }
    /** A cell of the role table changed: what the role has now in that area. */
    | { action: "permission-change"; role: Role; area: PermissionArea; access: AccessLevel }
    /** A Google account that isn't registered tried to sign in. */
    | { action: "sign-in-refused"; email: string }
  );

export type AuditAction = AuditEntry["action"];

/** The entries about one customer's passport. */
export type PassportAccessEntry = Extract<AuditEntry, { customerId: string }>;

// ---- The copy from Monday ----

export type BoardKind = "crm" | "crm-archive" | "flight" | "challah";

export interface CopiedBoard {
  id: string;
  /** As named in Monday.com, e.g. "רונית - CRM". */
  name: string;
  kind: BoardKind;
  items: number;
  groups: number;
  copiedAt: string | null;
}

export interface CopyTotals {
  /** Rows on the trip and challah boards, the only boards the copy reads. */
  itemsFound: number;
  /** Leads in the CRM that aren't archived, every status. */
  leads: number;
  archivedLeads: number;
  /** Leads without a phone: Instagram chats that never left a number. */
  withoutPhone: number;
  customers: number;
  /** Trips and challah months. */
  groups: number;
  /** Rows that joined a customer already there (the same phone on another board). */
  duplicatesMerged: number;
  /** Notes copied from the old lead boards, kept as history. */
  notes: number;
}

export type CopyStatus = "running" | "completed" | "failed" | "skipped";

export interface CopyRun {
  id: string;
  trigger: "schedule" | "startup" | "manual";
  byUserId: string | null;
  status: CopyStatus;
  startedAt: string;
  finishedAt: string | null;
  boardsRead: number;
  apiCalls: number;
  totals: CopyTotals | null;
  error: string | null;
}

/** How the copy from Monday stands. Monday stays the team's tool until the switch-over. */
export interface MondayCopy {
  /** Copies on the schedule; "sync now" needs it too. */
  enabled: boolean;
  /** The latest run, whatever happened to it. */
  lastRun: CopyRun | null;
  /** When the dashboard's data was last brought up to date. */
  lastCopiedAt: string | null;
  nextRunAt: string | null;
  boards: CopiedBoard[];
  totals: CopyTotals;
}
