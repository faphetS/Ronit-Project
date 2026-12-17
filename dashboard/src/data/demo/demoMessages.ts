import { addDays, now } from "../../lib/clock";
import { ApiError } from "../http/client";
import { MESSAGE_TOKENS } from "../messages";
import {
  EMPTY_AUDIENCE,
  estimateSendDays,
  fileProblem,
  firstWordName,
  isEmptyAudience,
  isMediaType,
  MEDIA_TYPES,
  MESSAGE_TEXT_LIMIT,
  normalizeAudience,
  readyText,
  sameAudience,
  singleGroupId,
  type FileProblem,
} from "../rules";
import { NotFoundError, type MessagesService } from "../services";
import type {
  AudienceCount,
  AuditEntry,
  CampaignStage,
  CustomMessage,
  CustomMessageSummary,
  Customer,
  CustomerMessage,
  GroupSummary,
  Lead,
  LeftOut,
  MessageAudience,
  MessageFrame,
  MessageMedia,
  MessageStats,
  MessageStatus,
  PickedPerson,
  StaffUser,
  TemplateReview,
} from "../types";

/** A number as one key: digits only, Israel's 972 as a leading 0. "+972-50-111-2255" and "0501112255" are one number. */
export function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("972") ? `0${digits.slice(3)}` : digits;
}

/** The numbers that asked not to get messages: shared by the messages and the lead and customer cards. */
export interface DemoOptOuts {
  has(phone: string): boolean;
  set(phone: string, optedOut: boolean): void;
}

export function createOptOuts(): DemoOptOuts {
  const keys = new Set<string>();
  return {
    has: (phone) => keys.has(phoneKey(phone)),
    set: (phone, optedOut) => {
      const key = phoneKey(phone);
      if (!key) return;
      if (optedOut) keys.add(key);
      else keys.delete(key);
    },
  };
}

/** What the demo's messages read from the rest of the demo: its people, groups and opt-outs, and its security log. */
export interface DemoPeople {
  me: StaffUser;
  customers: ReadonlyArray<Pick<Customer, "id" | "firstName" | "lastName" | "phone" | "groupIds" | "whatsappConnected">>;
  leads: ReadonlyArray<Pick<Lead, "id" | "name" | "phone" | "status" | "archived">>;
  /** The trips and groups now: the demo can add and remove them. */
  groups: () => ReadonlyArray<Pick<GroupSummary, "id" | "name">>;
  optOuts: DemoOptOuts;
  log: (entry: AuditEntry) => void;
  /** Where the signed-in person's tests go. */
  testPhone: () => string;
}

export interface DemoMessages {
  service: MessagesService;
  /** The custom messages that went to this customer, as her history lists them. */
  historyFor(customer: Pick<Customer, "id" | "groupIds" | "whatsappConnected">): CustomerMessage[];
}

const STAGE: Record<MessageStatus, CampaignStage> = {
  draft: "write",
  "in-review": "review",
  "awaiting-approval": "approve",
  scheduled: "track",
  sending: "track",
  completed: "track",
  stopped: "track",
};

/** Before sending starts: text, file, audience and time can change, and the audience is counted. */
const OPEN: ReadonlySet<MessageStatus> = new Set<MessageStatus>(["draft", "in-review", "awaiting-approval", "scheduled"]);
/** Not approved yet. */
const DELETABLE: ReadonlySet<MessageStatus> = new Set<MessageStatus>(["draft", "in-review", "awaiting-approval"]);
const RATE = { messages: 50, everyMinutes: 10 };
const DAILY_LIMIT = 250;
/** The ready templates' lines around the text, as the server sends them (readyFrame) with MESSAGES_SENDER_NAME רונית ברש. */
const FRAMES: Record<"ad" | "plain", MessageFrame> = {
  ad: {
    before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
    after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
    footer: "רונית ברש. להסרה השיבו הסר",
  },
  plain: {
    before: "שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:",
    after: "לשאלות אפשר להשיב להודעה הזאת.",
    footer: null,
  },
};
const APPROVED: TemplateReview = { status: "APPROVED", reason: null };
const NO_STATS: MessageStats = { waiting: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 };
const FILE_ERRORS: Record<FileProblem, readonly [number, string]> = {
  type: [415, "UNSUPPORTED_FILE"],
  empty: [400, "EMPTY_FILE"],
  size: [413, "FILE_TOO_LARGE"],
};

let sequence = 0;
const nextId = (prefix: string) => `${prefix}-${++sequence}`;
const iso = (date: Date) => date.toISOString();
const sameMoment = (a: string | null, b: string | null) => (a === null || b === null ? a === b : new Date(a).getTime() === new Date(b).getTime());

/** A message as the demo keeps it. */
interface Stored {
  id: string;
  title: string;
  message: string;
  isAd: boolean;
  /** Kept as normalizeAudience keeps it. */
  audience: MessageAudience;
  sendAt: string | null;
  status: MessageStatus;
  template: TemplateReview | null;
  /** When the text, the advertisement switch or the file last changed: a test from before it doesn't count. */
  contentAt: string;
  media: MessageMedia | null;
  stats: MessageStats | null;
  createdAt: string;
  savedAt: string;
  savedByUserId: string;
  approvedAt: string | null;
  approvedByUserId: string | null;
  lastTest: { at: string; toUserId: string } | null;
  stoppedAt: string | null;
  stoppedByUserId: string | null;
}

/** The demo's custom messages: four samples at different steps, kept in memory like the rest of the demo. */
export function createDemoMessages(people: DemoPeople): DemoMessages {
  const { me } = people;
  const refuse = (status: number, code: string) => new ApiError(status, code, code);
  const reference = now();
  const daysAgo = (days: number) => iso(addDays(reference, -days));
  // The attached files, and the addresses the preview reads them from, by message.
  const files = new Map<string, File>();
  const urls = new Map<string, string>();

  const sample = (fields: Partial<Stored> & Pick<Stored, "title" | "message" | "audience" | "status" | "createdAt">): Stored => ({
    id: nextId("msg"),
    isAd: true,
    sendAt: null,
    template: null,
    contentAt: fields.createdAt,
    media: null,
    stats: null,
    savedAt: fields.createdAt,
    savedByUserId: me.id,
    approvedAt: null,
    approvedByUserId: null,
    lastTest: null,
    stoppedAt: null,
    stoppedByUserId: null,
    ...fields,
    audience: normalizeAudience(fields.audience),
  });

  // The ready template greets by name and closes the message, so the texts are only the news itself.
  const { groupName } = MESSAGE_TOKENS;
  const trip = people.groups()[0];
  const talking = people.leads.find((lead) => !lead.archived && lead.status === "talking");
  const stored: Stored[] = [
    sample({
      title: "שיעור הפרשת חלה",
      message: "ביום חמישי בערב, לפני הטיסה לאומן, נפריש חלה יחד. מוזמנות להצטרף.",
      audience: { ...EMPTY_AUDIENCE, leadIds: talking ? [talking.id] : [] },
      status: "draft",
      createdAt: daysAgo(1),
    }),
    sample({
      title: "פתיחת הרשמה לראש השנה",
      message: "ההרשמה לטיסה לאומן לראש השנה נפתחה. מספר המקומות מוגבל.",
      audience: { ...EMPTY_AUDIENCE, leadStatuses: ["new", "no-answer"] },
      status: "awaiting-approval",
      template: APPROVED,
      createdAt: daysAgo(2),
    }),
    sample({
      title: "עדכון שעת טיסה לנוסעים",
      message: `שעת ההמראה של ${groupName} עודכנה. הפרטים המלאים נשלחו במייל.`,
      isAd: false,
      audience: { ...EMPTY_AUDIENCE, groupIds: trip ? [trip.id] : [] },
      status: "sending",
      template: APPROVED,
      stats: { waiting: 3, sent: 4, delivered: 3, read: 2, failed: 1, skipped: 0 },
      sendAt: daysAgo(0),
      approvedAt: daysAgo(0),
      approvedByUserId: me.id,
      lastTest: { at: daysAgo(0), toUserId: me.id },
      createdAt: daysAgo(3),
    }),
    sample({
      title: "מקומות אחרונים לאומן בחנוכה",
      message: "נשארו מקומות אחרונים לטיסה לאומן בחנוכה.",
      audience: { ...EMPTY_AUDIENCE, allCustomers: true, leadStatuses: ["talking", "details-sent"] },
      status: "completed",
      template: APPROVED,
      media: { id: nextId("f"), kind: "document", type: "application/pdf", fileName: "תוכנית הטיסה.pdf", sizeBytes: 412_000 },
      stats: { waiting: 0, sent: 31, delivered: 29, read: 22, failed: 2, skipped: 1 },
      sendAt: daysAgo(8),
      approvedAt: daysAgo(8),
      approvedByUserId: me.id,
      lastTest: { at: daysAgo(8), toUserId: me.id },
      createdAt: daysAgo(9),
    }),
  ];

  const find = (id: string) => {
    const message = stored.find((entry) => entry.id === id);
    if (!message) throw new NotFoundError("Message", id);
    return message;
  };

  /** Who would get a message now, the way the server counts: each number once, a lead with a customer's number by her name. */
  const countFor = (audience: MessageAudience, text: string): AudienceCount => {
    const chosen = normalizeAudience(audience);
    const needsFirstName = text.includes(MESSAGE_TOKENS.firstName);
    const groupIds = new Set(chosen.groupIds);
    const customerIds = new Set(chosen.customerIds);
    const leadIds = new Set(chosen.leadIds);
    const statuses = new Set(chosen.leadStatuses);
    const owners = new Map<string, string>();
    for (const customer of people.customers) {
      const key = phoneKey(customer.phone);
      if (key && !owners.has(key) && customer.firstName.trim()) owners.set(key, customer.firstName.trim());
    }
    const candidates = [
      ...people.customers
        .filter(
          (customer) =>
            chosen.allCustomers || customerIds.has(customer.id.toLowerCase()) || customer.groupIds.some((id) => groupIds.has(id.toLowerCase())),
        )
        .map((customer) => ({ phone: customer.phone, firstName: customer.firstName.trim() || null })),
      ...people.leads
        .filter((lead) => !lead.archived && (statuses.has(lead.status) || leadIds.has(lead.id.toLowerCase())))
        // A lead with no phone is left out as "no phone", like a customer with none.
        .map((lead) => ({ phone: lead.phone ?? "", firstName: firstWordName(lead.name) })),
    ];
    const leftOut: LeftOut = { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 };
    const seen = new Set<string>();
    let recipients = 0;
    for (const candidate of candidates) {
      const key = phoneKey(candidate.phone);
      if (!/^05\d{8}$/.test(key)) {
        leftOut.noPhone += 1;
      } else if (seen.has(key)) {
        leftOut.duplicates += 1;
      } else {
        seen.add(key);
        if (people.optOuts.has(key)) leftOut.optedOut += 1;
        else if (needsFirstName && !(owners.get(key) ?? candidate.firstName)) leftOut.noFirstName += 1;
        else recipients += 1;
      }
    }
    return { recipients, leftOut };
  };

  /** The chosen groups with their names; a group deleted since drops out. */
  const groupsOf = (audience: MessageAudience) => {
    const names = new Map(people.groups().map((group) => [group.id.toLowerCase(), group.name]));
    return normalizeAudience(audience).groupIds.flatMap((id) => {
      const name = names.get(id);
      return name === undefined ? [] : [{ id, name }];
    });
  };

  const summary = (m: Stored): CustomMessageSummary => ({
    id: m.id,
    title: m.title,
    status: m.status,
    stage: STAGE[m.status],
    audience: { ...normalizeAudience(m.audience), groups: groupsOf(m.audience) },
    sendAt: m.sendAt,
    savedAt: m.savedAt,
    template: m.template ? { ...m.template } : null,
    stats: m.stats ? { ...m.stats } : null,
  });

  /** The signed-in person had a test since the text, switch or file last changed, as approving asks (the server's testedBy). */
  const tested = (m: Stored) => m.lastTest !== null && m.lastTest.toUserId === me.id && m.lastTest.at >= m.contentAt;

  const pickedOf = (m: Stored) => {
    const customerIds = new Set(m.audience.customerIds);
    const leadIds = new Set(m.audience.leadIds);
    return {
      customers: people.customers
        .filter((customer) => customerIds.has(customer.id.toLowerCase()))
        .map((customer): PickedPerson => ({ id: customer.id, name: `${customer.firstName} ${customer.lastName}`.trim(), phone: customer.phone })),
      leads: people.leads
        .filter((lead) => leadIds.has(lead.id.toLowerCase()))
        .map((lead): PickedPerson => ({ id: lead.id, name: lead.name, phone: lead.phone ?? "" })),
    };
  };

  const full = (m: Stored): CustomMessage => {
    const count = OPEN.has(m.status) ? countFor(m.audience, m.message) : null;
    return {
      ...summary(m),
      message: m.message,
      isAd: m.isAd,
      frame: { ...FRAMES[m.isAd ? "ad" : "plain"] },
      media: m.media ? { ...m.media } : null,
      picked: pickedOf(m),
      groupNameAllowed: singleGroupId(m.audience) !== null,
      quietUntil: null,
      count,
      rate: { ...RATE },
      dailyLimit: DAILY_LIMIT,
      estimatedDays: count ? estimateSendDays(count.recipients, DAILY_LIMIT) : null,
      savedByUserId: m.savedByUserId,
      approvedAt: m.approvedAt,
      approvedByUserId: m.approvedByUserId,
      lastTest: m.lastTest ? { ...m.lastTest } : null,
      testedByYou: tested(m),
      stoppedAt: m.stoppedAt,
      stoppedByUserId: m.stoppedByUserId,
      filesReady: true,
    };
  };

  const record = (action: "message-edit" | "message-approve" | "message-stop" | "message-resend" | "message-delete", m: Stored) =>
    people.log({ id: nextId("ma"), at: iso(now()), byUserId: me.id, action, campaignId: action === "message-delete" ? null : m.id, title: m.title });

  /** Text, file, audience and time change only before sending starts. */
  const openOnly = (m: Stored) => {
    if (!OPEN.has(m.status)) throw refuse(409, "MESSAGE_SENT");
  };

  /** A new text, advertisement switch or file: back to writing without its template or approval, and older tests no longer count. */
  const backToWriting = (m: Stored) => {
    m.status = "draft";
    m.template = null;
    m.contentAt = iso(now());
    m.approvedAt = null;
    m.approvedByUserId = null;
  };

  /** An approved message that went back keeps its time only while it's ahead; one that passed means "as soon as it's approved". */
  const keepTime = (m: Stored, wasScheduled: boolean) => {
    if (wasScheduled && m.status !== "scheduled" && m.sendAt !== null && new Date(m.sendAt).getTime() <= now().getTime()) m.sendAt = null;
  };

  const touch = (m: Stored) => {
    m.savedAt = iso(now());
    m.savedByUserId = me.id;
  };

  const dropFile = (id: string) => {
    const url = urls.get(id);
    if (url) URL.revokeObjectURL(url);
    files.delete(id);
    urls.delete(id);
  };

  const service: MessagesService = {
    list: async () => [...stored].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(summary),
    get: async (id) => full(find(id)),
    create: async ({ title, customerIds = [], leadIds = [] }) => {
      const m = sample({ title: title.trim(), message: "", audience: { ...EMPTY_AUDIENCE, customerIds, leadIds }, status: "draft", createdAt: iso(now()) });
      stored.unshift(m);
      return full(m);
    },
    update: async (id, patch) => {
      const m = find(id);
      openOnly(m);
      const wasScheduled = m.status === "scheduled";
      const audience = patch.audience ? normalizeAudience(patch.audience) : m.audience;
      const text = patch.message ?? m.message;
      const contentChanged =
        (patch.message !== undefined && patch.message !== m.message) ||
        (patch.isAd !== undefined && patch.isAd !== m.isAd) ||
        (patch.removeMedia === true && m.media !== null);
      const audienceChanged = !sameAudience(audience, m.audience);
      const timeChanged = patch.sendAt !== undefined && !sameMoment(patch.sendAt, m.sendAt);
      if (patch.sendAt && new Date(patch.sendAt).getTime() <= now().getTime()) throw refuse(400, "SEND_TIME_PASSED");
      // A text past writing keeps {שם הקבוצה} only while the audience is one trip or group alone.
      if (!contentChanged && audienceChanged && m.status !== "draft" && singleGroupId(audience) === null && text.includes(MESSAGE_TOKENS.groupName)) {
        throw refuse(400, "PLACEHOLDER_NOT_ALLOWED");
      }
      if (patch.title !== undefined) m.title = patch.title.trim();
      if (patch.message !== undefined) m.message = patch.message;
      if (patch.isAd !== undefined) m.isAd = patch.isAd;
      if (patch.removeMedia) {
        dropFile(m.id);
        m.media = null;
      }
      m.audience = audience;
      if (contentChanged) {
        backToWriting(m);
      } else if (wasScheduled && (audienceChanged || timeChanged)) {
        m.status = "awaiting-approval";
        m.approvedAt = null;
        m.approvedByUserId = null;
      }
      if (patch.sendAt !== undefined) m.sendAt = patch.sendAt;
      else keepTime(m, wasScheduled);
      touch(m);
      record("message-edit", m);
      return full(m);
    },
    attach: async (id, file) => {
      const m = find(id);
      openOnly(m);
      const problem = fileProblem(file);
      if (problem) {
        const [status, errorCode] = FILE_ERRORS[problem];
        throw refuse(status, errorCode);
      }
      const type = file.type;
      if (!isMediaType(type)) throw refuse(415, "UNSUPPORTED_FILE");
      const wasScheduled = m.status === "scheduled";
      dropFile(m.id);
      m.media = { id: nextId("f"), kind: MEDIA_TYPES[type].kind, type, fileName: file.name, sizeBytes: file.size };
      files.set(m.id, file);
      backToWriting(m);
      keepTime(m, wasScheduled);
      touch(m);
      record("message-edit", m);
      return full(m);
    },
    // The file from this tab's memory; "" where the browser can't make an address for it (as in tests).
    mediaUrl: (id) => {
      const cached = urls.get(id);
      if (cached) return cached;
      const file = files.get(id);
      if (!file || typeof URL.createObjectURL !== "function") return "";
      const url = URL.createObjectURL(file);
      urls.set(id, url);
      return url;
    },
    remove: async (id) => {
      const m = find(id);
      if (!DELETABLE.has(m.status)) throw refuse(409, "CANT_DELETE");
      stored.splice(stored.indexOf(m), 1);
      dropFile(m.id);
      record("message-delete", m);
    },
    count: async (audience, message) => countFor(audience, message),
    submit: async (id) => {
      const m = find(id);
      if (m.status !== "draft") throw refuse(409, "WRONG_STAGE");
      // Counted as the ready template takes it: one paragraph, its fields not filled in yet.
      const text = readyText(m.message);
      if (!text) throw refuse(400, "EMPTY_MESSAGE");
      if (text.length > MESSAGE_TEXT_LIMIT) throw refuse(400, "TOO_LONG");
      if (isEmptyAudience(m.audience)) throw refuse(400, "EMPTY_AUDIENCE");
      if (m.message.includes(MESSAGE_TOKENS.groupName) && singleGroupId(m.audience) === null) throw refuse(400, "PLACEHOLDER_NOT_ALLOWED");
      // The demo's ready templates are approved, so Continue goes straight on to the approval. Nothing goes to WhatsApp.
      m.status = "awaiting-approval";
      m.template = { ...APPROVED };
      return full(m);
    },
    sendTest: async (id) => {
      const m = find(id);
      if (m.status !== "awaiting-approval" && m.status !== "scheduled") throw refuse(409, "WRONG_STAGE");
      if (m.template?.status !== "APPROVED") throw refuse(409, "NOT_REVIEWED");
      m.lastTest = { at: iso(now()), toUserId: me.id };
      people.log({ id: nextId("ma"), at: iso(now()), byUserId: me.id, action: "message-test", campaignId: m.id, title: m.title, to: people.testPhone() });
      return full(m);
    },
    approve: async (id) => {
      const m = find(id);
      if (m.status !== "draft" && m.status !== "in-review" && m.status !== "awaiting-approval") throw refuse(409, "WRONG_STAGE");
      if (m.status !== "awaiting-approval" || m.template?.status !== "APPROVED") throw refuse(409, "NOT_REVIEWED");
      if (!tested(m)) throw refuse(409, "NEEDS_TEST");
      if (m.sendAt !== null && new Date(m.sendAt).getTime() <= now().getTime()) throw refuse(409, "SEND_TIME_PASSED");
      if (countFor(m.audience, m.message).recipients === 0) throw refuse(400, "EMPTY_AUDIENCE");
      // The demo sends nothing: an approved message stays scheduled.
      m.status = "scheduled";
      m.sendAt ??= iso(now());
      m.approvedAt = iso(now());
      m.approvedByUserId = me.id;
      record("message-approve", m);
      return full(m);
    },
    stop: async (id) => {
      const m = find(id);
      if (m.status !== "scheduled" && m.status !== "sending") throw refuse(409, "NOT_SENDING");
      const before = m.stats ?? { ...NO_STATS, waiting: countFor(m.audience, m.message).recipients };
      m.stats = { ...before, waiting: 0, skipped: before.skipped + before.waiting };
      m.status = "stopped";
      m.stoppedAt = iso(now());
      m.stoppedByUserId = me.id;
      record("message-stop", m);
      return full(m);
    },
    resendFailed: async (id) => {
      const m = find(id);
      if (m.status !== "sending" && m.status !== "completed") throw refuse(409, "WRONG_STAGE");
      if (!m.stats || m.stats.failed === 0) throw refuse(409, "NOTHING_TO_RESEND");
      m.stats = { ...m.stats, waiting: m.stats.waiting + m.stats.failed, failed: 0 };
      m.status = "sending";
      record("message-resend", m);
      return full(m);
    },
  };

  const historyFor = (customer: Pick<Customer, "id" | "groupIds" | "whatsappConnected">): CustomerMessage[] =>
    stored
      .filter((m) => m.status === "sending" || m.status === "completed")
      .filter(
        (m) =>
          m.audience.allCustomers ||
          m.audience.customerIds.includes(customer.id.toLowerCase()) ||
          customer.groupIds.some((id) => m.audience.groupIds.includes(id.toLowerCase())),
      )
      .map(
        (m): CustomerMessage => ({
          id: `cm-${customer.id}-${m.id}`,
          customerId: customer.id,
          kind: "custom",
          holiday: null,
          hebrewYear: null,
          title: m.title,
          campaignId: m.id,
          at: m.sendAt ?? m.savedAt,
          status: m.status === "sending" ? "sent" : customer.whatsappConnected ? "read" : "failed",
          failure: m.status === "completed" && !customer.whatsappConnected ? "blocked" : null,
        }),
      );

  return { service, historyFor };
}
