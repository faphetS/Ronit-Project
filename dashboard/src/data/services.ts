import type {
  AccessLevel,
  Activity,
  AudienceCount,
  AudienceOption,
  AuditEntry,
  BirthdaySettings,
  BirthdaysOverview,
  CopyRun,
  CustomMessage,
  CustomMessageSummary,
  Customer,
  CustomerMessage,
  GroupParticipant,
  GroupSummary,
  GroupType,
  HolidayCampaign,
  Lead,
  LeadDay,
  LeadEvent,
  LeadService,
  LeadSource,
  LeadStatus,
  MentionFeed,
  MessageAudience,
  MondayCopy,
  NoteCategory,
  OverviewStats,
  PassportAccessEntry,
  PassportIntake,
  PermissionArea,
  PermissionMatrix,
  Role,
  SecuritySettings,
  SecuritySwitch,
  Session,
  SettableLeadStatus,
  StaffUser,
  UserAccount,
  UserDirectory,
  UserInvite,
  WhatsAppStatus,
} from "./types";

export type LeadStatusFilter = LeadStatus | "all";

export interface LeadFilters {
  status?: LeadStatusFilter;
  service?: LeadService;
  source?: LeadSource;
  /** Matches the name, digits in the phone number, or the Instagram username (with or without "@"). A search also finds archived leads. */
  search?: string;
  /** Only the leads that came in on this day (YYYY-MM-DD in Israel), archived ones too. */
  day?: string;
  /** "me": only the leads whose notes tag the signed-in person. */
  tagged?: "me";
}

export type LeadCounts = Record<LeadStatusFilter, number>;

/**
 * A lead added by hand ("הוספת ליד"): her name, and a phone or an Instagram username (one is needed). The source is
 * "manual" unless said otherwise; the note becomes her first note, by the person who added her.
 */
export interface NewLead {
  name: string;
  phone?: string;
  /** With or without the "@"; the API keeps it lowercase. */
  instagramUsername?: string;
  service?: LeadService;
  source?: LeadSource;
  note?: string;
}

export type CustomerFilter = "all" | "whatsapp-today" | "expiring" | "missing-passport";

/** How many customers each filter matches, plus how many have a passport on file. */
export type CustomerCounts = Record<CustomerFilter, number> & { withPassport: number };

export interface CustomerQuery {
  filter?: CustomerFilter;
  /** Matches the name, or digits in the phone or passport number. */
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SignedIn {
  session: Session;
  user: StaffUser;
}

/** What a passport view revealed: the fields, or the photo behind "הצגה". */
export type PassportPart = "details" | "photo";

/** A logged passport view: the log line (null while the access log is off), and the full number for "details". */
export interface PassportReveal {
  entry: PassportAccessEntry | null;
  number: string | null;
}

/** Fields of the current greeting that can be edited. */
export interface CampaignPatch {
  message?: string;
  audienceId?: string;
}

/** A new custom message: its title, and people already picked (the leads board's "Send a message"). */
export interface NewMessageInput {
  title: string;
  customerIds?: string[];
  leadIds?: string[];
}

/** What a save sends: only what changed. `sendAt: null` is "as soon as it's approved"; `removeMedia` takes the file off. */
export interface MessagePatch {
  title?: string;
  message?: string;
  isAd?: boolean;
  /** Always normalizeAudience(…): the server's schema is strict, and has no `groups`. */
  audience?: MessageAudience;
  sendAt?: string | null;
  removeMedia?: true;
}

export type BirthdaySettingsPatch = Partial<Pick<BirthdaySettings, "enabled" | "sendTime" | "shabbatRule" | "template">>;

/** Where "Continue with Google" leads: Google itself, through the API. Test services may go straight to the code. */
export type GoogleStart = { redirectTo: string } | { step: "code-required" };

/** What Google's own button or a password led to: signed in on a remembered device, or the emailed code is next. */
export type SignInResult = { step: "signed-in"; signedIn: SignedIn; returnTo: string } | { step: "code-required" };

/** The code waiting after Google: where it was emailed, partly hidden (r***@gmail.com). */
export interface PendingCode {
  email: string;
}

export const SIGN_IN_ERRORS = [
  "invalid-login",
  "not-registered",
  "google-failed",
  "too-many-attempts",
  "invalid-code",
  "step-expired",
  "email-failed",
  "resend-too-soon",
  "unavailable",
] as const;
export type SignInErrorCode = (typeof SIGN_IN_ERRORS)[number];

/** A sign-in refusal the screens put in words. Anything else reads as "couldn't sign in". */
export class SignInError extends Error {
  constructor(readonly code: SignInErrorCode) {
    super(code);
    this.name = "SignInError";
  }
}

export interface SessionService {
  current(): Promise<SignedIn | null>;
  /** Starts "Continue with Google" by redirect: the fallback when Google's own button can't load. */
  startGoogle(options: { remember: boolean; returnTo: string }): Promise<GoogleStart>;
  /** For Google's own button: the one-time value Google puts in its answer, checked by the server. */
  googleNonce(): Promise<string>;
  /** The answer (an ID token) Google's own button hands over. `returnTo` is the page to land on. */
  googleCredential(credential: string, options: { remember: boolean; returnTo: string }): Promise<SignInResult>;
  /** The username (or email) and password. A wrong one, an unknown username or no password all refuse with "invalid-login". */
  password(login: string, password: string, options: { remember: boolean; returnTo: string }): Promise<SignInResult>;
  /** The emailed code waiting after Google, or null when there's none. */
  pendingCode(): Promise<PendingCode | null>;
  resendCode(): Promise<void>;
  /** The 6-digit code from the email. */
  verifyCode(code: string): Promise<{ signedIn: SignedIn; returnTo: string }>;
  signOut(): Promise<void>;
}

/** The CRM's leads: every source adds them on the server, and their status and notes are kept there. */
export interface LeadsService {
  /** The open pipeline, the most recently updated first. */
  list(filters?: LeadFilters): Promise<Lead[]>;
  counts(): Promise<LeadCounts>;
  /** How many leads came in on each day, oldest first; days without leads are left out. */
  days(): Promise<LeadDay[]>;
  /** With all her notes, newest first. */
  get(id: string): Promise<Lead>;
  /** Gives the lead a new status. Resolves with the lead as saved. */
  setStatus(id: string, status: SettableLeadStatus): Promise<Lead>;
  /** Stops (`optedOut`) or restarts messages to the lead's number; resolves with the lead as saved. Refused with NO_NUMBER when it has no number messages can go to. */
  setOptOut(id: string, optedOut: boolean): Promise<Lead>;
  /** Adds a CRM note to the lead; resolves with the note as saved. `mentions`: the staff it tags, by user id; `category`: its kind (a plain note by default). */
  addNote(id: string, text: string, mentions?: string[], category?: NoteCategory): Promise<LeadEvent>;
  /** Changes a note's text. With `mentions`, they replace the note's tags, and with `category` its kind; without, they stay as they were. */
  editNote(id: string, noteId: string, text: string, mentions?: string[], category?: NoteCategory): Promise<LeadEvent>;
  deleteNote(id: string, noteId: string): Promise<void>;
  /** The notes that tagged the signed-in user: the newest 30, and how many of all of them are unread. */
  mentions(): Promise<MentionFeed>;
  /** Marks the signed-in user's tags in these notes as read, or all of them without `noteIds`. Resolves with how many stay unread. */
  markMentionsSeen(noteIds?: string[]): Promise<{ unread: number }>;
  /** Adds a lead by hand; resolves with her card. Refused with LEAD_EXISTS, and that lead's id in `details.leadId`, when a lead has this phone or username. */
  add(input: NewLead): Promise<Lead>;
  /** Gives a lead with no phone her number; resolves with her card. Refused with HAS_PHONE when she has one, and LEAD_EXISTS when another lead has it. */
  addPhone(id: string, phone: string): Promise<Lead>;
}

export interface CustomersService {
  list(query?: CustomerQuery): Promise<Page<Customer>>;
  get(id: string): Promise<Customer>;
  /** Passports that arrived on WhatsApp, newest first. */
  intakes(): Promise<PassportIntake[]>;
  counts(): Promise<CustomerCounts>;
  /** Greetings sent to the customer, and the ones due, newest first. */
  messages(id: string): Promise<CustomerMessage[]>;
  /** Who saw or changed the customer's passport, newest first. */
  accessLog(id: string): Promise<PassportAccessEntry[]>;
  /** Adds an internal note by the signed-in user. */
  addNote(id: string, text: string): Promise<Customer>;
  /** Stops (`optedOut`) or restarts messages to the customer's number: custom messages, holiday and birthday greetings. */
  setOptOut(id: string, optedOut: boolean): Promise<Customer>;
  /** Records that the signed-in user opened the passport, and returns the full number for "details". */
  logPassportView(id: string, part: PassportPart): Promise<PassportReveal>;
}

export interface GroupsService {
  /** By start date. */
  list(): Promise<GroupSummary[]>;
  get(id: string): Promise<GroupSummary>;
  /** Everyone registered, with their passport status. */
  participants(id: string): Promise<GroupParticipant[]>;
  create(input: GroupInput): Promise<GroupSummary>;
  update(id: string, patch: Partial<GroupInput>): Promise<GroupSummary>;
  remove(id: string): Promise<void>;
  /** Registers a lead in the group, making her customer card if she has none. Refused with PHONE_REQUIRED for a lead with no phone. */
  addLead(id: string, leadId: string): Promise<{ customerId: string; alreadyMember: boolean }>;
  removeMember(id: string, memberId: string): Promise<void>;
}

export interface GroupInput {
  name: string;
  type: GroupType;
  startsOn?: string | null;
  endsOn?: string | null;
  capacity?: number | null;
}

export interface OverviewService {
  stats(): Promise<OverviewStats>;
  /** Newest first. */
  activity(): Promise<Activity[]>;
}

export interface GreetingsService {
  /** The next holiday greeting that has not gone out yet, or null. */
  current(): Promise<HolidayCampaign | null>;
  /** Starts the greeting for the next holiday that has none, as an empty draft. */
  create(): Promise<HolidayCampaign>;
  /** Sends the text to WhatsApp for review; Ronit approves it once WhatsApp has. */
  submit(id: string): Promise<HolidayCampaign>;
  /** Whether WhatsApp is connected, and whether greetings go out. */
  whatsapp(): Promise<WhatsAppStatus>;
  /** Every greeting, the current one included, newest first. */
  history(): Promise<HolidayCampaign[]>;
  /** Who a greeting can go to, with recipient counts. */
  audiences(): Promise<AudienceOption[]>;
  /** Saves the text or the audience. Editing an approved greeting sends it back for approval. */
  update(id: string, patch: CampaignPatch): Promise<HolidayCampaign>;
  approve(id: string): Promise<HolidayCampaign>;
  /** Sends the greeting to the signed-in user's WhatsApp. */
  sendTest(id: string): Promise<HolidayCampaign>;
}

export interface MessagesService {
  /** Every custom message, newest first. */
  list(): Promise<CustomMessageSummary[]>;
  get(id: string): Promise<CustomMessage>;
  /** Opens a new draft. */
  create(input: NewMessageInput): Promise<CustomMessage>;
  /** Saves changes. A new text, advertisement switch or file sends it back to writing; a new audience or time sends an approved one back to approval. */
  update(id: string, patch: MessagePatch): Promise<CustomMessage>;
  /** Attaches the message's one file, in place of any before it. */
  attach(id: string, file: File): Promise<CustomMessage>;
  /** Where the browser reads the attached file. `version` is the file's id, so a new file is never read from the cache. */
  mediaUrl(id: string, version: string): string;
  /** Deletes a message that isn't approved yet, with its file. */
  remove(id: string): Promise<void>;
  /** Who would get a message with this audience and text now, and why the others won't. */
  count(audience: MessageAudience, message: string): Promise<AudienceCount>;
  /** Continue to approval: the message takes the ready template that matches it; nothing goes to WhatsApp. */
  submit(id: string): Promise<CustomMessage>;
  /** Sends the message to the signed-in person's WhatsApp. */
  sendTest(id: string): Promise<CustomMessage>;
  approve(id: string): Promise<CustomMessage>;
  /** Stops sending: the ones still waiting don't get it. */
  stop(id: string): Promise<CustomMessage>;
  /** Puts the ones that failed, and can be tried again, back in the queue. */
  resendFailed(id: string): Promise<CustomMessage>;
}

export interface BirthdaysService {
  settings(): Promise<BirthdaySettings>;
  /** Today, the coming week, recent sends and the count for the year. */
  overview(): Promise<BirthdaysOverview>;
  updateSettings(patch: BirthdaySettingsPatch): Promise<BirthdaySettings>;
}

/** The signed-in user's own name. The email is the Google account they sign in with, so it can't change here. */
export interface ProfilePatch {
  name: string;
  /** For test greetings; "" clears it. */
  whatsappPhone?: string;
}

/** A person's role and their own passport access. */
export interface AccessInput {
  role: Role;
  /** Never for sales. */
  passportAccess: boolean;
}

/**
 * Someone to give an account. They sign in with the username (or the email) and the first
 * password, when the office gives them one, or with the Google account of this email.
 */
export interface InviteInput extends AccessInput {
  email: string;
  name: string;
  username?: string;
  password?: string;
}

/** An admin's change to someone's sign-in: a username ("" takes it off), a new password, or both. */
export interface SignInChange {
  username?: string;
  password?: string;
}

/** One cell of the role table: what `role` may now do in `area`. */
export interface PermissionChange {
  role: Role;
  area: PermissionArea;
  access: AccessLevel;
}

export interface UsersService {
  list(): Promise<UserDirectory>;
  /** Changes the signed-in user's own name. */
  updateProfile(patch: ProfilePatch): Promise<UserAccount>;
  permissions(): Promise<PermissionMatrix>;
  /** Changes what a role may do in one area; answers with the whole table. */
  changePermission(change: PermissionChange): Promise<PermissionMatrix>;
  /** Changes someone's role and passport access, or a pending invite's; answers with the team as it now stands. */
  changeAccess(userId: string, input: AccessInput): Promise<UserDirectory>;
  /** An admin changes someone's username or sets a new password, which signs them out elsewhere; answers with the team. */
  changeSignIn(userId: string, change: SignInChange): Promise<UserDirectory>;
  /** Your own password, the current one first; a first password is the office's to set. Your other sessions end. */
  changeOwnPassword(input: { current: string; next: string }): Promise<void>;
  security(): Promise<SecuritySettings>;
  updateSecurity(key: SecuritySwitch, enabled: boolean): Promise<SecuritySettings>;
  /** Sensitive actions, newest first. */
  audit(): Promise<AuditEntry[]>;
  /** Registers the account and emails the invite. `emailed` is false when the email didn't go out. */
  invite(input: InviteInput): Promise<{ invite: UserInvite; emailed: boolean }>;
  /** Closes the account and signs them out everywhere. */
  remove(userId: string): Promise<void>;
}

export interface ImportsService {
  /** How the copy from Monday stands. */
  latest(): Promise<MondayCopy>;
  /** Copies from Monday now, in the background: the run comes back while it's still running. */
  copyNow(): Promise<CopyRun>;
}

/** Everything the screens ask of Ronit's API (src/data/http). */
export interface Services {
  session: SessionService;
  leads: LeadsService;
  customers: CustomersService;
  groups: GroupsService;
  overview: OverviewService;
  greetings: GreetingsService;
  messages: MessagesService;
  birthdays: BirthdaysService;
  users: UsersService;
  imports: ImportsService;
}

export type ServiceName = keyof Services;

export class NotFoundError extends Error {
  constructor(what: string, id: string) {
    super(`${what} ${id} not found`);
    this.name = "NotFoundError";
  }
}

