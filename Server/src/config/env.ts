import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  PORT: z.coerce.number().default(3000),
  BACKEND_URL: z.string().url().default("http://localhost:3000"),

  // CORS — comma-separated origins for multi-env support
  ALLOWED_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((val) => val.split(",").map((s) => s.trim())),

  // Rate limiting
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().default(100),

  // Logging
  LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal"])
    .default("info"),

  // Timezone — Israel
  TZ: z.string().default("Asia/Jerusalem"),

  // Monday.com — personal API token from <account>.monday.com/apps/manage/tokens
  // Optional until the monday domain mounts a route that depends on it.
  MONDAY_API_TOKEN: z.string().min(20).optional(),

  // Monday board / group / column IDs — defaults match scripts/output/monday-snapshot.json.
  // Override via .env only if the CRM board structure changes.
  // 2026-08-09 board migration: new "רונית - CRM" board; old 5094895163 renamed
  // "רונית -CRM ישן" (ID-identical duplicate, so group/column IDs are unchanged).
  MONDAY_BOARD_CRM_ID: z.string().default("5101856136"),
  MONDAY_GROUP_NEW_LEADS_ID: z.string().default("new_group29179"),
  MONDAY_GROUP_NO_PHONE_ID: z.string().default("group_mm469wrf"),
  MONDAY_COL_PHONE_ID: z.string().default("phone_mm2pf4nm"),
  MONDAY_COL_SERVICE_ID: z.string().default("dropdown_mm2p1nvf"),
  MONDAY_COL_NOTES_ID: z.string().default("long_text_mm2pqwp9"),

  // Monday service board IDs — items move here when closed in the CRM.
  // Challah is the 2026 board; later years auto-create via the close flow.
  // Uman is the bootstrap flight board; later flights auto-create when the
  // current flight date passes (see getActiveUmanBoard). The "current" Uman
  // board ID is persisted in the SQLite settings table after the first roll-over.
  MONDAY_BOARD_UMAN_ID: z.string().default("5097312406"),
  MONDAY_BOARD_CHALLAH_ID: z.string().default("5095155077"),

  // Uman board — per-row flight date column. Ronit fills this manually; the
  // close flow reads it to decide if the current Uman board is still active.
  MONDAY_UMAN_COL_DATE_ID: z.string().default("date_mm3s6dh6"),

  // Monday GraphQL client (monday.client.ts) — retry/backoff tuning for 429s.
  // Total attempts = 1 + MONDAY_GQL_MAX_RETRIES. MONDAY_INLINE_RETRY_MAX_WAIT_MS
  // caps how long a single minute-level rate limit is worth sleeping inline
  // before the meta controller's webhook response; anything longer throws
  // MondayRateLimitError so the caller can durably queue instead.
  MONDAY_GQL_MAX_RETRIES: z.coerce.number().int().min(0).default(2),
  MONDAY_INLINE_RETRY_MAX_WAIT_MS: z.coerce.number().int().min(0).default(5_000),
  // TTL for the cached Uman board-state read (getActiveServiceBoardIds hot path).
  MONDAY_UMAN_STATE_TTL_MS: z.coerce.number().int().min(0).default(900_000),

  // Meta / Instagram
  META_APP_ID: z.string().min(1).optional(),
  META_APP_SECRET: z.string().min(1).optional(),
  META_VERIFY_TOKEN: z.string().min(1).optional(),
  IG_ACCESS_TOKEN: z.string().min(1).optional(),
  IG_PROFESSIONAL_ACCOUNT_ID: z.string().min(1).optional(),

  // Outbound testing seam — when "true", sendIgMessage logs the rendered message
  // and skips the IG Graph API call entirely (no DM sent). Default off in prod;
  // enable per-process (e.g. docker exec -e IG_OUTBOUND_DRYRUN=true) for safe E2E.
  IG_OUTBOUND_DRYRUN: z.string().default("false").transform((v) => v === "true"),

  // Master kill-switch for the IG comment → Private-Reply funnel. Default OFF:
  // when false the comment handler is fully inert (no DM, no Monday row, no
  // known_sender). Flip to "true" + recreate the container to go live. Because
  // row creation is coupled to a successful DM send, a comment NEVER produces a
  // Monday row unless its DM was sent.
  IG_COMMENT_HANDLER_ENABLED: z.string().default("false").transform((v) => v === "true"),

  // Sub-gate for the אומן comment flow only — the פרנסה (knife) comment flow has its
  // own gate (IG_COMMENT_KNIFE_MEDIA_ID) and is unaffected by this switch. Default TRUE
  // (keeps current behavior); the VPS sets this to "false" to kill only אומן comments.
  IG_COMMENT_UMAN_ENABLED: z.string().default("true").transform((v) => v === "true"),

  // Sub-gate for the trip-word comment flow: a comment that is ONLY a trip's name (חנוכה /
  // כסלו …) on ANY post gets a Private-Reply DM + a Uman lead. Independent of the אומן gate
  // above. Default TRUE; "false" stops new ones and drops already-queued ones at drain time.
  IG_COMMENT_TRIP_ENABLED: z.string().default("true").transform((v) => v === "true"),

  // Pause switch for every trip message in the DM flow — the "which trip?" question, the
  // trip reply and its flyer, and the flyer owed after a trip-word comment. Default ON. The
  // VPS sets this to "false" between trips (client asked to stop trip promotion until the
  // next project is ready); Monday bookkeeping, challah replies, the phone thank-you and the
  // paused-mode phone ask (IG_UMAN_PHONE_ASK_ENABLED) all continue. Comments have their own
  // switch (IG_COMMENT_TRIP_ENABLED).
  IG_TRIP_REPLIES_ENABLED: z.string().default("true").transform((v) => v === "true"),

  // Only matters while IG_TRIP_REPLIES_ENABLED is "false": a uman DM without a phone then gets
  // IG_MSG_COMMENT_UMAN (the client's "leave your number" text, the one commenters get) instead
  // of silence, at most once per person per 7 days, shared with the comment flow. "false" makes
  // paused uman DMs fully silent again. No effect while trip replies are on.
  IG_UMAN_PHONE_ASK_ENABLED: z.string().default("true").transform((v) => v === "true"),

  // Gates ONLY the public "we could not message you" reply under a trip comment whose
  // Private-Reply came back blocked. Default TRUE.
  IG_COMMENT_BLOCKED_REPLY_ENABLED: z.string().default("true").transform((v) => v === "true"),

  // Anti-ban rate cap for comment Private-Reply DMs: at most this many sends per
  // rolling hour. Overflow comments are parked in ig_comment_queue and drained at
  // this rate by the meta cron (nothing is dropped). 0 = unlimited. Default 30.
  IG_COMMENT_REPLY_MAX_PER_HOUR: z.coerce.number().int().min(0).default(30),

  // IG media id of the knife-sale reel — the "פרנסה" comment keyword only fires on
  // THIS post (unlike "אומן", which fires on any post). Empty string disables the
  // knife comment flow entirely.
  IG_COMMENT_KNIFE_MEDIA_ID: z.string().default("18109858310601054"),

  // Private-Reply DM sent to someone who comments "פרנסה" on the knife-sale reel.
  // No {form_link} — this is a direct product pitch, not a lead-capture funnel, so
  // no Monday row is created for it either (see meta.comment.service.ts).
  IG_MSG_COMMENT_KNIFE: z
    .string()
    .min(1)
    .default(
      "היי אהובה 🤍\nעלות סכין סגולה לפרנסה – 148 ₪, כולל חריטה אישית של שם המשפחה על הסכין ✨\n🚚 משלוח עד הבית – 50 ₪\n📍 איסוף מדימונה / באר שבע – ללא עלות\nלשריון הסכין יש לשלוח שם משפחה לחריטה 🤍\nבשורות טובות ופרנסה בשפע 🙏🏻\n\nhttps://wa.me/message/KKU65Y3VRQAUB1\n054-5423112",
    ),

  // Public replies posted UNDER a trip-word comment (the DM itself goes out as the
  // private reply). SENT acknowledges the DM; BLOCKED says it could not be delivered
  // and where to reach the team instead. Single line — posted as-is, no \n decoding.
  IG_MSG_COMMENT_REPLY_SENT: z.string().min(1).default("נשלחה אלייך הודעה פרטית❤️"),
  IG_MSG_COMMENT_REPLY_BLOCKED: z
    .string()
    .min(1)
    .default("לא ניתן לשלוח לך הודעות תוכלי ליצור איתנו קשר 0502696862"),

  // Outbound IG first-contact templates. Literal "\n" escapes get decoded into
  // real newlines at send time; "{form_link}" is replaced with the personalized
  // form URL containing ?ig_id=<senderId>. As of the 2026-07 copy update the
  // openers dropped the teaser + link — only IG_MSG_UMAN_ANSWER_PHONE_MISSING
  // still carries {form_link}.
  //
  // DEPRECATED (2026-09-16, two-trip flow): the uman DM path no longer reaches
  // these two — a uman opener now gets IG_MSG_UMAN_TRIP_ASK (or, when a trip is
  // already named, one of the IG_MSG_UMAN_KISLEV_*/IG_MSG_UMAN_HANUKKAH_* pair)
  // instead. Left DEFINED (not deleted) — the VPS .env still sets these, and
  // removing the schema entries now would be a silent deploy trap.
  IG_MSG_PHONE_MISSING: z
    .string()
    .min(1)
    .default("היי יקירה 🤍\nאשמח שתכתבי לי את מספר הנייד שלך ונחזור אלייך עם כל הפרטים 🙏📞"),
  IG_MSG_PHONE_PRESENT: z
    .string()
    .min(1)
    .default("היי יקירה 🤍\nאצור איתך קשר בהקדם 🙏📞"),

  // Private-Reply DM sent to someone who comments "אומן" on a post, and — while trip replies
  // are paused (IG_TRIP_REPLIES_ENABLED=false) — the plain DM to a uman sender with no phone.
  // The client's own wording (2026-12-06, per Shahar), kept verbatim on purpose ("או" without ר,
  // the space in "ה טלפון", "יחזורו"); no {form_link}. It replaces the 2026-09 teaser that
  // linked to the outdated orhazadik.online page.
  IG_MSG_COMMENT_UMAN: z
    .string()
    .min(1)
    .default(
      "תודה שפניתם למשרדי או הצדיק של הרבנית רונית ברש\nיש להשאיר את מספר ה טלפון ונציגנו יחזורו בהקדם 🫶",
    ),

  // Sent when the lead NAMES a specific service (uman/challah). Neutral wording,
  // no form link. The two IG_MSG_PHONE_* templates above are the fallback for an
  // interested lead that names no service (service = null).
  IG_MSG_SERVICE_PHONE_MISSING: z
    .string()
    .min(1)
    .default(
      "שלום וברכה,\nאשמח שתכתבי לי את מספר הטלפון שלך ונחזור אלייך בהקדם עם הפרטים המלאים🙏",
    ),
  IG_MSG_SERVICE_PHONE_PRESENT: z
    .string()
    .min(1)
    .default("שלום וברכה,\nנחזור אלייך בהקדם עם הפרטים המלאים🙏"),

  // Multi-turn clarification. When an interested lead names NO service, the bot
  // asks IG_MSG_ASK_SERVICE and waits; her next message is treated as the answer
  // and routed to the *_ANSWER_* templates below. uman + no-phone is the ONLY
  // conversational reply still carrying the teaser + {form_link}; every other
  // answer template is plain.
  IG_MSG_ASK_SERVICE: z
    .string()
    .min(1)
    .default("היי יקירה 🤍 , את מעוניינת בהפרשת חלה או טיסה לאומן?"),
  // DEPRECATED (2026-09-16, two-trip flow) — see the note above IG_MSG_PHONE_MISSING.
  // The uman "answer to the service question" step now asks IG_MSG_UMAN_TRIP_ASK
  // instead of replying directly with these two.
  IG_MSG_UMAN_ANSWER_PHONE_PRESENT: z
    .string()
    .min(1)
    .default("נחזור אלייך עם כל הפרטים בהקדם 🙏📞"),
  IG_MSG_UMAN_ANSWER_PHONE_MISSING: z
    .string()
    .min(1)
    .default(
      "היי יקירה 🤍\nאשמח שתכתבי לי את מספר הנייד שלך ונחזור אלייך עם כל הפרטים 🙏📞\n\n\nובינתיים…\nאני מצרפת לך כאן הצצה מרגשת אל תוך המסע לרבינו ✨\n{form_link}",
    ),

  // Two-trip uman flow (added 2026-09-16). The uman path first asks WHICH trip
  // (IG_MSG_UMAN_TRIP_ASK), then replies with the matching trip x phone-presence
  // template below — followed by that trip's flyer (see meta.outbound.service.ts).
  IG_MSG_UMAN_TRIP_ASK: z
    .string()
    .min(1)
    .default(
      'אם הגעת לפה זה אומר שרבנו קורא לך📣\nלפנייך שני תאריכים לבחירה\n11-15/11/26 ר"ח כסלו  ימים רביעי-ראשון\n6-10/12/26 נסיעת חנוכה ימים ראשון-חמישי\nאיזה תאריך מסתדר לך יותר חנוכה או ר"ח כסלו?',
    ),
  IG_MSG_UMAN_KISLEV_PHONE_MISSING: z
    .string()
    .min(1)
    .default('נסיעה לר\' נחמן בר"ח כסלו שיוצאת בתאריכים 11-15/11\nתרשמי לי את מספר הטלפון שלך ואחזור בהקדם 💞'),
  IG_MSG_UMAN_KISLEV_PHONE_PRESENT: z
    .string()
    .min(1)
    .default('נסיעה לר\' נחמן בר"ח כסלו שיוצאת בתאריכים 11-15/11\nתודה, ניצור קשר בהקדם 💞'),
  IG_MSG_UMAN_HANUKKAH_PHONE_MISSING: z
    .string()
    .min(1)
    .default("היי תודה שהתעניינת בנסיעה שלנו אם תרצי לשמוע פרטים נוספים אשמח שתשאירי את מס׳ הטלפון שלך או שתיצרי איתנו קשר 050-2696862\n052-4572924"),
  IG_MSG_UMAN_HANUKKAH_PHONE_PRESENT: z
    .string()
    .min(1)
    .default("נסיעה לר' נחמן בחנוכה שיוצאת בתאריכים 6-10/12\nתודה, ניצור קשר בהקדם 💞"),

  IG_MSG_CHALLAH_ANSWER_PHONE_MISSING: z
    .string()
    .min(1)
    .default(
      "היי יקירה 🤍\nאשמח שתכתבי לי את מספר הנייד שלך ונחזור אלייך עם כל הפרטים 🙏📞",
    ),
  IG_MSG_CHALLAH_ANSWER_PHONE_PRESENT: z
    .string()
    .min(1)
    .default("היי יקירה 🤍, אחזור אלייך עם כל הפרטים בהקדם 🙏📞"),

  // One-time thank-you when a uman lead who was asked for her phone sends it.
  // Fires only on the first captured phone (known-sender branch), uman only.
  IG_MSG_PHONE_THANKS: z
    .string()
    .min(1)
    .default("תודה , ניצור קשר בהקדם💕"),

  // IG token auto-refresh — JSON file on a Docker volume holds the live token.
  // Container path; the host bind-mount is /opt/ronit-data → /data in compose.
  META_TOKEN_FILE_PATH: z.string().default("/data/meta-token.json"),

  // SQLite — dedup, followup_log, holiday_campaigns. Lives on the same Docker
  // volume as the IG token file (host: /opt/ronit-data → container: /data).
  DB_FILE_PATH: z.string().default("/data/crm.sqlite"),

  // OpenRouter — required when the classifier is invoked; optional otherwise so the
  // skeleton still boots with zero env vars set.
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  OPENROUTER_MODEL: z.string().default("anthropic/claude-haiku-4.5"),

  // Salestrail — webhook auth (Push API) uses one set of credentials,
  // Pull API (recording download) uses a separate generated key pair.
  // Both Salestrail orgs point their Push API at our one webhook with the same
  // credentials, but each org gets its own Pull API key pair — hence the _2 set.
  SALESTRAIL_WEBHOOK_USERNAME: z.string().min(1).optional(),
  SALESTRAIL_WEBHOOK_PASSWORD: z.string().min(1).optional(),
  SALESTRAIL_API_USERNAME: z.string().min(1).optional(),
  SALESTRAIL_API_PASSWORD: z.string().min(1).optional(),
  SALESTRAIL_API_USERNAME_2: z.string().min(1).optional(),
  SALESTRAIL_API_PASSWORD_2: z.string().min(1).optional(),
  // Salestrail "backsync" replays weeks of old calls as fresh webhooks (e.g. a SIM
  // newly ticked in Track SIM Cards). Calls older than this are logged and skipped.
  SALESTRAIL_MAX_CALL_AGE_HOURS: z.coerce.number().int().min(1).default(48),
  OPENROUTER_AUDIO_MODEL: z.string().default("google/gemini-2.5-flash"),

  // Monday.com — CRM group/column IDs for call tracking
  MONDAY_COL_CALLS_ID: z.string().optional(),
  MONDAY_COL_LAST_CALL_DATE_ID: z.string().default("date_mm2psp19"),

  // Monday.com — files column
  MONDAY_COL_FILES_ID: z.string().default("file"),

  // Monday.com — website-form columns (added 2026-05-26 via scripts/add-monday-form-columns.ts).
  // See scripts/output/form-column-ids.json for the full mapping.
  MONDAY_COL_AGE_ID: z.string().default("numeric_mm3pe3q0"),
  MONDAY_COL_BIRTH_DATE_ID: z.string().default("date_mm3p6rms"),
  MONDAY_COL_CITY_ID: z.string().default("text_mm3p66xt"),
  MONDAY_COL_OCCUPATION_ID: z.string().default("text_mm3p3e2z"),
  MONDAY_COL_PHONE_TYPE_ID: z.string().default("dropdown_mm3px3w7"),
  MONDAY_COL_PASSPORT_ID: z.string().default("dropdown_mm3px2sn"),
  MONDAY_COL_EMAIL_ID: z.string().default("email_mm3p4w7"),

  // Monday.com — date column set to today on row creation by createLeadRow.
  // Also drives Challah year-board routing on close (close flow reads this and
  // picks/creates "הפרשות חלה NN" + the matching month group).
  MONDAY_COL_INQUIRY_DATE_ID: z.string().default("date_mm2psbnf"),

  // Monday.com — Status column "מקור ליד". createLeadRow writes the organic label on
  // every backend-created lead; the external n8n Meta flow writes the paid label (ממומן).
  MONDAY_COL_SOURCE_ID: z.string().default("color_mm4tm9wn"),
  MONDAY_SOURCE_LABEL_ORGANIC: z.string().default("אורגני"),
  // Paid-lead label for the n8n FB lead-ads fallback path (drainN8nRow). n8n's
  // own direct-create mutation hardcodes this Hebrew text; kept here as a
  // matching default so the fallback-created row is visually identical.
  MONDAY_SOURCE_LABEL_PAID: z.string().default("ממומן"),

  // Monday.com — long_text column populated by every incoming IG message via
  // updateLastIgMessage. CRM-board only; known_senders.monday_item_id is CRM-only.
  MONDAY_COL_LAST_IG_MESSAGE_ID: z.string().default("long_text_mm3qd4jt"),

  // Custom WhatsApp gateway (Supabase "ronit-send" edge function). Optional so the
  // app still boots if unset — sendGatewayMessage no-ops when URL/token are missing.
  RONIT_WA_SEND_URL: z.string().url().optional(),
  RONIT_WA_SEND_TOKEN: z.string().min(1).optional(),
  // Read-only chat-history endpoint (Supabase "ronit-history" edge function). Used to anchor
  // the follow-up clock to a lead's last WhatsApp activity. Optional → getLastWaActivityMs
  // returns null when unset (the caller falls back to "now").
  RONIT_WA_HISTORY_URL: z.string().url().optional(),
  RONIT_WA_HISTORY_TOKEN: z.string().min(1).optional(),
  // Inbound webhook secret. Empty string (default) = open (backwards-compatible).
  // Set to a non-empty value to require an x-webhook-secret header on inbound calls.
  WA_WEBHOOK_SECRET: z.string().default(""),
  // Monday webhook secret for /api/monday/lead-ready. Empty = open.
  MONDAY_WEBHOOK_SECRET: z.string().default(""),
  // Outbound safety gate: CSV of allowed recipient msisdns. "all" = no gate
  // (production); "" (default) = send to NOBODY (fail-closed for testing).
  RONIT_WA_ALLOWED_NUMBERS: z.string().default(""),
  // Uman welcome — 2 WhatsApp messages sent once a uman lead's phone is captured.
  // "\n" escapes are decoded into real newlines at send time.
  WA_MSG_UMAN_WELCOME_1: z
    .string()
    .min(1)
    .default(
      "אם הגעת לפה זה אומר שאולי רבנו קורא לך📣\nאני מצרפת לך קישור אל תוך המסע המיוחד שלנו,שווה לצפות🥹\nהפרטים נמצאים בפנים👇\n במידה וזה רלוונטי עבורך תרשמי לי ואחזור טלפונית בהקדם 💞",
    ),
  WA_MSG_UMAN_WELCOME_2: z.string().min(1).default("https://www.orhazadik.online/"),
  // Human-like gap between the two welcome messages (ms). Default ~5s (within the
  // intended 3-6s); set to 0 in tests so they stay fast.
  WA_WELCOME_BUBBLE_DELAY_MS: z.coerce.number().int().min(0).default(5000),

  // --- Uman WhatsApp follow-up engine (daily cron + inbound activity/negative routing) ---
  // Master kill-switch. While "false" (default) the daily follow-up cron is dormant
  // AND inbound WhatsApp processing stays log-only — nothing is sent and no lead is
  // moved. Flip to "true" only when ready to test (outbound sends still pass the
  // RONIT_WA_ALLOWED_NUMBERS allowlist, so real leads stay untouched until that opens).
  WA_FOLLOWUP_ENABLED: z.string().default("false").transform((v) => v === "true"),

  // Follow-up message copy (Hebrew), supplied by Ronit. Overridable via .env on the
  // VPS (no rebuild). When overriding on one line, "\n" escapes decode to real
  // newlines at send time; "{name}" / "{flight_date}" are interpolated if present.
  // 3D = 3-day inactivity, 10D = 10-day inactivity, FLIGHT = ~2 weeks before the flight.
  WA_FOLLOWUP_3D: z
    .string()
    .min(1)
    .default(
      `היי מה שלומך יקרה?
רציתי לוודא שקיבלת את כל הפרטים לגבי הפקת ט"ו באב  אצל רבי נחמן יחד עם הרבנית רונית ברש.

אם יש לך שאלה או משהו שעדיין לא ברור, אני כאן בשמחה לענות. ❤️

אשמח גם לשמוע האם את שוקלת להצטרף אלינו למסע המיוחד הזה?`,
    ),
  WA_FOLLOWUP_10D: z
    .string()
    .min(1)
    .default(
      `היי יקרה 🌷
מעדכנת שאנחנו בעיצומה של ההרשמה להפקת טו באב אצל הצדיק 💫

זהו זמן מיוחד מאוד לתפילות על זיווג, זוגיות, שלום בית וישועות, ואנחנו מתרגשות לקראת המסע המשותף עם הרבנית רונית ברש.

אם את עדיין מתלבטת או שיש לך שאלות, מוזמנת לכתוב לי ואשמח לעזור. 💕`,
    ),
  WA_FOLLOWUP_FLIGHT: z
    .string()
    .min(1)
    .default(
      `תזכורת אחרונה לגבי נסיעת הנשים לט"ו באב לאומן עם הרבנית רונית ברש.

ההרשמה צפויה להיסגר בעוד *כשבועיים* , ומספר המקומות שנותרו מוגבל.

אם את מרגישה שהנסיעה הזו קוראת לך,שרבנו קורא לך 📣📣📣
 זה הזמן לשמור מקום ולהצטרף לחוויה עוצמתית של תפילה, התעלות, שמחה וחיבור מיוחד בציון רבנו הקדוש. ✨

לפרטים והרשמה אני זמינה עבורך באהבה. ❤️`,
    ),

  // Uman follow-up group + not-relevant group + flight-date column (verified live
  // on the CRM board 2026-06-19). Override only if the board changes. Negative-intent
  // routing only moves leads OUT of the follow-up group, so the closed/not-relevant
  // groups need no exclusion list. Flight date is a TEXT column (DD/MM/YYYY), not a
  // Monday date column.
  MONDAY_GROUP_UMAN_FOLLOWUP_ID: z.string().default("group_mm3ya11w"),
  MONDAY_GROUP_NOT_RELEVANT_ID: z.string().default("group_mm3yzqqc"),
  MONDAY_COL_FLIGHT_DATE_ID: z.string().default("text_mm4a7ax8"),
  // Pause AFTER each actual send in the follow-up cron (ms). Spaces outbound
  // messages so a day's batch trickles out instead of bursting (lowers spam-flag
  // risk on the personal number). Default 10s. Set to 0 in tests so they stay fast.
  WA_FOLLOWUP_PACING_MS: z.coerce.number().int().min(0).default(10000),
  // Max actual follow-up SENDS per cron run (anti-ban burst limit). Remaining leads
  // defer to the next run; per-stage marks prevent double-send so the backlog drains
  // over runs. 0 = unlimited. Default 10 → ~20/day across the twice-daily cron.
  WA_FOLLOWUP_MAX_PER_RUN: z.coerce.number().int().min(0).default(10),

  // Inactivity UNIT (ms) for the 3-step / 10-step clock. Default 1 day → the steps
  // mean 3 days / 10 days. For a fast end-to-end TEST set this to 60000 (1 minute →
  // 3 min / 10 min) AND set WA_FOLLOWUP_CRON to "* * * * *" so the job checks often.
  WA_FOLLOWUP_UNIT_MS: z.coerce.number().int().min(1000).default(86_400_000),
  // Cron schedule for the follow-up job (Asia/Jerusalem). Default TWICE daily — 10:00
  // and 19:00. One scan handles 3d/10d inactivity AND the 2-week flight reminder, so
  // all three are checked on this schedule. For a fast test set "* * * * *".
  WA_FOLLOWUP_CRON: z.string().default("0 10,19 * * *"),

  // --- CRM database + the dashboard's automations (passports, greetings) ---
  // The `postgres` service in the VPS compose stack (added 2026-11-02; credentials in
  // /root/postgres.env): postgres://ronit:<password>@postgres:5432/ronit. Unset = the
  // passport and greeting automations stay off and nothing else changes. An empty value
  // counts as unset, so a blank line can never stop the whole server from starting.
  DATABASE_URL: z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional()),
  // Passport photos, one file per intake (container path; host /opt/ronit-data/passports).
  PASSPORT_FILES_DIR: z.string().default("/data/passports"),
  // Vision model that reads passport photos (needs OPENROUTER_API_KEY).
  OPENROUTER_PASSPORT_MODEL: z.string().default("google/gemini-2.5-flash"),
  // Below this confidence a passport goes to review instead of straight into a customer card.
  PASSPORT_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.8),
  // Retry failed passport intakes every 5 minutes. Off until a WhatsApp connection carries photos.
  PASSPORTS_ENABLED: z.string().default("false").transform((v) => v === "true"),
  // Passport photos from WhatsApp, read through GreenAPI (docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md):
  // "off"; "test" reads only RONIT_WA_ALLOWED_NUMBERS; "live" everyone. Nothing is ever sent. Needs PASSPORTS_ENABLED,
  // PASSPORT_FILES_KEY and the GREENAPI_* settings.
  PASSPORTS_WHATSAPP: z.enum(["off", "test", "live"]).default("off"),
  // The business's own WhatsApp numbers (Ronit's phones), comma-separated. A passport she forwards from one of them is
  // filed like any other, but that number never goes on a customer's card. Kept only in the server's .env.
  PASSPORTS_OWN_NUMBERS: z.string().default(""),
  // The passport photos' encryption key: 32 random bytes, base64 (openssl rand -base64 32). Kept only here and in
  // the team's password manager; a lost key means lost photos. Without it no passport photo is saved.
  PASSPORT_FILES_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  // The replies to a customer who sent a passport photo. {שם} becomes the name on the passport.
  PASSPORT_MSG_RECEIVED: z.string().default("תודה רבה! הדרכון של {שם} התקבל ונשמר אצלנו 🙏"),
  PASSPORT_MSG_UNREADABLE: z
    .string()
    .default(
      "לא הצלחנו לקרוא את הדרכון מהתמונה. אפשר לשלוח שוב צילום של עמוד הפרטים? חשוב שכל העמוד ייכנס לתמונה, כולל שתי השורות שבתחתית, ושלא יהיה סנוור 🙏",
    ),
  // GreenAPI, read-only, for passport photos (docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md).
  // The instance's host from GreenAPI's console (e.g. https://7103.api.greenapi.com); the id and the token are secrets.
  GREENAPI_API_URL: z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional()),
  GREENAPI_INSTANCE_ID: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  GREENAPI_API_TOKEN: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  // Birthday + holiday greetings: queueing and sending. Off by default.
  GREETINGS_ENABLED: z.string().default("false").transform((v) => v === "true"),
  // How greetings leave. "dry-run" sends nothing (messages are logged and marked skipped,
  // so use it on test data only); "gateway" sends text through ronit-send; "zernio" sends
  // Meta-approved templates through Zernio (needs the ZERNIO_* settings below). Real sends
  // only reach numbers RONIT_WA_ALLOWED_NUMBERS opens, like the Uman flows.
  GREETINGS_CHANNEL: z.enum(["dry-run", "gateway", "zernio"]).default("dry-run"),
  // Sends per minute at most, and the pause between them (anti-ban pacing).
  GREETINGS_MAX_PER_RUN: z.coerce.number().int().min(1).default(10),
  GREETINGS_PACING_MS: z.coerce.number().int().min(0).default(3000),
  // Meta's limit on how many different numbers the sending number starts chats with in any 24 hours,
  // shared by every kind of message. Raise it when Meta raises the number's limit.
  GREETINGS_DAILY_LIMIT: z.coerce.number().int().min(1).default(250),
  // Custom messages' files (pictures, videos, PDFs), one per message, apart from the sealed passport files.
  MESSAGE_MEDIA_DIR: z.string().default("/data/message-media"),
  // Where WhatsApp fetches those files: this server's /api/media as the internet reaches it
  // (https://srv2142532.hstgr.cloud/api/media). Unset: files can't be attached.
  MEDIA_PUBLIC_URL: z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional()),
  // The sender's name in an advertisement's footer: "<name>. להסרה השיבו הסר" (WhatsApp allows 60 characters).
  MESSAGES_SENDER_NAME: z.string().trim().min(1).max(40).default("רונית ברש"),

  // --- Zernio (zernio.com): WhatsApp's own API, for holiday and birthday greetings ---
  // The API key (Zernio dashboard → API keys) and the id of the connected WhatsApp account
  // (GET /v1/accounts). With both set, greetings can go to WhatsApp for review and test sends
  // work; the greetings themselves go out only with GREETINGS_ENABLED and GREETINGS_CHANNEL=zernio.
  ZERNIO_API_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  ZERNIO_WHATSAPP_ACCOUNT_ID: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  // The secret the webhook was registered with (POST /v1/webhooks/settings), for
  // /api/zernio/webhook: Meta's verdicts on templates, and delivered / read / failed receipts.
  ZERNIO_WEBHOOK_SECRET: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  // The templates' language as Meta knows it.
  ZERNIO_TEMPLATE_LANGUAGE: z.string().default("he"),
  ZERNIO_API_URL: z.string().url().default("https://zernio.com/api/v1"),

  // --- Google Sheets of Meta lead-form leads, copied into Monday ---
  // For forms with no route into Monday of their own (the Hanukkah forms, 2026-11): every 10 minutes
  // the server reads each sheet and adds each new lead to the CRM board's new-leads group, unless the
  // board already has her phone. Off by default.
  LEAD_SHEET_ENABLED: z.string().default("false").transform((v) => v === "true"),
  // The CSV export link of each form's sheet tab, separated by commas (each sheet is "anyone with the
  // link can view"): https://docs.google.com/spreadsheets/d/<id>/export?format=csv&gid=<tab id>
  LEAD_SHEET_CSV_URL: z.preprocess(
    (v) => (typeof v === "string" ? v.split(/[\s,]+/).filter(Boolean) : []),
    z.array(z.string().url()),
  ),
  // What the form's leads asked about, for Monday's שירות column.
  LEAD_SHEET_SERVICE: z.enum(["uman", "challah"]).default("uman"),

  // --- The dashboard's copy of Monday (leads, trips, customers) ---
  // Copies Monday into the CRM database every 2 hours from 07:00 to 23:00 Israel time, and
  // allows "sync now" from the dashboard. Read-only on Monday; off by default.
  MONDAY_COPY_ENABLED: z.string().default("false").transform((v) => v === "true"),
  // The CRM board before the 2026-08-09 migration ("רונית -CRM ישן"): its leads are archived.
  MONDAY_BOARD_CRM_ARCHIVE_ID: z.string().default("5094895163"),
  // The account's address on monday.com, for "open in Monday" links (ronit550418.monday.com).
  MONDAY_ACCOUNT_SLUG: z.string().default("ronit550418"),

  // --- Staff sign-in for the dashboard: Google, then a code by email ---
  // Sign-in answers 503 until DATABASE_URL, AUTH_SECRET, DASHBOARD_URL, the Google client and
  // SMTP are all set.
  // 64 hex characters (openssl rand -hex 32). Seals the cookie that carries the Google step
  // and keys the emailed codes.
  AUTH_SECRET: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().regex(/^[0-9a-f]{64}$/i, "AUTH_SECRET must be 64 hex characters").optional(),
  ),
  // Where the dashboard runs (https://or-hatzadik-dashboard.vercel.app for now): where sign-in
  // lands, and the only Origin allowed to change anything under /api/auth. The dashboard's host
  // passes /api/auth on to this server (dashboard/vercel.json), so the browser stays on one site.
  DASHBOARD_URL: z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional()),
  // The Google OAuth client (Web application). Its redirect URI must be
  // <DASHBOARD_URL>/api/auth/google/callback.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // SMTP for the sign-in codes and invites, e.g. Resend: smtp.resend.com, 465, user "resend",
  // the API key as the password. Port 465 is TLS from the start; 587 upgrades with STARTTLS.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(465),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  // The sender, e.g. "אור הצדיק <no-reply@ronitbarash.site>" (the domain must be verified at the provider).
  MAIL_FROM: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error(
    "Invalid environment variables:",
    parsed.error.flatten().fieldErrors,
  );
  process.exit(1);
}

export const env = parsed.data;

export type Env = z.infer<typeof envSchema>;
