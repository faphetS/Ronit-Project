# Custom messages: server implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server side of custom bulk WhatsApp messages. The office writes its own text with an optional picture, video or PDF, picks who gets it, sends it for WhatsApp's review, tests it, approves it, and the server sends it through Zernio within quiet times and Meta's daily limit.

**Architecture:** Custom messages reuse the holiday greetings' tables and machinery. A custom message is a `campaigns` row with `kind = 'custom'`. Its text becomes a `whatsapp_templates` row, which can carry a header file and an advertisement footer. Its recipients become `messages` rows that the existing outbox sends. New, focused modules handle quiet times, numbers and opt-outs, audiences, files and the 24-hour limit. Two dashboard service files hold the screens' actions: one for reads and edits, one for the review/test/approve/stop steps.

**Tech Stack:** Node 22, Express 5, TypeScript (ESM, `.js` import suffixes), Postgres (PGlite in tests), vitest + supertest, zod.

**Spec:** `docs/superpowers/specs/2026-12-10-custom-messages-design.md` (commit fdd05f4). The dashboard plan (`2026-12-10-custom-messages-dashboard.md`) and the sandbox plan (`2026-12-10-custom-messages-sandbox.md`) build on the API this plan makes.

## Global Constraints

- **Worktree:** `D:\work\Ronit-Project-custom-messages`, branch `feat/custom-messages`. Every path below is relative to the worktree. Run server commands from `Server/`.
- **Nothing is sent for real while building.** Tests use fakes (fake Zernio, fake `fetch`). Never call Zernio, GreenAPI or the old gateway for real, and never change a server's `.env`.
- **No push, merge or deploy** without the user's OK. Commit locally only.
- **The repo is public.** Commit no secrets. Test data is made up: no real customer, lead or staff names or numbers (use 0501112233-style numbers and made-up Hebrew first names).
- **Commits** end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `.impeccable/`.
- **Test style:** vitest against `createTestDb()` (PGlite). Mock the logger the way existing tests do (`vi.mock("../../config/logger.js", …)`). Run a file with `npx vitest run <path>` from `Server/`.
- **Migration id:** `014_custom_messages`. After deploy, `lockdown.sql` runs on Supabase for the two new tables. That is part of switching on, not this plan.
- **Settings and their defaults:** `GREETINGS_DAILY_LIMIT` 250; `MESSAGE_MEDIA_DIR` `/data/message-media`; `MEDIA_PUBLIC_URL` optional (unset: files can't be attached); `MESSAGES_SENDER_NAME` `רונית ברש` (at most 40 characters, so the footer fits WhatsApp's 60).
- **Advertisement lines:** first line `פרסומת`; footer `<MESSAGES_SENDER_NAME>. להסרה השיבו הסר`.
- **Stop words** (whole reply, any case, punctuation and spaces aside): `הסר`, `הסרה`, `להסרה`, `stop`, `unsubscribe`.
- **Quiet times (Israel time):** 22:00–08:00; Friday 13:00 to Saturday 21:00; 13:00 on the day before a work-free holiday until 21:00 on its last day. The work-free holidays are 1, 2, 10, 15 and 22 Tishrei, 15 and 21 Nisan, and 6 Sivan. A holiday next to Shabbat makes one quiet time.
- **Files:** JPEG or PNG up to 5 MB; MP4 or PDF up to 16 MB (MB = 1024 × 1024 bytes). Checked by first bytes. One file per message. The token is 32 random bytes in base64url (43 characters).
- **Sending:** 50 every 10 minutes (campaign defaults). Order: birthday, then holiday, then custom, then due time. A Zernio 429 puts the message back in the queue 10 minutes later. Every other failure is final.
- **Zernio shapes** (from docs.zernio.com, checked 2026-12-10):
  - **Create template:** `POST /whatsapp/templates`. Components are lowercase: `{ type: "header", format: "image" | "video" | "document", example: { header_handle: ["<public URL>"] } }` (Zernio downloads the URL and uploads it to WhatsApp), then `{ type: "body", … }`, then `{ type: "footer", text }`.
  - **Send:** `POST /inbox/conversations` takes `headerMedia: { link: "<public URL>" }`.
  - **Rate limit:** a plain HTTP 429 with no `code`.
  - **`message.received`:** `message.text`, `message.direction` (`"incoming"`), `message.sender.id` (digits, no +) and `message.sender.phoneNumber` (E.164 with +, may be missing).
- **Upload size, checked 2026-12-10:** a 16 MB body passes the dashboard's Vercel rewrite and the server's proxy. So files go up in one plain request, with no chunking.

## File map

| File | Status | Job |
|---|---|---|
| `Server/src/db/migrations/014_custom_messages.ts` | new | The migration |
| `Server/src/db/migrations/index.ts`, `Server/src/db/test-db.ts`, `Server/src/db/migrate.test.ts` | change | Register it, empty the new tables in tests, test it |
| `Server/src/lib/hebrew-holidays.ts` | change | `isWorkFreeHoliday` |
| `Server/src/domains/greetings/quiet-times.ts` (+ test) | new | `isQuietTime`, `quietEndsAt` |
| `Server/src/domains/greetings/numbers.ts` | new | `numberOf`, `isMessageable` |
| `Server/src/domains/greetings/opt-outs.ts` (+ test) | new | The opt-out list and stop words |
| `Server/src/domains/greetings/audience.ts` (+ test) | new | Audience → recipients and who's left out |
| `Server/src/domains/greetings/message-media.ts` (+ test) | new | File checks, storage, removal, the public route |
| `Server/src/config/env.ts`, `Server/.env.example`, `Server/src/app.ts`, `Server/src/routes/index.ts` | change | Settings, rate-limit skip, mounting the public route |
| `Server/src/domains/greetings/zernio.client.ts` (+ new test), `greetings.channels.ts` | change | Header and footer, `headerMedia`, 429 |
| `Server/src/domains/greetings/custom-text.ts` | new | The advertisement lines |
| `Server/src/domains/greetings/whatsapp-templates.ts` (+ test) | change | Custom templates with a header and a footer |
| `Server/src/domains/greetings/daily-limit.ts` | new | Numbers messaged in the last 24 hours |
| `Server/src/domains/greetings/outbox.repository.ts`, `outbox.sender.ts` (+ test), `greetings.cron.ts` | change | Claiming rules, header links, re-queue, holiday cut-off |
| `Server/src/domains/greetings/holidays.service.ts` (+ test), `birthdays.service.ts` (+ test) | change | Custom queueing, opt-outs, numbers written one way |
| `Server/src/domains/greetings/zernio.webhook.ts` (+ new test) | change | 131050 and stop replies onto the list |
| `Server/src/domains/dashboard/messages.service.ts` | new | Messages screens: reads, edits, files |
| `Server/src/domains/dashboard/messages.steps.ts` | new | Review, test, approve, stop, send again |
| `Server/src/domains/dashboard/opt-out.service.ts` | new | The cards' "Don't send messages" switch |
| `Server/src/domains/dashboard/upload.ts` | new | Raw file uploads: the size cap and the file's name |
| `Server/src/domains/dashboard/messages.routes.test.ts` | new | Route tests for everything above |
| `Server/src/domains/dashboard/dashboard.routes.ts`, `dashboard.validator.ts` | change | The routes and their checks |
| `Server/src/domains/dashboard/greetings.service.ts`, `customers.service.ts`, `leads.service.ts`, `users.service.ts` | change | Holiday screens see holidays only; test and review helpers shared; card switches; history; security log |
| `Server/src/domains/dashboard/dashboard.routes.test.ts` | change | The two `runGreetingsTick` calls get the new sender settings; the WhatsApp status check allows the new fields |
| `Server/src/domains/greetings/messages.safety.test.ts` | new | Custom messages leave only through Zernio, to allowed numbers |

---

### Task 1: The tables (migration 014)

**Files:**
- Create: `Server/src/db/migrations/014_custom_messages.ts`
- Modify: `Server/src/db/migrations/index.ts`
- Modify: `Server/src/db/test-db.ts` (the `TRUNCATE` list in `reset()`)
- Test: `Server/src/db/migrate.test.ts`

**Interfaces:**
- Produces: tables `message_media` and `message_opt_outs`.
  - New `campaigns` columns: `kind`, `title`, `is_ad`, `media_id`, `audience_all_customers`, `audience_lead_statuses`, `audience_customer_ids`, `audience_lead_ids`, `stopped_at`, `stopped_by`. Status `'stopped'`; audience kind `'mixed'`. `holiday`, `hebrew_year`, `eve` and `send_at` become nullable.
  - New `whatsapp_templates` columns: `header_kind`, `header_media_id`, `footer`. Purpose `'custom'`.
  - New `messages` columns: `lead_id`, `media_id`. Kind `'custom'`.

- [ ] **Step 1: Write the failing tests**

In `Server/src/db/migrate.test.ts`, in the first test's expected list, add the two new tables between `"leads"` and `"messages"`:

```ts
      "leads",
      "message_media",
      "message_opt_outs",
      "messages",
```

Then add these two tests at the end of the `describe("migrate", …)` block:

```ts
  it("keeps a custom message's fields apart from a holiday greeting's", async () => {
    await db.reset();
    const custom = "INSERT INTO campaigns (kind, title, message, audience_kind";
    await db.query(`${custom}) VALUES ('custom', 'טיסה חדשה', '', 'mixed')`);
    // A custom message needs a title and no holiday; a holiday greeting needs its holiday.
    await expect(db.query("INSERT INTO campaigns (kind, message, audience_kind) VALUES ('custom', '', 'mixed')")).rejects.toThrow();
    await expect(
      db.query(`${custom}, holiday, hebrew_year, eve, send_at) VALUES ('custom', 'x', '', 'mixed', 'purim', 5787, '2027-03-22', now())`),
    ).rejects.toThrow();
    await expect(db.query("INSERT INTO campaigns (message) VALUES ('')")).rejects.toThrow();
    // Once scheduled it needs a time; lead statuses are the board's.
    await expect(db.query(`${custom}, status) VALUES ('custom', 'x', '', 'mixed', 'scheduled')`)).rejects.toThrow();
    await expect(db.query(`${custom}, audience_lead_statuses) VALUES ('custom', 'x', '', 'mixed', '{lost}')`)).rejects.toThrow();
    await db.query(`${custom}, audience_lead_statuses) VALUES ('custom', 'y', '', 'mixed', '{new,talking}')`);
  });

  it("takes message files, opt-outs, custom messages and their templates", async () => {
    await db.reset();
    await db.query("INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('t1', 'video', 'video/mp4', 'trip.mp4', 10)");
    await expect(
      db.query("INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('t2', 'image', 'image/gif', 'x.gif', 10)"),
    ).rejects.toThrow();
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972501112233', 'replied-stop')");
    await expect(db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972501112234', 'angry')")).rejects.toThrow();
    await db.query("INSERT INTO messages (kind, dedup_key, to_phone, body, send_at) VALUES ('custom', 'custom:x:972501112233', '972501112233', 'שלום', now())");
    await db.query(
      "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, header_kind, footer) VALUES ('m_1', 'he', 'custom', 'x', 'x', 'video', 'רונית ברש. להסרה השיבו הסר')",
    );
    await expect(
      db.query(`INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, footer) VALUES ('m_2', 'he', 'custom', 'x', 'x', '${"א".repeat(61)}')`),
    ).rejects.toThrow();
  });
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `npx vitest run src/db/migrate.test.ts`
Expected: FAIL. The table list is missing `message_media` and `message_opt_outs`, and the inserts fail on unknown columns.

- [ ] **Step 3: Write the migration**

Create `Server/src/db/migrations/014_custom_messages.ts`:

```ts
/**
 * Custom messages: the office's own WhatsApp text, with an optional picture, video or PDF, to
 * people it picks. They go out as WhatsApp templates through Zernio, like the holiday greetings,
 * from a second number used only for sending.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md
 */
export const CUSTOM_MESSAGES = `
-- A custom message's one file, served to WhatsApp at a public, unguessable link.
CREATE TABLE message_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'document')),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'video/mp4', 'application/pdf')),
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 120),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  created_by uuid REFERENCES staff_users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Numbers that get no messages of any kind: WhatsApp's block, a reply asking to stop, or a card's switch.
CREATE TABLE message_opt_outs (
  phone text PRIMARY KEY,
  reason text NOT NULL CHECK (reason IN ('whatsapp-block', 'replied-stop', 'office')),
  by_user_id uuid REFERENCES staff_users (id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now()
);

-- A campaign is a holiday greeting or a custom message.
ALTER TABLE campaigns
  ADD COLUMN kind text NOT NULL DEFAULT 'holiday' CHECK (kind IN ('holiday', 'custom')),
  ADD COLUMN title text,
  ADD COLUMN is_ad boolean NOT NULL DEFAULT true,
  ADD COLUMN media_id uuid REFERENCES message_media (id) ON DELETE SET NULL,
  ADD COLUMN audience_all_customers boolean NOT NULL DEFAULT false,
  ADD COLUMN audience_lead_statuses text[] NOT NULL DEFAULT '{}',
  ADD COLUMN audience_customer_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN audience_lead_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN stopped_at timestamptz,
  ADD COLUMN stopped_by uuid REFERENCES staff_users (id) ON DELETE SET NULL;
ALTER TABLE campaigns
  ALTER COLUMN holiday DROP NOT NULL,
  ALTER COLUMN hebrew_year DROP NOT NULL,
  ALTER COLUMN eve DROP NOT NULL,
  ALTER COLUMN send_at DROP NOT NULL;
ALTER TABLE campaigns DROP CONSTRAINT campaigns_audience_kind_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_audience_kind_check CHECK (audience_kind IN ('all', 'groups', 'mixed'));
ALTER TABLE campaigns DROP CONSTRAINT campaigns_status_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_status_check
  CHECK (status IN ('draft', 'in-review', 'awaiting-approval', 'scheduled', 'sending', 'completed', 'stopped'));
ALTER TABLE campaigns ADD CONSTRAINT campaigns_kind_fields CHECK (
  (kind = 'holiday' AND holiday IS NOT NULL AND hebrew_year IS NOT NULL AND eve IS NOT NULL AND send_at IS NOT NULL
     AND title IS NULL AND audience_kind IN ('all', 'groups'))
  OR (kind = 'custom' AND holiday IS NULL AND hebrew_year IS NULL AND eve IS NULL
     AND title IS NOT NULL AND char_length(title) BETWEEN 1 AND 80 AND audience_kind = 'mixed')
);
-- A custom message without a time goes as soon as it's approved: approving sets the time.
ALTER TABLE campaigns ADD CONSTRAINT campaigns_started_has_time
  CHECK (status IN ('draft', 'in-review', 'awaiting-approval') OR send_at IS NOT NULL);
ALTER TABLE campaigns ADD CONSTRAINT campaigns_lead_statuses_check
  CHECK (audience_lead_statuses <@ ARRAY['new', 'no-answer', 'talking', 'details-sent', 'registered', 'not-relevant']::text[]);

-- A custom message's template can carry its file above the text and an advertisement's footer below it.
ALTER TABLE whatsapp_templates DROP CONSTRAINT whatsapp_templates_purpose_check;
ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_purpose_check CHECK (purpose IN ('holiday', 'birthday', 'custom'));
ALTER TABLE whatsapp_templates
  ADD COLUMN header_kind text CHECK (header_kind IN ('image', 'video', 'document')),
  ADD COLUMN header_media_id uuid REFERENCES message_media (id) ON DELETE SET NULL,
  ADD COLUMN footer text CHECK (char_length(footer) BETWEEN 1 AND 60);

ALTER TABLE messages DROP CONSTRAINT messages_kind_check;
ALTER TABLE messages ADD CONSTRAINT messages_kind_check CHECK (kind IN ('holiday', 'birthday', 'custom'));
ALTER TABLE messages
  ADD COLUMN lead_id uuid REFERENCES leads (id) ON DELETE SET NULL,
  ADD COLUMN media_id uuid REFERENCES message_media (id) ON DELETE SET NULL;
CREATE INDEX messages_lead_idx ON messages (lead_id);
-- The count of numbers messaged in the last 24 hours (Meta's daily limit).
CREATE INDEX messages_sent_window_idx ON messages (sent_at) WHERE sent_at IS NOT NULL;
`;
```

The constraint names `campaigns_audience_kind_check`, `whatsapp_templates_purpose_check` and `messages_kind_check` are Postgres's own names for the inline checks of migrations 001 and 005. Migration 005 already dropped `campaigns_status_check` the same way in production.

In `Server/src/db/migrations/index.ts`, add the import after the 013 import:

```ts
import { CUSTOM_MESSAGES } from "./014_custom_messages.js";
```

and the entry after the 013 entry:

```ts
  { id: "014_custom_messages", sql: CUSTOM_MESSAGES },
```

In `Server/src/db/test-db.ts`, change the first line of the `TRUNCATE` in `reset()` to:

```ts
        TRUNCATE audit_log, messages, campaigns, message_media, message_opt_outs, whatsapp_photos, passport_intakes, group_members, groups,
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/db/migrate.test.ts src/domains/greetings`
Expected: PASS. The existing greetings tests still pass: holiday rows default to `kind = 'holiday'`.

- [ ] **Step 5: Commit**

```bash
git add Server/src/db
git commit -m "feat(messages): add the tables for custom WhatsApp messages

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Quiet times

**Files:**
- Modify: `Server/src/lib/hebrew-holidays.ts`
- Create: `Server/src/domains/greetings/quiet-times.ts`
- Test: `Server/src/domains/greetings/quiet-times.test.ts`

**Interfaces:**
- Produces:
  - `isWorkFreeHoliday(day: string): boolean` in `lib/hebrew-holidays.ts`. `day` is `YYYY-MM-DD` in Israel.
  - `isQuietTime(at: Date): boolean` and `quietEndsAt(at: Date): Date` in `domains/greetings/quiet-times.ts`. `quietEndsAt` returns `at` itself when it isn't quiet.

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/quiet-times.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isWorkFreeHoliday } from "../../lib/hebrew-holidays.js";
import { israelMoment } from "../../lib/israel-time.js";
import { isQuietTime, quietEndsAt } from "./quiet-times.js";

const at = (day: string, time: string) => israelMoment(day, time);

describe("isWorkFreeHoliday", () => {
  it("knows the days work stops in 5787", () => {
    // Rosh Hashana (Shabbat and Sunday), Yom Kippur, Sukkot, Shemini Atzeret, Pesach's first and seventh days, Shavuot.
    for (const day of ["2026-09-12", "2026-09-13", "2026-09-21", "2026-09-26", "2026-10-03", "2027-04-22", "2027-04-28", "2027-06-11"]) {
      expect(isWorkFreeHoliday(day)).toBe(true);
    }
    // The eve of Rosh Hashana, the third of Tishrei, Hanukkah and an ordinary Tuesday are work days.
    for (const day of ["2026-09-11", "2026-09-14", "2026-12-05", "2026-12-08"]) expect(isWorkFreeHoliday(day)).toBe(false);
  });
});

describe("isQuietTime", () => {
  it("is quiet at night, from 22:00 to 08:00", () => {
    expect(isQuietTime(at("2026-12-08", "07:59"))).toBe(true);
    expect(isQuietTime(at("2026-12-08", "08:00"))).toBe(false);
    expect(isQuietTime(at("2026-12-08", "21:59"))).toBe(false);
    expect(isQuietTime(at("2026-12-08", "22:00"))).toBe(true);
  });

  it("is quiet from Friday 13:00 until Saturday 21:00", () => {
    expect(isQuietTime(at("2026-12-11", "12:59"))).toBe(false);
    expect(isQuietTime(at("2026-12-11", "13:00"))).toBe(true);
    expect(isQuietTime(at("2026-12-12", "12:00"))).toBe(true);
    expect(isQuietTime(at("2026-12-12", "20:59"))).toBe(true);
    expect(isQuietTime(at("2026-12-12", "21:00"))).toBe(false);
  });

  it("makes Rosh Hashana's two days one quiet time with the Shabbat they start on", () => {
    // 1 Tishrei 5787 is Shabbat 12 September 2026; 2 Tishrei is Sunday.
    expect(isQuietTime(at("2026-09-11", "13:00"))).toBe(true);
    expect(isQuietTime(at("2026-09-12", "21:30"))).toBe(true);
    expect(isQuietTime(at("2026-09-13", "20:59"))).toBe(true);
    expect(isQuietTime(at("2026-09-13", "21:00"))).toBe(false);
  });

  it("joins Shavuot on a Friday to the Shabbat after it", () => {
    // 6 Sivan 5787 is Friday 11 June 2027.
    expect(isQuietTime(at("2027-06-10", "12:59"))).toBe(false);
    expect(isQuietTime(at("2027-06-10", "13:00"))).toBe(true);
    expect(isQuietTime(at("2027-06-11", "21:30"))).toBe(true);
    expect(isQuietTime(at("2027-06-12", "21:00"))).toBe(false);
  });

  it("is quiet from 13:00 on the eve of Yom Kippur until 21:00 when it ends", () => {
    expect(isQuietTime(at("2026-09-20", "12:59"))).toBe(false);
    expect(isQuietTime(at("2026-09-20", "13:00"))).toBe(true);
    expect(isQuietTime(at("2026-09-21", "20:59"))).toBe(true);
    expect(isQuietTime(at("2026-09-21", "21:00"))).toBe(false);
  });

  it("leaves holidays when work goes on, like Hanukkah, alone", () => {
    expect(isQuietTime(at("2026-12-07", "13:30"))).toBe(false);
  });
});

describe("quietEndsAt", () => {
  it("is the moment itself when it isn't quiet", () => {
    const moment = at("2026-12-08", "10:00");
    expect(quietEndsAt(moment)).toBe(moment);
  });

  it("is 08:00 after a night, and 21:00 when Shabbat or a holiday ends", () => {
    expect(quietEndsAt(at("2026-12-08", "23:00"))).toEqual(at("2026-12-09", "08:00"));
    expect(quietEndsAt(at("2026-12-11", "14:00"))).toEqual(at("2026-12-12", "21:00"));
    expect(quietEndsAt(at("2026-09-11", "15:00"))).toEqual(at("2026-09-13", "21:00"));
    // A birthday on Shavuot is greeted when the Shabbat after it ends.
    expect(quietEndsAt(at("2027-06-11", "09:00"))).toEqual(at("2027-06-12", "21:00"));
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/quiet-times.test.ts`
Expected: FAIL. `isWorkFreeHoliday` isn't exported, and `./quiet-times.js` doesn't exist.

- [ ] **Step 3: Write the code**

In `Server/src/lib/hebrew-holidays.ts`, add after the `hebrewDate` function:

```ts
// The days work stops on Israel's calendar, when no message goes out: Rosh Hashana's two days,
// Yom Kippur, Sukkot's first day, Shemini Atzeret, Pesach's first and seventh days, and Shavuot.
const WORK_FREE: ReadonlyArray<{ months: readonly string[]; day: number }> = [
  { months: ["תשרי"], day: 1 },
  { months: ["תשרי"], day: 2 },
  { months: ["תשרי"], day: 10 },
  { months: ["תשרי"], day: 15 },
  { months: ["תשרי"], day: 22 },
  { months: ["ניסן"], day: 15 },
  { months: ["ניסן"], day: 21 },
  { months: ["סיוון"], day: 6 },
];

/** Whether a day (YYYY-MM-DD in Israel) is a holiday when work stops. */
export function isWorkFreeHoliday(day: string): boolean {
  const date = hebrewDate(day);
  return WORK_FREE.some((rule) => rule.day === date.day && rule.months.some((month) => normalizeMonth(month) === normalizeMonth(date.month)));
}
```

Create `Server/src/domains/greetings/quiet-times.ts`:

```ts
import { isWorkFreeHoliday } from "../../lib/hebrew-holidays.js";
import { addDays, israelDay, israelMoment, weekdayOf } from "../../lib/israel-time.js";

/**
 * When no WhatsApp message goes out, in Israel time: at night (22:00 to 08:00), and from 13:00
 * on the day before Shabbat or a holiday when work stops until 21:00 on its last day. A holiday
 * next to Shabbat makes one quiet time. Every kind of message keeps to it.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 3.
 */

export const NIGHT_STARTS = "22:00";
export const DAY_STARTS = "08:00";
export const REST_EVE_FROM = "13:00";
export const REST_ENDS = "21:00";

/** Shabbat, or a holiday when work stops. */
function isRestDay(day: string): boolean {
  return weekdayOf(day) === 6 || isWorkFreeHoliday(day);
}

export function isQuietTime(at: Date): boolean {
  const day = israelDay(at);
  if (at < israelMoment(day, DAY_STARTS) || at >= israelMoment(day, NIGHT_STARTS)) return true;
  if (isRestDay(day) && at < israelMoment(day, REST_ENDS)) return true;
  // The day before a rest day, from 13:00. This also covers the evening between two rest days.
  return isRestDay(addDays(day, 1)) && at >= israelMoment(day, REST_EVE_FROM);
}

/**
 * The first moment at or after `at` that isn't quiet. A quiet time only ever ends at 08:00 or at
 * 21:00, and the longest (Rosh Hashana beside Shabbat) is under four days.
 */
export function quietEndsAt(at: Date): Date {
  if (!isQuietTime(at)) return at;
  const start = israelDay(at);
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = addDays(start, offset);
    for (const time of [DAY_STARTS, REST_ENDS]) {
      const candidate = israelMoment(day, time);
      if (candidate > at && !isQuietTime(candidate)) return candidate;
    }
  }
  throw new Error("No end to the quiet time within a week");
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/domains/greetings/quiet-times.test.ts src/lib/hebrew-holidays.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add Server/src/lib/hebrew-holidays.ts Server/src/domains/greetings/quiet-times.ts Server/src/domains/greetings/quiet-times.test.ts
git commit -m "feat(messages): know the quiet times when no message goes out

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Numbers and the opt-out list

**Files:**
- Create: `Server/src/domains/greetings/numbers.ts`
- Create: `Server/src/domains/greetings/opt-outs.ts`
- Test: `Server/src/domains/greetings/opt-outs.test.ts`

**Interfaces:**
- Consumes: `toMsisdn(phone: string): string` from `Server/src/domains/whatsapp/whatsapp.gateway.ts`.
- Produces:
  - `numberOf(phone: string | null | undefined): string | null`: digits with the country code, or null when it can't be a number.
  - `isMessageable(msisdn: string): boolean`.
  - `type OptOutReason = "whatsapp-block" | "replied-stop" | "office"`.
  - `isStopWord(text: string | null | undefined): boolean`.
  - `optedOutNumbers(db: Queryable): Promise<Set<string>>`.
  - `isOptedOut(db: Queryable, phone: string | null): Promise<boolean>`.
  - `optOut(db: Queryable, phone: string, reason: OptOutReason, byUserId: string | null, at: Date): Promise<void>`. It also sets `greetings_opt_out` on customers with that number, so the holiday screens' counts stay right.
  - `optIn(db: Queryable, phone: string, at: Date): Promise<void>`.

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/opt-outs.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { isMessageable, numberOf } from "./numbers.js";
import { isOptedOut, isStopWord, optedOutNumbers, optIn, optOut } from "./opt-outs.js";

const NOW = new Date("2026-12-08T10:00:00Z");

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
});

describe("numberOf and isMessageable", () => {
  it("writes a phone as digits with the country code", () => {
    expect(numberOf("050-111-2233")).toBe("972501112233");
    expect(numberOf("+972 50 111 2233")).toBe("972501112233");
    expect(numberOf("972501112233")).toBe("972501112233");
    expect(numberOf("")).toBeNull();
    expect(numberOf(null)).toBeNull();
    expect(numberOf("לא ידוע")).toBeNull();
  });

  it("takes Israeli mobiles and full numbers abroad only", () => {
    expect(isMessageable("972501112233")).toBe(true);
    // A landline in Tel Aviv, and a mobile a digit short.
    expect(isMessageable("97236123456")).toBe(false);
    expect(isMessageable("97250111223")).toBe(false);
    expect(isMessageable("447700900123")).toBe(true);
    expect(isMessageable("15551234567")).toBe(true);
    expect(isMessageable("123456789")).toBe(false);
  });
});

describe("isStopWord", () => {
  it("takes a reply that is only a stop word, in any case and with punctuation", () => {
    for (const text of ["הסר", " הסרה ", "להסרה!", "STOP", "Unsubscribe.", "stop 🙏"]) expect(isStopWord(text)).toBe(true);
  });

  it("leaves every other reply alone", () => {
    for (const text of ["stop please", "תודה, הסר אותי בבקשה", "מתי הטיסה?", "", null]) expect(isStopWord(text)).toBe(false);
  });
});

describe("the opt-out list", () => {
  it("keeps numbers off by number, whatever way the card writes it", async () => {
    await optOut(db, "050-111-2233", "replied-stop", null, NOW);
    expect(await optedOutNumbers(db)).toEqual(new Set(["972501112233"]));
    expect(await isOptedOut(db, "+972501112233")).toBe(true);
    expect(await isOptedOut(db, "0502223344")).toBe(false);
    expect(await isOptedOut(db, null)).toBe(false);
  });

  it("honours the old greetings switch, and sets it on customers with a number put on the list", async () => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO customers (first_name, phone, greetings_opt_out) VALUES ('רחל', '0503334455', true), ('נועה', '972504445566', false) RETURNING id",
    );
    expect(await optedOutNumbers(db)).toEqual(new Set(["972503334455"]));
    await optOut(db, "0504445566", "whatsapp-block", null, NOW);
    const { rows: flags } = await db.query<{ greetings_opt_out: boolean }>("SELECT greetings_opt_out FROM customers WHERE id = $1", [rows[1]!.id]);
    expect(flags[0]!.greetings_opt_out).toBe(true);
  });

  it("takes a number off the list and clears the old switch when the office turns messages back on", async () => {
    await db.query("INSERT INTO customers (first_name, phone, greetings_opt_out) VALUES ('רחל', '0503334455', true)");
    await optOut(db, "0503334455", "office", null, NOW);
    await optIn(db, "972503334455", NOW);
    expect(await optedOutNumbers(db)).toEqual(new Set());
  });

  it("keeps the first reason when a number is put on twice", async () => {
    await optOut(db, "0501112233", "whatsapp-block", null, NOW);
    await optOut(db, "0501112233", "office", null, NOW);
    const { rows } = await db.query("SELECT reason FROM message_opt_outs");
    expect(rows).toEqual([{ reason: "whatsapp-block" }]);
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/opt-outs.test.ts`
Expected: FAIL. `./numbers.js` and `./opt-outs.js` don't exist.

- [ ] **Step 3: Write the code**

Create `Server/src/domains/greetings/numbers.ts`:

```ts
import { toMsisdn } from "../whatsapp/whatsapp.gateway.js";

/**
 * A phone as WhatsApp takes it: digits with the country code (972501234567), or null when it
 * can't be a number. Every message's number, and every opt-out, is written this way.
 */
export function numberOf(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const msisdn = toMsisdn(phone);
  return /^\d{8,15}$/.test(msisdn) ? msisdn : null;
}

/** A number a message can go to: an Israeli mobile (9725 and 8 digits), or 10 to 15 digits elsewhere. */
export function isMessageable(msisdn: string): boolean {
  if (msisdn.startsWith("972")) return /^9725\d{8}$/.test(msisdn);
  return /^[1-9]\d{9,14}$/.test(msisdn);
}
```

Create `Server/src/domains/greetings/opt-outs.ts`:

```ts
import type { Queryable } from "../../config/pg.js";
import { numberOf } from "./numbers.js";

/**
 * Numbers that get no messages of any kind: custom messages, holiday greetings or birthday greetings.
 * A number is opted out when it's on the list, or belongs to a customer whose old greetings switch
 * is off. Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

export type OptOutReason = "whatsapp-block" | "replied-stop" | "office";

const STOP_WORDS = new Set(["הסר", "הסרה", "להסרה", "stop", "unsubscribe"]);

/** A reply that is only a stop word: any case, with punctuation, spaces and emoji aside. */
export function isStopWord(text: string | null | undefined): boolean {
  if (!text) return false;
  return STOP_WORDS.has(text.toLowerCase().replace(/[^\p{L}]/gu, ""));
}

export async function optedOutNumbers(db: Queryable): Promise<Set<string>> {
  const { rows } = await db.query<{ phone: string }>(
    "SELECT phone FROM message_opt_outs UNION SELECT phone FROM customers WHERE greetings_opt_out AND phone IS NOT NULL",
  );
  const numbers = new Set<string>();
  for (const row of rows) {
    const number = numberOf(row.phone);
    if (number) numbers.add(number);
  }
  return numbers;
}

export async function isOptedOut(db: Queryable, phone: string | null): Promise<boolean> {
  const number = numberOf(phone);
  return number !== null && (await optedOutNumbers(db)).has(number);
}

/** The customer cards with this number. Cards write numbers several ways, so they're compared as numbers. */
async function customersWithNumber(db: Queryable, number: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string; phone: string }>("SELECT id, phone FROM customers WHERE phone IS NOT NULL");
  return rows.filter((row) => numberOf(row.phone) === number).map((row) => row.id);
}

/**
 * Puts a number on the list; one already there keeps its first reason. Customers with the number
 * get the old switch too, so the holiday screens' counts leave them out.
 */
export async function optOut(db: Queryable, phone: string, reason: OptOutReason, byUserId: string | null, at: Date): Promise<void> {
  const number = numberOf(phone);
  if (!number) return;
  await db.query("INSERT INTO message_opt_outs (phone, reason, by_user_id, at) VALUES ($1, $2, $3, $4) ON CONFLICT (phone) DO NOTHING", [
    number,
    reason,
    byUserId,
    at,
  ]);
  const ids = await customersWithNumber(db, number);
  if (ids.length > 0) await db.query("UPDATE customers SET greetings_opt_out = true, updated_at = $2 WHERE id = ANY($1::uuid[])", [ids, at]);
}

/** Takes a number off the list, whatever put it there, and turns the old switch back on for its customers. */
export async function optIn(db: Queryable, phone: string, at: Date): Promise<void> {
  const number = numberOf(phone);
  if (!number) return;
  await db.query("DELETE FROM message_opt_outs WHERE phone = $1", [number]);
  const ids = await customersWithNumber(db, number);
  if (ids.length > 0) await db.query("UPDATE customers SET greetings_opt_out = false, updated_at = $2 WHERE id = ANY($1::uuid[])", [ids, at]);
}
```

- [ ] **Step 4: Run the test and see it pass**

Run: `npx vitest run src/domains/greetings/opt-outs.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add Server/src/domains/greetings/numbers.ts Server/src/domains/greetings/opt-outs.ts Server/src/domains/greetings/opt-outs.test.ts
git commit -m "feat(messages): keep opted-out numbers on one list

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Who gets a message (audience)

**Files:**
- Create: `Server/src/domains/greetings/audience.ts`
- Test: `Server/src/domains/greetings/audience.test.ts`

**Interfaces:**
- Consumes: `numberOf`, `isMessageable` (Task 3); `optedOutNumbers` (Task 3).
- Produces:
  - `LEAD_STATUSES` (readonly tuple) and `type AudienceLeadStatus`.
  - `interface Audience { allCustomers: boolean; groupIds: string[]; leadStatuses: AudienceLeadStatus[]; customerIds: string[]; leadIds: string[] }`.
  - `EMPTY_AUDIENCE`, `isEmptyAudience(audience): boolean`, `singleGroupId(audience): string | null`.
  - `interface Recipient { phone: string; firstName: string | null; customerId: string | null; leadId: string | null }`.
  - `interface LeftOut { noPhone: number; optedOut: number; noFirstName: number; duplicates: number }`.
  - `firstWordName(name: string): string | null`.
  - `resolveAudience(db: Queryable, audience: Audience, options: { needsFirstName: boolean }): Promise<{ recipients: Recipient[]; leftOut: LeftOut }>`.

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/audience.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { EMPTY_AUDIENCE, firstWordName, isEmptyAudience, resolveAudience, singleGroupId, type Audience } from "./audience.js";
import { optOut } from "./opt-outs.js";

const NOW = new Date("2026-12-08T10:00:00Z");
let db: TestDb;
let item = 0;

async function customer(firstName: string, phone: string | null, createdAt: string, optedOut = false): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO customers (first_name, last_name, phone, greetings_opt_out, created_at) VALUES ($1, 'כהן', $2, $3, $4) RETURNING id",
    [firstName, phone, optedOut, createdAt],
  );
  return rows[0]!.id;
}

async function lead(name: string, phone: string, status: string, options: { archived?: boolean; removed?: boolean } = {}): Promise<string> {
  item += 1;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, archived, removed_at, created_at, updated_at)
     VALUES ($1, 'b1', 'g1', $2, $3, $4, 'landing-page', $5, $6, $7, $7) RETURNING id`,
    [`item-${item}`, name, phone, status, options.archived ?? false, options.removed ? NOW : null, `2026-11-${String(item).padStart(2, "0")}T10:00:00Z`],
  );
  return rows[0]!.id;
}

async function group(name: string, members: string[]): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind) VALUES ($1, 'flight') RETURNING id", [name]);
  for (const id of members) await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [rows[0]!.id, id]);
  return rows[0]!.id;
}

const audience = (parts: Partial<Audience>): Audience => ({ ...EMPTY_AUDIENCE, ...parts });

let sara: string, dana: string, rachel: string, noa: string, uman: string, avi: string, nameless: string, danaLead: string;

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  item = 0;
  sara = await customer("שרה", "0501111111", "2026-01-01T10:00:00Z");
  dana = await customer("דנה", "0502222222", "2026-01-02T10:00:00Z");
  // A family: two cards share one number; the older card's name is used.
  rachel = await customer("רחל", "0503333333", "2026-01-03T10:00:00Z");
  noa = await customer("נועה", "972503333333", "2026-01-04T10:00:00Z");
  await customer("משה", null, "2026-01-05T10:00:00Z");
  await customer("יוסי", "03-5555555", "2026-01-06T10:00:00Z");
  await customer("אורי", "0504444444", "2026-01-07T10:00:00Z", true);
  uman = await group("טיסה לאומן", [dana]);
  avi = await lead("אבי לוי", "0505555555", "new");
  nameless = await lead("123 456", "0506666666", "new");
  danaLead = await lead("דנה כהן", "0502222222", "talking");
  await lead("ארכיון", "0507777777", "new", { archived: true });
  await lead("נמחק", "0508888888", "new", { removed: true });
});

describe("resolveAudience", () => {
  it("sends to all customers once per number, oldest card first, and counts who's left out", async () => {
    const { recipients, leftOut } = await resolveAudience(db, audience({ allCustomers: true }), { needsFirstName: false });
    expect(recipients).toEqual([
      { phone: "972501111111", firstName: "שרה", customerId: sara, leadId: null },
      { phone: "972502222222", firstName: "דנה", customerId: dana, leadId: null },
      { phone: "972503333333", firstName: "רחל", customerId: rachel, leadId: null },
    ]);
    // Noa shares Rachel's number; Moshe has no phone and Yossi a landline; Uri opted out.
    expect(leftOut).toEqual({ noPhone: 2, optedOut: 1, noFirstName: 0, duplicates: 1 });
  });

  it("sends to a trip's members", async () => {
    const { recipients } = await resolveAudience(db, audience({ groupIds: [uman] }), { needsFirstName: true });
    expect(recipients.map((r) => r.customerId)).toEqual([dana]);
  });

  it("sends to leads by status, never archived or removed ones, and leaves out leads without a first name when the text needs one", async () => {
    const withName = await resolveAudience(db, audience({ leadStatuses: ["new"] }), { needsFirstName: true });
    expect(withName.recipients).toEqual([{ phone: "972505555555", firstName: "אבי", customerId: null, leadId: avi }]);
    expect(withName.leftOut.noFirstName).toBe(1);
    const anyName = await resolveAudience(db, audience({ leadStatuses: ["new"] }), { needsFirstName: false });
    expect(anyName.recipients.map((r) => r.leadId)).toEqual([avi, nameless]);
  });

  it("sends once to a lead who is also a customer, by the customer's name", async () => {
    const { recipients, leftOut } = await resolveAudience(db, audience({ groupIds: [uman], leadStatuses: ["talking"] }), { needsFirstName: true });
    expect(recipients).toEqual([{ phone: "972502222222", firstName: "דנה", customerId: dana, leadId: null }]);
    expect(leftOut.duplicates).toBe(1);
    const leadOnly = await resolveAudience(db, audience({ leadIds: [danaLead] }), { needsFirstName: true });
    expect(leadOnly.recipients).toEqual([{ phone: "972502222222", firstName: "דנה", customerId: dana, leadId: danaLead }]);
  });

  it("names a family's number by its oldest card, even when a newer card is picked", async () => {
    const { recipients } = await resolveAudience(db, audience({ customerIds: [noa] }), { needsFirstName: true });
    expect(recipients).toEqual([{ phone: "972503333333", firstName: "רחל", customerId: rachel, leadId: null }]);
  });

  it("leaves out numbers on the opt-out list, leads' too", async () => {
    await optOut(db, "0505555555", "replied-stop", null, NOW);
    const { recipients, leftOut } = await resolveAudience(db, audience({ leadIds: [avi], customerIds: [sara] }), { needsFirstName: false });
    expect(recipients.map((r) => r.phone)).toEqual(["972501111111"]);
    expect(leftOut.optedOut).toBe(1);
  });
});

describe("audience helpers", () => {
  it("knows an empty audience and one made of a single group", () => {
    expect(isEmptyAudience(EMPTY_AUDIENCE)).toBe(true);
    expect(isEmptyAudience(audience({ leadStatuses: ["new"] }))).toBe(false);
    expect(singleGroupId(audience({ groupIds: ["g1"] }))).toBe("g1");
    expect(singleGroupId(audience({ groupIds: ["g1"], leadIds: ["l1"] }))).toBeNull();
    expect(singleGroupId(audience({ groupIds: ["g1", "g2"] }))).toBeNull();
  });

  it("takes a lead's first word that has a letter in it", () => {
    expect(firstWordName("  אבי לוי ")).toBe("אבי");
    expect(firstWordName("123 Dana")).toBe("Dana");
    expect(firstWordName("123 456")).toBeNull();
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/audience.test.ts`
Expected: FAIL. `./audience.js` doesn't exist.

- [ ] **Step 3: Write the code**

Create `Server/src/domains/greetings/audience.ts`:

```ts
import type { Queryable } from "../../config/pg.js";
import { isMessageable, numberOf } from "./numbers.js";
import { optedOutNumbers } from "./opt-outs.js";

/**
 * Who a custom message goes to: any mix of all customers, trips and groups, leads by status, and
 * people picked by hand, turned into one recipient per number. The editor's live count and the
 * queue both use it. Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

/** The board's columns. Archived and removed leads never get a message. */
export const LEAD_STATUSES = ["new", "no-answer", "talking", "details-sent", "registered", "not-relevant"] as const;
export type AudienceLeadStatus = (typeof LEAD_STATUSES)[number];

export interface Audience {
  allCustomers: boolean;
  groupIds: string[];
  leadStatuses: AudienceLeadStatus[];
  customerIds: string[];
  leadIds: string[];
}

export const EMPTY_AUDIENCE: Audience = { allCustomers: false, groupIds: [], leadStatuses: [], customerIds: [], leadIds: [] };

export function isEmptyAudience(audience: Audience): boolean {
  return (
    !audience.allCustomers &&
    audience.groupIds.length === 0 &&
    audience.leadStatuses.length === 0 &&
    audience.customerIds.length === 0 &&
    audience.leadIds.length === 0
  );
}

/** The group when the audience is one trip or group and nothing else: only then can {שם הקבוצה} be filled. */
export function singleGroupId(audience: Audience): string | null {
  const onlyGroups = !audience.allCustomers && audience.leadStatuses.length === 0 && audience.customerIds.length === 0 && audience.leadIds.length === 0;
  return onlyGroups && audience.groupIds.length === 1 ? audience.groupIds[0]! : null;
}

export interface Recipient {
  /** Digits with the country code. */
  phone: string;
  firstName: string | null;
  /** The customer card the number belongs to (a family's oldest card), or null for a lead only. */
  customerId: string | null;
  /** The lead it came from, when it came from one. */
  leadId: string | null;
}

export interface LeftOut {
  /** No phone, or a number a message can't go to. */
  noPhone: number;
  optedOut: number;
  /** The text uses {שם פרטי} and there's no first name. */
  noFirstName: number;
  /** Already on the list: a lead who is also a customer, a customer in two groups, someone picked twice. */
  duplicates: number;
}

export interface ResolvedAudience {
  recipients: Recipient[];
  leftOut: LeftOut;
}

/** The first word of a lead's name that has a letter in it. */
export function firstWordName(name: string): string | null {
  return name.trim().split(/\s+/).find((word) => /\p{L}/u.test(word)) ?? null;
}

interface Candidate {
  phone: string | null;
  firstName: string | null;
  leadId: string | null;
}

/** Customers first (oldest card first), then leads (oldest first): one recipient per number. */
export async function resolveAudience(db: Queryable, audience: Audience, options: { needsFirstName: boolean }): Promise<ResolvedAudience> {
  // Every number's owner: the oldest customer card with it, whoever the audience picked.
  const { rows: cards } = await db.query<{ id: string; first_name: string; phone: string }>(
    "SELECT id, first_name, phone FROM customers WHERE phone IS NOT NULL ORDER BY created_at, id",
  );
  const owners = new Map<string, { id: string; firstName: string | null }>();
  for (const card of cards) {
    const number = numberOf(card.phone);
    if (number && !owners.has(number)) owners.set(number, { id: card.id, firstName: card.first_name.trim() || null });
  }

  const { rows: customers } = await db.query<{ id: string; first_name: string; phone: string | null }>(
    `SELECT c.id, c.first_name, c.phone FROM customers c
     WHERE $1::boolean
        OR c.id = ANY($3::uuid[])
        OR EXISTS (SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id
                   WHERE gm.customer_id = c.id AND g.removed_at IS NULL AND gm.group_id = ANY($2::uuid[]))
     ORDER BY c.created_at, c.id`,
    [audience.allCustomers, audience.groupIds, audience.customerIds],
  );
  const { rows: leads } = await db.query<{ id: string; name: string; phone: string }>(
    `SELECT l.id, l.name, l.phone FROM leads l
     WHERE NOT l.archived AND l.removed_at IS NULL AND (l.status = ANY($1::text[]) OR l.id = ANY($2::uuid[]))
     ORDER BY l.created_at, l.id`,
    [audience.leadStatuses, audience.leadIds],
  );

  const candidates: Candidate[] = [
    ...customers.map((row) => ({ phone: row.phone, firstName: row.first_name.trim() || null, leadId: null })),
    ...leads.map((row) => ({ phone: row.phone, firstName: firstWordName(row.name), leadId: row.id })),
  ];
  const optedOut = await optedOutNumbers(db);
  const seen = new Set<string>();
  const recipients: Recipient[] = [];
  const leftOut: LeftOut = { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 };
  for (const candidate of candidates) {
    const number = numberOf(candidate.phone);
    if (!number || !isMessageable(number)) {
      leftOut.noPhone += 1;
      continue;
    }
    if (seen.has(number)) {
      leftOut.duplicates += 1;
      continue;
    }
    seen.add(number);
    if (optedOut.has(number)) {
      leftOut.optedOut += 1;
      continue;
    }
    const owner = owners.get(number);
    const firstName = owner ? owner.firstName : candidate.firstName;
    if (options.needsFirstName && !firstName) {
      leftOut.noFirstName += 1;
      continue;
    }
    recipients.push({ phone: number, firstName, customerId: owner?.id ?? null, leadId: candidate.leadId });
  }
  return { recipients, leftOut };
}
```

- [ ] **Step 4: Run the test and see it pass**

Run: `npx vitest run src/domains/greetings/audience.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add Server/src/domains/greetings/audience.ts Server/src/domains/greetings/audience.test.ts
git commit -m "feat(messages): turn a message's audience into one recipient per number

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Settings and message files

**Files:**
- Modify: `Server/src/config/env.ts` (after `GREETINGS_PACING_MS`)
- Modify: `Server/.env.example` (the greetings block)
- Create: `Server/src/domains/greetings/message-media.ts`
- Modify: `Server/src/routes/index.ts`
- Modify: `Server/src/app.ts` (the `/api` limiter's `skip`)
- Test: `Server/src/domains/greetings/message-media.test.ts`

**Interfaces:**
- Produces:
  - env settings: `GREETINGS_DAILY_LIMIT: number`, `MESSAGE_MEDIA_DIR: string`, `MEDIA_PUBLIC_URL: string | undefined`, `MESSAGES_SENDER_NAME: string`.
  - Types: `type MediaKind = "image" | "video" | "document"`, `type MediaType = "image/jpeg" | "image/png" | "video/mp4" | "application/pdf"`.
  - `MEDIA_TYPES: Record<MediaType, { kind: MediaKind; maxBytes: number }>`, `MEDIA_MAX_BYTES`, `isMediaType`.
  - `type FileProblem = "unsupported-type" | "empty" | "too-large" | "not-what-it-says"`, `fileProblem(bytes, type): FileProblem | null`, `class MediaError { problem: FileProblem }`.
  - `safeFileName(name, type): string`, `newMediaToken(): string`.
  - `interface MediaRow { id; token; kind; mime_type; file_name; size_bytes }` and `MEDIA_COLUMNS`.
  - `storeMedia(db, dir, { bytes, type, fileName, createdBy, now }): Promise<MediaRow>`.
  - `removeMediaIfUnused(db, dir, mediaId): Promise<boolean>`.
  - `mediaLink(baseUrl, token): string | null`.
  - `sendMediaFile(res, dir, media, cacheControl): void`.
  - `createMediaRouter(deps?, requestsPerMinute?)`, mounted at `/api/media`.

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/message-media.test.ts`:

```ts
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { createMediaRouter, fileProblem, mediaLink, newMediaToken, removeMediaIfUnused, safeFileName, storeMedia } from "./message-media.js";

const NOW = new Date("2026-12-08T10:00:00Z");
const MB = 1024 * 1024;

/** The first bytes of each type, then padding to `size`. */
const jpeg = (size = 100) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4)]);
const png = (size = 100) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(size - 8)]);
const mp4 = (size = 100) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42", "latin1"), Buffer.alloc(size - 12)]);
const pdf = (size = 100) => Buffer.concat([Buffer.from("%PDF-1.7\n", "latin1"), Buffer.alloc(size - 9)]);

let db: TestDb;
let dir: string;

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  dir = await mkdtemp(path.join(os.tmpdir(), "message-media-"));
  return () => rm(dir, { recursive: true, force: true });
});

const server = () => {
  const app = express();
  app.use("/api/media", createMediaRouter({ db: async () => db, dir: () => dir }));
  return app;
};

describe("fileProblem", () => {
  it("takes pictures, videos and PDFs by their first bytes", () => {
    expect(fileProblem(jpeg(), "image/jpeg")).toBeNull();
    expect(fileProblem(png(), "image/png")).toBeNull();
    expect(fileProblem(mp4(), "video/mp4")).toBeNull();
    expect(fileProblem(pdf(), "application/pdf")).toBeNull();
  });

  it("refuses other types, empty files and files that aren't what they say", () => {
    expect(fileProblem(jpeg(), "image/gif")).toBe("unsupported-type");
    expect(fileProblem(Buffer.alloc(0), "image/jpeg")).toBe("empty");
    expect(fileProblem(png(), "image/jpeg")).toBe("not-what-it-says");
    expect(fileProblem(pdf(), "video/mp4")).toBe("not-what-it-says");
  });

  it("keeps pictures to 5 MB, and videos and PDFs to 16 MB", () => {
    expect(fileProblem(jpeg(5 * MB), "image/jpeg")).toBeNull();
    expect(fileProblem(jpeg(5 * MB + 1), "image/jpeg")).toBe("too-large");
    expect(fileProblem(mp4(16 * MB), "video/mp4")).toBeNull();
    expect(fileProblem(mp4(16 * MB + 1), "video/mp4")).toBe("too-large");
  });
});

describe("names and tokens", () => {
  it("keeps a file's own name, without folders, and gives one when there's none", () => {
    expect(safeFileName("../../etc/passwd", "application/pdf")).toBe("passwd");
    expect(safeFileName("C:\\טיולים\\תוכנית.pdf", "application/pdf")).toBe("תוכנית.pdf");
    expect(safeFileName(undefined, "application/pdf")).toBe("file.pdf");
    expect(safeFileName("א".repeat(200), "video/mp4")).toHaveLength(120);
  });

  it("makes tokens of 43 URL-safe characters that never repeat", () => {
    const a = newMediaToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newMediaToken()).not.toBe(a);
  });

  it("builds the public link only when the server has one", () => {
    expect(mediaLink("https://example.com/api/media/", "abc")).toBe("https://example.com/api/media/abc");
    expect(mediaLink(undefined, "abc")).toBeNull();
  });
});

describe("stored files", () => {
  it("serves a file to anyone with its link, with its type, length and a day's caching", async () => {
    const bytes = png(2048);
    const media = await storeMedia(db, dir, { bytes, type: "image/png", fileName: "flyer.png", createdBy: null, now: NOW });
    expect(media).toMatchObject({ kind: "image", mime_type: "image/png", file_name: "flyer.png", size_bytes: 2048 });

    const res = await request(server()).get(`/api/media/${media.token}`).buffer(true).expect(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["content-length"]).toBe("2048");
    expect(res.headers["cache-control"]).toBe("public, max-age=86400");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.compare(res.body as Buffer, bytes)).toBe(0);
  });

  it("names a PDF, and answers nothing for unknown or malformed links", async () => {
    const media = await storeMedia(db, dir, { bytes: pdf(), type: "application/pdf", fileName: "תוכנית אומן.pdf", createdBy: null, now: NOW });
    const res = await request(server()).get(`/api/media/${media.token}`).expect(200);
    expect(res.headers["content-disposition"]).toBe("inline; filename*=UTF-8''%D7%AA%D7%95%D7%9B%D7%A0%D7%99%D7%AA%20%D7%90%D7%95%D7%9E%D7%9F.pdf");
    await request(server()).get(`/api/media/${newMediaToken()}`).expect(404);
    await request(server()).get("/api/media/..%2F..%2Fetc%2Fpasswd").expect(404);
  });

  it("refuses a file that isn't what it says, and stores nothing", async () => {
    await expect(storeMedia(db, dir, { bytes: png(), type: "image/jpeg", createdBy: null, now: NOW })).rejects.toMatchObject({ problem: "not-what-it-says" });
    expect(await readdir(dir)).toEqual([]);
  });

  it("removes a file nothing uses, and keeps one a message holds", async () => {
    const unused = await storeMedia(db, dir, { bytes: jpeg(), type: "image/jpeg", createdBy: null, now: NOW });
    const held = await storeMedia(db, dir, { bytes: jpeg(), type: "image/jpeg", createdBy: null, now: NOW });
    await db.query("INSERT INTO campaigns (kind, title, message, audience_kind, media_id) VALUES ('custom', 'x', '', 'mixed', $1)", [held.id]);

    expect(await removeMediaIfUnused(db, dir, unused.id)).toBe(true);
    expect(await removeMediaIfUnused(db, dir, held.id)).toBe(false);
    expect(await readdir(dir)).toEqual([held.id]);
    await request(server()).get(`/api/media/${unused.token}`).expect(404);
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/message-media.test.ts`
Expected: FAIL. `./message-media.js` doesn't exist.

- [ ] **Step 3: Add the settings**

In `Server/src/config/env.ts`, after the `GREETINGS_PACING_MS` line, add:

```ts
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
```

In `Server/.env.example`, replace the line `# events whatsapp.template.status_updated, message.delivered, message.read, message.failed, and this secret.` with:

```
# events whatsapp.template.status_updated, message.delivered, message.read, message.failed, message.received
# (replies such as "הסר" take a number off), and this secret.
```

and add after `GREETINGS_CHANNEL=dry-run`:

```
# Different numbers messaged in any 24 hours, across holidays, birthdays and custom messages (Meta's limit).
GREETINGS_DAILY_LIMIT=250
# Custom messages' pictures, videos and PDFs, and the public address WhatsApp fetches them from.
MESSAGE_MEDIA_DIR=/data/message-media
MEDIA_PUBLIC_URL=
# An advertisement's footer: "<name>. להסרה השיבו הסר".
MESSAGES_SENDER_NAME=רונית ברש
```

- [ ] **Step 4: Write the files module**

Create `Server/src/domains/greetings/message-media.ts`:

```ts
import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import express, { type Request, type Response, type Router } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../../config/env.js";
import type { Db, Queryable } from "../../config/pg.js";
import { crmDatabase } from "../../db/startup.js";

/**
 * A custom message's one file: a picture, a video or a PDF. Stored on the server's disk under its
 * id, and served to anyone with its link, which WhatsApp fetches for the review and for each send.
 * These are files made to be sent to hundreds of people, so an unguessable link is enough.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 3.
 */

export type MediaKind = "image" | "video" | "document";
export type MediaType = "image/jpeg" | "image/png" | "video/mp4" | "application/pdf";

const MB = 1024 * 1024;

export const MEDIA_TYPES: Record<MediaType, { kind: MediaKind; maxBytes: number }> = {
  "image/jpeg": { kind: "image", maxBytes: 5 * MB },
  "image/png": { kind: "image", maxBytes: 5 * MB },
  "video/mp4": { kind: "video", maxBytes: 16 * MB },
  "application/pdf": { kind: "document", maxBytes: 16 * MB },
};

/** The largest file of any type: the upload's body limit. */
export const MEDIA_MAX_BYTES = 16 * MB;

export function isMediaType(value: unknown): value is MediaType {
  return typeof value === "string" && Object.hasOwn(MEDIA_TYPES, value);
}

export type FileProblem = "unsupported-type" | "empty" | "too-large" | "not-what-it-says";

export class MediaError extends Error {
  constructor(readonly problem: FileProblem) {
    super(problem);
    this.name = "MediaError";
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Whether the first bytes are the type's own: a file's name or stated type proves nothing. */
function looksLike(bytes: Buffer, type: MediaType): boolean {
  switch (type) {
    case "image/jpeg":
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/png":
      return bytes.subarray(0, 8).equals(PNG_SIGNATURE);
    case "video/mp4":
      return bytes.subarray(4, 8).toString("latin1") === "ftyp";
    case "application/pdf":
      return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  }
}

export function fileProblem(bytes: Buffer, type: string): FileProblem | null {
  if (!isMediaType(type)) return "unsupported-type";
  if (bytes.length === 0) return "empty";
  if (bytes.length > MEDIA_TYPES[type].maxBytes) return "too-large";
  return looksLike(bytes, type) ? null : "not-what-it-says";
}

const DEFAULT_NAMES: Record<MediaType, string> = {
  "image/jpeg": "picture.jpg",
  "image/png": "picture.png",
  "video/mp4": "video.mp4",
  "application/pdf": "file.pdf",
};

/** The name a PDF shows: no folders or control characters, at most 120 characters. */
export function safeFileName(name: string | undefined, type: MediaType): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);
  return clean || DEFAULT_NAMES[type];
}

/** 32 random bytes as base64url: a link nobody can guess. */
export function newMediaToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface MediaRow {
  id: string;
  token: string;
  kind: MediaKind;
  mime_type: MediaType;
  file_name: string;
  size_bytes: number;
}

export const MEDIA_COLUMNS = "id, token, kind, mime_type, file_name, size_bytes";

/** Checks a file and stores it. A file that fails a check throws a MediaError, and nothing is stored. */
export async function storeMedia(
  db: Queryable,
  dir: string,
  input: { bytes: Buffer; type: string; fileName?: string; createdBy: string | null; now: Date },
): Promise<MediaRow> {
  if (!isMediaType(input.type)) throw new MediaError("unsupported-type");
  const problem = fileProblem(input.bytes, input.type);
  if (problem) throw new MediaError(problem);
  const { rows } = await db.query<MediaRow>(
    `INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${MEDIA_COLUMNS}`,
    [newMediaToken(), MEDIA_TYPES[input.type].kind, input.type, safeFileName(input.fileName, input.type), input.bytes.length, input.createdBy, input.now],
  );
  const media = rows[0]!;
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, media.id), input.bytes, { flag: "wx" });
  } catch (err) {
    await db.query("DELETE FROM message_media WHERE id = $1", [media.id]);
    throw err;
  }
  return media;
}

/**
 * Deletes a file nothing uses: no message went out with it, and no campaign or template holds it.
 * A sent message keeps its file, so its page can still show it.
 */
export async function removeMediaIfUnused(db: Queryable, dir: string, mediaId: string | null): Promise<boolean> {
  if (!mediaId) return false;
  const { rows } = await db.query<{ id: string }>(
    `DELETE FROM message_media m WHERE m.id = $1
       AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.media_id = m.id)
       AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.media_id = m.id)
       AND NOT EXISTS (SELECT 1 FROM whatsapp_templates t WHERE t.header_media_id = m.id)
     RETURNING m.id`,
    [mediaId],
  );
  if (rows.length === 0) return false;
  await rm(path.join(dir, mediaId), { force: true });
  return true;
}

/** The public link WhatsApp fetches a file from; null without MEDIA_PUBLIC_URL. */
export function mediaLink(baseUrl: string | undefined, token: string): string | null {
  return baseUrl ? `${baseUrl.replace(/\/+$/, "")}/${token}` : null;
}

/** RFC 5987, for a file name in Content-Disposition. */
function encodeFileName(name: string): string {
  return encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function notFound(res: Response): void {
  res.status(404).json({ status: "error", code: "NOT_FOUND", message: "Not found" });
}

/** Sends a stored file with its own type and length, and a PDF's name. Range requests work, for videos. */
export function sendMediaFile(res: Response, dir: string, media: MediaRow, cacheControl: string): void {
  res.type(media.mime_type);
  res.set("Cache-Control", cacheControl);
  res.set("X-Content-Type-Options", "nosniff");
  if (media.kind === "document") res.set("Content-Disposition", `inline; filename*=UTF-8''${encodeFileName(media.file_name)}`);
  res.sendFile(media.id, { root: dir, cacheControl: false }, (err) => {
    if (err && !res.headersSent) notFound(res);
  });
}

/** A token as made: 43 base64url characters. Anything else is never looked up. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface MediaRouteDeps {
  db: () => Promise<Db | null>;
  dir: () => string;
}

/** WhatsApp fetches a file about once per send; this is far above that. */
export const MEDIA_REQUESTS_PER_MINUTE = 600;

/** GET /api/media/:token: a custom message's file, for anyone with its link. There is no listing. */
export function createMediaRouter(
  deps: MediaRouteDeps = { db: crmDatabase, dir: () => env.MESSAGE_MEDIA_DIR },
  requestsPerMinute = MEDIA_REQUESTS_PER_MINUTE,
): Router {
  const router = express.Router();
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: requestsPerMinute,
      standardHeaders: true,
      legacyHeaders: false,
      message: { status: "error", code: "RATE_LIMITED", message: "Too many requests" },
    }),
  );
  router.get("/:token", async (req: Request, res: Response) => {
    const token = String(req.params.token);
    const db = TOKEN_PATTERN.test(token) ? await deps.db() : null;
    if (!db) return notFound(res);
    const { rows } = await db.query<MediaRow>(`SELECT ${MEDIA_COLUMNS} FROM message_media WHERE token = $1`, [token]);
    if (!rows[0]) return notFound(res);
    sendMediaFile(res, deps.dir(), rows[0], "public, max-age=86400");
  });
  return router;
}

export default createMediaRouter();
```

- [ ] **Step 5: Mount the public route**

In `Server/src/routes/index.ts`, add the import:

```ts
import mediaRoutes from "../domains/greetings/message-media.js";
```

and, after `router.use("/zernio", zernioRoutes);`:

```ts
router.use("/media", mediaRoutes);
```

In `Server/src/app.ts`, change the `/api` limiter's `skip` line and its comment to:

```ts
    // per signed-in session instead (domains/dashboard/dashboard.routes.ts). Zernio's webhook sends
    // a receipt per greeting, in bursts while a holiday greeting goes out, and WhatsApp fetches a
    // custom message's file for each send; both have their own, higher limits
    // (domains/greetings/zernio.webhook.ts, domains/greetings/message-media.ts).
    skip: (req) => req.path.startsWith("/dashboard/") || req.path === "/zernio/webhook" || req.path.startsWith("/media/"),
```

- [ ] **Step 6: Run the tests and see them pass**

Run: `npx vitest run src/domains/greetings/message-media.test.ts`
Expected: PASS.

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add Server/src/config/env.ts Server/.env.example Server/src/domains/greetings/message-media.ts Server/src/domains/greetings/message-media.test.ts Server/src/routes/index.ts Server/src/app.ts
git commit -m "feat(messages): store and serve a message's picture, video or PDF

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Zernio: a file above the text, a footer, and "busy"

**Files:**
- Modify: `Server/src/domains/greetings/zernio.client.ts`
- Modify: `Server/src/domains/greetings/greetings.channels.ts` (`zernioChannel`)
- Modify: `Server/src/domains/greetings/outbox.sender.ts` (the `SendResult` and `TemplateMessage` types only)
- Test: `Server/src/domains/greetings/zernio.client.test.ts` (new)

**Interfaces:**
- Consumes: `type MediaKind` (Task 5).
- Produces:
  - `TemplateDraft` gains `header?: { kind: MediaKind; sampleLink: string }` and `footer?: string`.
  - `TemplateSend` gains `headerLink?: string`.
  - `TemplateMessage` (outbox.sender.ts) gains `headerLink?: string`.
  - `SendResult`'s failure becomes `{ ok: false; error: string; retry?: boolean }`.
  - `zernioChannel` answers a Zernio 429 with `{ ok: false, error: "zernio:rate-limited", retry: true }`.

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/zernio.client.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { zernioChannel } from "./greetings.channels.js";
import { createZernioClient } from "./zernio.client.js";

interface Call {
  url: string;
  method: string;
  body: unknown;
}

/** Zernio, answering every call with `status` and `answer`, and keeping what was asked. */
function fakeFetch(status: number, answer: unknown) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(answer), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

const client = (fetch: typeof globalThis.fetch) => createZernioClient({ apiKey: "key", accountId: "acc-1", baseUrl: "https://zernio.test/api/v1", fetch });

describe("createTemplate", () => {
  it("sends a video above the text and a footer under it, the way Zernio takes them", async () => {
    const { calls, fetch } = fakeFetch(200, { template: { status: "PENDING" } });
    const answer = await client(fetch).createTemplate({
      name: "message_1a2b3c",
      language: "he",
      body: "פרסומת\nשלום {{1}}",
      examples: ["שרה"],
      header: { kind: "video", sampleLink: "https://srv.test/api/media/tok" },
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    expect(answer).toEqual({ status: "PENDING" });
    expect(calls).toEqual([
      {
        url: "https://zernio.test/api/v1/whatsapp/templates",
        method: "POST",
        body: {
          accountId: "acc-1",
          name: "message_1a2b3c",
          category: "MARKETING",
          language: "he",
          components: [
            { type: "header", format: "video", example: { header_handle: ["https://srv.test/api/media/tok"] } },
            { type: "body", text: "פרסומת\nשלום {{1}}", example: { body_text: [["שרה"]] } },
            { type: "footer", text: "רונית ברש. להסרה השיבו הסר" },
          ],
        },
      },
    ]);
  });

  it("keeps a greeting's template to its text alone", async () => {
    const { calls, fetch } = fakeFetch(200, { template: { status: "APPROVED" } });
    await client(fetch).createTemplate({ name: "hanukkah_5787_aaaaaa", language: "he", body: "חג שמח", examples: [] });
    expect((calls[0]!.body as { components: unknown[] }).components).toEqual([{ type: "body", text: "חג שמח" }]);
  });
});

describe("sendTemplate", () => {
  it("sends the file's link as this send's header, and nothing extra without one", async () => {
    const { calls, fetch } = fakeFetch(201, { data: { messageId: "wamid.1" } });
    const zernio = client(fetch);
    const sent = await zernio.sendTemplate({
      to: "972501112233",
      name: "message_1",
      language: "he",
      params: ["שרה"],
      headerLink: "https://srv.test/api/media/tok",
    });
    expect(sent).toEqual({ messageId: "wamid.1" });
    await zernio.sendTemplate({ to: "972501112233", name: "birthday_1", language: "he", params: [] });
    expect(calls.map((call) => call.body)).toEqual([
      {
        accountId: "acc-1",
        participantId: "972501112233",
        templateName: "message_1",
        templateLanguage: "he",
        templateParams: ["שרה"],
        headerMedia: { link: "https://srv.test/api/media/tok" },
      },
      { accountId: "acc-1", participantId: "972501112233", templateName: "birthday_1", templateLanguage: "he", templateParams: [] },
    ]);
  });

  it("keeps Zernio's status on its errors", async () => {
    const busy = client(fakeFetch(429, { error: "Rate limit exceeded. Please retry after 12 seconds." }).fetch);
    await expect(busy.sendTemplate({ to: "972501112233", name: "x", language: "he", params: [] })).rejects.toMatchObject({
      status: 429,
      code: "HTTP_429",
    });
  });
});

describe("zernioChannel", () => {
  it("asks for another try when Zernio is busy, and for no other failure", async () => {
    const busy = zernioChannel(client(fakeFetch(429, { error: "Rate limit exceeded." }).fetch));
    expect(await busy.sendTemplate!("972501112233", { name: "m", language: "he", params: [] })).toEqual({
      ok: false,
      error: "zernio:rate-limited",
      retry: true,
    });
    const refused = zernioChannel(client(fakeFetch(400, { error: "Too many messages sent to this recipient", code: "131056" }).fetch));
    expect(await refused.sendTemplate!("972501112233", { name: "m", language: "he", params: [] })).toEqual({ ok: false, error: "zernio:131056" });
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/zernio.client.test.ts`
Expected: FAIL. The template has no header or footer component, `headerMedia` is missing, and the 429 comes back as `zernio:HTTP_429` without `retry`.

- [ ] **Step 3: Write the code**

In `Server/src/domains/greetings/zernio.client.ts`:

1. Add after the `env` import:

```ts
import type { MediaKind } from "./message-media.js";
```

2. In `TemplateDraft`, after `examples`:

```ts
  /** A picture, video or PDF above the text: its kind, and a public link Zernio fetches it from for Meta's reviewers. */
  header?: { kind: MediaKind; sampleLink: string };
  /** A line under the text: an advertisement's sender and how to stop. WhatsApp allows 60 characters. */
  footer?: string;
```

3. In `TemplateSend`, after `params`:

```ts
  /** The public link of the template's file, for a template that has one. */
  headerLink?: string;
```

4. Replace `createTemplate` in the returned object with:

```ts
    async createTemplate({ name, language, body, examples, header, footer }) {
      const components: Array<Record<string, unknown>> = [];
      // Zernio downloads the sample from its link and uploads it to WhatsApp for the review.
      if (header) components.push({ type: "header", format: header.kind, example: { header_handle: [header.sampleLink] } });
      components.push({ type: "body", text: body, ...(examples.length > 0 ? { example: { body_text: [examples] } } : {}) });
      if (footer) components.push({ type: "footer", text: footer });
      const { template } = await call<{ template: { status: string } }>("POST", "/whatsapp/templates", {
        accountId: config.accountId,
        name,
        category: "MARKETING",
        language,
        components,
      });
      return { status: isTemplateStatus(template.status) ? template.status : "PENDING" };
    },
```

5. Replace `sendTemplate` in the returned object with:

```ts
    async sendTemplate({ to, name, language, params, headerLink }) {
      const { data } = await call<{ data: { messageId: string } }>("POST", "/inbox/conversations", {
        accountId: config.accountId,
        participantId: to,
        templateName: name,
        templateLanguage: language,
        templateParams: params,
        ...(headerLink ? { headerMedia: { link: headerLink } } : {}),
      });
      return { messageId: data.messageId };
    },
```

In `Server/src/domains/greetings/outbox.sender.ts`, replace the `SendResult` type and the `TemplateMessage` interface with:

```ts
/** `retry`: nothing went out (WhatsApp's API was busy), so the message can wait its turn again. */
export type SendResult = { ok: true; providerMessageId: string | null } | { ok: false; error: string; retry?: boolean };

/** A template Meta approved, with one value per {{n}}. */
export interface TemplateMessage {
  name: string;
  language: string;
  params: string[];
  /** The public link of the template's picture, video or PDF, for a template that has one. */
  headerLink?: string;
}
```

In `Server/src/domains/greetings/greetings.channels.ts`, replace the `catch` block in `zernioChannel`'s `sendTemplate` with:

```ts
      } catch (err) {
        // Too many requests: nothing went out, so it can go again later. Every other failure is final.
        if (err instanceof ZernioError && err.status === 429) return { ok: false, error: "zernio:rate-limited", retry: true };
        return { ok: false, error: err instanceof ZernioError ? `zernio:${err.code}` : err instanceof Error ? err.message : String(err) };
      }
```

`zernioChannel` already passes `{ to, ...template }` to the client, so a template's `headerLink` reaches `sendTemplate` as it is.

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/domains/greetings`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add Server/src/domains/greetings/zernio.client.ts Server/src/domains/greetings/zernio.client.test.ts Server/src/domains/greetings/greetings.channels.ts Server/src/domains/greetings/outbox.sender.ts
git commit -m "feat(messages): send a file and a footer with WhatsApp templates

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Custom messages' templates

**Files:**
- Create: `Server/src/domains/greetings/custom-text.ts`
- Modify: `Server/src/domains/greetings/whatsapp-templates.ts`
- Test: `Server/src/domains/greetings/custom-templates.test.ts` (new)

**Interfaces:**
- Consumes: `TemplateDraft.header` and `footer` (Task 6); `type MediaKind` (Task 5).
- Produces:
  - `AD_LINE = "פרסומת"`.
  - `customTemplateText(message: string, isAd: boolean): string`. This is the text WhatsApp reviews, the `source_text` stored, and what the queue and approval match.
  - `adFooter(senderName: string): string`.
  - `TemplatePurpose` gains `"custom"`.
  - `submitTemplate`'s input gains `header?: { kind: MediaKind; mediaId: string; sampleLink: string }` and `footer?: string`.
  - `TemplateRow` gains `header_kind`, `header_media_id` and `footer`.

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/custom-templates.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { AD_LINE, adFooter, customTemplateText } from "./custom-text.js";
import { submitTemplate, templateProblem } from "./whatsapp-templates.js";
import type { TemplateDraft, ZernioClient } from "./zernio.client.js";

const NOW = new Date("2026-12-08T10:00:00Z");

describe("the advertisement lines", () => {
  it("opens an advertisement with פרסומת, and leaves a plain update as written", () => {
    expect(AD_LINE).toBe("פרסומת");
    expect(customTemplateText("  שלום {שם פרטי}, יש מקומות!  ", true)).toBe("פרסומת\nשלום {שם פרטי}, יש מקומות!");
    expect(customTemplateText("הטיסה זזה ל-10:00", false)).toBe("הטיסה זזה ל-10:00");
  });

  it("names the sender and how to stop in the footer, within WhatsApp's 60 characters", () => {
    expect(adFooter("רונית ברש")).toBe("רונית ברש. להסרה השיבו הסר");
    expect(adFooter("א".repeat(40)).length).toBeLessThanOrEqual(60);
  });

  it("lets a text use the trip's name only when it goes to one trip", () => {
    const text = customTemplateText("שלום {שם פרטי}, נתראה ב{שם הקבוצה}!", true);
    expect(templateProblem(text, ["firstName"])).toBe("placeholder-not-allowed");
    expect(templateProblem(text, ["firstName", "groupName"])).toBeNull();
    // The advertisement's first line keeps a placeholder from opening the text.
    expect(templateProblem(customTemplateText("{שם פרטי}, שלום!", true), ["firstName"])).toBeNull();
    expect(templateProblem(customTemplateText("{שם פרטי}, שלום!", false), ["firstName"])).toBe("starts-with-placeholder");
  });
});

describe("submitTemplate for a custom message", () => {
  let db: TestDb;
  const drafts: TemplateDraft[] = [];
  const zernio: ZernioClient = {
    async createTemplate(draft) {
      drafts.push(draft);
      return { status: "PENDING" };
    },
    async templateStatus() {
      return null;
    },
    async deleteTemplate() {},
    async sendTemplate() {
      return { messageId: "wamid.x" };
    },
  };

  beforeAll(async () => {
    db = await createTestDb();
  }, TEST_DB_TIMEOUT_MS);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
    drafts.length = 0;
  });

  it("sends the file and the footer for review, and records them with the template", async () => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('tok', 'image', 'image/png', 'flyer.png', 10) RETURNING id",
    );
    const template = await submitTemplate(
      { db, zernio, language: "he", now: () => NOW },
      {
        purpose: "custom",
        sourceText: customTemplateText("שלום {שם פרטי}, יש מקומות!", true),
        nameBase: "message",
        createdBy: null,
        header: { kind: "image", mediaId: rows[0]!.id, sampleLink: "https://srv.test/api/media/tok" },
        footer: adFooter("רונית ברש"),
      },
    );
    expect(template).toMatchObject({
      purpose: "custom",
      body: "פרסומת\nשלום {{1}}, יש מקומות!",
      tokens: ["firstName"],
      status: "PENDING",
      header_kind: "image",
      header_media_id: rows[0]!.id,
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    expect(template.name).toMatch(/^message_[0-9a-f]{6}$/);
    expect(drafts).toEqual([
      {
        name: template.name,
        language: "he",
        body: "פרסומת\nשלום {{1}}, יש מקומות!",
        examples: ["שרה"],
        header: { kind: "image", sampleLink: "https://srv.test/api/media/tok" },
        footer: "רונית ברש. להסרה השיבו הסר",
      },
    ]);
  });

  it("sends a greeting's text alone, as before", async () => {
    const template = await submitTemplate(
      { db, zernio, language: "he", now: () => NOW },
      { purpose: "holiday", sourceText: "חג שמח {שם פרטי}!", nameBase: "hanukkah_5787", createdBy: null },
    );
    expect(template).toMatchObject({ header_kind: null, header_media_id: null, footer: null });
    expect(drafts[0]).toEqual({ name: template.name, language: "he", body: "חג שמח {{1}}!", examples: ["שרה"] });
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/custom-templates.test.ts`
Expected: FAIL. `./custom-text.js` doesn't exist.

- [ ] **Step 3: Write the code**

Create `Server/src/domains/greetings/custom-text.ts`:

```ts
/**
 * Israel's spam law (section 30A of the Communications Law): an advertisement opens with "פרסומת",
 * names its sender and says how to stop. A custom message's Advertisement switch adds both lines;
 * neither can be edited. Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

export const AD_LINE = "פרסומת";

/** The text WhatsApp reviews for a custom message: the advertisement's first line, then the office's text. */
export function customTemplateText(message: string, isAd: boolean): string {
  const text = message.trim();
  return isAd ? `${AD_LINE}\n${text}` : text;
}

/** An advertisement's footer: who sent it and how to stop. MESSAGES_SENDER_NAME is at most 40 characters, so it fits WhatsApp's 60. */
export function adFooter(senderName: string): string {
  return `${senderName.trim()}. להסרה השיבו הסר`;
}
```

In `Server/src/domains/greetings/whatsapp-templates.ts`:

1. Add after the `greetings.tokens.js` import:

```ts
import type { MediaKind } from "./message-media.js";
```

2. Replace `export type TemplatePurpose = "holiday" | "birthday";` with:

```ts
export type TemplatePurpose = "holiday" | "birthday" | "custom";
```

3. Replace the `TemplateRow` interface and `TEMPLATE_COLUMNS` with:

```ts
export interface TemplateRow {
  name: string;
  language: string;
  purpose: TemplatePurpose;
  source_text: string;
  body: string;
  tokens: MessageToken[];
  status: TemplateStatus;
  reason: string | null;
  /** A custom message's file above the text, and an advertisement's footer. */
  header_kind: MediaKind | null;
  header_media_id: string | null;
  footer: string | null;
}

export const TEMPLATE_COLUMNS = "name, language, purpose, source_text, body, tokens, status, reason, header_kind, header_media_id, footer";
```

4. Replace `submitTemplate` with:

```ts
/**
 * Sends a text to Meta for review and records it. `nameBase` starts the name ("hanukkah_5787");
 * a random ending keeps every version apart, since Meta never reuses a name. A custom message can
 * carry its file (`header`, with a public link for Meta's reviewers) and an advertisement's footer.
 */
export async function submitTemplate(
  deps: TemplateDeps,
  input: {
    purpose: TemplatePurpose;
    sourceText: string;
    nameBase: string;
    createdBy: string | null;
    header?: { kind: MediaKind; mediaId: string; sampleLink: string };
    footer?: string;
  },
): Promise<TemplateRow> {
  const { body, tokens } = toTemplate(input.sourceText);
  const name = `${input.nameBase.toLowerCase().replace(/[^a-z0-9_]/g, "_")}_${randomBytes(3).toString("hex")}`;
  const { status } = await deps.zernio.createTemplate({
    name,
    language: deps.language,
    body,
    examples: tokens.map((token) => TEMPLATE_EXAMPLES[token]),
    ...(input.header ? { header: { kind: input.header.kind, sampleLink: input.header.sampleLink } } : {}),
    ...(input.footer ? { footer: input.footer } : {}),
  });
  const now = deps.now();
  const { rows } = await deps.db.query<TemplateRow>(
    `INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, tokens, status, header_kind, header_media_id, footer, created_by, created_at, status_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)
     RETURNING ${TEMPLATE_COLUMNS}`,
    [
      name,
      deps.language,
      input.purpose,
      input.sourceText.trim(),
      body,
      tokens,
      status,
      input.header?.kind ?? null,
      input.header?.mediaId ?? null,
      input.footer ?? null,
      input.createdBy,
      now,
    ],
  );
  return rows[0];
}
```

The holiday and birthday callers in `Server/src/domains/dashboard/greetings.service.ts` don't change: they pass neither `header` nor `footer`.

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/domains/greetings src/domains/dashboard/dashboard.routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add Server/src/domains/greetings/custom-text.ts Server/src/domains/greetings/whatsapp-templates.ts Server/src/domains/greetings/custom-templates.test.ts
git commit -m "feat(messages): review custom texts with their file and advertisement lines

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Claiming within quiet times and the daily limit

**Files:**
- Create: `Server/src/domains/greetings/daily-limit.ts`
- Modify: `Server/src/domains/greetings/outbox.repository.ts`
- Test: `Server/src/domains/greetings/outbox.repository.test.ts` (new)

**Interfaces:**
- Consumes: `israelDay(at: Date): string` and `israelMoment(day: string, time: string): Date` from `Server/src/lib/israel-time.ts`.
- Produces:
  - `numbersInWindow(db: Queryable, now: Date): Promise<Set<string>>`.
  - `interface ClaimRules { quiet: (at: Date) => boolean; dailyLimit: number }`.
  - `claimDueMessages(db, now, limit, rules: ClaimRules): Promise<ClaimedMessage[]>`.
  - `ClaimedMessage` gains kind `"custom"` and `mediaToken: string | null`.
  - `requeue(db, id, sendAt, reason): Promise<void>`.
  - `dropLateHolidayGreetings(db, now): Promise<number>`.

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/outbox.repository.test.ts`:

```ts
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { claimDueMessages, dropLateHolidayGreetings, requeue } from "./outbox.repository.js";

// Tuesday 8 December 2026, 12:00 in Israel: not a quiet time.
const NOW = new Date("2026-12-08T10:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const open = { quiet: () => false, dailyLimit: 250 };

let db: TestDb;

async function addMessage(
  options: {
    kind?: "holiday" | "birthday" | "custom";
    to?: string;
    sendAt?: Date;
    template?: string;
    status?: string;
    sentAt?: Date;
    providerId?: string;
    mediaId?: string;
    campaignId?: string;
  } = {},
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, template_name, template_language, template_params, status, sent_at, provider_message_id, media_id, campaign_id)
     VALUES ($1, $2, $3, 'שלום', $4, $5, $6, $7::text::jsonb, $8, $9, $10, $11, $12) RETURNING id`,
    [
      options.kind ?? "custom",
      randomUUID(),
      options.to ?? "972501111111",
      options.sendAt ?? new Date(NOW.getTime() - MINUTE),
      options.template ?? null,
      options.template ? "he" : null,
      options.template ? '["שרה"]' : null,
      options.status ?? "queued",
      options.sentAt ?? null,
      options.providerId ?? null,
      options.mediaId ?? null,
      options.campaignId ?? null,
    ],
  );
  return rows[0]!.id;
}

async function addTemplate(name: string, status: string): Promise<void> {
  await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status) VALUES ($1, 'he', 'custom', 'x', 'x', $2)", [
    name,
    status,
  ]);
}

async function statusOf(id: string) {
  const { rows } = await db.query<{ status: string; failure: string | null; send_at: Date }>("SELECT status, failure, send_at FROM messages WHERE id = $1", [id]);
  return rows[0]!;
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
});

describe("claimDueMessages", () => {
  it("claims nothing in a quiet time", async () => {
    const id = await addMessage();
    expect(await claimDueMessages(db, NOW, 10, { quiet: () => true, dailyLimit: 250 })).toEqual([]);
    expect((await statusOf(id)).status).toBe("queued");
  });

  it("claims birthdays, then holiday greetings, then custom messages, each in the order they were due", async () => {
    const lateCustom = await addMessage({ kind: "custom", to: "972501111111", sendAt: new Date(NOW.getTime() - 3 * MINUTE) });
    const holiday = await addMessage({ kind: "holiday", to: "972502222222", sendAt: new Date(NOW.getTime() - MINUTE) });
    const birthday = await addMessage({ kind: "birthday", to: "972503333333", sendAt: new Date(NOW.getTime() - 2 * MINUTE) });
    const earlyCustom = await addMessage({ kind: "custom", to: "972504444444", sendAt: new Date(NOW.getTime() - 5 * MINUTE) });

    const claimed = await claimDueMessages(db, NOW, 10, open);
    expect(claimed.map((message) => message.id)).toEqual([birthday, holiday, earlyCustom, lateCustom]);
    expect((await statusOf(holiday)).status).toBe("sending");
  });

  it("holds messages whose template WhatsApp doesn't approve now", async () => {
    await addTemplate("message_ok", "APPROVED");
    await addTemplate("message_paused", "PAUSED");
    const ok = await addMessage({ template: "message_ok", to: "972501111111" });
    const paused = await addMessage({ template: "message_paused", to: "972502222222" });
    const gone = await addMessage({ template: "message_deleted", to: "972503333333" });

    expect(await claimDueMessages(db, NOW, 10, open)).toEqual([
      {
        id: ok,
        kind: "custom",
        to_phone: "972501111111",
        body: "שלום",
        template: { name: "message_ok", language: "he", params: ["שרה"] },
        mediaToken: null,
      },
    ]);
    expect((await statusOf(paused)).status).toBe("queued");
    expect((await statusOf(gone)).status).toBe("queued");
  });

  it("keeps to the daily limit, where a number already messaged in the last 24 hours takes no room", async () => {
    // A was messaged an hour ago; B more than a day ago.
    await addMessage({ to: "972501111111", status: "sent", sentAt: new Date(NOW.getTime() - HOUR), providerId: "wamid.a" });
    await addMessage({ to: "972502222222", status: "sent", sentAt: new Date(NOW.getTime() - 25 * HOUR), providerId: "wamid.b" });
    const toA = await addMessage({ to: "972501111111", sendAt: new Date(NOW.getTime() - 4 * MINUTE) });
    const toC = await addMessage({ to: "972503333333", sendAt: new Date(NOW.getTime() - 3 * MINUTE) });
    const toD = await addMessage({ to: "972504444444", sendAt: new Date(NOW.getTime() - 2 * MINUTE) });
    const toAagain = await addMessage({ to: "972501111111", sendAt: new Date(NOW.getTime() - MINUTE) });

    const claimed = await claimDueMessages(db, NOW, 10, { quiet: () => false, dailyLimit: 2 });
    expect(claimed.map((message) => message.id)).toEqual([toA, toC, toAagain]);
    expect((await statusOf(toD)).status).toBe("queued");
  });

  it("counts a message that failed after it went out, and not one refused before it went", async () => {
    await addMessage({ to: "972501111111", status: "failed", sentAt: new Date(NOW.getTime() - HOUR), providerId: "wamid.a" });
    await addMessage({ to: "972502222222", status: "failed" });
    const toB = await addMessage({ to: "972502222222", sendAt: new Date(NOW.getTime() - 2 * MINUTE) });
    const toC = await addMessage({ to: "972503333333", sendAt: new Date(NOW.getTime() - MINUTE) });

    const claimed = await claimDueMessages(db, NOW, 10, { quiet: () => false, dailyLimit: 2 });
    expect(claimed.map((message) => message.id)).toEqual([toB]);
    expect((await statusOf(toC)).status).toBe("queued");
  });

  it("gives the token of a custom message's file", async () => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('tok-1', 'video', 'video/mp4', 'trip.mp4', 10) RETURNING id",
    );
    await addMessage({ mediaId: rows[0]!.id });
    expect((await claimDueMessages(db, NOW, 10, open))[0]!.mediaToken).toBe("tok-1");
  });
});

describe("requeue", () => {
  it("puts a message back in the queue for later", async () => {
    const id = await addMessage();
    await claimDueMessages(db, NOW, 10, open);
    const later = new Date(NOW.getTime() + 10 * MINUTE);
    await requeue(db, id, later, "zernio:rate-limited");
    expect(await statusOf(id)).toEqual({ status: "queued", failure: "zernio:rate-limited", send_at: later });
    expect(await claimDueMessages(db, NOW, 10, open)).toEqual([]);
    expect(await claimDueMessages(db, later, 10, open)).toHaveLength(1);
  });
});

describe("dropLateHolidayGreetings", () => {
  it("drops holiday greetings still queued after their day, and nothing else", async () => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message, status) VALUES
         ('hanukkah', 5787, '2026-12-04', '2026-12-04T10:00:00Z', 'x', 'sending'),
         ('tuBishvat', 5787, '2026-12-08', '2026-12-08T10:00:00Z', 'x', 'sending')
       RETURNING id`,
    );
    const late = await addMessage({ kind: "holiday", campaignId: rows[0]!.id, to: "972501111111" });
    const today = await addMessage({ kind: "holiday", campaignId: rows[1]!.id, to: "972502222222" });
    const custom = await addMessage({ kind: "custom", to: "972503333333", sendAt: new Date("2026-12-04T10:00:00Z") });

    expect(await dropLateHolidayGreetings(db, NOW)).toBe(1);
    expect(await statusOf(late)).toMatchObject({ status: "skipped", failure: "too-late" });
    expect((await statusOf(today)).status).toBe("queued");
    expect((await statusOf(custom)).status).toBe("queued");
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/outbox.repository.test.ts`
Expected: FAIL. `requeue` and `dropLateHolidayGreetings` aren't exported, and the claim takes no rules.

- [ ] **Step 3: Write the code**

Create `Server/src/domains/greetings/daily-limit.ts`:

```ts
import type { Queryable } from "../../config/pg.js";

const DAY_MS = 86_400_000;

/**
 * The numbers messaged in the 24 hours before `now`, and those being sent right now. Meta counts
 * each number once in any 24 hours, whatever kind of message it got. A message that went out and
 * failed later counts too: Meta saw it. One refused before it went (no WhatsApp id) doesn't.
 */
export async function numbersInWindow(db: Queryable, now: Date): Promise<Set<string>> {
  const { rows } = await db.query<{ to_phone: string }>(
    `SELECT DISTINCT to_phone FROM messages
     WHERE status = 'sending'
        OR (sent_at > $1 AND (status IN ('sent', 'delivered', 'read') OR (status = 'failed' AND provider_message_id IS NOT NULL)))`,
    [new Date(now.getTime() - DAY_MS)],
  );
  return new Set(rows.map((row) => row.to_phone));
}
```

In `Server/src/domains/greetings/outbox.repository.ts`, replace everything from the first line through the end of `claimDueMessages` with:

```ts
import type { Queryable } from "../../config/pg.js";
import { israelDay, israelMoment } from "../../lib/israel-time.js";
import { numbersInWindow } from "./daily-limit.js";
import type { TemplateMessage } from "./outbox.sender.js";

/** A message the sender has claimed and must now send. */
export interface ClaimedMessage {
  id: string;
  kind: "holiday" | "birthday" | "custom";
  to_phone: string;
  /** The text as it reads, filled for this recipient. */
  body: string;
  /** The approved template it goes out as, on WhatsApp's own API. */
  template: TemplateMessage | null;
  /** The token of a custom message's file; the sender turns it into the public link. */
  mediaToken: string | null;
}

export interface ClaimRules {
  /** Nothing is claimed while it's quiet: night, Shabbat and holidays (isQuietTime). */
  quiet: (at: Date) => boolean;
  /** GREETINGS_DAILY_LIMIT: different numbers messaged in any 24 hours, across every kind. */
  dailyLimit: number;
}

/** Birthdays first, then holiday greetings, then custom messages; each in the order they were due. */
const CLAIM_ORDER = "CASE m.kind WHEN 'birthday' THEN 0 WHEN 'holiday' THEN 1 ELSE 2 END, m.send_at, m.id";

/**
 * Claims up to `limit` messages that are due, by marking them 'sending'. Only messages whose
 * template WhatsApp approves now are taken: a paused template holds its messages. The daily limit
 * holds new numbers once the window is full; a number already messaged takes no room. Nothing is
 * claimed in a quiet time. The claim re-checks 'queued' under the row lock, so two overlapping runs
 * never claim the same message.
 */
export async function claimDueMessages(db: Queryable, now: Date, limit: number, rules: ClaimRules): Promise<ClaimedMessage[]> {
  if (limit <= 0 || rules.quiet(now)) return [];
  const { rows: due } = await db.query<{ id: string; to_phone: string }>(
    `SELECT m.id, m.to_phone FROM messages m
     LEFT JOIN whatsapp_templates t ON t.name = m.template_name
     WHERE m.status = 'queued' AND m.send_at <= $1 AND (m.template_name IS NULL OR t.status = 'APPROVED')
     ORDER BY ${CLAIM_ORDER}`,
    [now],
  );
  if (due.length === 0) return [];

  const window = await numbersInWindow(db, now);
  const picked: string[] = [];
  for (const message of due) {
    if (picked.length === limit) break;
    if (!window.has(message.to_phone)) {
      if (window.size >= rules.dailyLimit) continue;
      window.add(message.to_phone);
    }
    picked.push(message.id);
  }
  if (picked.length === 0) return [];

  const { rows } = await db.query<{
    id: string;
    kind: ClaimedMessage["kind"];
    to_phone: string;
    body: string;
    template_name: string | null;
    template_language: string | null;
    template_params: string[] | null;
    media_token: string | null;
  }>(
    `UPDATE messages m SET status = 'sending', claimed_at = $1, attempts = attempts + 1, updated_at = now()
     WHERE m.id = ANY($2::uuid[]) AND m.status = 'queued'
     RETURNING m.id, m.kind, m.to_phone, m.body, m.template_name, m.template_language, m.template_params,
       (SELECT x.token FROM message_media x WHERE x.id = m.media_id) AS media_token`,
    [now, picked],
  );
  const position = new Map(picked.map((id, index) => [id, index]));
  return rows
    .sort((a, b) => position.get(a.id)! - position.get(b.id)!)
    .map(({ id, kind, to_phone, body, template_name, template_language, template_params, media_token }) => ({
      id,
      kind,
      to_phone,
      body,
      template: template_name && template_language ? { name: template_name, language: template_language, params: template_params ?? [] } : null,
      mediaToken: media_token,
    }));
}
```

Add at the end of the same file:

```ts
/** Puts a message back in the queue for later: nothing went out (WhatsApp's API was busy). */
export async function requeue(db: Queryable, id: string, sendAt: Date, reason: string): Promise<void> {
  await db.query("UPDATE messages SET status = 'queued', send_at = $2, claimed_at = NULL, failure = $3, updated_at = now() WHERE id = $1", [
    id,
    sendAt,
    reason,
  ]);
}

/**
 * Holiday greetings go out only on the day they're due: the eve, or the Friday before. Any still
 * queued once that day is over (a quiet time or the daily limit held them) are dropped as
 * 'too-late', never sent during or after the holiday.
 */
export async function dropLateHolidayGreetings(db: Queryable, now: Date): Promise<number> {
  const { rows } = await db.query(
    `UPDATE messages m SET status = 'skipped', failure = 'too-late', updated_at = now()
     FROM campaigns c
     WHERE c.id = m.campaign_id AND m.kind = 'holiday' AND m.status = 'queued' AND c.send_at < $1
     RETURNING m.id`,
    [israelMoment(israelDay(now), "00:00")],
  );
  return rows.length;
}
```

- [ ] **Step 4: Run the test and see it pass**

Run: `npx vitest run src/domains/greetings/outbox.repository.test.ts`
Expected: PASS. (`outbox.sender.ts` doesn't type-check until Task 9, because `claimDueMessages` now takes rules. vitest doesn't type-check, and Task 9 rewrites the sender and its test.)

- [ ] **Step 5: Commit**

```bash
git add Server/src/domains/greetings/daily-limit.ts Server/src/domains/greetings/outbox.repository.ts Server/src/domains/greetings/outbox.repository.test.ts
git commit -m "feat(messages): claim messages by kind, outside quiet times and within Meta's daily limit

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Sending a custom message

**Files:**
- Modify: `Server/src/domains/greetings/outbox.sender.ts`
- Modify: `Server/src/domains/greetings/greetings.cron.ts`
- Modify: `Server/src/domains/dashboard/dashboard.routes.test.ts` (the two `runGreetingsTick` calls)
- Test: `Server/src/domains/greetings/outbox.sender.test.ts` (rewritten in full)

**Interfaces:**
- Consumes: `claimDueMessages(…, rules)`, `requeue`, `dropLateHolidayGreetings` (Task 8); `isQuietTime` (Task 2); `mediaLink` (Task 5); `env.GREETINGS_DAILY_LIMIT`, `env.MEDIA_PUBLIC_URL` (Task 5).
- Produces:
  - `SenderDeps` gains `quiet: (at: Date) => boolean`, `dailyLimit: number` and `mediaLink: (token: string) => string | null`.
  - `SendRunResult` gains `retried: number`.
  - `RETRY_AFTER_MS = 600_000`.
  - Skip reason `needs-zernio`; failure `no-media-link`.

- [ ] **Step 1: Rewrite the sender's tests**

Replace `Server/src/domains/greetings/outbox.sender.test.ts` with:

```ts
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { failInterruptedSends } from "./outbox.repository.js";
import { RETRY_AFTER_MS, sendDueMessages, type SenderDeps, type WhatsAppChannel } from "./outbox.sender.js";

const NOW = new Date("2026-12-04T14:00:00Z");

let db: TestDb;
const sendText = vi.fn<NonNullable<WhatsAppChannel["sendText"]>>();
const sendTemplate = vi.fn<NonNullable<WhatsAppChannel["sendTemplate"]>>();
const sleep = vi.fn<SenderDeps["sleep"]>();

/** WhatsApp's own API: templates only. */
const zernioLike: WhatsAppChannel = { name: "zernio", dryRun: false, sendTemplate };

function deps(overrides: Partial<SenderDeps> = {}): SenderDeps {
  return {
    db,
    channel: { name: "test", dryRun: false, sendText },
    isAllowed: () => true,
    maxPerRun: 10,
    pacingMs: 3000,
    now: () => NOW,
    sleep,
    // NOW is a Friday afternoon, a quiet time. Quiet times and the daily limit have their own tests (outbox.repository.test.ts).
    quiet: () => false,
    dailyLimit: 250,
    mediaLink: (token) => `https://srv.test/api/media/${token}`,
    ...overrides,
  };
}

async function addMessage(
  options: { kind?: "holiday" | "birthday" | "custom"; sendAt?: Date; to?: string; status?: string; claimedAt?: Date; template?: string; mediaId?: string } = {},
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, status, claimed_at, template_name, template_language, template_params, media_id)
     VALUES ($1, $2, $3, 'חג שמח', $4, $5, $6, $7, $8, $9::text::jsonb, $10) RETURNING id`,
    [
      options.kind ?? "holiday",
      randomUUID(),
      options.to ?? "972501111111",
      options.sendAt ?? new Date(NOW.getTime() - 60_000),
      options.status ?? "queued",
      options.claimedAt ?? null,
      options.template ?? null,
      options.template ? "he" : null,
      options.template ? '["שרה"]' : null,
      options.mediaId ?? null,
    ],
  );
  return rows[0]!.id;
}

/** A custom message, as the queue writes it: its approved template, and its file when it has one. */
async function addCustomMessage(options: { media?: boolean } = {}): Promise<{ id: string; token: string | null }> {
  await db.query(
    "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status) VALUES ('message_1', 'he', 'custom', 'x', 'x', 'APPROVED') ON CONFLICT DO NOTHING",
  );
  let mediaId: string | undefined;
  let token: string | null = null;
  if (options.media) {
    token = randomUUID();
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ($1, 'image', 'image/png', 'x.png', 10) RETURNING id",
      [token],
    );
    mediaId = rows[0]!.id;
  }
  const id = await addMessage({ kind: "custom", template: "message_1", ...(mediaId ? { mediaId } : {}) });
  return { id, token };
}

async function statusOf(id: string) {
  const { rows } = await db.query<{ status: string; failure: string | null; provider_message_id: string | null; send_at: Date }>(
    "SELECT status, failure, provider_message_id, send_at FROM messages WHERE id = $1",
    [id],
  );
  return rows[0]!;
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  sendText.mockReset();
  sendText.mockResolvedValue({ ok: true, providerMessageId: null });
  sendTemplate.mockReset();
  sendTemplate.mockResolvedValue({ ok: true, providerMessageId: "wamid.t" });
  sleep.mockReset();
  sleep.mockResolvedValue(undefined);
});

describe("sendDueMessages", () => {
  it("sends what is due and records it", async () => {
    sendText.mockResolvedValue({ ok: true, providerMessageId: "wamid.1" });
    const id = await addMessage();

    expect(await sendDueMessages(deps())).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 0 });
    expect(sendText).toHaveBeenCalledWith("972501111111", "חג שמח");
    expect(await statusOf(id)).toMatchObject({ status: "sent", failure: null, provider_message_id: "wamid.1" });
  });

  it("leaves messages that aren't due yet, and sends nothing in a quiet time", async () => {
    await addMessage({ sendAt: new Date(NOW.getTime() + 60_000) });
    expect(await sendDueMessages(deps())).toEqual({ sent: 0, failed: 0, skipped: 0, retried: 0 });
    await addMessage();
    expect(await sendDueMessages(deps({ quiet: () => true }))).toEqual({ sent: 0, failed: 0, skipped: 0, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
  });

  it("marks a failed send failed and never sends it again", async () => {
    sendText.mockResolvedValue({ ok: false, error: "gateway-send-failed" });
    const id = await addMessage();

    expect(await sendDueMessages(deps())).toEqual({ sent: 0, failed: 1, skipped: 0, retried: 0 });
    expect(await statusOf(id)).toMatchObject({ status: "failed", failure: "gateway-send-failed" });
    await sendDueMessages(deps());
    expect(sendText).toHaveBeenCalledTimes(1);
  });

  it("treats a channel that throws as a failed send", async () => {
    sendText.mockRejectedValue(new Error("socket hang up"));
    const id = await addMessage();
    await sendDueMessages(deps());
    expect(await statusOf(id)).toMatchObject({ status: "failed", failure: "socket hang up" });
  });

  it("skips numbers the allowlist doesn't open", async () => {
    const id = await addMessage();
    expect(await sendDueMessages(deps({ isAllowed: () => false }))).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
    expect(await statusOf(id)).toMatchObject({ status: "skipped", failure: "not-allowed" });
  });

  it("sends nothing in a dry run, custom messages included, marking them skipped", async () => {
    const holiday = await addMessage();
    const { id: custom } = await addCustomMessage();
    const dryRun = { name: "dry-run", dryRun: true, sendText };
    expect(await sendDueMessages(deps({ channel: dryRun }))).toEqual({ sent: 0, failed: 0, skipped: 2, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
    expect(await statusOf(holiday)).toMatchObject({ status: "skipped", failure: "dry-run" });
    expect(await statusOf(custom)).toMatchObject({ status: "skipped", failure: "dry-run" });
  });

  it("skips birthday greetings once birthdays are switched off", async () => {
    const birthday = await addMessage({ kind: "birthday" });
    const holiday = await addMessage({ kind: "holiday" });
    await db.query("UPDATE birthday_settings SET enabled = false");

    expect(await sendDueMessages(deps())).toEqual({ sent: 1, failed: 0, skipped: 1, retried: 0 });
    expect(await statusOf(birthday)).toMatchObject({ status: "skipped", failure: "birthdays-off" });
    expect(await statusOf(holiday)).toMatchObject({ status: "sent" });
  });

  it("paces real sends and stops at maxPerRun", async () => {
    for (let i = 0; i < 4; i += 1) await addMessage({ to: `97250000000${i}` });

    expect(await sendDueMessages(deps({ maxPerRun: 3 }))).toEqual({ sent: 3, failed: 0, skipped: 0, retried: 0 });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);
  });
});

describe("sending custom messages", () => {
  it("never sends a custom message on a channel without templates, like the old gateway", async () => {
    const { id } = await addCustomMessage();
    expect(await sendDueMessages(deps())).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
    expect(await statusOf(id)).toMatchObject({ status: "skipped", failure: "needs-zernio" });
  });

  it("sends a custom message as its template, with its file's public link as the header", async () => {
    const { id, token } = await addCustomMessage({ media: true });
    expect(await sendDueMessages(deps({ channel: zernioLike }))).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 0 });
    expect(sendTemplate).toHaveBeenCalledWith("972501111111", {
      name: "message_1",
      language: "he",
      params: ["שרה"],
      headerLink: `https://srv.test/api/media/${token}`,
    });
    expect(await statusOf(id)).toMatchObject({ status: "sent", provider_message_id: "wamid.t" });
  });

  it("fails a message with a file when this server can't serve files", async () => {
    const { id } = await addCustomMessage({ media: true });
    expect(await sendDueMessages(deps({ channel: zernioLike, mediaLink: () => null }))).toEqual({ sent: 0, failed: 1, skipped: 0, retried: 0 });
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(await statusOf(id)).toMatchObject({ status: "failed", failure: "no-media-link" });
  });

  it("puts a message back for 10 minutes when Zernio is busy, and sends it then", async () => {
    const { id } = await addCustomMessage();
    sendTemplate.mockResolvedValueOnce({ ok: false, error: "zernio:rate-limited", retry: true });
    expect(await sendDueMessages(deps({ channel: zernioLike }))).toEqual({ sent: 0, failed: 0, skipped: 0, retried: 1 });
    expect(await statusOf(id)).toMatchObject({ status: "queued", failure: "zernio:rate-limited", send_at: new Date(NOW.getTime() + RETRY_AFTER_MS) });

    const later = new Date(NOW.getTime() + RETRY_AFTER_MS);
    expect(await sendDueMessages(deps({ channel: zernioLike, now: () => later }))).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 0 });
    expect(await statusOf(id)).toMatchObject({ status: "sent", failure: null });
  });
});

describe("failInterruptedSends", () => {
  it("fails a send a dead run left behind instead of sending it again", async () => {
    const stale = await addMessage({ status: "sending", claimedAt: new Date(NOW.getTime() - 20 * 60_000) });
    const recent = await addMessage({ status: "sending", claimedAt: new Date(NOW.getTime() - 60_000) });

    expect(await failInterruptedSends(db, NOW)).toBe(1);
    expect(await statusOf(stale)).toMatchObject({ status: "failed", failure: "interrupted" });
    expect(await statusOf(recent)).toMatchObject({ status: "sending" });
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/outbox.sender.test.ts`
Expected: FAIL. `RETRY_AFTER_MS` isn't exported, results have no `retried`, and custom messages go out on any channel.

- [ ] **Step 3: Write the sender**

In `Server/src/domains/greetings/outbox.sender.ts`:

1. Replace the `outbox.repository.js` import with:

```ts
import { claimDueMessages, markFailed, markSent, markSkipped, requeue } from "./outbox.repository.js";
```

2. Replace everything from `export interface SenderDeps` to the end of the file with:

```ts
export interface SenderDeps {
  db: Db;
  channel: WhatsAppChannel;
  /** RONIT_WA_ALLOWED_NUMBERS: the one switch for every real WhatsApp send. */
  isAllowed: (msisdn: string) => boolean;
  maxPerRun: number;
  pacingMs: number;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  /** Quiet times, when nothing goes out (isQuietTime). */
  quiet: (at: Date) => boolean;
  /** GREETINGS_DAILY_LIMIT: different numbers messaged in any 24 hours, across every kind. */
  dailyLimit: number;
  /** A file's public link from its token (MEDIA_PUBLIC_URL), or null when this server can't serve files. */
  mediaLink: (token: string) => string | null;
}

export interface SendRunResult {
  sent: number;
  failed: number;
  skipped: number;
  /** Put back in the queue: WhatsApp's API was busy and nothing went out. */
  retried: number;
}

/** How long a message waits when WhatsApp's API was busy. */
export const RETRY_AFTER_MS = 10 * 60_000;

async function birthdaysEnabled(db: Db): Promise<boolean> {
  const { rows } = await db.query<{ enabled: boolean }>("SELECT enabled FROM birthday_settings");
  return rows[0]?.enabled ?? false;
}

/** Sends the messages that are due, at most maxPerRun, pausing pacingMs between real sends. */
export async function sendDueMessages(deps: SenderDeps): Promise<SendRunResult> {
  const claimed = await claimDueMessages(deps.db, deps.now(), deps.maxPerRun, { quiet: deps.quiet, dailyLimit: deps.dailyLimit });
  const result: SendRunResult = { sent: 0, failed: 0, skipped: 0, retried: 0 };
  if (claimed.length === 0) return result;

  // Birthdays switched off after a greeting was queued: it doesn't go out.
  const birthdaysOn = claimed.some((message) => message.kind === "birthday") ? await birthdaysEnabled(deps.db) : true;

  let sentBefore = false;
  for (const message of claimed) {
    if (message.kind === "birthday" && !birthdaysOn) {
      await markSkipped(deps.db, message.id, "birthdays-off");
      result.skipped += 1;
      continue;
    }
    if (deps.channel.dryRun) {
      logger.info({ messageId: message.id, to: message.to_phone, textLen: message.body.length }, "Greeting dry run — not sent");
      await markSkipped(deps.db, message.id, "dry-run");
      result.skipped += 1;
      continue;
    }
    // Custom messages only ever go out as approved templates on WhatsApp's own API: never as plain text.
    if (message.kind === "custom" && !(message.template && deps.channel.sendTemplate)) {
      await markSkipped(deps.db, message.id, "needs-zernio");
      result.skipped += 1;
      continue;
    }
    if (!deps.isAllowed(message.to_phone)) {
      await markSkipped(deps.db, message.id, "not-allowed");
      result.skipped += 1;
      continue;
    }

    let template = message.template;
    if (template && message.mediaToken) {
      const link = deps.mediaLink(message.mediaToken);
      if (!link) {
        await markFailed(deps.db, message.id, "no-media-link");
        result.failed += 1;
        continue;
      }
      template = { ...template, headerLink: link };
    }

    if (sentBefore && deps.pacingMs > 0) await deps.sleep(deps.pacingMs);
    sentBefore = true;

    let outcome: SendResult;
    try {
      const { channel } = deps;
      outcome =
        template && channel.sendTemplate
          ? await channel.sendTemplate(message.to_phone, template)
          : channel.sendText
            ? await channel.sendText(message.to_phone, message.body)
            : { ok: false, error: "no-template" };
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (outcome.ok) {
      await markSent(deps.db, message.id, outcome.providerMessageId, deps.now());
      result.sent += 1;
    } else if (outcome.retry) {
      // Nothing went out: it waits its turn again, never twice in the same run.
      await requeue(deps.db, message.id, new Date(deps.now().getTime() + RETRY_AFTER_MS), outcome.error);
      result.retried += 1;
    } else {
      await markFailed(deps.db, message.id, outcome.error);
      result.failed += 1;
      logger.warn({ messageId: message.id, channel: deps.channel.name, error: outcome.error }, "Greeting send failed");
    }
  }
  return result;
}
```

- [ ] **Step 4: Wire the cron**

In `Server/src/domains/greetings/greetings.cron.ts`:

1. Replace the `outbox.repository.js` import with these three lines:

```ts
import { mediaLink } from "./message-media.js";
import { dropLateHolidayGreetings, failInterruptedSends } from "./outbox.repository.js";
import { isQuietTime } from "./quiet-times.js";
```

2. Replace `runGreetingsTick` with:

```ts
/**
 * One minute's work: queue campaigns whose time has come, fail sends a dead run left behind, drop
 * holiday greetings whose day is over, send what's due, and close campaigns with nothing left.
 */
export async function runGreetingsTick(deps: SenderDeps): Promise<void> {
  const queued = await queueDueCampaigns(deps.db, deps.now());
  const interrupted = await failInterruptedSends(deps.db, deps.now());
  const late = await dropLateHolidayGreetings(deps.db, deps.now());
  const sends = await sendDueMessages(deps);
  const completed = await completeFinishedCampaigns(deps.db, deps.now());
  if (queued || interrupted || late || sends.sent || sends.failed || sends.skipped || sends.retried || completed) {
    logger.info({ queued, interrupted, late, ...sends, completed, channel: deps.channel.name }, "Greetings tick");
  }
}
```

3. In `startGreetingsCrons`, add to the `deps` object after `sleep`:

```ts
    quiet: isQuietTime,
    dailyLimit: env.GREETINGS_DAILY_LIMIT,
    mediaLink: (token) => mediaLink(env.MEDIA_PUBLIC_URL, token),
```

In `Server/src/domains/dashboard/dashboard.routes.test.ts`, the test "writes the next holiday's greeting, has WhatsApp review it, tests it, and sends it on the eve" calls `runGreetingsTick({ … })` twice. Replace each of the two calls with:

```ts
    await runGreetingsTick({
      db,
      channel: zernioChannel(zernio),
      isAllowed: () => true,
      maxPerRun: 10,
      pacingMs: 0,
      now: () => clock,
      sleep: async () => {},
      quiet: () => false,
      dailyLimit: 250,
      mediaLink: () => null,
    });
```

- [ ] **Step 5: Run the tests and see them pass**

Run: `npx vitest run src/domains/greetings src/domains/dashboard/dashboard.routes.test.ts`
Expected: PASS.

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add Server/src/domains/greetings/outbox.sender.ts Server/src/domains/greetings/outbox.sender.test.ts Server/src/domains/greetings/greetings.cron.ts Server/src/domains/dashboard/dashboard.routes.test.ts
git commit -m "feat(messages): send custom messages only as templates, with their file, and retry when Zernio is busy

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Queueing custom messages; opt-outs in every greeting

**Files:**
- Modify: `Server/src/domains/greetings/holidays.service.ts` (rewritten in full)
- Modify: `Server/src/domains/greetings/birthdays.service.ts`
- Test: `Server/src/domains/greetings/holidays.service.test.ts` (add a helper and two `describe` blocks)
- Test: `Server/src/domains/greetings/birthdays.service.test.ts` (add one test)

**Interfaces:**
- Consumes: `resolveAudience`, `singleGroupId`, `EMPTY_AUDIENCE`, `type Audience`, `type AudienceLeadStatus` (Task 4); `customTemplateText` (Task 7); `numberOf`, `isMessageable`, `optedOutNumbers` (Task 3).
- Produces:
  - `queueDueCampaigns(db, now)` keeps its signature and now queues custom campaigns too: kind `'custom'`, dedup key `custom:<campaign id>:<number>`, with `lead_id` and `media_id`.
  - Every queued message's `to_phone` is digits with the country code (`numberOf`), for holiday and birthday greetings too, so the 24-hour count (Task 8) sees one number one way.
  - Holiday and birthday greetings skip opted-out numbers and numbers a message can't go to.
  - A scheduled campaign goes back to `'draft'` when its approved template doesn't match: the text (with the advertisement line for a custom message) and, for a custom message, the file.

- [ ] **Step 1: Write the failing tests**

In `Server/src/domains/greetings/holidays.service.test.ts`, add to the imports:

```ts
import { EMPTY_AUDIENCE, type Audience } from "./audience.js";
import { customTemplateText } from "./custom-text.js";
```

Add these helpers after `addCampaign`:

```ts
/** A scheduled custom message, its text approved on WhatsApp (with its file, unless told otherwise). */
async function addCustomMessage(
  options: { message?: string; isAd?: boolean; audience?: Partial<Audience>; mediaId?: string; templateMediaId?: string | null } = {},
): Promise<string> {
  const message = options.message ?? "שלום {שם פרטי}, נפתחה טיסה חדשה";
  const isAd = options.isAd ?? true;
  const audience: Audience = { ...EMPTY_AUDIENCE, allCustomers: true, ...options.audience };
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO campaigns (kind, title, message, is_ad, media_id, audience_kind, audience_all_customers, audience_group_ids,
       audience_lead_statuses, audience_customer_ids, audience_lead_ids, send_at, status)
     VALUES ('custom', 'טיסה חדשה', $1, $2, $3, 'mixed', $4, $5::uuid[], $6::text[], $7::uuid[], $8::uuid[], $9, 'scheduled') RETURNING id`,
    [
      message,
      isAd,
      options.mediaId ?? null,
      audience.allCustomers,
      audience.groupIds,
      audience.leadStatuses,
      audience.customerIds,
      audience.leadIds,
      new Date(NOW.getTime() - 60_000),
    ],
  );
  const id = rows[0]!.id;
  const source = customTemplateText(message, isAd);
  const { body, tokens } = toTemplate(source);
  const name = `m_${id.replace(/-/g, "")}`;
  await db.query(
    "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, tokens, status, header_media_id) VALUES ($1, 'he', 'custom', $2, $3, $4, 'APPROVED', $5)",
    [name, source, body, tokens, options.templateMediaId === undefined ? (options.mediaId ?? null) : options.templateMediaId],
  );
  await db.query("UPDATE campaigns SET template_name = $2 WHERE id = $1", [id, name]);
  return id;
}

let mediaCount = 0;
async function addMedia(): Promise<string> {
  mediaCount += 1;
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ($1, 'image', 'image/png', 'x.png', 10) RETURNING id",
    [`token-${mediaCount}`],
  );
  return rows[0]!.id;
}
```

Add these two blocks at the end of the file:

```ts
describe("queueing a custom message", () => {
  it("queues one message per number, as the approved template with its file", async () => {
    await addCustomer("אביגיל", "0501111111");
    // The same number written another way, on a newer card: one message, by the older card's name.
    const newer = await addCustomer("בתיה", "972501111111");
    await db.query("UPDATE customers SET created_at = created_at + interval '1 minute' WHERE id = $1", [newer]);
    await addCustomer("גילה", "972503333333");
    const mediaId = await addMedia();
    const id = await addCustomMessage({ mediaId });

    expect(await queueDueCampaigns(db, NOW)).toBe(2);
    const { rows } = await db.query(
      "SELECT kind, dedup_key, to_phone, body, template_params, media_id, status FROM messages ORDER BY send_at, to_phone",
    );
    expect(rows).toEqual([
      {
        kind: "custom",
        dedup_key: `custom:${id}:972501111111`,
        to_phone: "972501111111",
        body: "פרסומת\nשלום אביגיל, נפתחה טיסה חדשה",
        template_params: ["אביגיל"],
        media_id: mediaId,
        status: "queued",
      },
      {
        kind: "custom",
        dedup_key: `custom:${id}:972503333333`,
        to_phone: "972503333333",
        body: "פרסומת\nשלום גילה, נפתחה טיסה חדשה",
        template_params: ["גילה"],
        media_id: mediaId,
        status: "queued",
      },
    ]);
    expect(await queueDueCampaigns(db, new Date(NOW.getTime() + 60_000))).toBe(0);
  });

  it("fills the trip's name for a message to one trip", async () => {
    const member = await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind) VALUES ('אומן ראש השנה', 'flight') RETURNING id");
    await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [rows[0]!.id, member]);
    await addCustomMessage({ message: "שלום {שם פרטי}, מחכים לך ב{שם הקבוצה}!", isAd: false, audience: { allCustomers: false, groupIds: [rows[0]!.id] } });

    await queueDueCampaigns(db, NOW);
    expect((await messages()).map((message) => message.body)).toEqual(["שלום אביגיל, מחכים לך באומן ראש השנה!"]);
  });

  it("sends back to writing a message whose file or advertisement switch no longer matches the reviewed template", async () => {
    await addCustomer("אביגיל", "972501111111");
    const otherFile = await addCustomMessage({ mediaId: await addMedia(), templateMediaId: null });
    const adSwitched = await addCustomMessage({});
    await db.query("UPDATE campaigns SET is_ad = false WHERE id = $1", [adSwitched]);

    expect(await queueDueCampaigns(db, NOW)).toBe(0);
    const { rows } = await db.query<{ status: string }>("SELECT status FROM campaigns WHERE id = ANY($1::uuid[])", [[otherFile, adSwitched]]);
    expect(rows.map((row) => row.status)).toEqual(["draft", "draft"]);
  });
});

describe("opt-outs and numbers in holiday greetings", () => {
  it("skips numbers on the opt-out list, and writes every number as digits with the country code", async () => {
    await addCustomer("אביגיל", "050-111-1111");
    await addCustomer("בתיה", "972502222222");
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972502222222', 'replied-stop')");
    await addCampaign({});

    expect(await queueDueCampaigns(db, NOW)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });
});
```

In `Server/src/domains/greetings/birthdays.service.test.ts`, add inside `describe("queueBirthdayGreetings", …)`:

```ts
  it("skips numbers on the opt-out list, and writes the number as digits with the country code", async () => {
    await customerBornOn("1990-11-02", { phone: "050-111-1111" });
    await customerBornOn("1990-11-02", { phone: "972502222222" });
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972502222222', 'replied-stop')");

    expect(await queueBirthdayGreetings(db, MONDAY_8AM)).toBe(1);
    expect((await queuedMessages())[0]!.to_phone).toBe("972501111111");
  });
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domains/greetings/holidays.service.test.ts src/domains/greetings/birthdays.service.test.ts`
Expected: FAIL. Custom campaigns go back to writing (the old queue matches `t.source_text = c.message`, which lacks the advertisement line), opted-out numbers are queued, and numbers keep their dashes.

- [ ] **Step 3: Write the queue**

Replace `Server/src/domains/greetings/holidays.service.ts` with:

```ts
import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { resolveAudience, singleGroupId, type Audience, type AudienceLeadStatus } from "./audience.js";
import { customTemplateText } from "./custom-text.js";
import { fillMessage, type MessageToken } from "./greetings.tokens.js";
import { isMessageable, numberOf } from "./numbers.js";
import { optedOutNumbers } from "./opt-outs.js";
import { templateParams } from "./whatsapp-templates.js";

interface CampaignRow {
  id: string;
  kind: "holiday" | "custom";
  message: string;
  is_ad: boolean;
  media_id: string | null;
  audience_kind: "all" | "groups" | "mixed";
  audience_group_ids: string[];
  audience_all_customers: boolean;
  audience_lead_statuses: AudienceLeadStatus[];
  audience_customer_ids: string[];
  audience_lead_ids: string[];
  rate_messages: number;
  rate_every_minutes: number;
  /** The approved WhatsApp template of its text; null when there's none (the queue then puts it back to writing). */
  template_name: string | null;
  template_language: string | null;
  template_tokens: MessageToken[] | null;
  template_source: string | null;
  template_media_id: string | null;
}

/** One message to queue: its number, the values for its placeholders, and whose card it is. */
interface Outgoing {
  dedupKey: string;
  phone: string;
  values: { firstName: string; groupName: string };
  customerId: string | null;
  leadId: string | null;
}

/**
 * Queues every scheduled campaign whose send time has come, holiday greetings and custom messages
 * alike: one message per recipient, staggered at the campaign's rate (50 every 10 minutes by
 * default), then moves the campaign to 'sending'. Returns how many messages it queued.
 */
export async function queueDueCampaigns(db: Db, now: Date): Promise<number> {
  const { rows: due } = await db.query<{ id: string }>(
    "SELECT id FROM campaigns WHERE status = 'scheduled' AND send_at <= $1 ORDER BY send_at",
    [now],
  );
  let queued = 0;
  for (const { id } of due) queued += await db.transaction((tx) => queueCampaign(tx, id, now));
  return queued;
}

/** The text WhatsApp must have approved: a custom message's carries the advertisement's first line. */
function reviewedText(campaign: CampaignRow): string {
  return campaign.kind === "custom" ? customTemplateText(campaign.message, campaign.is_ad) : campaign.message;
}

async function queueCampaign(tx: Queryable, campaignId: string, now: Date): Promise<number> {
  // Re-read under a row lock: another run may have queued it in the meantime.
  const { rows: campaigns } = await tx.query<CampaignRow>(
    `SELECT c.id, c.kind, c.message, c.is_ad, c.media_id, c.audience_kind, c.audience_group_ids::text[] AS audience_group_ids,
       c.audience_all_customers, c.audience_lead_statuses, c.audience_customer_ids::text[] AS audience_customer_ids,
       c.audience_lead_ids::text[] AS audience_lead_ids, c.rate_messages, c.rate_every_minutes,
       t.name AS template_name, t.language AS template_language, t.tokens AS template_tokens,
       t.source_text AS template_source, t.header_media_id AS template_media_id
     FROM campaigns c
     LEFT JOIN whatsapp_templates t ON t.name = c.template_name AND t.status = 'APPROVED'
     WHERE c.id = $1 AND c.status = 'scheduled' FOR UPDATE OF c`,
    [campaignId],
  );
  const campaign = campaigns[0];
  if (!campaign) return 0;
  // Only the text (and file) WhatsApp approved goes out. A scheduled campaign without it (Meta paused
  // or disabled the template since, or it changed behind the screens' back) goes back to writing.
  const approved =
    campaign.template_name !== null &&
    campaign.template_source === reviewedText(campaign) &&
    (campaign.kind === "holiday" || campaign.template_media_id === campaign.media_id);
  if (!approved) {
    await tx.query("UPDATE campaigns SET status = 'draft', approved_at = NULL, approved_by = NULL, updated_at = now() WHERE id = $1", [campaign.id]);
    logger.warn({ campaignId: campaign.id, kind: campaign.kind }, "A scheduled campaign's text isn't approved on WhatsApp now: back to writing");
    return 0;
  }

  const outgoing = campaign.kind === "custom" ? await customRecipients(tx, campaign) : await holidayRecipients(tx, campaign);
  const text = reviewedText(campaign);
  let queued = 0;
  for (const [index, person] of outgoing.entries()) {
    const batch = Math.floor(index / campaign.rate_messages);
    const sendAt = new Date(now.getTime() + batch * campaign.rate_every_minutes * 60_000);
    const body = fillMessage(text, person.values);
    // A template needs every value: someone without one is skipped, not sent a gap.
    const params = templateParams(campaign.template_tokens ?? [], person.values);
    const missing = params === null;
    const { rows } = await tx.query(
      `INSERT INTO messages (kind, dedup_key, customer_id, lead_id, campaign_id, to_phone, body, send_at,
         template_name, template_language, template_params, media_id, status, failure)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text::jsonb, $12, $13, $14)
       ON CONFLICT (dedup_key) DO NOTHING
       RETURNING id`,
      [
        campaign.kind,
        person.dedupKey,
        person.customerId,
        person.leadId,
        campaign.id,
        person.phone,
        body,
        sendAt,
        campaign.template_name,
        campaign.template_language,
        params ? JSON.stringify(params) : null,
        campaign.kind === "custom" ? campaign.media_id : null,
        missing ? "skipped" : "queued",
        missing ? "missing-value" : null,
      ],
    );
    queued += rows.length;
  }

  await tx.query("UPDATE campaigns SET status = 'sending', queued_at = $2, updated_at = now() WHERE id = $1", [campaign.id, now]);
  return queued;
}

/**
 * A holiday greeting's customers: everyone with a phone ("all"), or those registered to the chosen
 * groups; never an opted-out number. {שם הקבוצה} is their latest trip among the audience's groups
 * (any trip for "all"). One greeting per customer card, as before.
 */
async function holidayRecipients(tx: Queryable, campaign: CampaignRow): Promise<Outgoing[]> {
  const { rows } = await tx.query<{ id: string; first_name: string; phone: string; group_name: string | null }>(
    `SELECT c.id, c.first_name, c.phone,
       (SELECT g.name FROM group_members gm JOIN groups g ON g.id = gm.group_id
        WHERE gm.customer_id = c.id AND g.removed_at IS NULL AND ($1 = 'all' OR gm.group_id = ANY($2::uuid[]))
        ORDER BY g.starts_on DESC NULLS LAST LIMIT 1) AS group_name
     FROM customers c
     WHERE c.phone IS NOT NULL AND NOT c.greetings_opt_out
       AND ($1 = 'all' OR EXISTS (
         SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.customer_id = c.id AND g.removed_at IS NULL AND gm.group_id = ANY($2::uuid[])))
     ORDER BY c.created_at, c.id`,
    [campaign.audience_kind, campaign.audience_group_ids],
  );
  const optedOut = await optedOutNumbers(tx);
  const outgoing: Outgoing[] = [];
  for (const row of rows) {
    const phone = numberOf(row.phone);
    if (!phone || !isMessageable(phone) || optedOut.has(phone)) continue;
    outgoing.push({
      dedupKey: `holiday:${campaign.id}:${row.id}`,
      phone,
      values: { firstName: row.first_name, groupName: row.group_name ?? "" },
      customerId: row.id,
      leadId: null,
    });
  }
  return outgoing;
}

/** A custom message's audience, once per number; the trip's name when it goes to one trip. */
async function customRecipients(tx: Queryable, campaign: CampaignRow): Promise<Outgoing[]> {
  const audience: Audience = {
    allCustomers: campaign.audience_all_customers,
    groupIds: campaign.audience_group_ids,
    leadStatuses: campaign.audience_lead_statuses,
    customerIds: campaign.audience_customer_ids,
    leadIds: campaign.audience_lead_ids,
  };
  const tokens = campaign.template_tokens ?? [];
  const { recipients } = await resolveAudience(tx, audience, { needsFirstName: tokens.includes("firstName") });
  const groupId = singleGroupId(audience);
  const { rows: groups } = groupId ? await tx.query<{ name: string }>("SELECT name FROM groups WHERE id = $1", [groupId]) : { rows: [] };
  const groupName = groups[0]?.name ?? "";
  return recipients.map((recipient) => ({
    dedupKey: `custom:${campaign.id}:${recipient.phone}`,
    phone: recipient.phone,
    values: { firstName: recipient.firstName ?? "", groupName },
    customerId: recipient.customerId,
    leadId: recipient.leadId,
  }));
}

/** Moves campaigns with nothing left to send to 'completed'. Returns how many. */
export async function completeFinishedCampaigns(db: Db, now: Date): Promise<number> {
  const { rows } = await db.query(
    `UPDATE campaigns c SET status = 'completed', completed_at = $1, updated_at = now()
     WHERE c.status = 'sending'
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.campaign_id = c.id AND m.status IN ('queued', 'sending'))
     RETURNING c.id`,
    [now],
  );
  return rows.length;
}
```

- [ ] **Step 4: Write the birthday change**

In `Server/src/domains/greetings/birthdays.service.ts`:

1. Add after the `greetings.tokens.js` import:

```ts
import { isMessageable, numberOf } from "./numbers.js";
import { optedOutNumbers } from "./opt-outs.js";
```

2. After the `customers` query (the `const { rows: customers } = …` statement), add:

```ts
  const optedOut = await optedOutNumbers(db);
```

3. At the start of the `for (const customer of customers) {` loop body, add:

```ts
    // Every number written one way, and never one that opted out or can't get a message.
    const phone = numberOf(customer.phone);
    if (!phone || !isMessageable(phone) || optedOut.has(phone)) continue;
```

4. In the `INSERT INTO messages` parameters, replace the line `customer.phone,` with `phone,`.

- [ ] **Step 5: Run the tests and see them pass**

Run: `npx vitest run src/domains/greetings src/domains/dashboard/dashboard.routes.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add Server/src/domains/greetings/holidays.service.ts Server/src/domains/greetings/holidays.service.test.ts Server/src/domains/greetings/birthdays.service.ts Server/src/domains/greetings/birthdays.service.test.ts
git commit -m "feat(messages): queue custom messages once per number; keep opted-out numbers out of every greeting

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: The webhook: blocks and stop replies onto the list

**Files:**
- Modify: `Server/src/domains/greetings/zernio.webhook.ts`
- Test: `Server/src/domains/greetings/zernio.webhook.test.ts` (new)

**Interfaces:**
- Consumes: `optOut`, `isStopWord` (Task 3).
- Produces:
  - WhatsApp's 131050 ("blocked") on any message puts its number on the opt-out list as `whatsapp-block`. Customers with that number get the old switch too (`optOut` does it), as before.
  - `applyStopReply(db: Queryable, event: ZernioEvent, now: Date): Promise<boolean>`: a `message.received` whose whole text is a stop word puts the sender's number on the list as `replied-stop`.

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/zernio.webhook.test.ts`:

```ts
import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { createZernioWebhookRouter } from "./zernio.webhook.js";

const SECRET = "zernio-test-secret";
const NOW = new Date("2026-12-08T10:00:00Z");

let db: TestDb;
let events = 0;

function server() {
  const app = express();
  app.use(
    "/api/zernio",
    express.raw({ type: "application/json" }),
    createZernioWebhookRouter({ db: async () => db, secret: () => SECRET, accountId: () => "acc-1", now: () => NOW }),
  );
  return app;
}

/** A signed delivery from Zernio, each with its own event id. */
function deliver(event: object) {
  events += 1;
  const body = JSON.stringify({ id: `evt-${events}`, account: { accountId: "acc-1" }, ...event });
  return request(server())
    .post("/api/zernio/webhook")
    .set("Content-Type", "application/json")
    .set("X-Zernio-Signature", createHmac("sha256", SECRET).update(body).digest("hex"))
    .send(body)
    .expect(200);
}

/** A reply to the sending number. */
const reply = (text: string, sender: object, extra: object = {}) => ({
  event: "message.received",
  message: { platform: "whatsapp", direction: "incoming", text, sender, attachments: [], ...extra },
});

async function optOuts() {
  const { rows } = await db.query<{ phone: string; reason: string }>("SELECT phone, reason FROM message_opt_outs ORDER BY phone");
  return rows;
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
});

describe("replies asking to stop", () => {
  it("puts the sender's number on the list, however the stop word is written", async () => {
    await deliver(reply("הסר", { id: "972501110001", phoneNumber: "+972501110001" }));
    await deliver(reply(" הסרה!! ", { id: "972501110002" }));
    await deliver(reply("להסרה", { id: "972501110003" }));
    await deliver(reply("STOP", { id: "972501110004" }));
    await deliver(reply("Unsubscribe 🙏", { id: "972501110005" }));

    expect(await optOuts()).toEqual(
      ["972501110001", "972501110002", "972501110003", "972501110004", "972501110005"].map((phone) => ({ phone, reason: "replied-stop" })),
    );
  });

  it("leaves other replies, the business's own messages and other accounts' events alone", async () => {
    const sender = { id: "972501110001", phoneNumber: "+972501110001" };
    await deliver(reply("הסר אותי מהקבוצה של אומן", sender));
    await deliver(reply("תודה!", sender));
    await deliver(reply("הסר", sender, { direction: "outgoing" }));
    await deliver({ ...reply("הסר", sender), account: { accountId: "acc-2" } });
    expect(await optOuts()).toEqual([]);
  });
});

describe("WhatsApp's block (131050)", () => {
  it("puts the number on the list for a lead's message and a customer's, and the customer's card gets the switch", async () => {
    const { rows } = await db.query<{ id: string }>("INSERT INTO customers (first_name, last_name, phone) VALUES ('דנה', 'כהן', '050-222-5566') RETURNING id");
    await db.query(
      `INSERT INTO messages (kind, dedup_key, customer_id, to_phone, body, send_at, status, provider_message_id, sent_at) VALUES
         ('custom', 'k-lead', NULL, '972502223344', 'x', $1, 'sent', 'wamid.lead', $1),
         ('holiday', 'k-customer', $2, '972502225566', 'x', $1, 'delivered', 'wamid.customer', $1),
         ('custom', 'k-invalid', NULL, '972502227788', 'x', $1, 'sent', 'wamid.invalid', $1)`,
      [NOW, rows[0]!.id],
    );

    await deliver({ event: "message.failed", message: { platformMessageId: "wamid.lead" }, error: { code: 131050 } });
    await deliver({ event: "message.failed", message: { platformMessageId: "wamid.customer" }, error: { code: "131050" } });
    // Not on WhatsApp: the message failed, and the number isn't put on the list.
    await deliver({ event: "message.failed", message: { platformMessageId: "wamid.invalid" }, error: { code: 131026 } });

    expect(await optOuts()).toEqual([
      { phone: "972502223344", reason: "whatsapp-block" },
      { phone: "972502225566", reason: "whatsapp-block" },
    ]);
    const card = await db.query<{ greetings_opt_out: boolean }>("SELECT greetings_opt_out FROM customers WHERE id = $1", [rows[0]!.id]);
    expect(card.rows[0]!.greetings_opt_out).toBe(true);
    const failures = await db.query<{ failure: string }>("SELECT failure FROM messages ORDER BY dedup_key");
    expect(failures.rows.map((row) => row.failure)).toEqual(["blocked", "invalid-number", "blocked"]);
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/domains/greetings/zernio.webhook.test.ts`
Expected: FAIL. Stop replies are ignored, and a block marks only the customer's card.

- [ ] **Step 3: Write the code**

In `Server/src/domains/greetings/zernio.webhook.ts`:

1. Add after the `applyTemplateStatus` import:

```ts
import { isStopWord, optOut } from "./opt-outs.js";
```

2. Replace the comment block at the top of the file (after the imports) with:

```ts
/**
 * Zernio's webhook (POST /api/zernio/webhook): Meta's verdicts on templates, the delivered / read /
 * failed receipts of messages sent, and replies to the sending number (a stop word takes the number
 * off every list). Every delivery is signed: X-Zernio-Signature is the hex HMAC-SHA256 of the raw body
 * with the secret it was registered with. Docs: https://docs.zernio.com/webhooks, /webhooks/whatsapp
 * and /webhooks/inbox.
 */
```

3. Replace the `ZernioEvent` interface with:

```ts
/** A message as Zernio sends it: a reply's text, and the sender's WhatsApp id (digits) beside the number. */
type ZernioMessage = NonNullable<IncomingMessageEvent["message"]> & {
  text?: string | null;
  sender?: { id?: string | null; name?: string | null; phoneNumber?: string | null } | null;
};

interface ZernioEvent extends IncomingMessageEvent {
  id?: string;
  event?: string;
  test?: boolean;
  template?: { name?: string; status?: string; reason?: string };
  error?: { code?: string | number } | null;
  message?: ZernioMessage;
}
```

4. In `applyZernioEvent`, replace the whole `case "message.failed": { … }` block with:

```ts
    case "message.failed": {
      const code = event.error?.code === undefined ? "" : String(event.error.code);
      const failure = META_FAILURES[code] ?? (code ? `meta:${code}` : "failed");
      const { rows } = await db.query<{ to_phone: string }>(
        `UPDATE messages SET status = 'failed', failure = $2, updated_at = $3
         WHERE provider_message_id = $1 AND status IN ('sent', 'delivered')
         RETURNING to_phone`,
        [messageId, failure, now],
      );
      // They asked WhatsApp to stop the business's marketing messages: no more messages of any kind, lead or customer.
      if (failure === "blocked" && rows[0]) await optOut(db, rows[0].to_phone, "whatsapp-block", null, now);
      return;
    }
```

5. Add after `applyZernioEvent`:

```ts
/**
 * A reply whose whole text is a stop word ("הסר", "stop") puts the sender's number on the opt-out
 * list: no more custom messages, holiday or birthday greetings. Returns whether it did.
 */
export async function applyStopReply(db: Queryable, event: ZernioEvent, now: Date): Promise<boolean> {
  const message = event.message;
  if (!message || (message.direction && message.direction !== "incoming")) return false;
  if (!isStopWord(message.text)) return false;
  const phone = message.sender?.phoneNumber ?? message.sender?.id;
  if (!phone) return false;
  await optOut(db, phone, "replied-stop", null, now);
  logger.info({ eventId: event.id }, "A reply asked to stop messages: the number is on the opt-out list");
  return true;
}
```

6. In the router's transaction, replace the two lines

```ts
          // A customer's message: only its photos are stored, to be read after the answer below.
          if (event.event === "message.received") return storeIncomingPhotos(tx, event, deps.photoIntake?.() ?? null, deps.now());
```

with:

```ts
          // A reply: a stop word takes the number off every list; photos are stored, to be read after the answer below.
          if (event.event === "message.received") {
            await applyStopReply(tx, event, deps.now());
            return storeIncomingPhotos(tx, event, deps.photoIntake?.() ?? null, deps.now());
          }
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/domains/greetings src/domains/passports src/domains/dashboard/dashboard.routes.test.ts`
Expected: PASS. (The passports tests cover the webhook's photo path, which is unchanged.)

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add Server/src/domains/greetings/zernio.webhook.ts Server/src/domains/greetings/zernio.webhook.test.ts
git commit -m "feat(messages): put numbers that block or reply stop on the opt-out list

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: The Messages API: the list, the editor, files and delete

**Files:**
- Create: `Server/src/domains/dashboard/messages.service.ts`
- Create: `Server/src/domains/dashboard/upload.ts`
- Modify: `Server/src/domains/dashboard/dashboard.validator.ts`
- Modify: `Server/src/domains/dashboard/dashboard.routes.ts`
- Modify: `Server/src/domains/dashboard/greetings.service.ts` (`WhatsAppStatusDto` only)
- Modify: `Server/src/domains/dashboard/dashboard.routes.test.ts` (one `toEqual` on the WhatsApp status)
- Test: `Server/src/domains/dashboard/messages.routes.test.ts` (new)

**Interfaces:**
- Consumes:
  - From Task 4: `resolveAudience`, `singleGroupId`, `EMPTY_AUDIENCE`, `LEAD_STATUSES`, `type Audience`, `type AudienceLeadStatus`, `type LeftOut`.
  - From Task 7: `AD_LINE`, `adFooter`.
  - From Task 5: `storeMedia`, `removeMediaIfUnused`, `sendMediaFile`, `MediaError`, `MEDIA_TYPES`, `MEDIA_MAX_BYTES`, `type MediaRow`, `type MediaKind`, `type MediaType`, `type FileProblem`, and the env settings `GREETINGS_DAILY_LIMIT`, `MESSAGE_MEDIA_DIR`, `MEDIA_PUBLIC_URL`, `MESSAGES_SENDER_NAME`.
  - From Task 2: `isQuietTime`, `quietEndsAt`.
  - Existing: `discardTemplate` (whatsapp-templates.ts), `noAccess` (dashboard.access.ts), `localPhone` (dashboard.format.ts), `type TemplateReviewDto` (greetings.service.ts).
- Produces (in `messages.service.ts`, for Task 13 and the dashboard plan):
  - `type MessageStatus = "draft" | "in-review" | "awaiting-approval" | "scheduled" | "sending" | "completed" | "stopped"`, `type MessageStage = "write" | "review" | "approve" | "track"`, `OPEN_STATUSES`.
  - DTOs: `NamedDto`, `AudienceDto`, `MessageStatsDto`, `MessageMediaDto`, `AudienceCountDto`, `MessageSummaryDto`, `MessageDto` (fields below).
  - `interface MessagesDeps { db: Db; zernio: ZernioClient | null; language: string; isAllowed: (msisdn: string) => boolean; now: () => Date; dailyLimit: number; mediaDir: string; mediaPublicUrl: string | undefined; senderName: string }`.
  - `interface MessagesViewer { userId: string; showsCustomers: boolean; showsLeads: boolean }`.
  - `interface MessageRow` and `messageRow(db, id): Promise<MessageRow>` (404 `NOT_FOUND` "Message not found").
  - `audienceOf(row): Audience`, `countAudience(db, audience, message): Promise<AudienceCountDto>`, `testedBy(row: MessageRow, userId: string): boolean`.
  - `listMessages(db)`, `audienceCount(db, audience, message)`, `createMessage(deps, viewer, { title, customerIds?, leadIds? })`, `getMessage(deps, viewer, id)`, `updateMessage(deps, viewer, id, patch)`, `attachMedia(deps, viewer, id, file)`, `deleteMessage(deps, viewer, id)`, `messageMedia(db, id)`.
  - `type MessageAuditAction` and `recordMessageAudit(db, at, action, byUserId, campaignId, details)`. Every message's audit entry carries `details.title`, so the security log names a deleted message too.
  - `filesOff(): AppError` (503 `FILES_OFF`) and `fileError(problem: FileProblem): AppError`.
  - `WhatsAppStatusDto` gains `dailyLimit: number` and `filesReady: boolean`.
  - `DashboardOptions.messages?: { dailyLimit: number; mediaDir: string; mediaPublicUrl: string | undefined; senderName: string }`.
  - Schemas: `AudienceSchema`, `NewMessageSchema`, `MessagePatchSchema`, `AudienceCountSchema`.
- Routes (under `/api/dashboard`):

| Route | Access | Answer |
|---|---|---|
| `GET /messages` | greetings view | `MessageSummaryDto[]`, newest first, at most 200 |
| `POST /messages/audience-count` `{ audience, message? }` | greetings view | `AudienceCountDto` |
| `POST /messages` `{ title, customerIds?, leadIds? }` | greetings full | 201, `MessageDto` |
| `GET /messages/:id` | greetings view | `MessageDto` |
| `GET /messages/:id/media` | greetings view | the file, `Cache-Control: private, no-store` |
| `POST /messages/:id` `{ title?, message?, isAd?, audience?, sendAt?, removeMedia? }` | greetings full | `MessageDto` |
| `POST /messages/:id/media` (raw body; `Content-Type`; `X-File-Name` URI-encoded) | greetings full | `MessageDto` |
| `POST /messages/:id/delete` | greetings full | `{ deleted: true }` |

Three choices here differ from the spec's wording, and are deliberate:
- The spec names `POST /messages/media`. A file goes up to its message instead, `POST /messages/:id/media`, so a file never exists without the message that holds it. `removeMedia: true` in the patch takes it off.
- The spec lets drafts and messages in WhatsApp's review be deleted. Messages waiting for approval can be deleted too: nothing is approved to go yet.
- A draft's text may be saved empty while it's being written. Sending it for review refuses an empty text (Task 13).

- [ ] **Step 1: Write the failing tests**

Create `Server/src/domains/dashboard/messages.routes.test.ts`:

```ts
import cookieParser from "cookie-parser";
import express from "express";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { globalErrorHandler } from "../../lib/errors.js";
import { hashToken, newToken } from "../../lib/tokens.js";
import { SESSION_COOKIE } from "../auth/auth.cookies.js";
import type { AuthDeps, Role } from "../auth/auth.service.js";
import type { TemplateDraft, TemplateSend, TemplateStatus, ZernioClient } from "../greetings/zernio.client.js";
import { createDashboardRouter, type DashboardOptions } from "./dashboard.routes.js";

/**
 * Custom messages through the dashboard's routes, against the test database, a fake Zernio and a
 * temporary folder for files. Nothing is sent anywhere.
 */

const DASHBOARD = "https://app.example.com";
const API = "/api/dashboard";
const MEDIA_URL = "https://srv.example.com/api/media";

let db: TestDb;
let clock: Date;
let mediaDir: string;
let item = 0;

const authDeps = (): AuthDeps => ({
  db,
  secretKey: Buffer.alloc(32, 9),
  dashboardUrl: DASHBOARD,
  google: {
    authorizeUrl: () => "https://accounts.example/auth",
    exchange: async () => {
      throw new Error("not used");
    },
    verifyCredential: async () => {
      throw new Error("not used");
    },
  },
  mailer: { async send() {} },
  now: () => clock,
});

interface FakeZernio extends ZernioClient {
  templates: Map<string, TemplateDraft & { status: TemplateStatus }>;
  sent: TemplateSend[];
}

function fakeZernio(): FakeZernio {
  const templates = new Map<string, TemplateDraft & { status: TemplateStatus }>();
  const sent: TemplateSend[] = [];
  return {
    templates,
    sent,
    async createTemplate(template) {
      templates.set(template.name, { ...template, status: "PENDING" });
      return { status: "PENDING" };
    },
    async templateStatus(name) {
      return templates.get(name)?.status ?? null;
    },
    async deleteTemplate(name) {
      templates.delete(name);
    },
    async sendTemplate(message) {
      sent.push(message);
      return { messageId: `wamid.${sent.length}` };
    },
  };
}

let zernio: FakeZernio;
let connected: ZernioClient | null;
let filesUrl: string | undefined;

const notUsed = () => {
  throw new Error("not used");
};

function app() {
  const options: DashboardOptions = {
    copy: { enabled: false, deps: notUsed },
    mirror: { enabled: false, deps: notUsed },
    whatsapp: { zernio: () => connected, sending: () => true, isAllowed: () => true, language: "he" },
    messages: { dailyLimit: 250, mediaDir, mediaPublicUrl: filesUrl, senderName: "רונית ברש" },
  };
  const server = express();
  server.use(express.json());
  server.use(cookieParser());
  server.use(API, createDashboardRouter(async () => authDeps(), options));
  server.use(globalErrorHandler);
  return server;
}

interface Person {
  id: string;
  cookie: string;
}

async function signedIn(name: string, role: Role): Promise<Person> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO staff_users (email, name, role, passport_access, google_sub, last_sign_in_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [`${name}@example.com`, name, role, role !== "sales", `sub-${name}`, clock],
  );
  const token = newToken();
  await db.query(
    "INSERT INTO staff_sessions (user_id, token_hash, remember, created_at, last_seen_at, expires_at) VALUES ($1, $2, false, $3, $3, $4)",
    [rows[0]!.id, hashToken(token), clock, new Date(clock.getTime() + 12 * 3_600_000)],
  );
  return { id: rows[0]!.id, cookie: `${SESSION_COOKIE}=${token}` };
}

const get = (who: Person, url: string) => request(app()).get(`${API}${url}`).set("Cookie", who.cookie);
const post = (who: Person, url: string, body: object = {}) =>
  request(app()).post(`${API}${url}`).set("Cookie", who.cookie).set("Origin", DASHBOARD).send(body);
const upload = (who: Person, id: string, bytes: Buffer, type: string, name = "flyer.png") =>
  request(app())
    .post(`${API}/messages/${id}/media`)
    .set("Cookie", who.cookie)
    .set("Origin", DASHBOARD)
    .set("Content-Type", type)
    .set("X-File-Name", encodeURIComponent(name))
    .send(bytes);

async function customer(firstName: string, phone: string | null): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO customers (first_name, last_name, phone) VALUES ($1, 'כהן', $2) RETURNING id", [
    firstName,
    phone,
  ]);
  return rows[0]!.id;
}

async function lead(name: string, phone: string, status: string): Promise<string> {
  item += 1;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, created_at, updated_at)
     VALUES ($1, 'b1', 'g1', $2, $3, $4, 'landing-page', $5, $5) RETURNING id`,
    [`item-${item}`, name, phone, status, `2026-11-${String(item).padStart(2, "0")}T10:00:00Z`],
  );
  return rows[0]!.id;
}

async function group(name: string, members: string[]): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind) VALUES ($1, 'flight') RETURNING id", [name]);
  for (const id of members) await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [rows[0]!.id, id]);
  return rows[0]!.id;
}

const NOBODY = { allCustomers: false, groupIds: [], leadStatuses: [], customerIds: [], leadIds: [] };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(100, 1)]);

let ronit: Person;
let shira: Person;
let moran: Person;
let sara: string;
let dana: string;
let uman: string;
let avi: string;

beforeAll(async () => {
  db = await createTestDb();
  mediaDir = await mkdtemp(path.join(tmpdir(), "message-media-"));
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
  await rm(mediaDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.reset();
  await rm(mediaDir, { recursive: true, force: true });
  await mkdir(mediaDir, { recursive: true });
  item = 0;
  // A Tuesday, noon in Israel: not a quiet time.
  clock = new Date("2026-12-08T10:00:00Z");
  filesUrl = MEDIA_URL;
  zernio = fakeZernio();
  connected = zernio;
  ronit = await signedIn("ronit", "admin");
  shira = await signedIn("shira", "office");
  moran = await signedIn("moran", "sales");
  sara = await customer("שרה", "0501111111");
  dana = await customer("דנה", "0502222222");
  await customer("משה", null);
  uman = await group("טיסה לאומן", [dana]);
  avi = await lead("אבי לוי", "0505555555", "new");
});

describe("writing a custom message", () => {
  it("starts a draft, saves each part, and counts who it would go to", async () => {
    const draft = (await post(shira, "/messages", { title: "  טיסה חדשה לאומן  " }).expect(201)).body.data;
    expect(draft).toMatchObject({
      title: "טיסה חדשה לאומן",
      status: "draft",
      stage: "write",
      message: "",
      isAd: true,
      ad: { firstLine: "פרסומת", footer: "רונית ברש. להסרה השיבו הסר" },
      media: null,
      audience: { ...NOBODY, groups: [] },
      picked: { customers: [], leads: [] },
      sendAt: null,
      quietUntil: null,
      count: { recipients: 0, leftOut: { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 } },
      rate: { messages: 50, everyMinutes: 10 },
      dailyLimit: 250,
      estimatedDays: 0,
      template: null,
      stats: null,
      savedByUserId: shira.id,
      testedByYou: false,
      filesReady: true,
    });

    const saved = (
      await post(ronit, `/messages/${draft.id}`, {
        message: "שלום {שם פרטי}, נפתחה הרשמה!",
        audience: { ...NOBODY, groupIds: [uman], leadStatuses: ["new"], customerIds: [sara] },
        sendAt: "2026-12-09T08:00:00.000Z",
      }).expect(200)
    ).body.data;
    // Dana (the trip), Sara (picked by hand) and Avi (a new lead): one message each.
    expect(saved).toMatchObject({
      message: "שלום {שם פרטי}, נפתחה הרשמה!",
      audience: { groupIds: [uman], groups: [{ id: uman, name: "טיסה לאומן" }], leadStatuses: ["new"], customerIds: [sara], leadIds: [] },
      picked: { customers: [{ id: sara, name: "שרה כהן", phone: "0501111111" }], leads: [] },
      sendAt: "2026-12-09T08:00:00.000Z",
      count: { recipients: 3, leftOut: { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 } },
      estimatedDays: 1,
      groupNameAllowed: false,
      savedByUserId: ronit.id,
    });

    // The editor's live count, for an audience that isn't saved yet.
    const count = (await post(shira, "/messages/audience-count", { audience: { ...NOBODY, allCustomers: true }, message: "שלום {שם פרטי}" }).expect(200))
      .body.data;
    expect(count).toEqual({ recipients: 2, leftOut: { noPhone: 1, optedOut: 0, noFirstName: 0, duplicates: 0 } });

    const list = (await get(shira, "/messages").expect(200)).body.data;
    expect(list).toEqual([expect.objectContaining({ id: draft.id, title: "טיסה חדשה לאומן", status: "draft", stage: "write", stats: null })]);
  });

  it("refuses a time that has passed, and says when a quiet time ends", async () => {
    const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
    expect((await post(shira, `/messages/${id}`, { sendAt: "2026-12-08T09:59:00.000Z" }).expect(400)).body.code).toBe("SEND_TIME_PASSED");
    // Friday 14:00 in Israel is Shabbat's quiet time: sending starts on Saturday at 21:00.
    const friday = (await post(shira, `/messages/${id}`, { sendAt: "2026-12-11T12:00:00.000Z" }).expect(200)).body.data;
    expect(friday).toMatchObject({ sendAt: "2026-12-11T12:00:00.000Z", quietUntil: "2026-12-12T19:00:00.000Z" });
    // Back to "as soon as it's approved".
    expect((await post(shira, `/messages/${id}`, { sendAt: null }).expect(200)).body.data).toMatchObject({ sendAt: null, quietUntil: null });
  });

  it("sends a new text back to writing, and new people or a new time back to approval", async () => {
    const { id } = (await post(shira, "/messages", { title: "עדכון טיסה" }).expect(201)).body.data;
    const toTrip = (
      await post(shira, `/messages/${id}`, { message: "שלום ל{שם הקבוצה}, הטיסה זזה", isAd: false, audience: { ...NOBODY, groupIds: [uman] } }).expect(200)
    ).body.data;
    expect(toTrip).toMatchObject({ isAd: false, groupNameAllowed: true });

    // As if WhatsApp had approved it and Ronit had approved the send (Task 13 does it for real).
    const approve = () =>
      db.query("UPDATE campaigns SET status = 'scheduled', send_at = $2, approved_at = $2, approved_by = $3 WHERE id = $1", [
        id,
        new Date("2026-12-09T08:00:00Z"),
        ronit.id,
      ]);
    await approve();
    // The title is the office's own: changing it changes nothing else.
    expect((await post(shira, `/messages/${id}`, { title: "עדכון טיסה 2" }).expect(200)).body.data).toMatchObject({ status: "scheduled" });
    const moved = (await post(shira, `/messages/${id}`, { sendAt: "2026-12-10T08:00:00.000Z" }).expect(200)).body.data;
    expect(moved).toMatchObject({ status: "awaiting-approval", stage: "approve", approvedAt: null, sendAt: "2026-12-10T08:00:00.000Z" });

    // The group's name is filled only for one trip: once WhatsApp has the text, the audience stays one trip.
    const everyone = { ...NOBODY, allCustomers: true };
    expect((await post(shira, `/messages/${id}`, { audience: everyone }).expect(400)).body.code).toBe("PLACEHOLDER_NOT_ALLOWED");
    // A new text goes back to writing, and then the audience can change with it.
    const rewritten = (await post(shira, `/messages/${id}`, { isAd: true, audience: everyone }).expect(200)).body.data;
    expect(rewritten).toMatchObject({ status: "draft", stage: "write", isAd: true, template: null, approvedAt: null });
  });

  it("shows and changes people only for roles that see them, and is closed to roles without greetings", async () => {
    expect((await get(moran, "/messages").expect(403)).body.code).toBe("NO_ACCESS");
    expect((await post(moran, "/messages", { title: "x" }).expect(403)).body.code).toBe("NO_ACCESS");

    // An admin took customers and leads away from the office role.
    await db.query("UPDATE role_permissions SET access = 'none' WHERE role = 'office' AND area IN ('customers', 'leads')");
    expect((await post(shira, "/messages", { title: "x", leadIds: [avi] }).expect(403)).body.code).toBe("NO_ACCESS");
    const { id } = (await post(ronit, "/messages", { title: "לנוסעים", customerIds: [sara], leadIds: [avi] }).expect(201)).body.data;
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data.picked).toEqual({ customers: null, leads: null });
    // The people as they are can be saved with a new group; adding or taking away a person can't.
    const same = { ...NOBODY, customerIds: [sara], leadIds: [avi] };
    await post(shira, `/messages/${id}`, { audience: { ...same, groupIds: [uman] } }).expect(200);
    expect((await post(shira, `/messages/${id}`, { audience: { ...same, customerIds: [] } }).expect(403)).body.code).toBe("NO_ACCESS");
    expect((await post(shira, `/messages/${id}`, { audience: { ...same, leadIds: [] } }).expect(403)).body.code).toBe("NO_ACCESS");
    // Someone who doesn't exist is not found.
    expect((await post(ronit, `/messages/${id}`, { audience: { ...same, customerIds: [sara, avi] } }).expect(404)).body.code).toBe("NOT_FOUND");
  });
});

describe("a message's file", () => {
  it("takes one picture, video or PDF, checks it, replaces it and removes it", async () => {
    const { id } = (await post(shira, "/messages", { title: "פלייר" }).expect(201)).body.data;
    const first = (await upload(shira, id, PNG, "image/png", "פלייר חנוכה.png").expect(200)).body.data;
    expect(first.media).toMatchObject({ kind: "image", type: "image/png", fileName: "פלייר חנוכה.png", sizeBytes: PNG.length });
    expect(await readdir(mediaDir)).toEqual([first.media.id]);
    // The editor's preview reads it back, signed in.
    const served = await get(shira, `/messages/${id}/media`).expect(200);
    expect(served.headers["content-type"]).toBe("image/png");
    expect(served.headers["cache-control"]).toBe("private, no-store");

    // A new file replaces the old one, which is removed.
    const second = (await upload(shira, id, PDF, "application/pdf", "תוכנית הטיול.pdf").expect(200)).body.data;
    expect(second.media).toMatchObject({ kind: "document", type: "application/pdf", fileName: "תוכנית הטיול.pdf" });
    expect(await readdir(mediaDir)).toEqual([second.media.id]);

    // Checked by its first bytes and its size, whatever it says it is.
    expect((await upload(shira, id, PNG, "image/gif").expect(415)).body.code).toBe("UNSUPPORTED_FILE");
    expect((await upload(shira, id, Buffer.alloc(0), "image/png").expect(400)).body.code).toBe("EMPTY_FILE");
    expect((await upload(shira, id, PDF, "image/png").expect(400)).body.code).toBe("FILE_NOT_WHAT_IT_SAYS");
    const bigPicture = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    expect((await upload(shira, id, bigPicture, "image/png").expect(413)).body.code).toBe("FILE_TOO_LARGE");
    const hugeVideo = Buffer.alloc(16 * 1024 * 1024 + 1);
    expect((await upload(shira, id, hugeVideo, "video/mp4").expect(413)).body.code).toBe("FILE_TOO_LARGE");
    expect(await readdir(mediaDir)).toEqual([second.media.id]);

    const removed = (await post(shira, `/messages/${id}`, { removeMedia: true }).expect(200)).body.data;
    expect(removed.media).toBeNull();
    expect(await readdir(mediaDir)).toEqual([]);
    await get(shira, `/messages/${id}/media`).expect(404);
  });

  it("can't be attached without a public address for files, and the screens are told", async () => {
    expect((await get(shira, "/greetings/whatsapp").expect(200)).body.data).toEqual({ connected: true, sending: true, dailyLimit: 250, filesReady: true });
    filesUrl = undefined;
    const { id } = (await post(shira, "/messages", { title: "בלי קבצים" }).expect(201)).body.data;
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data.filesReady).toBe(false);
    expect((await upload(shira, id, PNG, "image/png").expect(503)).body.code).toBe("FILES_OFF");
    expect((await get(shira, "/greetings/whatsapp").expect(200)).body.data).toMatchObject({ filesReady: false });
    expect(await readdir(mediaDir)).toEqual([]);
  });
});

describe("deleting and locking", () => {
  it("deletes a message that isn't approved, with its file, and logs it by title", async () => {
    const { id } = (await post(shira, "/messages", { title: "טיוטה" }).expect(201)).body.data;
    await upload(shira, id, PNG, "image/png").expect(200);
    expect((await post(shira, `/messages/${id}/delete`).expect(200)).body.data).toEqual({ deleted: true });
    await get(shira, `/messages/${id}`).expect(404);
    expect(await readdir(mediaDir)).toEqual([]);
    const { rows } = await db.query<{ by_user_id: string; campaign_id: string | null; details: object }>(
      "SELECT by_user_id, campaign_id, details FROM audit_log WHERE action = 'message-delete'",
    );
    expect(rows).toEqual([{ by_user_id: shira.id, campaign_id: null, details: { title: "טיוטה" } }]);
  });

  it("keeps an approved message from being deleted, and a started one from changing", async () => {
    const later = (await post(shira, "/messages", { title: "מתוזמנת" }).expect(201)).body.data.id;
    await db.query("UPDATE campaigns SET status = 'scheduled', send_at = $2 WHERE id = $1", [later, new Date("2026-12-09T08:00:00Z")]);
    expect((await post(shira, `/messages/${later}/delete`).expect(409)).body.code).toBe("CANT_DELETE");

    const going = (await post(shira, "/messages", { title: "יוצאת" }).expect(201)).body.data.id;
    await db.query("UPDATE campaigns SET status = 'sending', send_at = $2 WHERE id = $1", [going, clock]);
    expect((await post(shira, `/messages/${going}`, { title: "שם אחר" }).expect(409)).body.code).toBe("MESSAGE_SENT");
    expect((await upload(shira, going, PNG, "image/png").expect(409)).body.code).toBe("MESSAGE_SENT");
    expect(await readdir(mediaDir)).toEqual([]);
    // Sending's numbers instead of a live count: the list was fixed when it started.
    expect((await get(shira, `/messages/${going}`).expect(200)).body.data).toMatchObject({
      status: "sending",
      stage: "track",
      count: null,
      estimatedDays: null,
      stats: { waiting: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 },
    });
    // A holiday greeting is no custom message.
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message) VALUES ('purim', 5787, '2027-03-22', '2027-03-22T10:00:00Z', 'x') RETURNING id",
    );
    await get(shira, `/messages/${rows[0]!.id}`).expect(404);
  });
});
```

In `Server/src/domains/dashboard/dashboard.routes.test.ts`, in the test "is written but not sent for review while WhatsApp isn't connected", replace:

```ts
    expect(status).toEqual({ connected: false, sending: true });
```

with:

```ts
    expect(status).toMatchObject({ connected: false, sending: true });
```

(Its `dailyLimit` and `filesReady` come from the environment there; `messages.routes.test.ts` checks them.)

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domains/dashboard/messages.routes.test.ts`
Expected: FAIL. `DashboardOptions` has no `messages`, and `/messages` answers 404.

- [ ] **Step 3: Write the service**

Create `Server/src/domains/dashboard/messages.service.ts`:

```ts
import type { Db, Queryable } from "../../config/pg.js";
import { AppError, NotFoundError } from "../../lib/errors.js";
import { EMPTY_AUDIENCE, resolveAudience, singleGroupId, type Audience, type AudienceLeadStatus, type LeftOut } from "../greetings/audience.js";
import { AD_LINE, adFooter } from "../greetings/custom-text.js";
import { MESSAGE_TOKENS } from "../greetings/greetings.tokens.js";
import { MediaError, removeMediaIfUnused, storeMedia, type FileProblem, type MediaKind, type MediaRow, type MediaType } from "../greetings/message-media.js";
import { isQuietTime, quietEndsAt } from "../greetings/quiet-times.js";
import { discardTemplate } from "../greetings/whatsapp-templates.js";
import type { TemplateStatus, ZernioClient } from "../greetings/zernio.client.js";
import { noAccess } from "./dashboard.access.js";
import { localPhone } from "./dashboard.format.js";
import type { TemplateReviewDto } from "./greetings.service.js";

/**
 * Custom messages on the dashboard: the office's own WhatsApp text, with an optional picture, video
 * or PDF, to people it picks. A custom message is a campaigns row with kind 'custom'. This file reads
 * and changes them; messages.steps.ts sends them for review, tests, approves, stops and sends again.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md
 */

export type MessageStatus = "draft" | "in-review" | "awaiting-approval" | "scheduled" | "sending" | "completed" | "stopped";
export type MessageStage = "write" | "review" | "approve" | "track";

const STAGE: Record<MessageStatus, MessageStage> = {
  draft: "write",
  "in-review": "review",
  "awaiting-approval": "approve",
  scheduled: "track",
  sending: "track",
  completed: "track",
  stopped: "track",
};

/** A message can change until sending starts. */
export const OPEN_STATUSES: readonly MessageStatus[] = ["draft", "in-review", "awaiting-approval", "scheduled"];
/** And can be deleted until it's approved. */
const DELETABLE: readonly MessageStatus[] = ["draft", "in-review", "awaiting-approval"];

/** A person picked by hand, as the editor lists them. */
export interface NamedDto {
  id: string;
  name: string;
  phone: string;
}

export interface AudienceDto extends Audience {
  /** The chosen trips and groups, with their names. */
  groups: { id: string; name: string }[];
}

export interface MessageStatsDto {
  /** Queued, or going out right now. */
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
}

export interface MessageMediaDto {
  id: string;
  kind: MediaKind;
  type: MediaType;
  fileName: string;
  sizeBytes: number;
}

export interface AudienceCountDto {
  recipients: number;
  leftOut: LeftOut;
}

export interface MessageSummaryDto {
  id: string;
  title: string;
  status: MessageStatus;
  stage: MessageStage;
  audience: AudienceDto;
  /** Null: as soon as it's approved. */
  sendAt: string | null;
  savedAt: string;
  template: TemplateReviewDto | null;
  /** Once sending starts (or it was stopped). */
  stats: MessageStatsDto | null;
}

export interface MessageDto extends MessageSummaryDto {
  message: string;
  isAd: boolean;
  /** The advertisement's two lines, shown in the editor and never edited there. */
  ad: { firstLine: string; footer: string };
  media: MessageMediaDto | null;
  /** The people picked by hand, for roles that see them; null where the role doesn't. */
  picked: { customers: NamedDto[] | null; leads: NamedDto[] | null };
  /** {שם הקבוצה} can be used: it goes to one trip or group and nothing else. */
  groupNameAllowed: boolean;
  /** The send time (or now) falls in a quiet time: when sending really starts. */
  quietUntil: string | null;
  /** Who it would go to now; null once sending starts (the list was fixed then). */
  count: AudienceCountDto | null;
  rate: { messages: number; everyMinutes: number };
  dailyLimit: number;
  /** About how many days sending takes: recipients over the daily limit, rounded up. */
  estimatedDays: number | null;
  savedByUserId: string;
  approvedAt: string | null;
  approvedByUserId: string | null;
  lastTest: { at: string; toUserId: string } | null;
  /** The person asking had a test of this text, file and advertisement switch: they may approve it. */
  testedByYou: boolean;
  stoppedAt: string | null;
  stoppedByUserId: string | null;
  /** Files can be attached on this server (MEDIA_PUBLIC_URL is set). */
  filesReady: boolean;
}

export interface MessagesDeps {
  db: Db;
  /** Null while WhatsApp isn't connected (no Zernio key): messages can be written, not sent for review. */
  zernio: ZernioClient | null;
  /** The templates' language as Meta knows it. */
  language: string;
  /** Whether a staff number may get WhatsApp messages (RONIT_WA_ALLOWED_NUMBERS). */
  isAllowed: (msisdn: string) => boolean;
  now: () => Date;
  /** Different numbers a day the sending number may start chats with (GREETINGS_DAILY_LIMIT). */
  dailyLimit: number;
  /** Where files are stored (MESSAGE_MEDIA_DIR). */
  mediaDir: string;
  /** Where WhatsApp fetches files from (MEDIA_PUBLIC_URL); without it, files can't be attached. */
  mediaPublicUrl: string | undefined;
  /** The advertisement footer's sender (MESSAGES_SENDER_NAME). */
  senderName: string;
}

/** The signed-in person, and whom their role may see. */
export interface MessagesViewer {
  userId: string;
  showsCustomers: boolean;
  showsLeads: boolean;
}

interface AudienceColumns {
  audience_all_customers: boolean;
  audience_group_ids: string[];
  audience_lead_statuses: AudienceLeadStatus[];
  audience_customer_ids: string[];
  audience_lead_ids: string[];
}

const AUDIENCE_COLUMNS = `c.audience_all_customers, c.audience_group_ids::text[] AS audience_group_ids, c.audience_lead_statuses,
    c.audience_customer_ids::text[] AS audience_customer_ids, c.audience_lead_ids::text[] AS audience_lead_ids`;

export interface MessageRow extends AudienceColumns {
  id: string;
  title: string;
  message: string;
  is_ad: boolean;
  status: MessageStatus;
  send_at: Date | null;
  rate_messages: number;
  rate_every_minutes: number;
  media_id: string | null;
  media_token: string | null;
  media_kind: MediaKind | null;
  media_type: MediaType | null;
  media_file_name: string | null;
  media_size_bytes: number | null;
  template_name: string | null;
  template_status: TemplateStatus | null;
  template_reason: string | null;
  template_created_at: Date | null;
  approved_at: Date | null;
  approved_by: string | null;
  saved_by: string | null;
  updated_at: Date;
  last_test_at: Date | null;
  last_test_by: string | null;
  stopped_at: Date | null;
  stopped_by: string | null;
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
}

const MESSAGE_SELECT = `
  SELECT c.id, c.title, c.message, c.is_ad, c.status, c.send_at, ${AUDIENCE_COLUMNS},
    c.rate_messages, c.rate_every_minutes, c.media_id,
    x.token AS media_token, x.kind AS media_kind, x.mime_type AS media_type, x.file_name AS media_file_name, x.size_bytes AS media_size_bytes,
    c.template_name, t.status AS template_status, t.reason AS template_reason, t.created_at AS template_created_at,
    c.approved_at, c.approved_by, c.saved_by, c.updated_at, c.last_test_at, c.last_test_by, c.stopped_at, c.stopped_by,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status IN ('queued', 'sending')) AS waiting,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status IN ('sent', 'delivered', 'read')) AS sent,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status IN ('delivered', 'read')) AS delivered,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status = 'read') AS read,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status = 'failed') AS failed,
    (SELECT count(*)::int FROM messages m WHERE m.campaign_id = c.id AND m.status = 'skipped') AS skipped
  FROM campaigns c
  LEFT JOIN whatsapp_templates t ON t.name = c.template_name
  LEFT JOIN message_media x ON x.id = c.media_id
  WHERE c.kind = 'custom'`;

export function audienceOf(row: AudienceColumns): Audience {
  return {
    allCustomers: row.audience_all_customers,
    groupIds: row.audience_group_ids,
    leadStatuses: row.audience_lead_statuses,
    customerIds: row.audience_customer_ids,
    leadIds: row.audience_lead_ids,
  };
}

/** Ids once each, in lower case and a steady order, so an unchanged audience compares equal. */
function normalizeAudience(audience: Audience): Audience {
  const ids = (list: string[]) => [...new Set(list.map((id) => id.toLowerCase()))].sort();
  return {
    allCustomers: audience.allCustomers,
    groupIds: ids(audience.groupIds),
    leadStatuses: [...new Set(audience.leadStatuses)].sort(),
    customerIds: ids(audience.customerIds),
    leadIds: ids(audience.leadIds),
  };
}

function sameAudience(a: Audience, b: Audience): boolean {
  return JSON.stringify(normalizeAudience(a)) === JSON.stringify(normalizeAudience(b));
}

export async function messageRow(db: Queryable, id: string): Promise<MessageRow> {
  const { rows } = await db.query<MessageRow>(`${MESSAGE_SELECT} AND c.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundError("Message");
  return rows[0];
}

async function groupNames(db: Queryable, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; name: string }>("SELECT id, name FROM groups WHERE id = ANY($1::uuid[])", [ids]);
  return new Map(rows.map((row) => [row.id, row.name]));
}

function toSummary(row: MessageRow, names: Map<string, string>): MessageSummaryDto {
  const audience = audienceOf(row);
  const started = row.status === "sending" || row.status === "completed" || row.status === "stopped";
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    stage: STAGE[row.status],
    audience: { ...audience, groups: audience.groupIds.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])) },
    sendAt: row.send_at?.toISOString() ?? null,
    savedAt: row.updated_at.toISOString(),
    template: row.template_name && row.template_status ? { status: row.template_status, reason: row.template_reason } : null,
    stats: started ? { waiting: row.waiting, sent: row.sent, delivered: row.delivered, read: row.read, failed: row.failed, skipped: row.skipped } : null,
  };
}

/** Every custom message, newest first. */
export async function listMessages(db: Queryable): Promise<MessageSummaryDto[]> {
  const { rows } = await db.query<MessageRow>(`${MESSAGE_SELECT} ORDER BY c.created_at DESC, c.id LIMIT 200`);
  const names = await groupNames(db, [...new Set(rows.flatMap((row) => row.audience_group_ids))]);
  return rows.map((row) => toSummary(row, names));
}

/** Who a message would go to now, and who's left out. {שם פרטי} in the text leaves out people without a first name. */
export async function countAudience(db: Queryable, audience: Audience, message: string): Promise<AudienceCountDto> {
  const { recipients, leftOut } = await resolveAudience(db, audience, { needsFirstName: message.includes(MESSAGE_TOKENS.firstName) });
  return { recipients: recipients.length, leftOut };
}

/** The editor's live count, for an audience and text that may not be saved yet. */
export async function audienceCount(db: Queryable, audience: Audience, message: string): Promise<AudienceCountDto> {
  return countAudience(db, normalizeAudience(audience), message);
}

async function pickedCustomers(db: Queryable, ids: string[]): Promise<NamedDto[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query<{ id: string; first_name: string; last_name: string; phone: string | null }>(
    "SELECT id, first_name, last_name, phone FROM customers WHERE id = ANY($1::uuid[]) ORDER BY first_name, last_name, id",
    [ids],
  );
  return rows.map((row) => ({ id: row.id, name: `${row.first_name} ${row.last_name}`.trim(), phone: localPhone(row.phone) }));
}

async function pickedLeads(db: Queryable, ids: string[]): Promise<NamedDto[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query<{ id: string; name: string; phone: string }>("SELECT id, name, phone FROM leads WHERE id = ANY($1::uuid[]) ORDER BY name, id", [
    ids,
  ]);
  return rows.map((row) => ({ id: row.id, name: row.name, phone: localPhone(row.phone) }));
}

/** Someone may approve only once a test of this very text, file and advertisement switch went to them. */
export function testedBy(row: MessageRow, userId: string): boolean {
  return row.last_test_by === userId && row.last_test_at !== null && row.template_created_at !== null && row.last_test_at >= row.template_created_at;
}

export async function getMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const row = await messageRow(deps.db, id);
  const audience = audienceOf(row);
  const names = await groupNames(deps.db, audience.groupIds);
  const open = OPEN_STATUSES.includes(row.status);
  const count = open ? await countAudience(deps.db, audience, row.message) : null;
  const start = row.send_at ?? deps.now();
  return {
    ...toSummary(row, names),
    message: row.message,
    isAd: row.is_ad,
    ad: { firstLine: AD_LINE, footer: adFooter(deps.senderName) },
    media: row.media_id
      ? { id: row.media_id, kind: row.media_kind!, type: row.media_type!, fileName: row.media_file_name!, sizeBytes: row.media_size_bytes! }
      : null,
    picked: {
      customers: viewer.showsCustomers ? await pickedCustomers(deps.db, audience.customerIds) : null,
      leads: viewer.showsLeads ? await pickedLeads(deps.db, audience.leadIds) : null,
    },
    groupNameAllowed: singleGroupId(audience) !== null,
    quietUntil: open && isQuietTime(start) ? quietEndsAt(start).toISOString() : null,
    count,
    rate: { messages: row.rate_messages, everyMinutes: row.rate_every_minutes },
    dailyLimit: deps.dailyLimit,
    estimatedDays: count ? Math.ceil(count.recipients / deps.dailyLimit) : null,
    savedByUserId: row.saved_by ?? "",
    approvedAt: row.approved_at?.toISOString() ?? null,
    approvedByUserId: row.approved_by,
    lastTest: row.last_test_at && row.last_test_by ? { at: row.last_test_at.toISOString(), toUserId: row.last_test_by } : null,
    testedByYou: testedBy(row, viewer.userId),
    stoppedAt: row.stopped_at?.toISOString() ?? null,
    stoppedByUserId: row.stopped_by,
    filesReady: Boolean(deps.mediaPublicUrl),
  };
}

// ---- Changing a message ----

export type MessageAuditAction =
  | "message-edit"
  | "message-approve"
  | "message-test"
  | "message-stop"
  | "message-resend"
  | "message-delete"
  | "message-opt-out";

/** The security log. Each message entry carries the title, so a deleted message is still named. */
export async function recordMessageAudit(
  db: Queryable,
  at: Date,
  action: MessageAuditAction,
  byUserId: string,
  campaignId: string | null,
  details: Record<string, unknown>,
): Promise<void> {
  await db.query("INSERT INTO audit_log (at, by_user_id, action, campaign_id, details) VALUES ($1, $2, $3, $4, $5::text::jsonb)", [
    at,
    byUserId,
    action,
    campaignId,
    JSON.stringify(details),
  ]);
}

export function filesOff(): AppError {
  return new AppError(503, "Files can't be attached on this server yet", "FILES_OFF");
}

const FILE_ERRORS: Record<FileProblem, [status: number, message: string, code: string]> = {
  "unsupported-type": [415, "Pictures (JPEG or PNG), videos (MP4) and PDFs only", "UNSUPPORTED_FILE"],
  empty: [400, "The file is empty", "EMPTY_FILE"],
  "too-large": [413, "The file is too large: pictures up to 5 MB, videos and PDFs up to 16 MB", "FILE_TOO_LARGE"],
  "not-what-it-says": [400, "The file isn't the kind of file it says it is", "FILE_NOT_WHAT_IT_SAYS"],
};

export function fileError(problem: FileProblem): AppError {
  const [status, message, code] = FILE_ERRORS[problem];
  return new AppError(status, message, code);
}

async function mustExist(db: Queryable, sql: string, ids: string[], what: string): Promise<void> {
  if (ids.length === 0) return;
  const { rows } = await db.query<{ n: number }>(sql, [ids]);
  if (rows[0].n !== ids.length) throw new NotFoundError(what);
}

/**
 * Changing who's picked by hand needs a role that sees them. Only people and groups added now must
 * exist: one removed since it was saved stays harmless (the queue skips it).
 */
async function checkAudienceChange(db: Queryable, viewer: MessagesViewer, before: Audience, after: Audience): Promise<void> {
  const added = (next: string[], prev: string[]) => next.filter((id) => !prev.includes(id));
  const changed = (next: string[], prev: string[]) => next.length !== prev.length || added(next, prev).length > 0;
  if (changed(after.customerIds, before.customerIds) && !viewer.showsCustomers) throw noAccess();
  if (changed(after.leadIds, before.leadIds) && !viewer.showsLeads) throw noAccess();
  await mustExist(db, "SELECT count(*)::int AS n FROM customers WHERE id = ANY($1::uuid[])", added(after.customerIds, before.customerIds), "Customer");
  await mustExist(
    db,
    "SELECT count(*)::int AS n FROM leads WHERE id = ANY($1::uuid[]) AND NOT archived AND removed_at IS NULL",
    added(after.leadIds, before.leadIds),
    "Lead",
  );
  await mustExist(db, "SELECT count(*)::int AS n FROM groups WHERE id = ANY($1::uuid[]) AND removed_at IS NULL", added(after.groupIds, before.groupIds), "Group");
}

interface OpenRow extends AudienceColumns {
  title: string;
  message: string;
  is_ad: boolean;
  status: MessageStatus;
  send_at: Date | null;
  media_id: string | null;
  template_name: string | null;
}

/** A message that can still change, locked for the change. Nothing changes once sending starts. */
async function openMessage(db: Queryable, id: string): Promise<OpenRow> {
  const { rows } = await db.query<OpenRow>(
    `SELECT c.title, c.message, c.is_ad, c.status, c.send_at, c.media_id, c.template_name, ${AUDIENCE_COLUMNS}
     FROM campaigns c WHERE c.id = $1 AND c.kind = 'custom' FOR UPDATE`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Message");
  if (!OPEN_STATUSES.includes(row.status)) throw new AppError(409, "This message can't change once sending starts", "MESSAGE_SENT");
  return row;
}

interface Leftovers {
  templateName: string | null;
  mediaId: string | null;
}

/** After a change: the old text's template (at WhatsApp too), and a file nothing uses any more. */
async function dropLeftovers(deps: MessagesDeps, leftovers: Leftovers): Promise<void> {
  if (deps.zernio) await discardTemplate({ db: deps.db, zernio: deps.zernio, now: deps.now }, leftovers.templateName);
  await removeMediaIfUnused(deps.db, deps.mediaDir, leftovers.mediaId);
}

export interface NewMessageInput {
  title: string;
  /** People picked on another screen (the leads board's "Send a message"). */
  customerIds?: string[];
  leadIds?: string[];
}

/** A new, empty draft: an advertisement, to go as soon as it's approved. */
export async function createMessage(deps: MessagesDeps, viewer: MessagesViewer, input: NewMessageInput): Promise<MessageDto> {
  const audience = normalizeAudience({ ...EMPTY_AUDIENCE, customerIds: input.customerIds ?? [], leadIds: input.leadIds ?? [] });
  await checkAudienceChange(deps.db, viewer, EMPTY_AUDIENCE, audience);
  const now = deps.now();
  const { rows } = await deps.db.query<{ id: string }>(
    `INSERT INTO campaigns (kind, title, message, audience_kind, audience_customer_ids, audience_lead_ids, saved_by, created_at, updated_at)
     VALUES ('custom', $1, '', 'mixed', $2::uuid[], $3::uuid[], $4, $5, $5) RETURNING id`,
    [input.title, audience.customerIds, audience.leadIds, viewer.userId, now],
  );
  return getMessage(deps, viewer, rows[0].id);
}

export interface MessagePatch {
  title?: string;
  message?: string;
  isAd?: boolean;
  audience?: Audience;
  /** An ISO time, or null for "as soon as it's approved". */
  sendAt?: string | null;
  /** Takes the file off. */
  removeMedia?: true;
}

/**
 * Saves the editor. What WhatsApp reviews (the text, the advertisement switch, the file) going new
 * sends it back to writing. New people or a new time after approval send it back to approval.
 */
export async function updateMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string, patch: MessagePatch): Promise<MessageDto> {
  const now = deps.now();
  const leftovers = await deps.db.transaction(async (tx): Promise<Leftovers> => {
    const current = await openMessage(tx, id);
    const message = patch.message?.trim();
    const textChanged = message !== undefined && message !== current.message;
    const adChanged = patch.isAd !== undefined && patch.isAd !== current.is_ad;
    const fileRemoved = patch.removeMedia === true && current.media_id !== null;
    const contentChanged = textChanged || adChanged || fileRemoved;

    const before = audienceOf(current);
    const audience = patch.audience ? normalizeAudience(patch.audience) : null;
    if (audience) await checkAudienceChange(tx, viewer, before, audience);
    const audienceChanged = audience !== null && !sameAudience(audience, before);

    const sendAt = patch.sendAt === undefined ? undefined : patch.sendAt === null ? null : new Date(patch.sendAt);
    if (sendAt && sendAt <= now) throw new AppError(400, "That time has passed; pick a later one", "SEND_TIME_PASSED");
    const timeChanged = sendAt !== undefined && sendAt?.getTime() !== current.send_at?.getTime();

    // {שם הקבוצה} is filled only for one trip or group: once WhatsApp has the text, the audience stays one.
    const text = message ?? current.message;
    if (audience && !contentChanged && current.status !== "draft" && singleGroupId(audience) === null && text.includes(MESSAGE_TOKENS.groupName)) {
      throw new AppError(400, "The group's name needs a message to one trip or group", "PLACEHOLDER_NOT_ALLOWED");
    }

    const status: MessageStatus = contentChanged
      ? "draft"
      : (audienceChanged || timeChanged) && current.status === "scheduled"
        ? "awaiting-approval"
        : current.status;
    // A time that came while it was scheduled means nothing once it waits again: it goes as soon as it's approved.
    const leftSchedule = current.status === "scheduled" && status !== "scheduled";
    const nextSendAt = sendAt !== undefined ? sendAt : leftSchedule && current.send_at && current.send_at <= now ? null : current.send_at;

    await tx.query(
      `UPDATE campaigns SET
         title = COALESCE($2, title),
         message = COALESCE($3, message),
         is_ad = COALESCE($4, is_ad),
         audience_all_customers = COALESCE($5, audience_all_customers),
         audience_group_ids = COALESCE($6::uuid[], audience_group_ids),
         audience_lead_statuses = COALESCE($7::text[], audience_lead_statuses),
         audience_customer_ids = COALESCE($8::uuid[], audience_customer_ids),
         audience_lead_ids = COALESCE($9::uuid[], audience_lead_ids),
         send_at = $10,
         media_id = CASE WHEN $11 THEN NULL ELSE media_id END,
         status = $12,
         template_name = CASE WHEN $13 THEN NULL ELSE template_name END,
         approved_at = CASE WHEN $12 IN ('draft', 'in-review', 'awaiting-approval') THEN NULL ELSE approved_at END,
         approved_by = CASE WHEN $12 IN ('draft', 'in-review', 'awaiting-approval') THEN NULL ELSE approved_by END,
         saved_by = $14, updated_at = $15
       WHERE id = $1`,
      [
        id,
        patch.title ?? null,
        message ?? null,
        patch.isAd ?? null,
        audience?.allCustomers ?? null,
        audience?.groupIds ?? null,
        audience?.leadStatuses ?? null,
        audience?.customerIds ?? null,
        audience?.leadIds ?? null,
        nextSendAt,
        fileRemoved,
        status,
        contentChanged,
        viewer.userId,
        now,
      ],
    );
    await recordMessageAudit(tx, now, "message-edit", viewer.userId, id, {
      title: patch.title ?? current.title,
      text: textChanged || adChanged,
      file: fileRemoved,
      audience: audienceChanged,
      time: timeChanged,
    });
    return { templateName: contentChanged ? current.template_name : null, mediaId: fileRemoved ? current.media_id : null };
  });
  await dropLeftovers(deps, leftovers);
  return getMessage(deps, viewer, id);
}

/** Attaches a file, in place of any file it had. The message goes back to writing: WhatsApp reviews the file too. */
export async function attachMedia(
  deps: MessagesDeps,
  viewer: MessagesViewer,
  id: string,
  file: { bytes: Buffer; type: string; fileName: string | undefined },
): Promise<MessageDto> {
  if (!deps.mediaPublicUrl) throw filesOff();
  const now = deps.now();
  // A message that can't change takes no file: nothing is stored for it.
  await openMessage(deps.db, id);
  let media: MediaRow;
  try {
    media = await storeMedia(deps.db, deps.mediaDir, { ...file, createdBy: viewer.userId, now });
  } catch (err) {
    if (err instanceof MediaError) throw fileError(err.problem);
    throw err;
  }
  let leftovers: Leftovers;
  try {
    leftovers = await deps.db.transaction(async (tx): Promise<Leftovers> => {
      const current = await openMessage(tx, id);
      await tx.query(
        `UPDATE campaigns SET media_id = $2, status = 'draft', template_name = NULL, approved_at = NULL, approved_by = NULL,
           saved_by = $3, updated_at = $4
         WHERE id = $1`,
        [id, media.id, viewer.userId, now],
      );
      await recordMessageAudit(tx, now, "message-edit", viewer.userId, id, { title: current.title, file: true });
      return { templateName: current.template_name, mediaId: current.media_id };
    });
  } catch (err) {
    // Sending started meanwhile: the new file isn't used.
    await removeMediaIfUnused(deps.db, deps.mediaDir, media.id);
    throw err;
  }
  await dropLeftovers(deps, leftovers);
  return getMessage(deps, viewer, id);
}

/** Deletes a message nobody approved yet, with its file. The log keeps its title. */
export async function deleteMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<void> {
  const now = deps.now();
  const leftovers = await deps.db.transaction(async (tx): Promise<Leftovers> => {
    const { rows } = await tx.query<{ title: string; status: MessageStatus; template_name: string | null; media_id: string | null }>(
      "SELECT title, status, template_name, media_id FROM campaigns WHERE id = $1 AND kind = 'custom' FOR UPDATE",
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("Message");
    if (!DELETABLE.includes(row.status)) throw new AppError(409, "Only a message that isn't approved yet can be deleted", "CANT_DELETE");
    await recordMessageAudit(tx, now, "message-delete", viewer.userId, null, { title: row.title });
    await tx.query("DELETE FROM campaigns WHERE id = $1", [id]);
    return { templateName: row.template_name, mediaId: row.media_id };
  });
  await dropLeftovers(deps, leftovers);
}

/** A message's file, for the editor's preview. */
export async function messageMedia(db: Queryable, id: string): Promise<MediaRow> {
  const { rows } = await db.query<MediaRow>(
    `SELECT x.id, x.token, x.kind, x.mime_type, x.file_name, x.size_bytes
     FROM campaigns c JOIN message_media x ON x.id = c.media_id
     WHERE c.id = $1 AND c.kind = 'custom'`,
    [id],
  );
  if (!rows[0]) throw new NotFoundError("File");
  return rows[0];
}
```

- [ ] **Step 4: Write the upload helper**

Create `Server/src/domains/dashboard/upload.ts`:

```ts
import express, { type NextFunction, type Request, type Response } from "express";
import { AppError } from "../../lib/errors.js";
import { MEDIA_MAX_BYTES, MEDIA_TYPES } from "../greetings/message-media.js";
import { fileError } from "./messages.service.js";

/**
 * A custom message's file arrives as the request's raw body: its type in Content-Type, its name
 * URI-encoded in X-File-Name (headers carry ASCII only). Pictures, videos and PDFs only, up to 16 MB
 * here; each type's own limit and the first-byte check run when it's stored.
 */
const parseRaw = express.raw({ type: Object.keys(MEDIA_TYPES), limit: MEDIA_MAX_BYTES });

export function rawFile(req: Request, res: Response, next: NextFunction): void {
  parseRaw(req, res, (err?: unknown) => {
    if (!err) return next();
    const status = (err as { status?: unknown }).status;
    next(status === 413 ? fileError("too-large") : new AppError(400, "The file didn't arrive whole; try again", "BAD_UPLOAD"));
  });
}

export interface UploadedFile {
  bytes: Buffer;
  /** Content-Type without its parameters, in lower case. */
  type: string;
  fileName: string | undefined;
}

export function uploadedFile(req: Request): UploadedFile {
  let fileName: string | undefined;
  const header = req.get("X-File-Name");
  if (header) {
    try {
      fileName = decodeURIComponent(header);
    } catch {
      fileName = undefined;
    }
  }
  return {
    // A type the parser doesn't take leaves no body: the type check then refuses it.
    bytes: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
    type: (req.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase(),
    fileName,
  };
}
```

- [ ] **Step 5: Add the checks**

In `Server/src/domains/dashboard/dashboard.validator.ts`, add the import after the `lead-status-mirror.js` import:

```ts
import { LEAD_STATUSES as AUDIENCE_LEAD_STATUSES } from "../greetings/audience.js";
```

and at the end of the file:

```ts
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

/** The editor's save. The text is at most 1,000 characters, so it stays within WhatsApp's 1,024 with the advertisement line. */
export const MessagePatchSchema = z
  .object({
    title: MessageTitle.optional(),
    message: z.string().max(1000).optional(),
    isAd: z.boolean().optional(),
    audience: AudienceSchema.optional(),
    sendAt: z.string().datetime({ offset: true }).nullable().optional(),
    removeMedia: z.literal(true).optional(),
  })
  .strict();

export const AudienceCountSchema = z.object({ audience: AudienceSchema, message: z.string().max(1000).default("") }).strict();
```

- [ ] **Step 6: Add the routes**

In `Server/src/domains/dashboard/greetings.service.ts`, replace the `WhatsAppStatusDto` interface with:

```ts
/** How the WhatsApp connection stands, for the screens. */
export interface WhatsAppStatusDto {
  /** Zernio is set up: greetings can go for review, and tests go out. */
  connected: boolean;
  /** Approved greetings actually go out (GREETINGS_ENABLED on the Zernio channel). */
  sending: boolean;
  /** Different numbers a day the sending number may start chats with (GREETINGS_DAILY_LIMIT). */
  dailyLimit: number;
  /** Files can be attached to custom messages (MEDIA_PUBLIC_URL is set). */
  filesReady: boolean;
}
```

In `Server/src/domains/dashboard/dashboard.routes.ts`:

1. Add these imports after the `zernio.client.js` import:

```ts
import { sendMediaFile } from "../greetings/message-media.js";
```

and after the `mentions.service.js` import:

```ts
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
```

and after the `overview.service.js` import:

```ts
import { rawFile, uploadedFile } from "./upload.js";
```

2. Add `AudienceCountSchema`, `MessagePatchSchema` and `NewMessageSchema` to the `dashboard.validator.js` import list, in alphabetical order with the others.

3. Add to `DashboardOptions`, after `whatsapp`:

```ts
  /** Custom messages: the daily limit, where files are kept and served from, and the advertisement's sender. Tests pass their own. */
  messages?: { dailyLimit: number; mediaDir: string; mediaPublicUrl: string | undefined; senderName: string };
```

4. After `whatsappFromEnv`, add:

```ts
const messagesFromEnv: NonNullable<DashboardOptions["messages"]> = {
  dailyLimit: env.GREETINGS_DAILY_LIMIT,
  mediaDir: env.MESSAGE_MEDIA_DIR,
  mediaPublicUrl: env.MEDIA_PUBLIC_URL,
  senderName: env.MESSAGES_SENDER_NAME,
};
```

5. In `createDashboardRouter`, after `const mirror = …`:

```ts
  const messages = options.messages ?? messagesFromEnv;
```

and after the `greetings` helper:

```ts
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
```

6. Replace the `/greetings/whatsapp` route with:

```ts
  router.get("/greetings/whatsapp", requireAccess("greetings", "view"), (_req, res) => {
    const status: WhatsAppStatusDto = {
      connected: whatsapp.zernio() !== null,
      sending: whatsapp.sending(),
      dailyLimit: messages.dailyLimit,
      filesReady: Boolean(messages.mediaPublicUrl),
    };
    sendData(res, status);
  });
```

7. After the `/birthdays/overview` route, add:

```ts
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
```

- [ ] **Step 7: Run the tests and see them pass**

Run: `npx vitest run src/domains/dashboard`
Expected: PASS.

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add Server/src/domains/dashboard/messages.service.ts Server/src/domains/dashboard/upload.ts Server/src/domains/dashboard/dashboard.validator.ts Server/src/domains/dashboard/dashboard.routes.ts Server/src/domains/dashboard/greetings.service.ts Server/src/domains/dashboard/messages.routes.test.ts Server/src/domains/dashboard/dashboard.routes.test.ts
git commit -m "feat(messages): write custom messages on the dashboard: people, text, file and time

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Review, test, approve, stop and send again

**Files:**
- Create: `Server/src/domains/dashboard/messages.steps.ts`
- Modify: `Server/src/domains/dashboard/greetings.service.ts` (share the test and error helpers)
- Modify: `Server/src/domains/dashboard/dashboard.routes.ts` (five routes)
- Test: `Server/src/domains/dashboard/messages.routes.test.ts` (a new `describe` block)

**Interfaces:**
- Consumes:
  - From Task 12: `messageRow`, `audienceOf`, `countAudience`, `testedBy`, `getMessage`, `recordMessageAudit`, `filesOff`, `type MessageRow`, `type MessageDto`, `type MessagesDeps`, `type MessagesViewer`, `type MessageStatus`.
  - From Task 7: `customTemplateText`, `adFooter`, and `submitTemplate` with `header` and `footer`.
  - From Task 4: `isEmptyAudience`, `singleGroupId`. From Task 3: `optedOutNumbers`, `optOut`, `optIn`. From Task 5: `mediaLink`.
  - From Task 9: `SenderDeps` with `quiet`, `dailyLimit` and `mediaLink`; `runGreetingsTick`.
  - Existing: `discardTemplate`, `TEMPLATE_EXAMPLES`, `templateParams`, `templateProblem` (whatsapp-templates.ts).
- Produces:
  - In `greetings.service.ts`, now exported: `problemError(problem)`, `whatsappOff()`, `whatsappFailed(err)`, `TEST_COOLDOWN_MS`, `TESTS_PER_DAY`, and `testNumber(deps: { db: Queryable; isAllowed: (msisdn: string) => boolean }, userId: string): Promise<string>`. The ten tests a day count holiday and message tests together.
  - In `messages.steps.ts`: `submitMessage`, `sendMessageTest`, `approveMessage`, `stopMessage`, `resendFailed`, each `(deps: MessagesDeps, viewer: MessagesViewer, id: string) => Promise<MessageDto>`.
  - Routes, all with full Greetings access: `POST /messages/:id/submit`, `/test`, `/approve`, `/stop`, `/resend-failed`.
  - Error codes: `WRONG_STAGE`, `EMPTY_MESSAGE`, `EMPTY_AUDIENCE` (400; at approval it means nobody would get it now), `CHANGED_MEANWHILE`, `NOT_REVIEWED`, `NEEDS_TEST`, `SEND_TIME_PASSED` (409 at approval), `TEST_LIMIT`, `TEST_TOO_SOON`, `NOT_SENDING`, `NOTHING_TO_RESEND`, plus the holiday ones (`WHATSAPP_NOT_CONNECTED`, `WHATSAPP_ERROR`, `NO_TEST_NUMBER`, `NUMBER_NOT_ALLOWED`, the template problems).
  - Audit actions `message-test` `{ title, to }`, `message-approve` `{ title, recipients }`, `message-stop` `{ title, cancelled }`, `message-resend` `{ title, count }`.

Two choices here go past the spec's wording, deliberately:
- **Stop** works on a scheduled message as well as one that's sending.
- **Send again** works while sending and once completed, not on a stopped message.

- [ ] **Step 1: Write the failing tests**

In `Server/src/domains/dashboard/messages.routes.test.ts`, add `import { createHmac, randomUUID } from "node:crypto";` as the first import, and add these imports after the `zernio.client.js` import:

```ts
import { zernioChannel } from "../greetings/greetings.channels.js";
import { runGreetingsTick } from "../greetings/greetings.cron.js";
import { optIn, optOut } from "../greetings/opt-outs.js";
import type { SenderDeps } from "../greetings/outbox.sender.js";
import { applyTemplateStatus, refreshWaitingTemplates } from "../greetings/whatsapp-templates.js";
import { createZernioWebhookRouter } from "../greetings/zernio.webhook.js";
```

Then add at the end of the file:

```ts
describe("sending a custom message", () => {
  const WEBHOOK_SECRET = "zernio-test-secret";

  const approveAll = async () => {
    for (const template of zernio.templates.values()) template.status = "APPROVED";
    await refreshWaitingTemplates({ db, zernio, now: () => clock });
  };
  /** The minute's run, as the server makes it, through the fake Zernio. */
  const tick = (overrides: Partial<SenderDeps> = {}) =>
    runGreetingsTick({
      db,
      channel: zernioChannel(zernio),
      isAllowed: () => true,
      maxPerRun: 10,
      pacingMs: 0,
      now: () => clock,
      sleep: async () => {},
      quiet: () => false,
      dailyLimit: 250,
      mediaLink: (token) => `${MEDIA_URL}/${token}`,
      ...overrides,
    });
  const deliver = (event: object) => {
    const server = express();
    server.use(
      "/api/zernio",
      express.raw({ type: "application/json" }),
      createZernioWebhookRouter({ db: async () => db, secret: () => WEBHOOK_SECRET, accountId: () => "acc-1", now: () => clock }),
    );
    const body = JSON.stringify({ id: randomUUID(), account: { accountId: "acc-1" }, ...event });
    return request(server)
      .post("/api/zernio/webhook")
      .set("Content-Type", "application/json")
      .set("X-Zernio-Signature", createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex"))
      .send(body);
  };
  /** Written, reviewed, tested and approved by Ronit: it goes at the next run. */
  async function approvedMessage(audience: object): Promise<string> {
    const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience }).expect(200);
    await post(ronit, `/messages/${id}/submit`).expect(200);
    await approveAll();
    await post(ronit, `/messages/${id}/test`).expect(200);
    await post(ronit, `/messages/${id}/approve`).expect(200);
    return id;
  }

  beforeEach(async () => {
    // Tests go to your own WhatsApp.
    await post(ronit, "/users/me", { name: "רונית", whatsappPhone: "050-111-2233" }).expect(200);
  });

  it("is reviewed with its file, tested, approved, sent and tracked", async () => {
    const { id } = (await post(shira, "/messages", { title: "הרשמה לאומן" }).expect(201)).body.data;
    const at = (step = "") => `/messages/${id}${step}`;

    // What WhatsApp would refuse is caught before it goes.
    expect((await post(ronit, at("/submit")).expect(400)).body.code).toBe("EMPTY_MESSAGE");
    await post(ronit, at(), { message: "{שם פרטי}, נפתחה הרשמה לאומן!" }).expect(200);
    expect((await post(ronit, at("/submit")).expect(400)).body.code).toBe("EMPTY_AUDIENCE");
    await post(ronit, at(), { isAd: false, audience: { ...NOBODY, customerIds: [sara], leadStatuses: ["new"] } }).expect(200);
    expect((await post(ronit, at("/submit")).expect(400)).body.code).toBe("STARTS_WITH_PLACEHOLDER");
    // An advertisement opens with פרסומת, so the name can open the office's own text.
    await post(ronit, at(), { isAd: true }).expect(200);
    await upload(ronit, id, PNG, "image/png").expect(200);
    const { rows: files } = await db.query<{ token: string }>("SELECT token FROM message_media");
    const link = `${MEDIA_URL}/${files[0]!.token}`;

    const inReview = (await post(ronit, at("/submit")).expect(200)).body.data;
    expect(inReview).toMatchObject({ status: "in-review", stage: "review", template: { status: "PENDING", reason: null } });
    const [template] = [...zernio.templates.values()];
    expect(template).toMatchObject({
      language: "he",
      body: "פרסומת\n{{1}}, נפתחה הרשמה לאומן!",
      examples: ["שרה"],
      header: { kind: "image", sampleLink: link },
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NOT_REVIEWED");

    await approveAll();
    expect((await get(shira, at()).expect(200)).body.data).toMatchObject({ status: "awaiting-approval", stage: "approve", template: { status: "APPROVED" } });
    // Approving needs your own test of this very text and file.
    expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
    const tested = (await post(ronit, at("/test")).expect(200)).body.data;
    expect(tested).toMatchObject({ lastTest: { at: clock.toISOString(), toUserId: ronit.id }, testedByYou: true });
    // The approved text and file, with a sample name: no customer's details.
    expect(zernio.sent).toEqual([{ to: "972501112233", name: template!.name, language: "he", params: ["שרה"], headerLink: link }]);
    expect((await post(ronit, at("/test")).expect(429)).body.code).toBe("TEST_TOO_SOON");
    // Ronit's test is hers: Shira needs her own before she approves.
    expect((await post(shira, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");

    const approved = (await post(ronit, at("/approve")).expect(200)).body.data;
    expect(approved).toMatchObject({ status: "scheduled", stage: "track", approvedByUserId: ronit.id, sendAt: clock.toISOString() });

    // The next minute's run sends it as the approved template, with the file, once per person.
    await tick();
    const sends = zernio.sent.slice(1).sort((a, b) => a.to.localeCompare(b.to));
    expect(sends).toEqual([
      { to: "972501111111", name: template!.name, language: "he", params: ["שרה"], headerLink: link },
      { to: "972505555555", name: template!.name, language: "he", params: ["אבי"], headerLink: link },
    ]);
    const { rows: sent } = await db.query<{ provider_message_id: string }>(
      "SELECT provider_message_id FROM messages WHERE campaign_id = $1 ORDER BY to_phone",
      [id],
    );
    await deliver({ event: "message.read", message: { platformMessageId: sent[0]!.provider_message_id } }).expect(200);
    await tick();
    expect((await get(shira, at()).expect(200)).body.data).toMatchObject({
      status: "completed",
      count: null,
      stats: { waiting: 0, sent: 2, delivered: 1, read: 1, failed: 0, skipped: 0 },
    });
    // The test and the approval are in the security log, by title.
    const { rows: log } = await db.query<{ action: string; details: object }>(
      "SELECT action, details FROM audit_log WHERE campaign_id = $1 AND action IN ('message-test', 'message-approve') ORDER BY action",
      [id],
    );
    expect(log).toEqual([
      { action: "message-approve", details: { title: "הרשמה לאומן", recipients: 2 } },
      { action: "message-test", details: { title: "הרשמה לאומן", to: "0501112233" } },
    ]);
  });

  it("never pairs a template with a message that changed while it went for review", async () => {
    const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}!", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
    connected = null;
    expect((await post(shira, `/messages/${id}/submit`).expect(503)).body.code).toBe("WHATSAPP_NOT_CONNECTED");
    connected = zernio;

    const create = zernio.createTemplate;
    zernio.createTemplate = async (draft) => {
      // Another tab turns the advertisement switch off while WhatsApp is asked.
      await db.query("UPDATE campaigns SET is_ad = false WHERE id = $1", [id]);
      return create(draft);
    };
    expect((await post(shira, `/messages/${id}/submit`).expect(409)).body.code).toBe("CHANGED_MEANWHILE");
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "draft", template: null });
    expect(zernio.templates.size).toBe(0);
  });

  it("goes on to approval when WhatsApp's verdict comes before the review is recorded", async () => {
    const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
    // WhatsApp's webhook approves the template the moment it's stored, before the message is marked
    // in review. Nothing would move the message on after that, so the submit itself must see it.
    const original = db.query;
    db.query = (async (text: string, values?: unknown[]) => {
      const result = await original.call(db, text, values);
      if (text.trimStart().startsWith("INSERT INTO whatsapp_templates")) await applyTemplateStatus(db, String(values?.[0]), "APPROVED", "NONE", clock);
      return result;
    }) as typeof db.query;
    try {
      expect((await post(shira, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({
        status: "awaiting-approval",
        stage: "approve",
        template: { status: "APPROVED" },
      });
    } finally {
      db.query = original;
    }
  });

  it("approves only after a test that went, in time, and when someone would get it", async () => {
    const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
    const at = (step = "") => `/messages/${id}${step}`;
    await post(ronit, at(), { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] }, sendAt: "2026-12-08T10:10:00.000Z" }).expect(
      200,
    );
    await post(ronit, at("/submit")).expect(200);
    await approveAll();

    // A test WhatsApp didn't take is no test.
    const send = zernio.sendTemplate;
    zernio.sendTemplate = async () => {
      throw new Error("connection reset");
    };
    expect((await post(ronit, at("/test")).expect(502)).body.code).toBe("WHATSAPP_ERROR");
    zernio.sendTemplate = send;
    expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
    clock = new Date(clock.getTime() + 31_000);
    await post(ronit, at("/test")).expect(200);

    // Sara asked to stop meanwhile: nobody would get it.
    await optOut(db, "0501111111", "replied-stop", null, clock);
    expect((await post(ronit, at("/approve")).expect(400)).body.code).toBe("EMPTY_AUDIENCE");
    await optIn(db, "0501111111", clock);

    // Its time came while it waited: it needs a new one.
    clock = new Date("2026-12-08T10:11:00Z");
    expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("SEND_TIME_PASSED");
    await post(ronit, at(), { sendAt: "2026-12-08T10:30:00.000Z" }).expect(200);
    expect((await post(ronit, at("/approve")).expect(200)).body.data).toMatchObject({ status: "scheduled", sendAt: "2026-12-08T10:30:00.000Z" });

    // Ten tests a day, holiday greetings' and messages' together: two of today's were this message's.
    for (let i = 0; i < 8; i += 1) await db.query("INSERT INTO audit_log (at, by_user_id, action) VALUES ($1, $2, 'greeting-test')", [clock, ronit.id]);
    clock = new Date(clock.getTime() + 31_000);
    expect((await post(ronit, at("/test")).expect(429)).body.code).toBe("TEST_LIMIT");
  });

  it("stops: whatever hasn't gone out is cancelled", async () => {
    const id = await approvedMessage({ ...NOBODY, allCustomers: true });
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("WRONG_STAGE");
    // One goes out; the other is still waiting when Shira stops it.
    await tick({ maxPerRun: 1 });
    const stopped = (await post(shira, `/messages/${id}/stop`).expect(200)).body.data;
    expect(stopped).toMatchObject({ status: "stopped", stage: "track", stoppedByUserId: shira.id, stats: { waiting: 0, sent: 1, skipped: 1 } });
    await tick();
    // Ronit's test and the one that went before the stop.
    expect(zernio.sent).toHaveLength(2);
    expect((await post(shira, `/messages/${id}/stop`).expect(409)).body.code).toBe("NOT_SENDING");
    expect((await post(shira, `/messages/${id}`, { title: "אחר" }).expect(409)).body.code).toBe("MESSAGE_SENT");
  });

  it("sends again to the ones that failed, except where it can't help", async () => {
    const noa = await customer("נועה", "0503333333");
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara, dana, noa] });
    await tick();
    expect(zernio.sent).toHaveLength(4);
    // Sara's failed for a reason that can pass, Dana isn't on WhatsApp, and Noa asked to stop after hers failed.
    const fail = (phone: string, failure: string) =>
      db.query("UPDATE messages SET status = 'failed', failure = $2 WHERE campaign_id = $1 AND to_phone = $3", [id, failure, phone]);
    await fail("972501111111", "meta:131000");
    await fail("972502222222", "invalid-number");
    await fail("972503333333", "meta:131000");
    await optOut(db, "0503333333", "replied-stop", null, clock);
    await tick();
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "completed", stats: { failed: 3 } });

    const again = (await post(shira, `/messages/${id}/resend-failed`).expect(200)).body.data;
    expect(again).toMatchObject({ status: "sending", stats: { waiting: 1, failed: 2 } });
    await tick();
    expect(zernio.sent).toHaveLength(5);
    expect(zernio.sent.at(-1)).toMatchObject({ to: "972501111111", params: ["שרה"] });
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "completed", stats: { sent: 1, failed: 2 } });
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
    const { rows } = await db.query<{ details: object }>("SELECT details FROM audit_log WHERE action = 'message-resend'");
    expect(rows).toEqual([{ details: { title: "עדכון", count: 1 } }]);
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domains/dashboard/messages.routes.test.ts`
Expected: FAIL. The new block's calls to `/submit` answer 404; Task 12's tests still pass.

- [ ] **Step 3: Share the holiday greetings' helpers**

In `Server/src/domains/dashboard/greetings.service.ts`:

1. Replace `problemError`, `whatsappOff`, `whatsappFailed`, `TEST_COOLDOWN_MS` and `TESTS_PER_DAY` (from `function problemError` through `const TESTS_PER_DAY = 10;`) with:

```ts
export function problemError(problem: string): AppError {
  return new AppError(400, `The text can't go to WhatsApp as it is: ${problem}`, problem.toUpperCase().replace(/-/g, "_"));
}

export function whatsappOff(): AppError {
  return new AppError(503, "WhatsApp isn't connected on this server yet", "WHATSAPP_NOT_CONNECTED");
}

/** Zernio's answer stays in the server's log; the screen gets its code only. */
export function whatsappFailed(err: unknown): AppError {
  logger.warn({ err }, "Zernio refused a greeting call");
  const code = err instanceof ZernioError ? err.code : "UNKNOWN";
  return new AppError(502, `WhatsApp didn't take it (${code})`, "WHATSAPP_ERROR");
}

/**
 * Each test is a real WhatsApp message, and Meta charges for it: one per greeting or message every
 * 30 seconds, and ten a day per person, holiday greetings and custom messages together.
 */
export const TEST_COOLDOWN_MS = 30_000;
export const TESTS_PER_DAY = 10;
```

2. Replace `testNumber` with:

```ts
/** The signed-in person's WhatsApp number for tests, or an error saying what's missing. */
export async function testNumber(deps: { db: Queryable; isAllowed: (msisdn: string) => boolean }, userId: string): Promise<string> {
  const { rows } = await deps.db.query<{ whatsapp_phone: string | null }>("SELECT whatsapp_phone FROM staff_users WHERE id = $1", [userId]);
  const phone = rows[0]?.whatsapp_phone;
  if (!phone) throw new AppError(400, "Add your WhatsApp number to your details first", "NO_TEST_NUMBER");
  if (!deps.isAllowed(phone)) throw new AppError(400, "Your number isn't open for WhatsApp sends on this server", "NUMBER_NOT_ALLOWED");
  return phone;
}
```

3. In `sendCampaignTest`, replace `const phone = await testNumber(deps, viewer);` with:

```ts
  const phone = await testNumber(deps, viewer.user.id);
```

and replace the count's SQL string `"SELECT count(*)::int AS n FROM audit_log WHERE action = 'greeting-test' AND by_user_id = $1 AND at > $2"` with:

```ts
    "SELECT count(*)::int AS n FROM audit_log WHERE action IN ('greeting-test', 'message-test') AND by_user_id = $1 AND at > $2",
```

- [ ] **Step 4: Write the steps**

Create `Server/src/domains/dashboard/messages.steps.ts`:

```ts
import { AppError, NotFoundError } from "../../lib/errors.js";
import { isEmptyAudience, singleGroupId } from "../greetings/audience.js";
import { adFooter, customTemplateText } from "../greetings/custom-text.js";
import type { MessageToken } from "../greetings/greetings.tokens.js";
import { mediaLink } from "../greetings/message-media.js";
import { optedOutNumbers } from "../greetings/opt-outs.js";
import { discardTemplate, submitTemplate, TEMPLATE_EXAMPLES, templateParams, templateProblem } from "../greetings/whatsapp-templates.js";
import { localPhone } from "./dashboard.format.js";
import { problemError, testNumber, TEST_COOLDOWN_MS, TESTS_PER_DAY, whatsappFailed, whatsappOff } from "./greetings.service.js";
import {
  audienceOf,
  countAudience,
  filesOff,
  getMessage,
  messageRow,
  recordMessageAudit,
  testedBy,
  type MessageDto,
  type MessageRow,
  type MessagesDeps,
  type MessagesViewer,
  type MessageStatus,
} from "./messages.service.js";

/**
 * A custom message's steps after writing: WhatsApp's review of its text and file, a test to the
 * approver's own WhatsApp, the approval, and stopping or sending again once it goes out.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 1.
 */

/** The placeholders a message may hold: the group's name only when it goes to one trip or group. */
function tokensFor(row: MessageRow): MessageToken[] {
  return singleGroupId(audienceOf(row)) ? ["firstName", "groupName"] : ["firstName"];
}

/** The file's public link, which WhatsApp fetches; there is none without MEDIA_PUBLIC_URL. */
function fileLink(deps: MessagesDeps, token: string): string {
  const link = mediaLink(deps.mediaPublicUrl, token);
  if (!link) throw filesOff();
  return link;
}

function nobody(): AppError {
  return new AppError(400, "Nobody would get this message", "EMPTY_AUDIENCE");
}

/** Sends the text, its file and the advertisement lines to WhatsApp for review. Meta usually answers within minutes, at most a day. */
export async function submitMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const zernio = deps.zernio;
  if (!zernio) throw whatsappOff();
  const row = await messageRow(deps.db, id);
  if (row.status !== "draft") throw new AppError(409, "This message isn't being written", "WRONG_STAGE");
  if (!row.message.trim()) throw new AppError(400, "A message needs some text", "EMPTY_MESSAGE");
  if (isEmptyAudience(audienceOf(row))) throw nobody();
  const sourceText = customTemplateText(row.message, row.is_ad);
  const problem = templateProblem(sourceText, tokensFor(row));
  if (problem) throw problemError(problem);
  const header = row.media_id ? { kind: row.media_kind!, mediaId: row.media_id, sampleLink: fileLink(deps, row.media_token!) } : undefined;

  const templates = { db: deps.db, zernio, now: deps.now };
  let template;
  try {
    template = await submitTemplate(
      { ...templates, language: deps.language },
      {
        purpose: "custom",
        sourceText,
        nameBase: "message",
        createdBy: viewer.userId,
        header,
        footer: row.is_ad ? adFooter(deps.senderName) : undefined,
      },
    );
  } catch (err) {
    throw whatsappFailed(err);
  }
  // Only if the message is still the one that went for review: a change meanwhile makes this
  // template no use, and it must never end up beside another text or file. The stage comes from the
  // template as it stands now, not as Zernio first answered: WhatsApp's verdict can arrive on the
  // webhook before this line, and nothing would move the message on after it.
  const { rows: claimed } = await deps.db.query(
    `UPDATE campaigns c
     SET template_name = t.name, updated_at = $3,
       status = CASE t.status WHEN 'APPROVED' THEN 'awaiting-approval' WHEN 'REJECTED' THEN 'draft' ELSE 'in-review' END
     FROM whatsapp_templates t
     WHERE t.name = $2 AND c.id = $1 AND c.kind = 'custom' AND c.status = 'draft' AND c.message = $4 AND c.is_ad = $5
       AND c.media_id IS NOT DISTINCT FROM $6::uuid
     RETURNING c.id`,
    [id, template.name, deps.now(), row.message, row.is_ad, row.media_id],
  );
  if (claimed.length === 0) {
    await discardTemplate(templates, template.name);
    throw new AppError(409, "The message changed while it went for review; send it again", "CHANGED_MEANWHILE");
  }
  await discardTemplate(templates, row.template_name);
  return getMessage(deps, viewer, id);
}

/**
 * Sends the message, as WhatsApp approved it, to the signed-in person's own WhatsApp: the approved
 * text and file with a sample name and the group's name, never a customer's details. Only while it
 * waits to go out. Approving needs one. Each test is counted and logged, with the number, before it goes.
 */
export async function sendMessageTest(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const zernio = deps.zernio;
  if (!zernio) throw whatsappOff();
  const row = await messageRow(deps.db, id);
  if (row.status !== "awaiting-approval" && row.status !== "scheduled") {
    throw new AppError(409, "Tests go out while a message waits to be sent", "WRONG_STAGE");
  }
  const templateName = row.template_name;
  if (row.template_status !== "APPROVED" || !templateName) throw new AppError(409, "WhatsApp hasn't approved this message yet", "NOT_REVIEWED");
  const phone = await testNumber(deps, viewer.userId);

  const { rows } = await deps.db.query<{ language: string; tokens: MessageToken[]; header_token: string | null; group_name: string | null }>(
    `SELECT t.language, t.tokens, x.token AS header_token, (SELECT g.name FROM groups g WHERE g.id = $2::uuid) AS group_name
     FROM whatsapp_templates t LEFT JOIN message_media x ON x.id = t.header_media_id
     WHERE t.name = $1`,
    [templateName, singleGroupId(audienceOf(row))],
  );
  const template = rows[0];
  const params = templateParams(template.tokens, {
    firstName: TEMPLATE_EXAMPLES.firstName,
    groupName: template.group_name ?? TEMPLATE_EXAMPLES.groupName,
  });
  if (!params) throw new AppError(400, "A value for the test is missing", "MISSING_VALUE");
  const headerLink = template.header_token ? fileLink(deps, template.header_token) : undefined;

  const now = deps.now();
  const { rows: today } = await deps.db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM audit_log WHERE action IN ('greeting-test', 'message-test') AND by_user_id = $1 AND at > $2",
    [viewer.userId, new Date(now.getTime() - 86_400_000)],
  );
  if (today[0].n >= TESTS_PER_DAY) throw new AppError(429, "That's today's tests", "TEST_LIMIT");
  // Claimed before it's sent, so two at once can't both go out.
  const { rows: claimed } = await deps.db.query(
    "UPDATE campaigns SET last_test_at = $2, last_test_by = $3 WHERE id = $1 AND (last_test_at IS NULL OR last_test_at <= $4) RETURNING id",
    [id, now, viewer.userId, new Date(now.getTime() - TEST_COOLDOWN_MS)],
  );
  if (claimed.length === 0) throw new AppError(429, "A test just went out; wait a moment", "TEST_TOO_SOON");
  // In the log before it goes: a send that times out after reaching WhatsApp still counts and shows.
  await recordMessageAudit(deps.db, now, "message-test", viewer.userId, id, { title: row.title, to: localPhone(phone) });
  try {
    await zernio.sendTemplate({ to: phone, name: templateName, language: template.language, params, ...(headerLink ? { headerLink } : {}) });
  } catch (err) {
    // A test that didn't go is no test: it can't approve the message.
    await deps.db.query("UPDATE campaigns SET last_test_by = NULL WHERE id = $1 AND last_test_at = $2 AND last_test_by = $3", [id, now, viewer.userId]);
    throw whatsappFailed(err);
  }
  return getMessage(deps, viewer, id);
}

/**
 * The approval: it goes out at its time, or now. Only the text and file WhatsApp approved, only
 * after the approver's own test of them, and only while someone would get it.
 */
export async function approveMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const now = deps.now();
  const row = await messageRow(deps.db, id);
  if (row.status !== "awaiting-approval" || row.template_status !== "APPROVED") {
    throw new AppError(409, "WhatsApp hasn't approved this message yet", "NOT_REVIEWED");
  }
  if (!testedBy(row, viewer.userId)) throw new AppError(409, "Send yourself a test of this message first", "NEEDS_TEST");
  if (row.send_at && row.send_at <= now) throw new AppError(409, "Its time has passed; pick a new one", "SEND_TIME_PASSED");
  const { recipients } = await countAudience(deps.db, audienceOf(row), row.message);
  if (recipients === 0) throw nobody();
  // Checked again in the statement that schedules it: a change landing in between can't leave an
  // unreviewed or untested message scheduled.
  const { rows } = await deps.db.query(
    `UPDATE campaigns c SET status = 'scheduled', send_at = COALESCE(c.send_at, $2), approved_at = $2, approved_by = $3, updated_at = $2
     FROM whatsapp_templates t
     WHERE c.id = $1 AND c.kind = 'custom' AND c.status = 'awaiting-approval'
       AND t.name = c.template_name AND t.status = 'APPROVED'
       AND c.message = $4 AND c.is_ad = $5 AND t.source_text = $6
       AND t.header_media_id IS NOT DISTINCT FROM c.media_id
       AND c.last_test_by = $3 AND c.last_test_at >= t.created_at
       AND (c.send_at IS NULL OR c.send_at > $2)
     RETURNING c.id`,
    [id, now, viewer.userId, row.message, row.is_ad, customTemplateText(row.message, row.is_ad)],
  );
  if (rows.length === 0) throw new AppError(409, "The message changed meanwhile; look at it again", "CHANGED_MEANWHILE");
  await recordMessageAudit(deps.db, now, "message-approve", viewer.userId, id, { title: row.title, recipients });
  return getMessage(deps, viewer, id);
}

/** Stops it: whatever hasn't gone out is cancelled, and the message shows as Stopped. */
export async function stopMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const { rows } = await tx.query<{ title: string; status: MessageStatus }>(
      "SELECT title, status FROM campaigns WHERE id = $1 AND kind = 'custom' FOR UPDATE",
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("Message");
    if (row.status !== "scheduled" && row.status !== "sending") {
      throw new AppError(409, "Only a message waiting to go or going out can be stopped", "NOT_SENDING");
    }
    await tx.query("UPDATE campaigns SET status = 'stopped', stopped_at = $2, stopped_by = $3, updated_at = $2 WHERE id = $1", [id, now, viewer.userId]);
    const { rows: cancelled } = await tx.query(
      "UPDATE messages SET status = 'skipped', failure = 'stopped', updated_at = $2 WHERE campaign_id = $1 AND status = 'queued' RETURNING id",
      [id, now],
    );
    await recordMessageAudit(tx, now, "message-stop", viewer.userId, id, { title: row.title, cancelled: cancelled.length });
  });
  return getMessage(deps, viewer, id);
}

/** Failures that sending again can't fix: the number isn't on WhatsApp, or it blocked the sender. */
const FINAL_FAILURES = ["invalid-number", "blocked"];

/**
 * Puts failed messages back in the queue at the message's pace, except to numbers that aren't on
 * WhatsApp, that blocked the sender, or that have opted out since.
 */
export async function resendFailed(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const { rows } = await tx.query<{ title: string; status: MessageStatus; rate_messages: number; rate_every_minutes: number }>(
      "SELECT title, status, rate_messages, rate_every_minutes FROM campaigns WHERE id = $1 AND kind = 'custom' FOR UPDATE",
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("Message");
    if (row.status !== "sending" && row.status !== "completed") {
      throw new AppError(409, "Only a message that went out can be sent again", "WRONG_STAGE");
    }
    const { rows: failed } = await tx.query<{ id: string; to_phone: string }>(
      `SELECT id, to_phone FROM messages
       WHERE campaign_id = $1 AND status = 'failed' AND (failure IS NULL OR NOT (failure = ANY($2::text[])))
       ORDER BY send_at, id`,
      [id, FINAL_FAILURES],
    );
    const optedOut = await optedOutNumbers(tx);
    const again = failed.filter((message) => !optedOut.has(message.to_phone));
    if (again.length === 0) throw new AppError(409, "None of the failed messages can be sent again", "NOTHING_TO_RESEND");
    for (const [index, message] of again.entries()) {
      const batch = Math.floor(index / row.rate_messages);
      await tx.query("UPDATE messages SET status = 'queued', failure = NULL, claimed_at = NULL, send_at = $2, updated_at = $3 WHERE id = $1", [
        message.id,
        new Date(now.getTime() + batch * row.rate_every_minutes * 60_000),
        now,
      ]);
    }
    await tx.query("UPDATE campaigns SET status = 'sending', completed_at = NULL, updated_at = $2 WHERE id = $1", [id, now]);
    await recordMessageAudit(tx, now, "message-resend", viewer.userId, id, { title: row.title, count: again.length });
  });
  return getMessage(deps, viewer, id);
}
```

- [ ] **Step 5: Add the routes**

In `Server/src/domains/dashboard/dashboard.routes.ts`, add after the `messages.service.js` import:

```ts
import { approveMessage, resendFailed, sendMessageTest, stopMessage, submitMessage } from "./messages.steps.js";
```

and after the `/messages/:id/delete` route:

```ts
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
```

- [ ] **Step 6: Run the tests and see them pass**

Run: `npx vitest run src/domains/dashboard src/domains/greetings`
Expected: PASS, the holiday greetings' tests included.

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add Server/src/domains/dashboard/messages.steps.ts Server/src/domains/dashboard/greetings.service.ts Server/src/domains/dashboard/dashboard.routes.ts Server/src/domains/dashboard/messages.routes.test.ts
git commit -m "feat(messages): review, test, approve, stop and send again

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: The cards' switch, the customer's history and the security log

**Files:**
- Create: `Server/src/domains/dashboard/opt-out.service.ts`
- Modify: `Server/src/domains/dashboard/dashboard.validator.ts` (`OptOutSchema`)
- Modify: `Server/src/domains/dashboard/dashboard.routes.ts` (two routes)
- Modify: `Server/src/domains/dashboard/leads.service.ts` (`messagesOptOut` on `getLead`)
- Modify: `Server/src/domains/dashboard/customers.service.ts` (`messagesOptOut` on `getCustomer`; custom messages in the history)
- Modify: `Server/src/domains/dashboard/greetings.service.ts` (the holiday screens read holiday greetings only)
- Modify: `Server/src/domains/dashboard/users.service.ts` (the security log)
- Test: `Server/src/domains/dashboard/messages.routes.test.ts` (a new `describe` block)

**Interfaces:**
- Consumes: `optOut`, `optIn`, `isOptedOut` (Task 3); `numberOf` (Task 3); `recordMessageAudit` (Task 12).
- Produces:
  - `setLeadOptOut(db: Db, leadId: string, change: OptOutChange): Promise<void>` and `setCustomerOptOut(db: Db, customerId: string, change: OptOutChange)`, with `interface OptOutChange { optedOut: boolean; byUserId: string; at: Date }`.
  - Routes: `POST /leads/:id/opt-out` `{ optedOut: boolean }` (full Leads access), answering the `LeadDto`; `POST /customers/:id/opt-out` `{ optedOut: boolean }` (full Customers access), answering the `CustomerDto`. A lead whose number can't get messages answers 400 `NO_NUMBER`.
  - `LeadDto.messagesOptOut?: boolean` and `CustomerDto.messagesOptOut?: boolean`: filled by `getLead` and `getCustomer` (lists leave them out).
  - `CustomerMessageDto.kind` gains `"custom"`, and the DTO gains `title: string | null`.
  - `AuditEntryDto` gains:
    - `{ action: "message-edit" | "message-approve" | "message-stop" | "message-resend" | "message-delete"; campaignId: string | null; title: string }`;
    - `{ action: "message-test"; campaignId: string | null; title: string; to: string }`;
    - `{ action: "message-opt-out"; name: string; optedOut: boolean; customerId: string | null; leadId: string | null }`.
  - The holiday screens' reads and changes (`/greetings/current`, `/greetings/history`, `/greetings/:id…`) see holiday greetings only. A custom message being written doesn't block starting a holiday greeting.

- [ ] **Step 1: Write the failing tests**

In `Server/src/domains/dashboard/messages.routes.test.ts`, add at the end of the file:

```ts
describe("cards, history and the security log", () => {
  const later = () => {
    clock = new Date(clock.getTime() + 1000);
  };

  it("turns messages off by number from a lead's or a customer's card, and on again", async () => {
    // Sales have full access to leads: they can switch a lead off.
    const off = (await post(moran, `/leads/${avi}/opt-out`, { optedOut: true }).expect(200)).body.data;
    expect(off).toMatchObject({ id: avi, messagesOptOut: true });
    // A customer card with the same number is the same number: off too.
    const aviCard = await customer("אבי", "972505555555");
    expect((await get(shira, `/customers/${aviCard}`).expect(200)).body.data.messagesOptOut).toBe(true);
    const count = (await post(shira, "/messages/audience-count", { audience: { ...NOBODY, leadStatuses: ["new"] } }).expect(200)).body.data;
    expect(count).toEqual({ recipients: 0, leftOut: { noPhone: 0, optedOut: 1, noFirstName: 0, duplicates: 0 } });

    // Sales see customers but don't change them.
    later();
    expect((await post(moran, `/customers/${aviCard}/opt-out`, { optedOut: false }).expect(403)).body.code).toBe("NO_ACCESS");
    const on = (await post(shira, `/customers/${aviCard}/opt-out`, { optedOut: false }).expect(200)).body.data;
    expect(on).toMatchObject({ id: aviCard, messagesOptOut: false });
    expect((await get(moran, `/leads/${avi}`).expect(200)).body.data.messagesOptOut).toBe(false);

    // A card without a number keeps the office's wish all the same.
    later();
    const { rows } = await db.query<{ id: string }>("SELECT id FROM customers WHERE phone IS NULL");
    const moshe = rows[0]!.id;
    expect((await post(shira, `/customers/${moshe}/opt-out`, { optedOut: true }).expect(200)).body.data.messagesOptOut).toBe(true);

    const log = (await get(ronit, "/users/audit").expect(200)).body.data.filter((entry: { action: string }) => entry.action === "message-opt-out");
    expect(log).toEqual([
      expect.objectContaining({ byUserId: shira.id, name: "משה כהן", optedOut: true, customerId: moshe, leadId: null }),
      expect.objectContaining({ byUserId: shira.id, name: "אבי כהן", optedOut: false, customerId: aviCard, leadId: null }),
      expect.objectContaining({ byUserId: moran.id, name: "אבי לוי", optedOut: true, customerId: null, leadId: avi }),
    ]);
  });

  it("lists custom messages in a customer's history by title, and keeps them off the holiday screens", async () => {
    const { id } = (await post(shira, "/messages", { title: "מבצע חנוכה" }).expect(201)).body.data;
    expect((await get(shira, "/greetings/current").expect(200)).body.data).toBeNull();
    expect((await get(shira, "/greetings/history").expect(200)).body.data).toEqual([]);
    expect((await post(shira, `/greetings/${id}`, { message: "x" }).expect(404)).body.code).toBe("NOT_FOUND");
    // A holiday greeting can be started beside it.
    await post(shira, "/greetings").expect(201);

    await db.query(
      `INSERT INTO messages (kind, dedup_key, customer_id, campaign_id, to_phone, body, send_at, status, sent_at)
       VALUES ('custom', 'custom:history', $1, $2, '972501111111', 'שלום', $3, 'read', $3)`,
      [sara, id, clock],
    );
    const history = (await get(shira, `/customers/${sara}/messages`).expect(200)).body.data;
    expect(history).toEqual([expect.objectContaining({ kind: "custom", title: "מבצע חנוכה", campaignId: id, status: "read", holiday: null })]);
  });

  it("names custom messages in the security log, deleted ones too", async () => {
    const { id } = (await post(shira, "/messages", { title: "טיוטה למחיקה" }).expect(201)).body.data;
    await post(shira, `/messages/${id}`, { message: "שלום" }).expect(200);
    later();
    await post(shira, `/messages/${id}/delete`).expect(200);
    const log = (await get(ronit, "/users/audit").expect(200)).body.data.filter((entry: { action: string }) => entry.action.startsWith("message-"));
    expect(log).toEqual([
      expect.objectContaining({ action: "message-delete", byUserId: shira.id, campaignId: null, title: "טיוטה למחיקה" }),
      expect.objectContaining({ action: "message-edit", byUserId: shira.id, campaignId: null, title: "טיוטה למחיקה" }),
    ]);
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/domains/dashboard/messages.routes.test.ts`
Expected: FAIL. `/leads/:id/opt-out` answers 404, `/greetings/current` returns the custom message, and the log has no message entries.

- [ ] **Step 3: Write the switch**

Create `Server/src/domains/dashboard/opt-out.service.ts`:

```ts
import type { Db } from "../../config/pg.js";
import { AppError, NotFoundError } from "../../lib/errors.js";
import { numberOf } from "../greetings/numbers.js";
import { optIn, optOut } from "../greetings/opt-outs.js";
import { recordMessageAudit } from "./messages.service.js";

/**
 * The cards' "Don't send messages" switch. Opting out is by number, so a lead and a customer with
 * one number share one switch: no custom messages and no holiday or birthday greetings go to it.
 * Turning it off takes the number off the list, whatever put it there. The security log records both.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

export interface OptOutChange {
  optedOut: boolean;
  byUserId: string;
  at: Date;
}

export async function setLeadOptOut(db: Db, leadId: string, change: OptOutChange): Promise<void> {
  await db.transaction(async (tx) => {
    const { rows } = await tx.query<{ name: string; phone: string }>("SELECT name, phone FROM leads WHERE id = $1 AND removed_at IS NULL", [leadId]);
    const lead = rows[0];
    if (!lead) throw new NotFoundError("Lead");
    if (!numberOf(lead.phone)) throw new AppError(400, "This lead's number can't get messages anyway", "NO_NUMBER");
    if (change.optedOut) await optOut(tx, lead.phone, "office", change.byUserId, change.at);
    else await optIn(tx, lead.phone, change.at);
    await recordMessageAudit(tx, change.at, "message-opt-out", change.byUserId, null, { name: lead.name, optedOut: change.optedOut, leadId });
  });
}

export async function setCustomerOptOut(db: Db, customerId: string, change: OptOutChange): Promise<void> {
  await db.transaction(async (tx) => {
    const { rows } = await tx.query<{ name: string; phone: string | null }>(
      "SELECT trim(first_name || ' ' || last_name) AS name, phone FROM customers WHERE id = $1",
      [customerId],
    );
    const customer = rows[0];
    if (!customer) throw new NotFoundError("Customer");
    // The card keeps the office's wish even without a number messages can go to.
    await tx.query("UPDATE customers SET greetings_opt_out = $2, updated_at = $3 WHERE id = $1", [customerId, change.optedOut, change.at]);
    if (customer.phone) {
      if (change.optedOut) await optOut(tx, customer.phone, "office", change.byUserId, change.at);
      else await optIn(tx, customer.phone, change.at);
    }
    await recordMessageAudit(tx, change.at, "message-opt-out", change.byUserId, null, {
      name: customer.name,
      optedOut: change.optedOut,
      customerId,
    });
  });
}
```

In `Server/src/domains/dashboard/dashboard.validator.ts`, add at the end:

```ts
/** A card's "Don't send messages" switch. */
export const OptOutSchema = z.object({ optedOut: z.boolean() }).strict();
```

- [ ] **Step 4: Show it on the cards**

In `Server/src/domains/dashboard/leads.service.ts`:

1. Add the import just before the `monday-copy.mapping.js` import (the imports are in path order):

```ts
import { isOptedOut } from "../greetings/opt-outs.js";
```

2. In `LeadDto`, after `groups?: …`, add:

```ts
  /** The number is on the opt-out list: no messages or greetings go to it. Only getLead fills it. */
  messagesOptOut?: boolean;
```

3. In `getLead`, before `return lead;`, add:

```ts
  lead.messagesOptOut = await isOptedOut(db, rows[0].phone);
```

In `Server/src/domains/dashboard/customers.service.ts`:

1. Add the import just before the `monday-copy.mapping.js` import (the imports are in path order):

```ts
import { isOptedOut } from "../greetings/opt-outs.js";
```

2. In `CustomerDto`, after `mondayBoard: string | null;`, add:

```ts
  /** No messages or greetings go to this card: its switch, or its number on the opt-out list. Only getCustomer fills it. */
  messagesOptOut?: boolean;
```

3. In `getCustomer`, before `return customer;`, add:

```ts
  const { rows: card } = await db.query<{ greetings_opt_out: boolean }>("SELECT greetings_opt_out FROM customers WHERE id = $1", [id]);
  customer.messagesOptOut = card[0]?.greetings_opt_out === true || (await isOptedOut(db, rows[0].phone));
```

4. Replace `CustomerMessageDto` with:

```ts
export interface CustomerMessageDto {
  id: string;
  customerId: string;
  kind: "holiday" | "birthday" | "custom";
  holiday: string | null;
  hebrewYear: number | null;
  /** A custom message's title. */
  title: string | null;
  campaignId: string | null;
  at: string;
  status: DeliveryStatus;
  failure: string | null;
}
```

5. In `customerMessages`: change the comment above it to `/** Greetings and custom messages sent to the customer and the ones queued, newest first. */`; in the row type, change `kind: "holiday" | "birthday";` to `kind: "holiday" | "birthday" | "custom";` and add `title: string | null;` after `hebrew_year`; change the SELECT's first line to:

```ts
    `SELECT m.id, m.kind, m.campaign_id, c.holiday, c.hebrew_year, c.title, m.send_at, m.sent_at, m.status, m.failure
```

and add `title: row.title,` after `hebrewYear: row.hebrew_year,` in the returned object.

In `Server/src/domains/dashboard/dashboard.routes.ts`:

1. Add the import after the `messages.steps.js` import (Task 13):

```ts
import { setCustomerOptOut, setLeadOptOut } from "./opt-out.service.js";
```

2. Add `OptOutSchema` to the `dashboard.validator.js` import list.

3. After the `/leads/:id/status` route, add:

```ts
  // "Don't send messages": by number, for every kind of message.
  router.post("/leads/:id/opt-out", requireAccess("leads", "full"), validate({ body: OptOutSchema }), async (req, res) => {
    const id = idParam(req.params.id, "Lead");
    await setLeadOptOut(db(res), id, { optedOut: req.body.optedOut, byUserId: staffOf(req).user.id, at: now(res) });
    sendData(res, await getLead(db(res), id));
  });
```

4. After the `/customers/:id/notes` route, add:

```ts
  router.post("/customers/:id/opt-out", requireAccess("customers", "full"), validate({ body: OptOutSchema }), async (req, res) => {
    const id = idParam(req.params.id, "Customer");
    await setCustomerOptOut(db(res), id, { optedOut: req.body.optedOut, byUserId: staffOf(req).user.id, at: now(res) });
    sendData(res, await getCustomer(db(res), viewer(req), id));
  });
```

- [ ] **Step 5: Keep the holiday screens to holiday greetings**

In `Server/src/domains/dashboard/greetings.service.ts`:

1. In `CAMPAIGN_SELECT`, replace its last line:

```ts
  FROM campaigns c LEFT JOIN whatsapp_templates t ON t.name = c.template_name`;
```

with:

```ts
  FROM campaigns c LEFT JOIN whatsapp_templates t ON t.name = c.template_name
  WHERE c.kind = 'holiday'`;
```

2. In `campaignRow`, change `${CAMPAIGN_SELECT} WHERE c.id = $1` to `${CAMPAIGN_SELECT} AND c.id = $1`.

3. In `currentCampaign`, change `${CAMPAIGN_SELECT} WHERE c.status <> 'completed' ORDER BY c.send_at LIMIT 1` to `${CAMPAIGN_SELECT} AND c.status <> 'completed' ORDER BY c.send_at LIMIT 1`.

4. In `createCampaign`, change the two queries to:

```ts
  const { rows: open } = await deps.db.query("SELECT 1 FROM campaigns WHERE kind = 'holiday' AND status <> 'completed' LIMIT 1");
```

and:

```ts
  const { rows: existing } = await deps.db.query<{ holiday: string; hebrew_year: number }>("SELECT holiday, hebrew_year FROM campaigns WHERE kind = 'holiday'");
```

5. In `updateCampaign`, change `"SELECT status, message, audience_kind, template_name FROM campaigns WHERE id = $1 FOR UPDATE"` to:

```ts
      "SELECT status, message, audience_kind, template_name FROM campaigns WHERE id = $1 AND kind = 'holiday' FOR UPDATE",
```

(`campaignHistory` reads `CAMPAIGN_SELECT` as it is, so it now lists holiday greetings only. `submitCampaign`, `approveCampaign` and `sendCampaignTest` read through `campaignRow`.)

- [ ] **Step 6: Name custom messages in the security log**

In `Server/src/domains/dashboard/users.service.ts`:

1. In `AuditEntryDto`, after the `greeting-test` line, add:

```ts
    /** A custom message, by its title: also once it's deleted, when campaignId is null. */
    | { action: "message-edit" | "message-approve" | "message-stop" | "message-resend" | "message-delete"; campaignId: string | null; title: string }
    /** A test of a custom message, and the number it went to. */
    | { action: "message-test"; campaignId: string | null; title: string; to: string }
    /** A card's "Don't send messages" switch, turned on (optedOut) or off. */
    | { action: "message-opt-out"; name: string; optedOut: boolean; customerId: string | null; leadId: string | null }
```

2. In `LOGGED`, after `"greeting-test",`, add:

```ts
  "message-edit",
  "message-approve",
  "message-test",
  "message-stop",
  "message-resend",
  "message-delete",
  "message-opt-out",
```

3. In `auditLog`'s row type, add `title: string | null;` after `holiday: string | null;`, and change the SELECT's second line to:

```ts
       c.first_name || ' ' || c.last_name AS customer_name, camp.holiday, camp.title, target.name AS target_name
```

4. In the `switch`, after the `greeting-test` case, add:

```ts
      case "message-edit":
      case "message-approve":
      case "message-stop":
      case "message-resend":
      case "message-delete":
        return [{ ...base, action: row.action, campaignId: row.campaign_id, title: row.title ?? String(detail("title") ?? "") }];
      case "message-test":
        return [
          { ...base, action: "message-test", campaignId: row.campaign_id, title: row.title ?? String(detail("title") ?? ""), to: String(detail("to") ?? "") },
        ];
      case "message-opt-out": {
        const id = (key: string) => (typeof detail(key) === "string" ? String(detail(key)) : null);
        return [
          { ...base, action: "message-opt-out", name: String(detail("name") ?? ""), optedOut: detail("optedOut") === true, customerId: id("customerId"), leadId: id("leadId") },
        ];
      }
```

- [ ] **Step 7: Run the tests and see them pass**

Run: `npx vitest run src/domains/dashboard src/domains/greetings`
Expected: PASS.

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add Server/src/domains/dashboard/opt-out.service.ts Server/src/domains/dashboard/dashboard.validator.ts Server/src/domains/dashboard/dashboard.routes.ts Server/src/domains/dashboard/leads.service.ts Server/src/domains/dashboard/customers.service.ts Server/src/domains/dashboard/greetings.service.ts Server/src/domains/dashboard/users.service.ts Server/src/domains/dashboard/messages.routes.test.ts
git commit -m "feat(messages): don't-send switch on cards, custom messages in history and the security log

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Safety checks and the full run

**Files:**
- Test: `Server/src/domains/greetings/messages.safety.test.ts` (new)

**Interfaces:**
- Consumes: `sendDueMessages`, `SenderDeps`, `WhatsAppChannel` (Task 9); `dryRunChannel`, `gatewayChannel`, `zernioChannel` (`greetings.channels.ts`); `ZernioClient` (`zernio.client.ts`); the new files of Tasks 2–14.
- Produces: nothing new. This task proves the rule of the whole plan: a custom message leaves only as an approved template through Zernio, only to numbers `RONIT_WA_ALLOWED_NUMBERS` lets through, and never through GreenAPI or the old gateway.

- [ ] **Step 1: Write the safety tests**

Create `Server/src/domains/greetings/messages.safety.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// The old gateway, held: if anything called it, the test would see it, and nothing would leave.
const sendGatewayMessage = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../whatsapp/whatsapp.gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../whatsapp/whatsapp.gateway.js")>()),
  sendGatewayMessage,
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { dryRunChannel, gatewayChannel, zernioChannel } from "./greetings.channels.js";
import { sendDueMessages, type SenderDeps, type WhatsAppChannel } from "./outbox.sender.js";
import type { ZernioClient } from "./zernio.client.js";

// A Tuesday, noon in Israel.
const NOW = new Date("2026-12-08T10:00:00Z");

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  sendGatewayMessage.mockClear();
});

/** A custom message that is due, as the queue writes it: its approved template and the first name it carries. */
async function customMessage(): Promise<string> {
  await db.query(
    "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status) VALUES ('message_1', 'he', 'custom', 'x', 'x', 'APPROVED')",
  );
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, template_name, template_language, template_params)
     VALUES ('custom', 'custom:safety:972501111111', '972501111111', 'שלום שרה', $1, 'message_1', 'he', $2::text::jsonb) RETURNING id`,
    [new Date(NOW.getTime() - 60_000), JSON.stringify(["שרה"])],
  );
  return rows[0]!.id;
}

function deps(channel: WhatsAppChannel, overrides: Partial<SenderDeps> = {}): SenderDeps {
  return {
    db,
    channel,
    isAllowed: () => true,
    maxPerRun: 10,
    pacingMs: 0,
    now: () => NOW,
    sleep: async () => {},
    quiet: () => false,
    dailyLimit: 250,
    mediaLink: (token) => `https://srv.test/api/media/${token}`,
    ...overrides,
  };
}

async function statusOf(id: string): Promise<{ status: string; failure: string | null }> {
  const { rows } = await db.query<{ status: string; failure: string | null }>("SELECT status, failure FROM messages WHERE id = $1", [id]);
  return rows[0]!;
}

const notUsed = async (): Promise<never> => {
  throw new Error("not used");
};

describe("a custom message", () => {
  it("never goes out through the old gateway", async () => {
    const id = await customMessage();
    expect(await sendDueMessages(deps(gatewayChannel))).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(await statusOf(id)).toEqual({ status: "skipped", failure: "needs-zernio" });
    expect(sendGatewayMessage).not.toHaveBeenCalled();
  });

  it("is only logged on the dry run", async () => {
    const id = await customMessage();
    expect(await sendDueMessages(deps(dryRunChannel))).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(await statusOf(id)).toEqual({ status: "skipped", failure: "dry-run" });
  });

  it("goes through Zernio, and only to a number RONIT_WA_ALLOWED_NUMBERS lets through", async () => {
    const sendTemplate = vi.fn<ZernioClient["sendTemplate"]>(async () => ({ messageId: "wamid.1" }));
    const client: ZernioClient = { createTemplate: notUsed, templateStatus: notUsed, deleteTemplate: notUsed, sendTemplate };
    const id = await customMessage();

    expect(await sendDueMessages(deps(zernioChannel(client), { isAllowed: () => false }))).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(await statusOf(id)).toEqual({ status: "skipped", failure: "not-allowed" });
    expect(sendTemplate).not.toHaveBeenCalled();

    // The same message once the number is on the list.
    await db.query("UPDATE messages SET status = 'queued', failure = NULL, claimed_at = NULL WHERE id = $1", [id]);
    expect(await sendDueMessages(deps(zernioChannel(client)))).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 0 });
    expect(sendTemplate).toHaveBeenCalledWith({ to: "972501111111", name: "message_1", language: "he", params: ["שרה"] });
    expect(sendGatewayMessage).not.toHaveBeenCalled();
  });
});

describe("the custom messages' code", () => {
  it("names nothing that sends through GreenAPI or the old gateway", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const files = [
      "domains/greetings/audience.ts",
      "domains/greetings/custom-text.ts",
      "domains/greetings/daily-limit.ts",
      "domains/greetings/message-media.ts",
      "domains/greetings/numbers.ts",
      "domains/greetings/opt-outs.ts",
      "domains/greetings/quiet-times.ts",
      "domains/dashboard/messages.service.ts",
      "domains/dashboard/messages.steps.ts",
      "domains/dashboard/opt-out.service.ts",
      "domains/dashboard/upload.ts",
    ];
    for (const file of files) {
      expect(readFileSync(join(src, file), "utf8"), file).not.toMatch(/greenapi|waInstance|sendGatewayMessage|gatewayChannel|sendText/i);
    }
  });
});
```

(`numbers.ts` imports `toMsisdn` from `whatsapp.gateway.js`. That import only rewrites a number, and the pattern lets it through. The existing `domains/passports/greenapi-client.test.ts` already checks every server file: only the read-only passports client may build a GreenAPI address.)

- [ ] **Step 2: Run them**

Run: `npx vitest run src/domains/greetings/messages.safety.test.ts`
Expected: PASS. Tasks 9–14 already built what these tests check, so nothing should fail. If one does, a rule above was broken: fix the code it names, never the test.

- [ ] **Step 3: Run everything**

Run: `npx vitest run`
Expected: every test file passes, the passports scan in `greenapi-client.test.ts` included.

Run: `npm run typecheck`
Expected: no errors (the server and the sandbox).

Run: `npm run lint`
Expected: no errors.

- [ ] **Step 4: Check that nothing else changed**

Run: `git status --short`
Expected: only `Server/src/domains/greetings/messages.safety.test.ts` is new. No `.env` file and no `.impeccable/` (the tests keep their files in temporary folders).

- [ ] **Step 5: Commit**

```bash
git add Server/src/domains/greetings/messages.safety.test.ts
git commit -m "test(messages): custom messages leave only through Zernio, to allowed numbers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
