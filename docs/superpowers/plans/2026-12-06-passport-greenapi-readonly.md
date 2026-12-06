# Passport photos through GreenAPI, read-only: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers' passport photos sent to Ronit's business WhatsApp are read through GreenAPI and filed in the CRM, and nothing ever goes out on WhatsApp.

**Architecture:** A fresh branch from today's `main` takes in the passport bot from `feat/passport-bot` (its migration becomes 013). A read-only GreenAPI client (five methods) feeds a pull loop. The loop stores each passport photo in the existing photo queue (`whatsapp_photos`, now channel-neutral) and only then deletes GreenAPI's copy of the notification. The existing photo worker reads each photo through a GreenAPI photo source. It has no reply sender, so the intake records no reply.

**Tech Stack:** Node 22 + TypeScript (ESM, `.js` import suffixes), Express, Postgres (PGlite in tests), vitest, zod env; React + Vite dashboard.

**Spec:** `docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md`

## Global Constraints

- **Nothing goes out on WhatsApp:** no messages, no read receipts, no online status.
- **GreenAPI methods:** exactly `receiveNotification`, `deleteNotification`, `downloadFile`, `getSettings` and `getStateInstance`. URLs are built only from that list, and there is no generic call.
- **GreenAPI settings must be:** `markIncomingMessagesReaded` `no`, `keepOnlineStatus` `no`, `webhookUrl` empty, `incomingWebhook` `yes`. The server never changes them. While any is wrong, nothing is pulled.
- **The pull:** each wait is 20 s. Store first, then delete. After failures, wait 30 s, then 1, 2 and 5 minutes (5 at most).
- **The filter:** `incomingMessageReceived` only. The `chatId` ends in `@c.us`. The message is an `imageMessage`, or a `documentMessage` with `image/jpeg`, `image/png` or `image/webp`. It was sent within 24 hours. In test mode the sender is on the test list. At most 20 photos per chat per hour.
- **The photo key** is `greenapi:<idMessage>`.
- **The download:** https only, no token sent, a 20 s timeout and a 10 MB cap; the bytes decide the type. One `downloadFile` refresh on 403, 404 or 410. Retries after 1, 5, 15 and 60 minutes.
- **The link watch:** `getStateInstance` at start, then every 10 minutes. Log once per change.
- **The settings' names:** `GREENAPI_API_URL`, `GREENAPI_INSTANCE_ID`, `GREENAPI_API_TOKEN`.
- **Logs:** counts per reason only. Never content, names or phone numbers.
- **The repo is public:** no secrets or personal data in commits. Test fixtures use made-up numbers only (`9725011111111`-style, as the existing tests do).
- Never print `.env` values. Copy `Server/sandbox/.env` without reading it out.
- Nothing is pushed, merged or deployed without the user's OK.
- Never use port 9333 or 5181. The sandbox uses 3300 and 5180.
- End each commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- In a fresh worktree, the Server tests need `MONDAY_API_TOKEN=dummy-token-for-tests-only-0000` (any 20+ characters). Without it, `monday.client.test.ts` fails.

## File structure

| File | Responsibility |
|---|---|
| `Server/src/domains/passports/greenapi-client.ts` (new) | The five read calls; `GreenApiError`; `greenApiFromEnv()` |
| `Server/src/domains/passports/photo-file.ts` (new) | Photo types, the 10 MB cap, type from bytes (moved from zernio-inbox.ts) |
| `Server/src/domains/passports/greenapi-photos.ts` (new) | Settings from env, the notification filter and mapping, storing a photo, the download with its link refresh |
| `Server/src/domains/passports/greenapi-puller.ts` (new) | The settings check, `pullOnce`, the loop with backoff, the link watch, the counts |
| `Server/src/domains/passports/greenapi.fixture.ts` (new) | Made-up GreenAPI notifications for tests |
| `Server/src/db/migrations/013_whatsapp_passports.ts` (renamed from 006) | `whatsapp_photos`: `channel`, `chat_id`, `message_id`, `media_ref` |
| `Server/src/domains/passports/photo-worker.ts` | `PhotoSource` + nullable `ReplySender`; no sender means no reply |
| `Server/src/domains/passports/passport.intake.service.ts` | `IntakeDeps.recordReplies`; off unless `true` |
| `Server/src/domains/passports/passports.cron.ts` | Starts the worker and the GreenAPI puller |
| `Server/src/domains/greetings/zernio.webhook.ts` | Zernio's photo path unwired (phase 2) |
| `Server/src/domains/dashboard/customers.service.ts` + dashboard | `asked` flag, and the wording when no one asked |
| `Server/sandbox/greenapi.ts` (new), `Server/sandbox/chat-api.ts` (renamed from zernio.ts) | A stand-in GreenAPI drives the test chat |

---

### Task 1: A fresh branch from main with the passport bot in it

**Files:**
- Create: worktree `D:\work\Ronit-Project-passport-greenapi` on new branch `feat/passport-greenapi` from `origin/main`
- Modify (conflicts): `.claude/CLAUDE.md`, `Server/.env.example`, `Server/src/config/env.ts`, `Server/src/db/migrate.test.ts`, `Server/src/db/migrations/index.ts`, `Server/src/db/startup.ts`, `Server/src/db/test-db.ts`, `dashboard/src/content/customers.en.ts`, `dashboard/src/content/customers.he.ts`, `dashboard/src/content/overview.en.ts`, `dashboard/src/content/overview.he.ts`, `dashboard/src/data/types.ts`, `dashboard/src/screens/customers/IntakeInbox.tsx`
- Rename: `Server/src/db/migrations/006_whatsapp_passports.ts` → `013_whatsapp_passports.ts`

**Interfaces:**
- Produces: the branch every later task works on, with `MIGRATIONS` ending in `{ id: "013_whatsapp_passports", sql: WHATSAPP_PASSPORTS }`.

- [ ] **Step 1: Create the worktree and squash the passport branch into it**

```bash
cd /d/work/Ronit-Project
git fetch origin
git worktree add -b feat/passport-greenapi ../Ronit-Project-passport-greenapi origin/main
cd ../Ronit-Project-passport-greenapi
git merge --squash feat/passport-bot
git diff --name-only --diff-filter=U
```

Expected: the 13 files listed under **Files** above, as conflicts.

- [ ] **Step 2: Resolve each conflict by keeping both sides**

Open each file and keep main's lines and the branch's lines. Remove the markers. The rules:
- `.claude/CLAUDE.md`, `Server/.env.example`, `Server/src/config/env.ts`, the four `dashboard/src/content/*.ts` files, `dashboard/src/data/types.ts` and `IntakeInbox.tsx` are additions on both sides, so keep both.
- `Server/src/db/startup.ts`: keep the branch's `useCrmDatabase` and main's `startLeadStatusMirror`.
- `Server/src/db/test-db.ts`: the TRUNCATE list is main's list plus `whatsapp_photos`:

```ts
        TRUNCATE audit_log, messages, campaigns, whatsapp_photos, passport_intakes, group_members, groups,
          passports, customer_notes, customers, staff_sign_in_challenges, staff_devices, staff_sessions,
          security_settings, monday_copy_runs, staff_users, leads, lead_notes, lead_note_mentions, monday_notes, monday_boards, role_permissions,
          whatsapp_templates, birthday_settings, zernio_webhook_events;
```

- `Server/src/db/migrate.test.ts`: the table list is main's list with `"whatsapp_photos",` added just before `"whatsapp_templates",`.
- `Server/src/db/migrations/index.ts`: take main's file and add the passport migration as 013. The import goes after `LEAD_NOTE_CATEGORIES`:

```ts
import { LEAD_NOTE_CATEGORIES } from "./012_lead_note_categories.js";
import { WHATSAPP_PASSPORTS } from "./013_whatsapp_passports.js";
```

The list's last two entries:

```ts
  { id: "012_lead_note_categories", sql: LEAD_NOTE_CATEGORIES },
  { id: "013_whatsapp_passports", sql: WHATSAPP_PASSPORTS },
];
```

- [ ] **Step 3: Rename the migration and find leftovers**

```bash
git mv Server/src/db/migrations/006_whatsapp_passports.ts Server/src/db/migrations/013_whatsapp_passports.ts
git add -A
git grep -n "006_whatsapp_passports" -- Server dashboard .claude
```

Expected: no output. Fix any code reference it finds. Old specs and plans in `docs/` keep their history.

- [ ] **Step 4: Install and run the full gate**

```bash
cd Server && npm ci && npm run typecheck && npm run lint && MONDAY_API_TOKEN=dummy-token-for-tests-only-0000 npx vitest run --reporter=dot
cd ../dashboard && npm ci && npm run typecheck && npm run lint && npx vitest run --reporter=dot
```

Expected: everything passes. A type error is a semantic conflict, such as branch code using something main renamed. Fix it by following main's version of the surrounding code.

- [ ] **Step 5: Commit**

```bash
cd ..
git add -A
git commit -m "feat(passports): bring in the passport bot from feat/passport-bot on today's main; its migration becomes 013

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: A channel-neutral photo queue

**Files:**
- Modify: `Server/src/db/migrations/013_whatsapp_passports.ts`
- Modify: `Server/src/domains/passports/whatsapp-photos.ts`
- Modify: `Server/src/domains/passports/photo-worker.ts` (column names only)
- Test: `Server/src/domains/passports/whatsapp-photos.test.ts`

**Interfaces:**
- Produces:
  - columns `whatsapp_photos.channel` (`'greenapi' | 'zernio'`), `chat_id`, `message_id`, `media_ref` (was `conversation_id` / `media_path`);
  - `testList(value: string): Set<string>` exported from `whatsapp-photos.ts`.

- [ ] **Step 1: Change the test to expect the new columns**

In `whatsapp-photos.test.ts`, replace `stored()` and the first test's expectation:

```ts
async function stored() {
  const { rows } = await db.query<Record<string, unknown>>(
    "SELECT message_key, channel, chat_id, message_id, sender_phone, sender_name, media_ref, mime_type FROM whatsapp_photos ORDER BY message_key",
  );
  return rows;
}
```

```ts
    expect(await stored()).toEqual([
      {
        message_key: "wamid.A#0",
        channel: "zernio",
        chat_id: "conv-1",
        message_id: "wamid.A",
        sender_phone: "972501111111",
        sender_name: "Sara",
        media_ref: "/v1/whatsapp/media/m1",
        mime_type: "image/jpeg",
      },
    ]);
```

Add to the `photoIntakeSettings` describe:

```ts
  it("reads the test list the same way everywhere", () => {
    expect(testList("0502222222, +972 50-333-3333, all, ")).toEqual(new Set(["972502222222", "972503333333"]));
  });
```

Add `testList` to the import from `./whatsapp-photos.js`.

- [ ] **Step 2: Run it and watch it fail**

Run: `cd Server && npx vitest run src/domains/passports/whatsapp-photos.test.ts`
Expected: FAIL, with `column "channel" does not exist` and `testList is not a function`.

- [ ] **Step 3: Make the table channel-neutral**

In `013_whatsapp_passports.ts`, replace the header comment and the `CREATE TABLE` up to and including the three indexes. Leave the `passport_intakes` changes below them as they are.

```ts
/**
 * Passport photos that customers send on WhatsApp: read through GreenAPI in phase 1 (read-only),
 * through Zernio later.
 * Specs: docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md and
 * docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md
 */
export const WHATSAPP_PASSPORTS = `
-- Every photo to read that a customer sent on WhatsApp.
CREATE TABLE whatsapp_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- greenapi:<idMessage>, or Zernio's wamid…#<index>: the same photo is stored once.
  message_key text NOT NULL UNIQUE,
  -- Where it came from: GreenAPI (read-only, phase 1) or Zernio (later).
  channel text NOT NULL CHECK (channel IN ('greenapi', 'zernio')),
  -- The chat it came in: GreenAPI's chat id (9725…@c.us) or Zernio's conversation id.
  chat_id text NOT NULL,
  -- WhatsApp's message id, for a fresh link to its file.
  message_id text NOT NULL,
  sender_phone text,
  sender_name text,
  -- GreenAPI's file link, or Zernio's media path /v1/whatsapp/media/<id>. Emptied once the photo is done.
  media_ref text NOT NULL,
  mime_type text,
  sent_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  intake_id uuid REFERENCES passport_intakes (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_photos_due_idx ON whatsapp_photos (next_try_at) WHERE status = 'pending';
CREATE INDEX whatsapp_photos_chat_idx ON whatsapp_photos (chat_id, created_at);
CREATE INDEX whatsapp_photos_intake_idx ON whatsapp_photos (intake_id);
```

In the same file, change the reply columns' comment line to:

```sql
-- The reply to the customer, on the intake itself (the greetings outbox sends every queued row of messages). Phase 1 records none.
```

- [ ] **Step 4: Store Zernio's photos in the new columns, and share the test list**

In `whatsapp-photos.ts`, add after `PHOTOS_PER_CONVERSATION_PER_HOUR`:

```ts
/** RONIT_WA_ALLOWED_NUMBERS as numbers with the country code. "all", which opens the Uman flows to everyone, opens nothing here. */
export function testList(value: string): Set<string> {
  return new Set(
    value
      .split(",")
      .map((number) => toMsisdn(number.trim()))
      .filter((number) => number.length > 0),
  );
}
```

In `photoIntakeSettings`, replace the `allowedNumbers` expression with:

```ts
  const allowedNumbers = config.mode === "live" ? null : testList(config.allowedNumbers);
```

In `storeIncomingPhotos`, change the count query to `WHERE chat_id = $1 AND created_at > $2`, and the insert to:

```ts
    const inserted = await db.query(
      `INSERT INTO whatsapp_photos (message_key, channel, chat_id, message_id, sender_phone, sender_name, media_ref, mime_type, sent_at, next_try_at, created_at, updated_at)
       VALUES ($1, 'zernio', $2, $3, $4, $5, $6, $7, $8, $9, $9, $9)
       ON CONFLICT (message_key) DO NOTHING
       RETURNING id`,
      [
        `${platformMessageId}#${index}`,
        conversationId,
        platformMessageId,
        phone,
        message.sender?.name?.trim() || null,
        attachment.url,
        attachment.mimeType ?? null,
        sentAt,
        now,
      ],
    );
```

- [ ] **Step 5: Rename the columns in the worker**

In `photo-worker.ts`:
- The lease query's `RETURNING` becomes `RETURNING id, message_key, chat_id, message_id, sender_phone, sender_name, media_ref, sent_at, attempts`.
- `PhotoRow` gets `chat_id: string;` and `message_id: string;`, and `media_path: string;` becomes `media_ref: string;`.
- `deps.inbox.downloadPhoto(photo.media_path)` becomes `deps.inbox.downloadPhoto(photo.media_ref)`.
- `ReplyRow.conversation_id` becomes `chat_id`. In `sendPendingReplies`'s SELECT, `w.conversation_id` becomes `w.chat_id`, and the send uses `row.chat_id`.
- In `skipReason`, `w.conversation_id = $1` becomes `w.chat_id = $1`, with `row.chat_id` as the parameter.

- [ ] **Step 6: Run the passport tests**

Run: `cd Server && npx vitest run src/domains/passports src/db`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(passports): the photo queue is channel-neutral (channel, chat_id, message_id, media_ref)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: No reply is recorded or sent without a sender

**Files:**
- Modify: `Server/src/domains/passports/passport.intake.service.ts`
- Modify: `Server/src/domains/passports/photo-worker.ts` (whole file below)
- Modify: `Server/src/domains/passports/zernio-inbox.ts` (adds `zernioPhotoSource`)
- Test: `Server/src/domains/passports/passport.intake.service.test.ts`, `Server/src/domains/passports/photo-worker.test.ts`

**Interfaces:**
- Consumes: Task 2's columns.
- Produces:
  - `IntakeDeps.recordReplies?: boolean`: only `true` records a reply.
  - From `photo-worker.ts`: `StoredPhoto { mediaRef: string; chatId: string; messageId: string }`, `PhotoSource { downloadPhoto(photo: StoredPhoto): Promise<{ bytes: Buffer; mimeType: PhotoType }>; isPermanent(err: unknown): boolean }`, `ReplySender { sendReply(chatId: string, text: string): Promise<{ messageId: string | null }> }`, and `PhotoWorkerDeps { intake; source; sender: ReplySender | null; texts }`.
  - `zernioPhotoSource(inbox: ZernioInbox): PhotoSource`.

- [ ] **Step 1: Write the failing intake tests**

In `passport.intake.service.test.ts`, the tests that expect a reply now turn replies on:
- In "asks again for a passport whose MRZ doesn't check out…", use `receivePassportPhoto(deps({ recordReplies: true }), photo())`.
- In "keeps a passport whose name several cards share…", use `receivePassportPhoto(deps({ recordReplies: true }), photo())`.
- In "thanks a WhatsApp sender, and answers nobody for a photo fed by the script", use `deps({ recordReplies: true })` in both calls.

Then add this test after that one:

```ts
  it("records no reply unless replies are on, as in phase 1, where nothing is sent", async () => {
    await receivePassportPhoto(deps(), photo());
    expect(await intakeRow()).toMatchObject({ reply: null });
  });
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd Server && npx vitest run src/domains/passports/passport.intake.service.test.ts`
Expected: FAIL on the new test. It gets `reply: "received"`.

- [ ] **Step 3: Record a reply only when asked to**

In `passport.intake.service.ts`, add to `IntakeDeps` after `now`:

```ts
  /**
   * Whether a WhatsApp sender's reply is recorded (thanks, or a request for a clearer photo). Only true
   * records one: phase 1 reads through GreenAPI and sends nothing, so nothing waits to go out.
   */
  recordReplies?: boolean;
```

After `interface IntakeRow { … }`, add:

```ts
/** An intake being filed, with whether its reply is recorded. */
type FilingIntake = IntakeRow & { recordReply: boolean };
```

In `processIntake`, the transaction line becomes:

```ts
    outcome = await deps.db.transaction((tx) =>
      fileIntake(tx, { ...intake, recordReply: deps.recordReplies === true }, reading, verification, deps.now()),
    );
```

In `fileIntake`, `applyDecision` and `finishIntake`, change the parameter `intake: IntakeRow` to `intake: FilingIntake`. In `finishIntake`'s query parameters, replace `replyFor(intake.source, status)` with:

```ts
intake.recordReply ? replyFor(intake.source, status) : null
```

- [ ] **Step 4: Run the intake tests**

Run: `cd Server && npx vitest run src/domains/passports/passport.intake.service.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing worker tests**

In `photo-worker.test.ts`:
- Replace the imports of `ZernioInbox` and the `FakeInbox` / `fakeInbox` block with the block below.
- Every `inbox` becomes `channel`. `inbox.sent` expectations use `chatId` in place of `conversationId`.
- `deps()` becomes `{ intake: { …as before… }, source: channel, sender: channel, texts: TEXTS }`.
- `photoArrives` puts the bytes under `channel.media.set(url, …)`.

```ts
import { createPhotoWorker, processDuePhotos, replyText, sendPendingReplies, type PhotoSource, type PhotoWorkerDeps, type ReplySender } from "./photo-worker.js";
import { permanentDownloadFailure } from "./zernio-inbox.js";

interface FakeChannel extends PhotoSource, ReplySender {
  media: Map<string, Buffer>;
  sent: Array<{ chatId: string; text: string }>;
  failDownloads: number;
  failReplies: number;
}

function fakeChannel(): FakeChannel {
  const channel: FakeChannel = {
    media: new Map(),
    sent: [],
    failDownloads: 0,
    failReplies: 0,
    async downloadPhoto(photo) {
      if (channel.failDownloads > 0) {
        channel.failDownloads -= 1;
        throw new ZernioError(503, "HTTP_503", "busy");
      }
      const bytes = channel.media.get(photo.mediaRef);
      if (!bytes) throw new ZernioError(400, "HTTP_400", "Meta no longer has it");
      return { bytes, mimeType: "image/jpeg" };
    },
    isPermanent: permanentDownloadFailure,
    async sendReply(chatId, text) {
      if (channel.failReplies > 0) {
        channel.failReplies -= 1;
        throw new ZernioError(500, "HTTP_500", "down");
      }
      channel.sent.push({ chatId, text });
      return { messageId: `wamid.reply.${channel.sent.length}` };
    },
  };
  return channel;
}

let channel: FakeChannel;

function deps(): PhotoWorkerDeps {
  return { intake: { db, filesDir, filesKey: KEY, readPhoto, minConfidence: 0.8, now: () => clock }, source: channel, sender: channel, texts: TEXTS };
}

/** Phase 1: WhatsApp is read-only, so the worker has no sender. */
function readOnlyDeps(): PhotoWorkerDeps {
  return { ...deps(), sender: null };
}
```

In `beforeEach`, `inbox = fakeInbox();` becomes `channel = fakeChannel();`. Then add these two tests to the `"the photo worker"` describe:

```ts
  it("read-only, with no sender: files the passport, records no reply, sends nothing, and forgets the link", async () => {
    await photoArrives("m1");
    await createPhotoWorker(readOnlyDeps()).run();

    expect(await photoRows()).toMatchObject([{ status: "done" }]);
    expect(await intakeRows()).toMatchObject([{ status: "new-card", reply: null, reply_sent_at: null }]);
    expect((await db.query("SELECT media_ref FROM whatsapp_photos")).rows).toEqual([{ media_ref: "" }]);
    expect(channel.sent).toEqual([]);
  });

  it("read-only: an unreadable passport records no request for a clearer photo", async () => {
    readPhoto.mockResolvedValue(saraReading({ mrzLine2: null }));
    await photoArrives("m1");
    await createPhotoWorker(readOnlyDeps()).run();

    expect(await intakeRows()).toMatchObject([{ status: "unreadable", reply: null }]);
    expect(channel.sent).toEqual([]);
  });
```

- [ ] **Step 6: Run them and watch them fail**

Run: `cd Server && npx vitest run src/domains/passports/photo-worker.test.ts`
Expected: FAIL to compile. `PhotoSource` and `ReplySender` aren't exported, and `source`/`sender` aren't in `PhotoWorkerDeps`.

- [ ] **Step 7: Rewrite the worker with a source and a nullable sender**

Replace `photo-worker.ts` with:

```ts
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import type { PassportReading } from "../../lib/passport-reader.js";
import { intakeDepsFromEnv, receivePassportPhoto, shownName, type IntakeDeps, type IntakeReply } from "./passport.intake.service.js";
import { verifyReading } from "./passport.verify.js";
import { REPLY_WINDOW_MS, photoIntakeFromEnv } from "./whatsapp-photos.js";
import { zernioInboxFromEnv, zernioPhotoSource, type PhotoType } from "./zernio-inbox.js";

/**
 * Reads the passport photos that customers send on WhatsApp: downloads each one from its source and
 * files it through the passport intake. With a sender, it also answers in the customer's chat.
 * Phase 1 has no sender, so no reply is recorded and nothing is sent.
 * Specs: docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md (sections 5 and 6) and
 * docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md.
 */

/** A failed download is tried again after 1, 5, 15 and 60 minutes. */
export const RETRY_MINUTES = [1, 5, 15, 60];
/** A photo being read is held this long, so a run that dies leaves it to a later one. */
const LEASE_MS = 10 * 60_000;
/** At most one request for a clearer photo per chat per hour. */
const CLEARER_PHOTO_GAP_MS = 3_600_000;

export interface ReplyTexts {
  /** {שם} becomes the name on the passport. */
  received: string;
  unreadable: string;
}

/** What the queue keeps about a photo, for its download. */
export interface StoredPhoto {
  /** GreenAPI's file link, or Zernio's media path. */
  mediaRef: string;
  chatId: string;
  messageId: string;
}

/** Where a stored photo's bytes come from. */
export interface PhotoSource {
  /** The photo's bytes, and the type they show. */
  downloadPhoto(photo: StoredPhoto): Promise<{ bytes: Buffer; mimeType: PhotoType }>;
  /** A failure a retry won't change: the photo is given up at once. */
  isPermanent(err: unknown): boolean;
}

/** Sends a reply in a customer's chat. */
export interface ReplySender {
  sendReply(chatId: string, text: string): Promise<{ messageId: string | null }>;
}

export interface PhotoWorkerDeps {
  intake: IntakeDeps;
  source: PhotoSource;
  /** Null while WhatsApp is read-only (phase 1): no reply is recorded, and none is sent. */
  sender: ReplySender | null;
  texts: ReplyTexts;
}

interface PhotoRow {
  id: string;
  message_key: string;
  chat_id: string;
  message_id: string;
  sender_phone: string | null;
  sender_name: string | null;
  media_ref: string;
  sent_at: Date;
  attempts: number;
}

/** An error's code for the log: the provider's code, or the error's name. */
function errorCode(err: unknown, fallback: string): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string") return code;
  return err instanceof Error ? err.name : fallback;
}

/** Downloads and files the photos that are due, oldest first. Returns how many it took. */
export async function processDuePhotos(deps: PhotoWorkerDeps, limit = 10): Promise<number> {
  const { db, now } = deps.intake;
  let taken = 0;
  while (taken < limit) {
    const at = now();
    const { rows } = await db.query<PhotoRow>(
      `UPDATE whatsapp_photos SET attempts = attempts + 1, next_try_at = $2, last_error = NULL, updated_at = $1
       WHERE id = (
         SELECT id FROM whatsapp_photos WHERE status = 'pending' AND next_try_at <= $1
         ORDER BY next_try_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       RETURNING id, message_key, chat_id, message_id, sender_phone, sender_name, media_ref, sent_at, attempts`,
      [at, new Date(at.getTime() + LEASE_MS)],
    );
    const photo = rows[0];
    if (!photo) break;
    taken += 1;
    await processPhoto(deps, photo);
  }
  return taken;
}

async function processPhoto(deps: PhotoWorkerDeps, photo: PhotoRow): Promise<void> {
  const { db, now } = deps.intake;
  try {
    const download = await deps.source.downloadPhoto({ mediaRef: photo.media_ref, chatId: photo.chat_id, messageId: photo.message_id });
    // A reading that fails is recorded on the intake and retried there; the photo is done either way.
    // A reply is recorded only when there's a sender to send it.
    const outcome = await receivePassportPhoto(
      { ...deps.intake, recordReplies: deps.sender !== null },
      {
        source: "whatsapp",
        externalId: photo.message_key,
        senderPhone: photo.sender_phone,
        senderName: photo.sender_name,
        receivedAt: photo.sent_at,
        image: download.bytes,
        mimeType: download.mimeType,
      },
    );
    // The link to the file isn't kept once the photo is filed.
    await db.query("UPDATE whatsapp_photos SET status = 'done', intake_id = $2, media_ref = '', last_error = NULL, updated_at = $3 WHERE id = $1", [
      photo.id,
      outcome.intakeId,
      now(),
    ]);
  } catch (err) {
    const delay = RETRY_MINUTES[photo.attempts - 1];
    const giveUp = deps.source.isPermanent(err) || delay === undefined;
    const lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    const nextTry = giveUp ? now() : new Date(now().getTime() + (delay ?? 0) * 60_000);
    await db.query(
      "UPDATE whatsapp_photos SET status = $2, next_try_at = $3, last_error = $4, updated_at = $5, media_ref = $6 WHERE id = $1",
      [photo.id, giveUp ? "failed" : "pending", nextTry, lastError, now(), giveUp ? "" : photo.media_ref],
    );
    const code = errorCode(err, "unknown");
    if (giveUp) logger.warn({ photoId: photo.id, attempts: photo.attempts, code }, "WhatsApp photo given up");
    else logger.warn({ photoId: photo.id, attempts: photo.attempts, code, retryInMinutes: delay }, "WhatsApp photo not filed yet — will retry");
  }
}

interface ReplyRow {
  id: string;
  reply: IntakeReply;
  extracted: { reading?: PassportReading } | null;
  chat_id: string;
  sent_at: Date;
}

/**
 * The reply's text. {שם} becomes the name on the passport: its Hebrew name, or its Latin name in
 * title case.
 */
export function replyText(texts: ReplyTexts, row: { reply: IntakeReply; extracted: { reading?: PassportReading } | null }, today: Date): string {
  if (row.reply === "unreadable") return texts.unreadable;
  const reading = row.extracted?.reading;
  const verification = reading ? verifyReading(reading, today, 0) : null;
  const name = verification?.kind === "verified" ? shownName(verification.passport) : null;
  return texts.received.replaceAll("{שם}", () => (name ? `${name.first} ${name.last}` : "")).replace(/ {2,}/g, " ");
}

async function skipReason(deps: PhotoWorkerDeps, row: ReplyRow, at: Date): Promise<string | null> {
  if (at.getTime() - row.sent_at.getTime() > REPLY_WINDOW_MS) return "window-closed";
  if (row.reply !== "unreadable") return null;
  const { rows } = await deps.intake.db.query(
    `SELECT 1 FROM passport_intakes i JOIN whatsapp_photos w ON w.intake_id = i.id
     WHERE w.chat_id = $1 AND i.id <> $2 AND i.reply = 'unreadable' AND i.reply_failure IS NULL AND i.reply_claimed_at > $3
     LIMIT 1`,
    [row.chat_id, row.id, new Date(at.getTime() - CLEARER_PHOTO_GAP_MS)],
  );
  return rows.length > 0 ? "asked-recently" : null;
}

/**
 * Sends the replies that are due, when there's a sender; read-only, it sends nothing. Each reply is
 * claimed before it's sent, so it goes out at most once.
 */
export async function sendPendingReplies(deps: PhotoWorkerDeps, limit = 20): Promise<number> {
  const sender = deps.sender;
  if (!sender) return 0;
  const { db, now } = deps.intake;
  const { rows } = await db.query<ReplyRow>(
    `SELECT i.id, i.reply, i.extracted, w.chat_id, w.sent_at
     FROM passport_intakes i JOIN whatsapp_photos w ON w.intake_id = i.id
     WHERE i.reply IS NOT NULL AND i.reply_claimed_at IS NULL
     ORDER BY i.updated_at
     LIMIT $1`,
    [limit],
  );
  let sent = 0;
  for (const row of rows) {
    const at = now();
    const claimed = await db.query("UPDATE passport_intakes SET reply_claimed_at = $2 WHERE id = $1 AND reply_claimed_at IS NULL RETURNING id", [row.id, at]);
    if (claimed.rows.length === 0) continue;
    const skip = await skipReason(deps, row, at);
    if (skip) {
      await db.query("UPDATE passport_intakes SET reply_failure = $2 WHERE id = $1", [row.id, skip]);
      continue;
    }
    try {
      const { messageId } = await sender.sendReply(row.chat_id, replyText(deps.texts, row, at));
      await db.query("UPDATE passport_intakes SET reply_sent_at = $2, reply_message_id = $3 WHERE id = $1", [row.id, now(), messageId]);
      sent += 1;
    } catch (err) {
      const failure = errorCode(err, "send-failed");
      await db.query("UPDATE passport_intakes SET reply_failure = $2 WHERE id = $1", [row.id, failure.slice(0, 100)]);
      logger.warn({ intakeId: row.id, code: failure }, "Passport reply not sent");
    }
  }
  return sent;
}

export interface PhotoWorker {
  /** Reads the photos that are due and sends any replies; a call during a run makes it run once more after it. */
  run(): Promise<void>;
}

export function createPhotoWorker(deps: PhotoWorkerDeps): PhotoWorker {
  let running: Promise<void> | null = null;
  let again = false;
  async function drain(): Promise<void> {
    do {
      again = false;
      await processDuePhotos(deps);
      await sendPendingReplies(deps);
    } while (again);
  }
  return {
    run() {
      if (running) {
        again = true;
        return running;
      }
      running = drain().finally(() => {
        running = null;
      });
      return running;
    },
  };
}

let registered: PhotoWorker | null = null;

/** The server's worker, set when the passport crons start, for kickPhotoWorker. */
export function registerPhotoWorker(worker: PhotoWorker | null): void {
  registered = worker;
}

/** Runs the worker now, when the WhatsApp intake is on, without waiting for it; a failure is logged. */
export function kickPhotoWorker(): void {
  registered?.run().catch((err: unknown) => logger.error({ err }, "Passport photo worker failed"));
}

/** The worker's dependencies from the environment, or null while the WhatsApp intake is off. Phase 1 sends nothing. */
export function photoWorkerDepsFromEnv(db: Db): PhotoWorkerDeps | null {
  if (!photoIntakeFromEnv()) return null;
  const inbox = zernioInboxFromEnv();
  if (!inbox) return null;
  return {
    intake: intakeDepsFromEnv(db),
    source: zernioPhotoSource(inbox),
    sender: null,
    texts: { received: env.PASSPORT_MSG_RECEIVED, unreadable: env.PASSPORT_MSG_UNREADABLE },
  };
}
```

At the end of `zernio-inbox.ts`, add (with `import type { PhotoSource } from "./photo-worker.js";` at the top):

```ts
/** Zernio's inbox as the worker's photo source: the stored media path is what it downloads. */
export function zernioPhotoSource(inbox: ZernioInbox): PhotoSource {
  return { downloadPhoto: (photo) => inbox.downloadPhoto(photo.mediaRef), isPermanent: permanentDownloadFailure };
}
```

- [ ] **Step 8: Run the passport tests, the typecheck and the lint**

Run: `cd Server && npx vitest run src/domains/passports && npm run typecheck && npm run lint`
Expected: PASS. The sandbox (`tsconfig.sandbox.json`) still typechecks, because it doesn't use the worker's types.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat(passports): without a sender the worker records no reply and sends nothing

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The read-only GreenAPI client

**Files:**
- Create: `Server/src/domains/passports/greenapi-client.ts`
- Modify: `Server/src/config/env.ts`, `Server/.env.example`
- Test: `Server/src/domains/passports/greenapi-client.test.ts`

**Interfaces:**
- Produces:
  - `GREENAPI_READ_METHODS`, and `class GreenApiError extends Error { status: number; code: string }`;
  - `GreenApiNotification { receiptId: number; body: unknown }`;
  - `GreenApiSettings { markIncomingMessagesReaded?: unknown; keepOnlineStatus?: unknown; webhookUrl?: unknown; incomingWebhook?: unknown }`;
  - `GreenApiClient { receiveNotification(waitSeconds: number): Promise<GreenApiNotification | null>; deleteNotification(receiptId: number): Promise<void>; downloadFile(chatId: string, idMessage: string): Promise<string>; getSettings(): Promise<GreenApiSettings>; getStateInstance(): Promise<string> }`;
  - `createGreenApiClient(config: { apiUrl; instanceId; apiToken; fetch? }): GreenApiClient` and `greenApiFromEnv(): GreenApiClient | null`;
  - env `GREENAPI_API_URL`, `GREENAPI_INSTANCE_ID`, `GREENAPI_API_TOKEN` (all optional strings).

- [ ] **Step 1: Write the failing tests**

Create `greenapi-client.test.ts`:

```ts
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createGreenApiClient, GREENAPI_READ_METHODS, GreenApiError } from "./greenapi-client.js";

const READ_URL =
  /^(GET|POST|DELETE) https:\/\/7103\.api\.greenapi\.com\/waInstance1101000001\/(receiveNotification|deleteNotification|downloadFile|getSettings|getStateInstance)\/token-123(\/\d+|\?receiveTimeout=\d+)?$/;

function recordingClient(answers: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const client = createGreenApiClient({
    apiUrl: "https://7103.api.greenapi.com/",
    instanceId: "1101000001",
    apiToken: "token-123",
    fetch: async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      const method = /\/waInstance\d+\/(\w+)\//.exec(url)?.[1] ?? "";
      return new Response(JSON.stringify(answers[method] ?? null), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });
  return { client, calls };
}

describe("the GreenAPI client", () => {
  it("has only the five read methods", () => {
    expect(Object.keys(recordingClient().client).sort()).toEqual([...GREENAPI_READ_METHODS].sort());
  });

  it("calls GreenAPI only on the read methods' URLs", async () => {
    const { client, calls } = recordingClient({
      receiveNotification: { receiptId: 7, body: { typeWebhook: "incomingMessageReceived" } },
      deleteNotification: { result: true },
      downloadFile: { downloadUrl: "https://media.example/x.jpg" },
      getSettings: { keepOnlineStatus: "no" },
      getStateInstance: { stateInstance: "authorized" },
    });

    expect(await client.receiveNotification(20)).toEqual({ receiptId: 7, body: { typeWebhook: "incomingMessageReceived" } });
    await client.deleteNotification(7);
    expect(await client.downloadFile("972501111111@c.us", "BAE5A")).toBe("https://media.example/x.jpg");
    expect(await client.getSettings()).toEqual({ keepOnlineStatus: "no" });
    expect(await client.getStateInstance()).toBe("authorized");

    expect(calls).toHaveLength(5);
    for (const call of calls) expect(call).toMatch(READ_URL);
    expect(calls[0]).toBe("GET https://7103.api.greenapi.com/waInstance1101000001/receiveNotification/token-123?receiveTimeout=20");
    expect(calls[1]).toBe("DELETE https://7103.api.greenapi.com/waInstance1101000001/deleteNotification/token-123/7");
  });

  it("reads an empty queue as no notification, and keeps the wait between 5 and 60 seconds", async () => {
    const { client, calls } = recordingClient();
    expect(await client.receiveNotification(1)).toBeNull();
    await client.receiveNotification(600);
    expect(calls.map((call) => call.split("=")[1])).toEqual(["5", "60"]);
  });

  it("never puts the URL, which holds the token, in an error", async () => {
    const offline = createGreenApiClient({
      apiUrl: "https://7103.api.greenapi.com",
      instanceId: "1101000001",
      apiToken: "token-123",
      fetch: async () => {
        throw new TypeError("fetch failed: https://7103.api.greenapi.com/waInstance1101000001/getSettings/token-123");
      },
    });
    const unreachable = await offline.getSettings().catch((err: unknown) => err);
    expect(unreachable).toBeInstanceOf(GreenApiError);
    expect(unreachable).toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    expect((unreachable as Error).message).not.toContain("token-123");

    const refused = createGreenApiClient({
      apiUrl: "https://7103.api.greenapi.com",
      instanceId: "1101000001",
      apiToken: "token-123",
      fetch: async () => new Response("no", { status: 401 }),
    });
    const denied = await refused.getStateInstance().catch((err: unknown) => err);
    expect(denied).toMatchObject({ status: 401, code: "HTTP_401" });
    expect((denied as Error).message).not.toContain("token-123");
  });
});

describe("the server's code", () => {
  it("builds GreenAPI URLs only in the read-only client, which names no method that sends or changes anything", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) files.push(path);
      }
    };
    walk(src);
    const building = files.filter((path) => readFileSync(path, "utf8").includes("waInstance"));
    expect(building.map((path) => path.slice(src.length + 1).replaceAll("\\", "/"))).toEqual(["domains/passports/greenapi-client.ts"]);

    const client = readFileSync(join(src, "domains", "passports", "greenapi-client.ts"), "utf8");
    for (const method of [
      "sendMessage",
      "sendFileByUrl",
      "sendFileByUpload",
      "sendPoll",
      "sendLocation",
      "sendContact",
      "sendInteractiveButtons",
      "forwardMessages",
      "readChat",
      "setSettings",
      "editMessage",
      "deleteMessage",
      "sendTyping",
      "logout",
      "reboot",
    ]) {
      expect(client).not.toContain(method);
    }
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd Server && npx vitest run src/domains/passports/greenapi-client.test.ts`
Expected: FAIL, with `Cannot find module './greenapi-client.js'`.

- [ ] **Step 3: Add the settings**

In `Server/src/config/env.ts`, directly after the `PASSPORT_MSG_UNREADABLE` entry (it ends with `),`), add:

```ts
  // GreenAPI, read-only, for passport photos (docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md).
  // The instance's host from GreenAPI's console (e.g. https://7103.api.greenapi.com); the id and the token are secrets.
  GREENAPI_API_URL: z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional()),
  GREENAPI_INSTANCE_ID: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
  GREENAPI_API_TOKEN: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
```

In `Server/.env.example`, replace the block from `# --- GreenAPI / WhatsApp ---` through `RONIT_OWNER_WA_NUMBER=` with:

```
# --- GreenAPI, read-only: passport photos from Ronit's WhatsApp. Nothing is ever sent through it. ---
# The instance's host from GreenAPI's console (e.g. https://7103.api.greenapi.com), its id and its token.
# In the console set markIncomingMessagesReaded=no, keepOnlineStatus=no, an empty webhookUrl and incomingWebhook=yes:
# the server checks them and reads no photo while any is wrong.
GREENAPI_API_URL=
GREENAPI_INSTANCE_ID=
GREENAPI_API_TOKEN=
RONIT_OWNER_WA_NUMBER=
```

- [ ] **Step 4: Write the client**

Create `greenapi-client.ts`:

```ts
import { env } from "../../config/env.js";

/**
 * GreenAPI, read-only. GreenAPI joins Ronit's WhatsApp as a linked device, the way WhatsApp Web does.
 * The passport intake only reads through it. This client knows five methods, builds every URL from
 * that list, and has no way to call any other.
 * Spec: docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md ("Nothing goes out").
 */

/** Every GreenAPI method the server calls. A test checks each URL against this list. */
export const GREENAPI_READ_METHODS = ["receiveNotification", "deleteNotification", "downloadFile", "getSettings", "getStateInstance"] as const;
type ReadMethod = (typeof GREENAPI_READ_METHODS)[number];

export class GreenApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GreenApiError";
  }
}

export interface GreenApiConfig {
  /** The instance's host, from GreenAPI's console: https://7103.api.greenapi.com */
  apiUrl: string;
  instanceId: string;
  apiToken: string;
  fetch?: typeof fetch;
}

export interface GreenApiNotification {
  /** GreenAPI's receipt, to delete the notification once it's stored. */
  receiptId: number;
  /** The notification, in the shape of GreenAPI's webhooks. */
  body: unknown;
}

/** The settings the intake checks before it reads anything; GreenAPI writes "yes" or "no". */
export interface GreenApiSettings {
  markIncomingMessagesReaded?: unknown;
  keepOnlineStatus?: unknown;
  webhookUrl?: unknown;
  incomingWebhook?: unknown;
}

export interface GreenApiClient {
  /** The oldest notification in GreenAPI's queue, or null after waiting up to waitSeconds (5 to 60) for one. */
  receiveNotification(waitSeconds: number): Promise<GreenApiNotification | null>;
  /** Removes GreenAPI's copy of a notification. Nothing changes in WhatsApp. */
  deleteNotification(receiptId: number): Promise<void>;
  /** A fresh link to the file of a message. */
  downloadFile(chatId: string, idMessage: string): Promise<string>;
  getSettings(): Promise<GreenApiSettings>;
  /** "authorized" while the phone is linked; otherwise notAuthorized, blocked, sleepMode, starting or yellowCard. */
  getStateInstance(): Promise<string>;
}

const TIMEOUT_MS = 20_000;

export function createGreenApiClient(config: GreenApiConfig): GreenApiClient {
  const base = config.apiUrl.replace(/\/+$/, "");
  const send: typeof fetch = config.fetch ?? ((input, init) => fetch(input, init));

  async function call(
    method: ReadMethod,
    request: { verb: "GET" | "POST" | "DELETE"; tail?: string; body?: unknown; timeoutMs?: number },
  ): Promise<unknown> {
    const url = `${base}/waInstance${encodeURIComponent(config.instanceId)}/${method}/${encodeURIComponent(config.apiToken)}${request.tail ?? ""}`;
    let response: Response;
    try {
      response = await send(url, {
        method: request.verb,
        headers: request.body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        signal: AbortSignal.timeout(request.timeoutMs ?? TIMEOUT_MS),
      });
    } catch {
      // The URL holds the token, so the error names only the method.
      throw new GreenApiError(0, "NETWORK_ERROR", `GreenAPI ${method} didn't answer`);
    }
    if (!response.ok) throw new GreenApiError(response.status, `HTTP_${response.status}`, `GreenAPI ${method} answered ${response.status}`);
    const text = await response.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new GreenApiError(502, "BAD_JSON", `GreenAPI ${method} answered something other than JSON`);
    }
  }

  return {
    async receiveNotification(waitSeconds) {
      const wait = Math.min(Math.max(Math.round(waitSeconds), 5), 60);
      // GreenAPI holds the request for up to the wait, so the timeout outlasts it.
      const data = await call("receiveNotification", { verb: "GET", tail: `?receiveTimeout=${wait}`, timeoutMs: (wait + 15) * 1000 });
      if (data === null) return null;
      const { receiptId, body } = data as { receiptId?: unknown; body?: unknown };
      if (typeof receiptId !== "number" || !Number.isSafeInteger(receiptId)) {
        throw new GreenApiError(502, "BAD_NOTIFICATION", "GreenAPI sent a notification without a receipt id");
      }
      return { receiptId, body };
    },

    async deleteNotification(receiptId) {
      if (!Number.isSafeInteger(receiptId)) throw new GreenApiError(400, "BAD_RECEIPT", "Not a receipt id");
      await call("deleteNotification", { verb: "DELETE", tail: `/${receiptId}` });
    },

    async downloadFile(chatId, idMessage) {
      const data = await call("downloadFile", { verb: "POST", body: { chatId, idMessage } });
      const downloadUrl = (data as { downloadUrl?: unknown } | null)?.downloadUrl;
      if (typeof downloadUrl !== "string" || !downloadUrl) throw new GreenApiError(404, "NO_FILE", "GreenAPI has no file for this message");
      return downloadUrl;
    },

    async getSettings() {
      return ((await call("getSettings", { verb: "GET" })) ?? {}) as GreenApiSettings;
    },

    async getStateInstance() {
      const state = ((await call("getStateInstance", { verb: "GET" })) as { stateInstance?: unknown } | null)?.stateInstance;
      return typeof state === "string" ? state : "unknown";
    },
  };
}

/** The client when GREENAPI_API_URL, GREENAPI_INSTANCE_ID and GREENAPI_API_TOKEN are all set; null otherwise. */
export function greenApiFromEnv(): GreenApiClient | null {
  if (!env.GREENAPI_API_URL || !env.GREENAPI_INSTANCE_ID || !env.GREENAPI_API_TOKEN) return null;
  return createGreenApiClient({ apiUrl: env.GREENAPI_API_URL, instanceId: env.GREENAPI_INSTANCE_ID, apiToken: env.GREENAPI_API_TOKEN });
}
```

- [ ] **Step 5: Run the tests, the typecheck and the lint**

Run: `cd Server && npx vitest run src/domains/passports/greenapi-client.test.ts && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(passports): a read-only GreenAPI client that knows five methods and nothing else

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: GreenAPI's photos: the filter, the store and the download

**Files:**
- Create: `Server/src/domains/passports/photo-file.ts`, `Server/src/domains/passports/greenapi-photos.ts`, `Server/src/domains/passports/greenapi.fixture.ts`
- Modify: `Server/src/domains/passports/zernio-inbox.ts` (moves its photo helpers out, re-exports them)
- Test: `Server/src/domains/passports/greenapi-photos.test.ts`

**Interfaces:**
- Consumes:
  - `GreenApiClient` and `GreenApiError` (Task 4);
  - `PhotoSource` and `StoredPhoto` (Task 3);
  - `testList`, `REPLY_WINDOW_MS` and `PHOTOS_PER_CONVERSATION_PER_HOUR` (`whatsapp-photos.ts`).
- Produces:
  - `GreenApiPhotoSettings { allowedNumbers: ReadonlySet<string> | null }`, with `greenApiPhotoSettings(config)` and `greenApiPhotoSettingsFromEnv()`;
  - `PassReason`, `GreenApiPhoto`, and `photoFromNotification(body: unknown, settings, now: Date): { photo: GreenApiPhoto } | { passed: PassReason }`;
  - `storeGreenApiPhoto(db, photo, now): Promise<"stored" | "duplicate" | "hourly-cap">`;
  - `linkAllowed(url: string, allowLocalHttp: boolean): boolean`;
  - `createGreenApiPhotoSource(client: Pick<GreenApiClient, "downloadFile">, options?: { fetch?; timeoutMs?; allowLocalHttp? }): PhotoSource`;
  - in the fixture: `FIXTURE_NOW`, `incomingPhoto(overrides?, file?)` and `incomingText(idMessage?)`.

- [ ] **Step 1: Move the photo helpers to their own file**

Create `photo-file.ts`. Move these definitions from `zernio-inbox.ts` without changing them: `PHOTO_TYPES`, `PhotoType`, `MAX_PHOTO_BYTES`, `isPhotoType`, `photoTypeOf`. Give the file this header:

```ts
/**
 * What makes a file a photo the passport intake reads, whichever channel brought it: a JPEG, PNG
 * or WebP of at most 10 MB, told by its bytes, never by its label.
 */
```

In `zernio-inbox.ts`, delete those definitions and add at the top:

```ts
import { MAX_PHOTO_BYTES, photoTypeOf, type PhotoType } from "./photo-file.js";

export { MAX_PHOTO_BYTES, PHOTO_TYPES, isPhotoType, photoTypeOf, type PhotoType } from "./photo-file.js";
```

Run: `cd Server && npx vitest run src/domains/passports && npm run typecheck`
Expected: PASS. Nothing changed but where the helpers live.

- [ ] **Step 2: Write the fixture**

Create `greenapi.fixture.ts`:

```ts
/** GreenAPI notifications for tests, in the shape of its webhooks. Made-up numbers and ids only. */
export const FIXTURE_NOW = new Date("2026-12-06T10:00:00Z");

const SENT = Math.floor(FIXTURE_NOW.getTime() / 1000) - 60;

/** An image a customer sent a minute before FIXTURE_NOW. */
export function incomingPhoto(overrides: Record<string, unknown> = {}, file: Record<string, unknown> = {}): Record<string, unknown> {
  const idMessage = typeof overrides.idMessage === "string" ? overrides.idMessage : "BAE5F4886F6F2D05";
  return {
    typeWebhook: "incomingMessageReceived",
    instanceData: { idInstance: 1101000001, wid: "972500000000@c.us", typeInstance: "whatsapp" },
    timestamp: SENT,
    idMessage,
    senderData: { chatId: "972501111111@c.us", sender: "972501111111@c.us", senderName: "Sara" },
    messageData: {
      typeMessage: "imageMessage",
      fileMessageData: { downloadUrl: `https://media.example/${idMessage}.jpg`, caption: "", fileName: `${idMessage}.jpg`, mimeType: "image/jpeg", ...file },
    },
    ...overrides,
  };
}

/** A text a customer sent a minute before FIXTURE_NOW. */
export function incomingText(idMessage = "BAE5TEXT00000001"): Record<string, unknown> {
  return {
    typeWebhook: "incomingMessageReceived",
    timestamp: SENT,
    idMessage,
    senderData: { chatId: "972501111111@c.us", sender: "972501111111@c.us", senderName: "Sara" },
    messageData: { typeMessage: "textMessage", textMessageData: { textMessage: "שלום" } },
  };
}
```

- [ ] **Step 3: Write the failing tests**

Create `greenapi-photos.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { GreenApiError } from "./greenapi-client.js";
import { FIXTURE_NOW, incomingPhoto, incomingText } from "./greenapi.fixture.js";
import {
  createGreenApiPhotoSource,
  greenApiPhotoSettings,
  linkAllowed,
  photoFromNotification,
  storeGreenApiPhoto,
  type GreenApiIntakeConfig,
  type GreenApiPhoto,
  type GreenApiPhotoSettings,
} from "./greenapi-photos.js";
import { MAX_PHOTO_BYTES } from "./photo-file.js";

const LIVE: GreenApiPhotoSettings = { allowedNumbers: null };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const HOUR = 3_600_000;

function keep(body: unknown, settings = LIVE, now = FIXTURE_NOW): GreenApiPhoto {
  const result = photoFromNotification(body, settings, now);
  if (!("photo" in result)) throw new Error(`passed over: ${result.passed}`);
  return result.photo;
}

const passed = (body: unknown, settings = LIVE, now = FIXTURE_NOW) => {
  const result = photoFromNotification(body, settings, now);
  return "passed" in result ? result.passed : "kept";
};

describe("photoFromNotification", () => {
  it("keeps a customer's photo, with its key, chat, number, name and link", () => {
    expect(keep(incomingPhoto())).toEqual({
      messageKey: "greenapi:BAE5F4886F6F2D05",
      messageId: "BAE5F4886F6F2D05",
      chatId: "972501111111@c.us",
      senderPhone: "972501111111",
      senderName: "Sara",
      downloadUrl: "https://media.example/BAE5F4886F6F2D05.jpg",
      mimeType: "image/jpeg",
      sentAt: new Date(FIXTURE_NOW.getTime() - 60_000),
    });
  });

  it("keeps a photo sent as a file, and passes over a PDF, a sticker and a text", () => {
    const asFile = { typeMessage: "documentMessage", fileMessageData: { downloadUrl: "https://media.example/a.png", mimeType: "image/png" } };
    expect(keep(incomingPhoto({ messageData: asFile })).mimeType).toBe("image/png");
    const pdf = { typeMessage: "documentMessage", fileMessageData: { downloadUrl: "https://media.example/a.pdf", mimeType: "application/pdf" } };
    expect(passed(incomingPhoto({ messageData: pdf }))).toBe("not-a-photo");
    const sticker = { typeMessage: "stickerMessage", fileMessageData: { downloadUrl: "https://media.example/s.webp", mimeType: "image/webp" } };
    expect(passed(incomingPhoto({ messageData: sticker }))).toBe("not-a-photo");
    expect(passed(incomingText())).toBe("not-a-photo");
  });

  it("passes over groups, statuses, outgoing messages and old ones", () => {
    expect(passed(incomingPhoto({ senderData: { chatId: "120363000000000001@g.us", senderName: "Group" } }))).toBe("not-private");
    expect(passed(incomingPhoto({ senderData: { chatId: "status@broadcast", senderName: "Sara" } }))).toBe("not-private");
    expect(passed(incomingPhoto({ typeWebhook: "outgoingMessageReceived" }))).toBe("not-incoming");
    expect(passed(incomingPhoto({ typeWebhook: "outgoingAPIMessageReceived" }))).toBe("not-incoming");
    expect(passed(incomingPhoto(), LIVE, new Date(FIXTURE_NOW.getTime() + 24 * HOUR))).toBe("too-old");
  });

  it("in test mode reads only the numbers on the list", () => {
    const test: GreenApiPhotoSettings = { allowedNumbers: new Set(["972502222222"]) };
    expect(passed(incomingPhoto(), test)).toBe("not-on-test-list");
    expect(keep(incomingPhoto({ senderData: { chatId: "972502222222@c.us", senderName: "Dana" } }), test).senderPhone).toBe("972502222222");
  });

  it("passes over what it can't make sense of", () => {
    expect(passed(null)).toBe("not-incoming");
    expect(passed(incomingPhoto({ idMessage: "" }))).toBe("malformed");
    expect(passed(incomingPhoto({ timestamp: "yesterday" }))).toBe("malformed");
  });
});

describe("storeGreenApiPhoto", () => {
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

  it("stores a photo once, as GreenAPI's, for the worker", async () => {
    expect(await storeGreenApiPhoto(db, keep(incomingPhoto()), FIXTURE_NOW)).toBe("stored");
    expect(await storeGreenApiPhoto(db, keep(incomingPhoto()), FIXTURE_NOW)).toBe("duplicate");
    const { rows } = await db.query("SELECT message_key, channel, chat_id, message_id, sender_phone, media_ref, status FROM whatsapp_photos");
    expect(rows).toEqual([
      {
        message_key: "greenapi:BAE5F4886F6F2D05",
        channel: "greenapi",
        chat_id: "972501111111@c.us",
        message_id: "BAE5F4886F6F2D05",
        sender_phone: "972501111111",
        media_ref: "https://media.example/BAE5F4886F6F2D05.jpg",
        status: "pending",
      },
    ]);
  });

  it("stops at 20 photos per chat per hour", async () => {
    for (let i = 0; i < 20; i += 1) {
      expect(await storeGreenApiPhoto(db, keep(incomingPhoto({ idMessage: `BAE5CAP${i}` })), FIXTURE_NOW)).toBe("stored");
    }
    expect(await storeGreenApiPhoto(db, keep(incomingPhoto({ idMessage: "BAE5CAP20" })), FIXTURE_NOW)).toBe("hourly-cap");
    const later = new Date(FIXTURE_NOW.getTime() + HOUR + 1);
    const fresh = { ...keep(incomingPhoto({ idMessage: "BAE5CAP21" })), sentAt: later };
    expect(await storeGreenApiPhoto(db, fresh, later)).toBe("stored");
  });
});

describe("the GreenAPI photo source", () => {
  const stored = { mediaRef: "https://media.example/old.jpg", chatId: "972501111111@c.us", messageId: "BAE5F4886F6F2D05" };

  function files(answers: Record<string, () => Response>) {
    const fetched: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      fetched.push({ url, init });
      return answers[url]?.() ?? new Response("gone", { status: 404 });
    };
    return { fetch, fetched };
  }

  function client(fresh: string | Error = "https://media.example/fresh.jpg") {
    const calls: Array<[string, string]> = [];
    return {
      calls,
      downloadFile: async (chatId: string, idMessage: string) => {
        calls.push([chatId, idMessage]);
        if (fresh instanceof Error) throw fresh;
        return fresh;
      },
    };
  }

  it("downloads a photo by its link, with no token, and tells its type by its bytes", async () => {
    const { fetch, fetched } = files({ [stored.mediaRef]: () => new Response(JPEG) });
    const greenapi = client();
    const photo = await createGreenApiPhotoSource(greenapi, { fetch }).downloadPhoto(stored);

    expect(photo.mimeType).toBe("image/jpeg");
    expect(photo.bytes.equals(JPEG)).toBe(true);
    expect(new Headers(fetched[0]!.init?.headers).get("authorization")).toBeNull();
    expect(greenapi.calls).toEqual([]);
  });

  it("asks GreenAPI for a fresh link once when the stored one has expired", async () => {
    const { fetch, fetched } = files({
      [stored.mediaRef]: () => new Response("expired", { status: 410 }),
      "https://media.example/fresh.jpg": () => new Response(JPEG),
    });
    const greenapi = client();
    const photo = await createGreenApiPhotoSource(greenapi, { fetch }).downloadPhoto(stored);

    expect(photo.mimeType).toBe("image/jpeg");
    expect(greenapi.calls).toEqual([["972501111111@c.us", "BAE5F4886F6F2D05"]]);
    expect(fetched.map((call) => call.url)).toEqual([stored.mediaRef, "https://media.example/fresh.jpg"]);
  });

  it("gives up on a fresh link that fails too, a file over 10 MB, a file that isn't a photo, or a message GreenAPI no longer has", async () => {
    const failure = async (answers: Record<string, () => Response>, fresh?: string | Error) => {
      const source = createGreenApiPhotoSource(client(fresh), { fetch: files(answers).fetch });
      const err = await source.downloadPhoto(stored).catch((caught: unknown) => caught);
      return { err, permanent: source.isPermanent(err) };
    };

    expect(await failure({})).toMatchObject({ err: { code: "FILE_HTTP_404" }, permanent: true });
    expect(await failure({ [stored.mediaRef]: () => new Response(Buffer.alloc(MAX_PHOTO_BYTES + 1, 0xff)) })).toMatchObject({
      err: { code: "TOO_LARGE" },
      permanent: true,
    });
    expect(await failure({ [stored.mediaRef]: () => new Response("hello") })).toMatchObject({ err: { code: "NOT_A_PHOTO" }, permanent: true });
    expect(await failure({}, new GreenApiError(404, "HTTP_404", "GreenAPI downloadFile answered 404"))).toMatchObject({ permanent: true });
  });

  it("tries again later when the link or GreenAPI is down", async () => {
    const busy = createGreenApiPhotoSource(client(), { fetch: files({ [stored.mediaRef]: () => new Response("busy", { status: 503 }) }).fetch });
    expect(busy.isPermanent(await busy.downloadPhoto(stored).catch((err: unknown) => err))).toBe(false);

    const down = createGreenApiPhotoSource(client(new GreenApiError(500, "HTTP_500", "GreenAPI downloadFile answered 500")), { fetch: files({}).fetch });
    expect(down.isPermanent(await down.downloadPhoto(stored).catch((err: unknown) => err))).toBe(false);
  });

  it("fetches https links only (the sandbox's own stand-in aside), and asks for a fresh link in place of any other", async () => {
    expect(linkAllowed("https://media.example/a.jpg", false)).toBe(true);
    expect(linkAllowed("http://media.example/a.jpg", false)).toBe(false);
    expect(linkAllowed("http://127.0.0.1:3300/greenapi/files/a", false)).toBe(false);
    expect(linkAllowed("http://127.0.0.1:3300/greenapi/files/a", true)).toBe(true);
    expect(linkAllowed("http://10.0.0.1/a.jpg", true)).toBe(false);

    const { fetch, fetched } = files({ "https://media.example/fresh.jpg": () => new Response(JPEG) });
    const greenapi = client();
    await createGreenApiPhotoSource(greenapi, { fetch }).downloadPhoto({ ...stored, mediaRef: "http://media.example/a.jpg" });
    expect(greenapi.calls).toHaveLength(1);
    expect(fetched.map((call) => call.url)).toEqual(["https://media.example/fresh.jpg"]);
  });
});

describe("greenApiPhotoSettings", () => {
  const base: GreenApiIntakeConfig = {
    passportsEnabled: true,
    mode: "live",
    filesKey: Buffer.alloc(32, 1),
    apiUrl: "https://7103.api.greenapi.com",
    instanceId: "1101000001",
    apiToken: "token-123",
    allowedNumbers: "",
  };

  it("is off unless everything is in place", () => {
    expect(greenApiPhotoSettings({ ...base, mode: "off" })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, passportsEnabled: false })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, filesKey: null })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, apiUrl: undefined })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, instanceId: undefined })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, apiToken: undefined })).toBeNull();
  });

  it("reads everyone in live mode, and only the listed numbers in test mode", () => {
    expect(greenApiPhotoSettings(base)).toEqual({ allowedNumbers: null });
    expect(greenApiPhotoSettings({ ...base, mode: "test", allowedNumbers: "0502222222" })).toEqual({ allowedNumbers: new Set(["972502222222"]) });
  });
});
```

- [ ] **Step 4: Run them and watch them fail**

Run: `cd Server && npx vitest run src/domains/passports/greenapi-photos.test.ts`
Expected: FAIL, with `Cannot find module './greenapi-photos.js'`.

- [ ] **Step 5: Write greenapi-photos.ts**

```ts
import { env } from "../../config/env.js";
import type { Queryable } from "../../config/pg.js";
import { GreenApiError, type GreenApiClient } from "./greenapi-client.js";
import { passportFilesKeyFromEnv } from "./passport.intake.service.js";
import { MAX_PHOTO_BYTES, isPhotoType, photoTypeOf, type PhotoType } from "./photo-file.js";
import type { PhotoSource, StoredPhoto } from "./photo-worker.js";
import { PHOTOS_PER_CONVERSATION_PER_HOUR, REPLY_WINDOW_MS, testList } from "./whatsapp-photos.js";

/**
 * Passport photos from GreenAPI's queue: which notifications are kept, the row each kept one
 * becomes, and the photo's download, with one fresh link when the stored one has expired.
 * Spec: docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md ("How it works").
 */

export interface GreenApiPhotoSettings {
  /** In test mode, the only senders read (digits with the country code); null in live mode: everyone. */
  allowedNumbers: ReadonlySet<string> | null;
}

export interface GreenApiIntakeConfig {
  passportsEnabled: boolean;
  mode: "off" | "test" | "live";
  filesKey: Buffer | null;
  apiUrl: string | undefined;
  instanceId: string | undefined;
  apiToken: string | undefined;
  /** RONIT_WA_ALLOWED_NUMBERS as written: numbers separated by commas. */
  allowedNumbers: string;
}

/** On only with passports enabled, test or live, the files key, and GreenAPI's three settings. */
export function greenApiPhotoSettings(config: GreenApiIntakeConfig): GreenApiPhotoSettings | null {
  if (!config.passportsEnabled || config.mode === "off") return null;
  if (!config.filesKey || !config.apiUrl || !config.instanceId || !config.apiToken) return null;
  return { allowedNumbers: config.mode === "live" ? null : testList(config.allowedNumbers) };
}

/** The intake's settings from the environment, or null while it's off. */
export function greenApiPhotoSettingsFromEnv(): GreenApiPhotoSettings | null {
  return greenApiPhotoSettings({
    passportsEnabled: env.PASSPORTS_ENABLED,
    mode: env.PASSPORTS_WHATSAPP,
    filesKey: passportFilesKeyFromEnv(),
    apiUrl: env.GREENAPI_API_URL,
    instanceId: env.GREENAPI_INSTANCE_ID,
    apiToken: env.GREENAPI_API_TOKEN,
    allowedNumbers: env.RONIT_WA_ALLOWED_NUMBERS,
  });
}

/** Why a notification wasn't stored. The log counts these and never names anyone or shows content. */
export type PassReason = "not-incoming" | "not-private" | "not-a-photo" | "too-old" | "not-on-test-list" | "malformed";

/** A photo to store, from one notification. */
export interface GreenApiPhoto {
  /** greenapi:<idMessage> */
  messageKey: string;
  messageId: string;
  /** 9725…@c.us */
  chatId: string;
  /** The chat id's digits: the number with its country code. */
  senderPhone: string;
  senderName: string | null;
  /** GreenAPI's file link; empty when it gave none, and the download asks for one. */
  downloadUrl: string;
  mimeType: string | null;
  sentAt: Date;
}

/** The parts of an incoming message notification the intake reads. */
interface IncomingNotification {
  typeWebhook?: unknown;
  timestamp?: unknown;
  idMessage?: unknown;
  senderData?: { chatId?: unknown; senderName?: unknown } | null;
  messageData?: { typeMessage?: unknown; fileMessageData?: { downloadUrl?: unknown; mimeType?: unknown } | null } | null;
}

const PRIVATE_CHAT = /^(\d{6,15})@c\.us$/;
const MESSAGE_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Whether a notification is a photo to read: a customer's incoming message in a private chat, an
 * image or a photo sent as a file, sent within the last 24 hours, and from a number on the list in
 * test mode. Anything else is passed over, with the reason.
 */
export function photoFromNotification(body: unknown, settings: GreenApiPhotoSettings, now: Date): { photo: GreenApiPhoto } | { passed: PassReason } {
  const notification = (body ?? {}) as IncomingNotification;
  if (notification.typeWebhook !== "incomingMessageReceived") return { passed: "not-incoming" };
  const chatId = typeof notification.senderData?.chatId === "string" ? notification.senderData.chatId : "";
  const phone = PRIVATE_CHAT.exec(chatId)?.[1];
  // Groups (@g.us), statuses (status@broadcast) and anything else are left alone.
  if (!phone) return { passed: "not-private" };

  const type = notification.messageData?.typeMessage;
  const file = notification.messageData?.fileMessageData ?? null;
  const mimeType = typeof file?.mimeType === "string" ? file.mimeType.toLowerCase() : null;
  // An image of unknown type is checked on download; a photo sent as a file must say it's one.
  const isPhoto = (type === "imageMessage" && (mimeType === null || isPhotoType(mimeType))) || (type === "documentMessage" && isPhotoType(mimeType));
  if (!isPhoto) return { passed: "not-a-photo" };

  if (typeof notification.idMessage !== "string" || !MESSAGE_ID.test(notification.idMessage)) return { passed: "malformed" };
  if (typeof notification.timestamp !== "number" || !Number.isFinite(notification.timestamp)) return { passed: "malformed" };
  const sentAt = new Date(notification.timestamp * 1000);
  if (now.getTime() - sentAt.getTime() > REPLY_WINDOW_MS) return { passed: "too-old" };

  if (settings.allowedNumbers && !settings.allowedNumbers.has(phone)) return { passed: "not-on-test-list" };

  const senderName = typeof notification.senderData?.senderName === "string" ? notification.senderData.senderName.trim().slice(0, 100) : "";
  return {
    photo: {
      messageKey: `greenapi:${notification.idMessage}`,
      messageId: notification.idMessage,
      chatId,
      senderPhone: phone,
      senderName: senderName || null,
      downloadUrl: typeof file?.downloadUrl === "string" ? file.downloadUrl : "",
      mimeType,
      sentAt,
    },
  };
}

/** Stores a photo for the worker, unless its chat has sent 20 this hour. A photo stored already isn't stored again. */
export async function storeGreenApiPhoto(db: Queryable, photo: GreenApiPhoto, now: Date): Promise<"stored" | "duplicate" | "hourly-cap"> {
  const { rows } = await db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM whatsapp_photos WHERE chat_id = $1 AND created_at > $2",
    [photo.chatId, new Date(now.getTime() - 3_600_000)],
  );
  if ((rows[0]?.count ?? 0) >= PHOTOS_PER_CONVERSATION_PER_HOUR) return "hourly-cap";
  const inserted = await db.query(
    `INSERT INTO whatsapp_photos (message_key, channel, chat_id, message_id, sender_phone, sender_name, media_ref, mime_type, sent_at, next_try_at, created_at, updated_at)
     VALUES ($1, 'greenapi', $2, $3, $4, $5, $6, $7, $8, $9, $9, $9)
     ON CONFLICT (message_key) DO NOTHING
     RETURNING id`,
    [photo.messageKey, photo.chatId, photo.messageId, photo.senderPhone, photo.senderName, photo.downloadUrl, photo.mimeType, photo.sentAt, now],
  );
  return inserted.rows.length > 0 ? "stored" : "duplicate";
}

/** Whether a file link may be fetched: https only. The sandbox's stand-in (http, on this computer) only when allowed. */
export function linkAllowed(url: string, allowLocalHttp: boolean): boolean {
  if (/^https:\/\/[^/]/i.test(url)) return true;
  return allowLocalHttp && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url);
}

/** Answers to a stored link after which a fresh link is worth asking for. */
const EXPIRED = [403, 404, 410];
/** File failures a retry won't change. */
const PERMANENT_FILE = [400, 403, 404, 410, 413, 415, 422];

export interface GreenApiSourceOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Only the sandbox: its stand-in serves files over http on this computer. */
  allowLocalHttp?: boolean;
}

/** GreenAPI as the worker's photo source. A file is fetched with no token, and its bytes decide its type. */
export function createGreenApiPhotoSource(client: Pick<GreenApiClient, "downloadFile">, options: GreenApiSourceOptions = {}): PhotoSource {
  const send: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));

  async function fetchPhoto(url: string): Promise<{ bytes: Buffer; mimeType: PhotoType }> {
    if (!linkAllowed(url, options.allowLocalHttp === true)) throw new GreenApiError(404, "NO_LINK", "No https link to the photo");
    let response: Response;
    try {
      response = await send(url, { method: "GET", signal: AbortSignal.timeout(options.timeoutMs ?? 20_000) });
    } catch {
      throw new GreenApiError(0, "FILE_NETWORK_ERROR", "The photo's link didn't answer");
    }
    if (!response.ok) throw new GreenApiError(response.status, `FILE_HTTP_${response.status}`, `The photo's link answered ${response.status}`);
    if (Number(response.headers.get("content-length") ?? "0") > MAX_PHOTO_BYTES) throw new GreenApiError(413, "TOO_LARGE", "The photo is over 10 MB");
    const bytes = await readCapped(response);
    if (bytes.length === 0) throw new GreenApiError(422, "EMPTY", "The photo is empty");
    // The bytes decide, not the label.
    const mimeType = photoTypeOf(bytes);
    if (!mimeType) throw new GreenApiError(415, "NOT_A_PHOTO", "Not a JPEG, PNG or WebP photo");
    return { bytes, mimeType };
  }

  return {
    async downloadPhoto(photo: StoredPhoto) {
      try {
        return await fetchPhoto(photo.mediaRef);
      } catch (err) {
        if (!(err instanceof GreenApiError) || !EXPIRED.includes(err.status)) throw err;
        // The stored link has expired, or there was none: GreenAPI hands out a fresh one, once.
        return fetchPhoto(await client.downloadFile(photo.chatId, photo.messageId));
      }
    },
    isPermanent(err) {
      if (!(err instanceof GreenApiError)) return false;
      // A refusal from GreenAPI itself: only 400 and 404 mean the message is gone.
      if (err.code.startsWith("HTTP_")) return err.status === 400 || err.status === 404;
      return PERMANENT_FILE.includes(err.status);
    },
  };
}

/** The body, stopping at 10 MB even when the size isn't announced. */
async function readCapped(response: Response): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PHOTO_BYTES) {
      await reader.cancel();
      throw new GreenApiError(413, "TOO_LARGE", "The photo is over 10 MB");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}
```

- [ ] **Step 6: Run the tests, the typecheck and the lint**

Run: `cd Server && npx vitest run src/domains/passports && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(passports): GreenAPI photos: which notifications are kept, the stored row, and the download with a fresh link

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The pull loop

**Files:**
- Create: `Server/src/domains/passports/greenapi-puller.ts`
- Test: `Server/src/domains/passports/greenapi-puller.test.ts`

**Interfaces:**
- Consumes: `GreenApiClient`, `GreenApiSettings` and `GreenApiNotification` (Task 4); `photoFromNotification`, `storeGreenApiPhoto`, `GreenApiPhotoSettings` and `PassReason` (Task 5).
- Produces:
  - `settingsProblems(settings: GreenApiSettings): string[]` and `BACKOFF_MS`;
  - `pullOnce(deps: PullDeps): Promise<PullOutcome>`;
  - `startGreenApiPuller(deps: PullerDeps): Puller`, where `Puller { ended: Promise<void>; stop(): Promise<void> }`;
  - `PullerDeps { client; db; settings; now; photosArrived: () => void; waitSeconds?; sleep?(ms, signal) }`.

- [ ] **Step 1: Write the failing tests**

Create `greenapi-puller.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { logger } from "../../config/logger.js";
import type { Queryable } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { GreenApiError, type GreenApiNotification } from "./greenapi-client.js";
import { FIXTURE_NOW, incomingPhoto, incomingText } from "./greenapi.fixture.js";
import { pullOnce, settingsProblems, startGreenApiPuller, type PullerDeps } from "./greenapi-puller.js";

const GOOD = { markIncomingMessagesReaded: "no", keepOnlineStatus: "no", webhookUrl: "", incomingWebhook: "yes" };
const BUSY = () => new GreenApiError(503, "HTTP_503", "GreenAPI receiveNotification answered 503");

interface FakeGreenApi {
  queue: GreenApiNotification[];
  /** What each call to receiveNotification does before the queue is read: throw this error, or read. */
  plan: Array<Error | "read">;
  deleted: number[];
  received: number;
  settings: Record<string, unknown>;
  /** getStateInstance's answers in order; the last one repeats. */
  states: string[];
  stateChecks: number;
  onEmpty: () => void;
  client: PullerDeps["client"];
}

function fakeGreenApi(): FakeGreenApi {
  const fake: FakeGreenApi = {
    queue: [],
    plan: [],
    deleted: [],
    received: 0,
    settings: { ...GOOD },
    states: ["authorized"],
    stateChecks: 0,
    onEmpty: () => undefined,
    client: {
      async receiveNotification() {
        fake.received += 1;
        const step = fake.plan.shift();
        if (step instanceof Error) throw step;
        // GreenAPI hands out the oldest notification until it's deleted.
        const first = fake.queue[0];
        if (first) return first;
        fake.onEmpty();
        return null;
      },
      async deleteNotification(receiptId) {
        fake.deleted.push(receiptId);
        fake.queue = fake.queue.filter((notification) => notification.receiptId !== receiptId);
      },
      async getSettings() {
        return fake.settings;
      },
      async getStateInstance() {
        fake.stateChecks += 1;
        return fake.states.length > 1 ? fake.states.shift()! : fake.states[0]!;
      },
    },
  };
  return fake;
}

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  vi.clearAllMocks();
});

const queued = (receiptId: number, body: Record<string, unknown>): GreenApiNotification => ({ receiptId, body });
const pullDeps = (fake: FakeGreenApi, queryable: Queryable = db) => ({ client: fake.client, db: queryable, settings: { allowedNumbers: null }, now: () => FIXTURE_NOW });

/** Runs the loop on a fake clock: every wait moves the clock on at once. It stops at the first empty pull unless onEmpty says otherwise. */
function run(fake: FakeGreenApi, hooks: { onSleep?: (ms: number) => void; onEmpty?: (stop: () => void, advance: (ms: number) => void) => void } = {}) {
  let clock = FIXTURE_NOW.getTime();
  const sleeps: number[] = [];
  const photosArrived = vi.fn();
  const control = { stop: () => undefined as unknown };
  const advance = (ms: number) => {
    clock += ms;
  };
  fake.onEmpty = () => (hooks.onEmpty ? hooks.onEmpty(() => control.stop(), advance) : control.stop());
  const puller = startGreenApiPuller({
    client: fake.client,
    db,
    settings: { allowedNumbers: null },
    now: () => new Date(clock),
    photosArrived,
    waitSeconds: 5,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
      hooks.onSleep?.(ms);
    },
  });
  control.stop = () => void puller.stop();
  return { ended: puller.ended, sleeps, photosArrived };
}

describe("pullOnce", () => {
  it("stores a photo, then deletes its notification", async () => {
    const fake = fakeGreenApi();
    fake.queue = [queued(1, incomingPhoto())];

    expect(await pullOnce(pullDeps(fake))).toBe("stored");
    expect(fake.deleted).toEqual([1]);
    expect((await db.query("SELECT message_key FROM whatsapp_photos")).rows).toEqual([{ message_key: "greenapi:BAE5F4886F6F2D05" }]);
  });

  it("keeps the notification when storing fails, so it comes back", async () => {
    const fake = fakeGreenApi();
    fake.queue = [queued(1, incomingPhoto())];
    const down: Queryable = {
      query: async () => {
        throw new Error("database down");
      },
    } as unknown as Queryable;

    await expect(pullOnce(pullDeps(fake, down))).rejects.toThrow("database down");
    expect(fake.deleted).toEqual([]);
  });

  it("deletes what it passes over, storing nothing, and an empty queue is just empty", async () => {
    const fake = fakeGreenApi();
    fake.queue = [queued(1, incomingText())];

    expect(await pullOnce(pullDeps(fake))).toBe("not-a-photo");
    expect(await pullOnce(pullDeps(fake))).toBe("empty");
    expect(fake.deleted).toEqual([1]);
    expect((await db.query("SELECT 1 FROM whatsapp_photos")).rows).toEqual([]);
  });
});

describe("settingsProblems", () => {
  it("passes the settings that show nothing on WhatsApp, and names each one that would", () => {
    expect(settingsProblems(GOOD)).toEqual([]);
    expect(settingsProblems({ ...GOOD, markIncomingMessagesReaded: "yes" })).toEqual([expect.stringContaining("markIncomingMessagesReaded")]);
    expect(settingsProblems({ ...GOOD, keepOnlineStatus: "yes" })).toEqual([expect.stringContaining("keepOnlineStatus")]);
    expect(settingsProblems({ ...GOOD, webhookUrl: "https://hooks.example/x" })).toEqual([expect.stringContaining("webhookUrl")]);
    expect(settingsProblems({ ...GOOD, incomingWebhook: "no" })).toEqual([expect.stringContaining("incomingWebhook")]);
    // A missing webhookUrl is empty; the other three must be there.
    expect(settingsProblems({})).toHaveLength(3);
  });
});

describe("the pull loop", () => {
  it("starts the worker after each photo it stores, and deletes everything it pulls", async () => {
    const fake = fakeGreenApi();
    fake.queue = [queued(1, incomingPhoto({ idMessage: "BAE5A" })), queued(2, incomingPhoto({ idMessage: "BAE5B" })), queued(3, incomingText())];
    const { ended, photosArrived } = run(fake);
    await ended;

    expect(photosArrived).toHaveBeenCalledTimes(2);
    expect(fake.deleted).toEqual([1, 2, 3]);
  });

  it("waits 30 s, then 1, 2 and 5 minutes after failures, and starts over after a good pull", async () => {
    const fake = fakeGreenApi();
    fake.plan = [BUSY(), BUSY(), BUSY(), BUSY(), BUSY()];
    const first = run(fake);
    await first.ended;
    expect(first.sleeps).toEqual([30_000, 60_000, 120_000, 300_000, 300_000]);

    const again = fakeGreenApi();
    again.plan = [BUSY(), BUSY(), "read", BUSY()];
    again.queue = [queued(1, incomingPhoto())];
    const second = run(again);
    await second.ended;
    expect(second.sleeps).toEqual([30_000, 60_000, 30_000]);
  });

  it("doesn't pull while a setting is wrong, says which, and starts once it's fixed", async () => {
    const fake = fakeGreenApi();
    fake.settings = { ...GOOD, markIncomingMessagesReaded: "yes" };
    let pulledWhileWrong = -1;
    const { ended, sleeps } = run(fake, {
      onSleep: () => {
        pulledWhileWrong = fake.received;
        fake.settings = { ...GOOD };
      },
    });
    await ended;

    expect(pulledWhileWrong).toBe(0);
    expect(sleeps).toEqual([600_000]);
    expect(fake.received).toBe(1);
    expect(logger.error).toHaveBeenCalledWith({ problems: [expect.stringContaining("markIncomingMessagesReaded")] }, expect.any(String));
  });

  it("logs once when the link to the phone drops, and once when it's back", async () => {
    const fake = fakeGreenApi();
    fake.states = ["notAuthorized", "notAuthorized", "authorized"];
    const { ended } = run(fake, {
      onEmpty: (stop, advance) => {
        if (fake.stateChecks >= 3) stop();
        else advance(600_000);
      },
    });
    await ended;

    const errors = vi.mocked(logger.error).mock.calls.filter(([, message]) => String(message).includes("not linked"));
    expect(errors).toEqual([[{ state: "notAuthorized" }, expect.any(String)]]);
    expect(vi.mocked(logger.info).mock.calls.filter(([message]) => String(message).includes("linked to Ronit's WhatsApp again"))).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd Server && npx vitest run src/domains/passports/greenapi-puller.test.ts`
Expected: FAIL, with `Cannot find module './greenapi-puller.js'`.

- [ ] **Step 3: Write the puller**

Create `greenapi-puller.ts`:

```ts
import { logger } from "../../config/logger.js";
import type { Queryable } from "../../config/pg.js";
import type { GreenApiClient, GreenApiSettings } from "./greenapi-client.js";
import { photoFromNotification, storeGreenApiPhoto, type GreenApiPhotoSettings, type PassReason } from "./greenapi-photos.js";

/**
 * Pulls GreenAPI's queue of notifications. Each photo to read is stored for the photo worker, and only
 * then is the notification deleted from the queue. Nothing is read while GreenAPI's settings would show
 * anything on WhatsApp, and the link to Ronit's phone is watched.
 * Spec: docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md ("How it works" 1 and 6).
 */

/** How long one pull waits for a notification. */
const WAIT_SECONDS = 20;
/** The waits after failed pulls in a row: 30 s, then 1, 2 and 5 minutes, 5 at most. */
export const BACKOFF_MS = [30_000, 60_000, 120_000, 300_000];
/** How often the link and the settings are checked. */
const CHECK_EVERY_MS = 10 * 60_000;
/** How often the counts of notifications passed over are logged. */
const COUNTS_EVERY_MS = 3_600_000;

/**
 * What's wrong with GreenAPI's settings, one line each; empty when nothing would show on WhatsApp.
 * The server only reads them: they're set by hand in GreenAPI's console.
 */
export function settingsProblems(settings: GreenApiSettings): string[] {
  const problems: string[] = [];
  if (settings.markIncomingMessagesReaded !== "no") problems.push('markIncomingMessagesReaded must be "no", or customers see blue ticks Ronit never gave');
  if (settings.keepOnlineStatus !== "no") problems.push('keepOnlineStatus must be "no", or Ronit shows as online all day');
  const webhookSet = typeof settings.webhookUrl === "string" ? settings.webhookUrl.trim() !== "" : settings.webhookUrl != null;
  if (webhookSet) problems.push("webhookUrl must be empty, or GreenAPI pushes notifications instead of queueing them");
  if (settings.incomingWebhook !== "yes") problems.push('incomingWebhook must be "yes", or no incoming message reaches the queue');
  return problems;
}

export type PullOutcome = "empty" | "stored" | "duplicate" | "hourly-cap" | PassReason;

export interface PullDeps {
  client: Pick<GreenApiClient, "receiveNotification" | "deleteNotification">;
  db: Queryable;
  settings: GreenApiPhotoSettings;
  now: () => Date;
  /** How long a pull waits for a notification; 20 s unless set. */
  waitSeconds?: number;
}

/**
 * One pull: waits for a notification, stores it when it's a photo to read, then deletes it from
 * GreenAPI's queue. When storing fails, the notification stays queued and comes back on a later pull.
 */
export async function pullOnce(deps: PullDeps): Promise<PullOutcome> {
  const notification = await deps.client.receiveNotification(deps.waitSeconds ?? WAIT_SECONDS);
  if (!notification) return "empty";
  const result = photoFromNotification(notification.body, deps.settings, deps.now());
  const outcome = "photo" in result ? await storeGreenApiPhoto(deps.db, result.photo, deps.now()) : result.passed;
  await deps.client.deleteNotification(notification.receiptId);
  return outcome;
}

export interface PullerDeps extends PullDeps {
  client: Pick<GreenApiClient, "receiveNotification" | "deleteNotification" | "getSettings" | "getStateInstance">;
  /** Starts the photo worker after a photo is stored. */
  photosArrived: () => void;
  /** Waits; it ends early when the puller stops. Tests pass their own. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface Puller {
  /** Resolves when the loop has ended. */
  ended: Promise<void>;
  /** Stops after the pull in progress; resolves when the loop has ended. */
  stop(): Promise<void>;
}

function sleepUnlessStopped(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

function codeOf(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : err instanceof Error ? err.name : "unknown";
}

/** Starts the pull loop. It reads only while GreenAPI's settings pass, and checks them and the link every 10 minutes. */
export function startGreenApiPuller(deps: PullerDeps): Puller {
  const sleep = deps.sleep ?? sleepUnlessStopped;
  const stopping = new AbortController();
  let settingsPass: boolean | null = null;
  let link: string | null = null;
  let checkedAt = Number.NEGATIVE_INFINITY;
  let failures = 0;
  const passedOver = new Map<string, number>();
  let countsAt = deps.now().getTime();

  async function check(): Promise<void> {
    const state = await deps.client.getStateInstance();
    if (state !== link) {
      if (state === "authorized") logger.info(link === null ? "GreenAPI is linked to Ronit's WhatsApp" : "GreenAPI is linked to Ronit's WhatsApp again");
      else logger.error({ state }, "GreenAPI is not linked to Ronit's WhatsApp: no passport photo arrives until the phone is linked again");
      link = state;
    }
    const problems = settingsProblems(await deps.client.getSettings());
    const pass = problems.length === 0;
    if (pass !== settingsPass) {
      if (pass) logger.info("GreenAPI settings checked, nothing shows on WhatsApp: reading passport photos, read-only");
      else logger.error({ problems }, "GreenAPI settings would show activity on WhatsApp: no passport photo is read until they're fixed in GreenAPI's console");
      settingsPass = pass;
    }
    checkedAt = deps.now().getTime();
  }

  function count(outcome: PullOutcome): void {
    if (outcome === "empty" || outcome === "stored") return;
    if (outcome === "hourly-cap") logger.warn("A chat sent over 20 photos this hour: the rest are passed over");
    passedOver.set(outcome, (passedOver.get(outcome) ?? 0) + 1);
    const at = deps.now().getTime();
    if (at - countsAt >= COUNTS_EVERY_MS) {
      logger.info({ passedOver: Object.fromEntries(passedOver) }, "GreenAPI notifications passed over (counts only)");
      passedOver.clear();
      countsAt = at;
    }
  }

  async function loop(): Promise<void> {
    while (!stopping.signal.aborted) {
      try {
        if (deps.now().getTime() - checkedAt >= CHECK_EVERY_MS) await check();
        if (!settingsPass) {
          await sleep(CHECK_EVERY_MS, stopping.signal);
          continue;
        }
        const outcome = await pullOnce(deps);
        failures = 0;
        if (outcome === "stored") deps.photosArrived();
        count(outcome);
      } catch (err) {
        const delay = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!;
        failures += 1;
        logger.warn({ code: codeOf(err), failures, retryInSeconds: delay / 1000 }, "GreenAPI pull failed: trying again");
        await sleep(delay, stopping.signal);
      }
    }
  }

  const ended = loop();
  return {
    ended,
    stop() {
      stopping.abort();
      return ended;
    },
  };
}
```

- [ ] **Step 4: Run the tests, the typecheck and the lint**

Run: `cd Server && npx vitest run src/domains/passports && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(passports): pull GreenAPI's queue only while its settings show nothing on WhatsApp, and watch the link

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Read passport photos through GreenAPI on the server

**Files:**
- Modify: `Server/src/domains/passports/photo-worker.ts` (`photoWorkerDepsFromEnv` and imports)
- Modify: `Server/src/domains/passports/passports.cron.ts`
- Modify: `Server/src/domains/greetings/zernio.webhook.ts`
- Modify: `Server/src/config/env.ts`, `Server/.env.example` (passport comments), `.claude/CLAUDE.md`

**Interfaces:**
- Consumes: `greenApiFromEnv` (Task 4); `greenApiPhotoSettingsFromEnv` and `createGreenApiPhotoSource` (Task 5); `startGreenApiPuller` (Task 6).
- Produces: `startPassportCrons(db)` starts the worker and the puller when `PASSPORTS_WHATSAPP` is `test` or `live`, `PASSPORT_FILES_KEY` is set and the three `GREENAPI_*` settings are set.

- [ ] **Step 1: Point the worker at GreenAPI**

In `photo-worker.ts`:
- Replace the imports of `photoIntakeFromEnv` and of `zernio-inbox.js` with:

```ts
import { REPLY_WINDOW_MS } from "./whatsapp-photos.js";
import { greenApiFromEnv } from "./greenapi-client.js";
import { createGreenApiPhotoSource, greenApiPhotoSettingsFromEnv } from "./greenapi-photos.js";
import type { PhotoType } from "./photo-file.js";
```

- Replace `photoWorkerDepsFromEnv` with:

```ts
/** The worker's dependencies from the environment, or null while the WhatsApp intake is off. Phase 1 reads through GreenAPI and sends nothing. */
export function photoWorkerDepsFromEnv(db: Db): PhotoWorkerDeps | null {
  if (!greenApiPhotoSettingsFromEnv()) return null;
  const client = greenApiFromEnv();
  if (!client) return null;
  return {
    intake: intakeDepsFromEnv(db),
    source: createGreenApiPhotoSource(client, { allowLocalHttp: sandboxLinks() }),
    // Read-only: no reply is recorded, and none is sent.
    sender: null,
    texts: { received: env.PASSPORT_MSG_RECEIVED, unreadable: env.PASSPORT_MSG_UNREADABLE },
  };
}

/** Only the sandbox's stand-in serves files over http, on this computer, and never in production. */
function sandboxLinks(): boolean {
  return env.NODE_ENV !== "production" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(env.GREENAPI_API_URL ?? "");
}
```

Check that `env.NODE_ENV` exists in `env.ts` (`grep -n "NODE_ENV" Server/src/config/env.ts`). It is the server's own setting.

- [ ] **Step 2: Start the puller with the worker**

Replace the part of `startPassportCrons` from `const workerDeps = photoWorkerDepsFromEnv(db);` to the end of the function with:

```ts
  const workerDeps = photoWorkerDepsFromEnv(db);
  const settings = greenApiPhotoSettingsFromEnv();
  const client = greenApiFromEnv();
  if (!workerDeps || !settings || !client) {
    logger.info(
      { mode: env.PASSPORTS_WHATSAPP },
      "WhatsApp passport photos off (needs PASSPORTS_WHATSAPP test or live, PASSPORT_FILES_KEY, and GREENAPI_API_URL, GREENAPI_INSTANCE_ID and GREENAPI_API_TOKEN)",
    );
    return;
  }
  if (settings.allowedNumbers && settings.allowedNumbers.size === 0) {
    logger.error(
      'PASSPORTS_WHATSAPP=test reads only the numbers listed in RONIT_WA_ALLOWED_NUMBERS, and the list has none ("all" counts as none) - no photo will be read',
    );
  }
  const worker = createPhotoWorker(workerDeps);
  registerPhotoWorker(worker);
  // The puller starts the worker as photos arrive; every minute catches retries and restarts.
  scheduleExclusive("* * * * *", "passport photo worker", () => worker.run());
  startGreenApiPuller({ client, db, settings, now: () => new Date(), photosArrived: kickPhotoWorker });
  logger.info({ mode: env.PASSPORTS_WHATSAPP }, "WhatsApp passport photos on, read-only through GreenAPI: nothing is ever sent");
}
```

Its imports become:

```ts
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { greenApiFromEnv } from "./greenapi-client.js";
import { greenApiPhotoSettingsFromEnv } from "./greenapi-photos.js";
import { startGreenApiPuller } from "./greenapi-puller.js";
import { intakeDepsFromEnv, retryPendingIntakes } from "./passport.intake.service.js";
import { createPhotoWorker, kickPhotoWorker, photoWorkerDepsFromEnv, registerPhotoWorker } from "./photo-worker.js";
```

- [ ] **Step 3: Unwire Zernio's photo path**

In `zernio.webhook.ts`, in `envDeps`, replace `photoIntake: photoIntakeFromEnv,` with:

```ts
  // Phase 1 reads passport photos through GreenAPI (passports/greenapi-puller.ts); Zernio's photo path waits for phase 2.
  photoIntake: () => null,
```

Remove `photoIntakeFromEnv` from its import of `../passports/whatsapp-photos.js`.

- [ ] **Step 4: Update the words in the settings and the docs**

In `env.ts`, the comment above `PASSPORTS_WHATSAPP` becomes:

```ts
  // Passport photos from WhatsApp, read through GreenAPI (docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md):
  // "off"; "test" reads only RONIT_WA_ALLOWED_NUMBERS; "live" everyone. Nothing is ever sent. Needs PASSPORTS_ENABLED,
  // PASSPORT_FILES_KEY and the GREENAPI_* settings.
```

In `.env.example`, the passport block's first two comment lines become:

```
# --- Passport photos from WhatsApp, read through GreenAPI (needs DATABASE_URL, OPENROUTER_API_KEY and the GREENAPI_* settings below) ---
# "off"; "test" reads only RONIT_WA_ALLOWED_NUMBERS ("all" reads nobody); "live" everyone. Nothing is sent. Also needs PASSPORTS_ENABLED=true.
```

The comment above `PASSPORT_MSG_RECEIVED` there becomes `# The replies for a later phase; phase 1 sends nothing. {שם} becomes the name on the passport.`

In `.claude/CLAUDE.md`, under "Passports + greetings", replace the line that starts with `- Photos now arrive on WhatsApp through Zernio` with:

```
  - Photos arrive on Ronit's WhatsApp and are read through GreenAPI, read-only ([spec](docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md)): the server pulls GreenAPI's queue ([greenapi-puller.ts](Server/src/domains/passports/greenapi-puller.ts)), files each passport photo, and sends nothing: no replies, no read receipts, no online status. Its client knows five read methods only. Off unless `PASSPORTS_WHATSAPP` is `test` or `live` and `GREENAPI_*` are set; it reads nothing while GreenAPI's settings would show activity. Zernio's photo path ([first design](docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md)) is built but not wired.
```

In the same section, `without Zernio` in the sandbox line becomes `with a stand-in GreenAPI`.

- [ ] **Step 5: Run the full Server gate**

Run: `cd Server && npm run typecheck && npm run lint && MONDAY_API_TOKEN=dummy-token-for-tests-only-0000 npx vitest run --reporter=dot`
Expected: PASS. Check that the sandbox still typechecks: `tsconfig.sandbox.json` is part of `npm run typecheck`.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(passports): read passport photos through GreenAPI, read-only; Zernio's photo path waits for phase 2

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: The dashboard says "we asked" only when we did

**Files:**
- Modify: `Server/src/domains/dashboard/customers.service.ts`; test `Server/src/domains/dashboard/customers.intakes.test.ts`
- Modify: `dashboard/src/data/types.ts`, `dashboard/src/content/customers.he.ts`, `dashboard/src/content/customers.en.ts`, `dashboard/src/content/overview.he.ts`, `dashboard/src/content/overview.en.ts`, `dashboard/src/screens/customers/customer-helpers.ts`, `dashboard/src/screens/customers/PassportCard.tsx`, and every `PassportIntake` fixture that the typecheck names
- Test: `dashboard/src/screens/customers/intake-line.test.ts`

**Interfaces:**
- Produces: `PassportIntakeDto.asked: boolean` (server) and `PassportIntake.asked: boolean` (dashboard), true only when `reply_sent_at` is set; `intakeMatchLine(intake, words, lines): string`.

- [ ] **Step 1: Write the failing server test**

In `customers.intakes.test.ts`, add `beforeEach` to the vitest import, add `beforeEach(async () => { await db.reset(); });` after `afterAll`, and add:

```ts
  it("says the customer was asked for a clearer photo only when a reply really went out", async () => {
    await db.query(
      `INSERT INTO passport_intakes (source, external_id, sender_phone, sender_name, received_at, photo_mime, status, reason, reply, reply_sent_at)
       VALUES ('whatsapp', 'gid.asked', '972501111111', 'Sender', $1, 'image/jpeg', 'unreadable', 'low-confidence', 'unreadable', $1),
              ('whatsapp', 'gid.read-only', '972501111111', 'Sender', $2, 'image/jpeg', 'unreadable', 'mrz-unverified', NULL, NULL)`,
      [new Date(Date.UTC(2026, 11, 6, 9, 0)), new Date(Date.UTC(2026, 11, 6, 9, 1))],
    );
    expect((await listIntakes(db)).map((intake) => [intake.reason, intake.asked])).toEqual([
      ["mrz-unverified", false],
      ["low-confidence", true],
    ]);
  });
```

Run: `cd Server && npx vitest run src/domains/dashboard/customers.intakes.test.ts`
Expected: FAIL. `asked` is undefined.

- [ ] **Step 2: Add `asked` on the server**

In `customers.service.ts`, add this to `PassportIntakeDto`:

```ts
  /** Whether the customer was really asked for a clearer photo: a reply went out. Phase 1 only reads, so never. */
  asked: boolean;
```

Then, in `listIntakes`:
- add `reply_sent_at: Date | null;` to the row type;
- add `, i.reply_sent_at` to the SELECT list after `i.customer_id`;
- add `asked: row.reply_sent_at !== null,` to the mapped object.

Run: `cd Server && npx vitest run src/domains/dashboard/customers.intakes.test.ts`
Expected: PASS.

- [ ] **Step 3: Write the failing dashboard test**

Create `dashboard/src/screens/customers/intake-line.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { customersCopy } from "../../content/customers.he";
import type { PassportIntake } from "../../data/types";
import { intakeMatchLine } from "./customer-helpers";

const intake = (overrides: Partial<PassportIntake> = {}): PassportIntake => ({
  id: "intake-1",
  name: "דנה טסטר",
  phone: "050-0000000",
  receivedAt: "2026-12-06T09:00:00Z",
  result: "unreadable",
  reason: "mrz-unverified",
  customerId: null,
  asked: false,
  ...overrides,
});
const lines = { match: customersCopy.passport.match, askForClearer: customersCopy.passport.askForClearer };

describe("intakeMatchLine", () => {
  it("tells the office to ask for a clearer photo when nobody asked", () => {
    expect(intakeMatchLine(intake(), "השורות שבתחתית לא נקראו", lines)).toBe("השורות שבתחתית לא נקראו. כדאי לבקש מהלקוח צילום ברור יותר.");
  });

  it("says we asked only when a reply really went out", () => {
    expect(intakeMatchLine(intake({ asked: true }), "השורות שבתחתית לא נקראו", lines)).toBe("השורות שבתחתית לא נקראו. ביקשנו מהלקוח צילום ברור יותר.");
  });

  it("leaves the other results as they were", () => {
    expect(intakeMatchLine(intake({ result: "matched", reason: "name" }), "השם תואם", lines)).toBe(
      "השם תואם. הדרכון נוסף לכרטיס הקיים ומספר הוואטסאפ נשמר.",
    );
  });
});
```

Run: `cd dashboard && npx vitest run src/screens/customers/intake-line.test.ts`
Expected: FAIL. `intakeMatchLine` isn't exported.

- [ ] **Step 4: Add the type, the words and the helper**

In `dashboard/src/data/types.ts`, add this to `PassportIntake` after `customerId`:

```ts
  /** Whether the customer was really asked for a clearer photo: a reply went out. Phase 1 only reads, so never. */
  asked: boolean;
```

In `customers.he.ts`:
- `inbox.result.unreadable: "ביקשנו צילום ברור יותר"` becomes `unreadable: "צריך צילום ברור יותר"`.
- After the `matchPhone` block, add:

```ts
    /** An unreadable passport when nobody asked the customer for a clearer photo (phase 1 only reads). */
    askForClearer: (reason: string) => `${reason}. כדאי לבקש מהלקוח צילום ברור יותר.`,
    askForClearerPhone: (reason: string) => `${reason}. כדאי לבקש צילום ברור יותר.`,
```

In `customers.en.ts`:
- `unreadable: "Asked for a clearer photo"` becomes `unreadable: "Needs a clearer photo"`.
- After the `matchPhone` block, add:

```ts
    askForClearer: (reason) => `${reason}. Ask the customer for a clearer photo.`,
    askForClearerPhone: (reason) => `${reason}. Ask for a clearer photo.`,
```

In `overview.he.ts`, `unreadable: "ביקשנו צילום דרכון ברור יותר"` becomes `unreadable: "דרכון לא נקרא, צריך צילום ברור יותר"`. In `overview.en.ts`, `unreadable: "Asked for a clearer passport photo"` becomes `unreadable: "Passport unreadable, needs a clearer photo"`.

In `customer-helpers.ts`, add `IntakeResult` to the type import from `../../data/types`, and add:

```ts
/** The line on how a WhatsApp passport reached the card. An unreadable one says the customer was asked for a clearer photo only when a reply really went out. */
export function intakeMatchLine(
  intake: PassportIntake,
  words: string,
  lines: { match: Readonly<Record<IntakeResult, (reason: string) => string>>; askForClearer: (reason: string) => string },
): string {
  if (intake.result === "unreadable" && !intake.asked) return lines.askForClearer(words);
  return lines.match[intake.result](words);
}
```

In `PassportCard.tsx`, replace the `const match = …` line with:

```tsx
  const match = intake
    ? intakeMatchLine(
        intake,
        reasonWords(copy.inbox.reason, intake.reason),
        compact
          ? { match: copy.passport.matchPhone, askForClearer: copy.passport.askForClearerPhone }
          : { match: copy.passport.match, askForClearer: copy.passport.askForClearer },
      )
    : null;
```

Add `intakeMatchLine` to its import from `./customer-helpers`.

- [ ] **Step 5: Give every fixture its `asked`**

Run: `cd dashboard && npm run typecheck`
Each `Property 'asked' is missing` error names a `PassportIntake` literal, for example in `src/data/demo/demoServices.ts` and `src/test/services.ts`. Add `asked: false` to each one, then run it again until it's clean.

- [ ] **Step 6: Run the dashboard gate and the server test**

Run: `cd dashboard && npm run typecheck && npm run lint && npx vitest run --reporter=dot`, then `cd ../Server && npm run typecheck && npx vitest run src/domains/dashboard`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(dashboard): say the customer was asked for a clearer photo only when a reply went out

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: The sandbox runs on a stand-in GreenAPI

**Files:**
- Create: `Server/sandbox/greenapi.ts`
- Rename and modify: `Server/sandbox/zernio.ts` → `Server/sandbox/chat-api.ts`
- Modify: `Server/sandbox/run.ts`, `Server/sandbox/start.ts`, `Server/sandbox/config.ts`, `Server/sandbox/README.md`, `Server/sandbox/chat/chat.js`, `Server/sandbox/chat/index.html`, `Server/sandbox/chat/chat.css`

**Interfaces:**
- Consumes: the server's env names `GREENAPI_API_URL`, `GREENAPI_INSTANCE_ID` and `GREENAPI_API_TOKEN`; photo keys `greenapi:<idMessage>`.
- Produces:
  - `createStandInGreenApi(config): GreenApiStandIn`, where `GreenApiStandIn { api: Router; enqueue(body, tag): void; queued(tag): boolean; linkFile(idMessage, mediaId): string; alarms(): string[]; toggles: { failNextDownload: boolean; expireNextLink: boolean }; reset(): void }`;
  - `createSandboxChat(config): SandboxChat`, where `SandboxChat { chat: Router; mediaFile(id): Promise<{ bytes: Buffer; mimeType: string } | null> }`.

- [ ] **Step 1: Write the stand-in GreenAPI**

Create `Server/sandbox/greenapi.ts`:

```ts
/**
 * The sandbox's stand-in for GreenAPI, on GreenAPI's own paths (/waInstance<id>/<method>/<token>):
 * - a queue of notifications that the test chat fills, which the server pulls and deletes;
 * - links to the photos' files, the next of which can be made to expire or fail;
 * - an alarm: any call outside the five read methods is refused and recorded, and the chat shows it in red.
 */
import express, { type Request, type Response, type Router } from "express";

export interface GreenApiStandInConfig {
  instanceId: string;
  apiToken: string;
  /** Where the stand-in is mounted, for the file links it hands out: http://127.0.0.1:3300/greenapi */
  publicUrl: string;
  /** A photo's bytes and type by its media id, from the chat's store. */
  media: (mediaId: string) => Promise<{ bytes: Buffer; mimeType: string } | null>;
}

export interface StandInToggles {
  failNextDownload: boolean;
  expireNextLink: boolean;
}

export interface GreenApiStandIn {
  api: Router;
  /** Queues a notification for the server; the tag groups the ones of one chat message. */
  enqueue(body: Record<string, unknown>, tag: string): void;
  /** Whether a notification with this tag is still queued: the server hasn't pulled and deleted it yet. */
  queued(tag: string): boolean;
  /** Links a message to its file, so downloadFile can hand out a fresh link. Returns a link. */
  linkFile(idMessage: string, mediaId: string): string;
  /** Calls outside the five read methods, oldest first, with the token hidden. */
  alarms(): string[];
  toggles: StandInToggles;
  reset(): void;
}

/** The settings the server checks before it reads: these show nothing on WhatsApp. */
const SETTINGS = {
  wid: "972500000000@c.us",
  webhookUrl: "",
  webhookUrlToken: "",
  markIncomingMessagesReaded: "no",
  markIncomingMessagesReadedOnReply: "no",
  keepOnlineStatus: "no",
  incomingWebhook: "yes",
  outgoingWebhook: "no",
  outgoingMessageWebhook: "no",
  outgoingAPIMessageWebhook: "no",
  stateWebhook: "no",
  deviceWebhook: "no",
};

const ROUTE = /^\/waInstance([^/]+)\/([A-Za-z]+)\/([^/]+)(?:\/([^/]+))?$/;
const MEDIA_ID = /^[a-f0-9]{32}$/;

export function createStandInGreenApi(config: GreenApiStandInConfig): GreenApiStandIn {
  let queue: Array<{ receiptId: number; body: Record<string, unknown>; tag: string }> = [];
  let receipts = 0;
  let version = 0;
  const files = new Map<string, string>();
  const alarms: string[] = [];
  const waiting = new Set<() => void>();
  const toggles: StandInToggles = { failNextDownload: false, expireNextLink: false };

  const link = (mediaId: string) => `${config.publicUrl}/files/${mediaId}?v=${(version += 1)}`;
  const alarm = (req: Request) => {
    alarms.push(`${req.method} ${req.path.split(config.apiToken).join("…")}`);
    console.error(`Sandbox: the server called GreenAPI outside the five read methods: ${alarms.at(-1)}`);
  };

  /** Waits until a notification is queued, or the wait is over. */
  function nextNotification(seconds: number): Promise<void> {
    if (queue.length > 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(done, seconds * 1000);
      waiting.add(done);
    });
  }

  const api = express.Router();

  api.get("/files/:id", async (req: Request, res: Response) => {
    if (toggles.expireNextLink) {
      toggles.expireNextLink = false;
      res.status(410).send("The sandbox expired this link on purpose");
      return;
    }
    if (toggles.failNextDownload) {
      toggles.failNextDownload = false;
      res.status(500).send("The sandbox failed this download on purpose");
      return;
    }
    const id = String(req.params.id);
    const file = MEDIA_ID.test(id) ? await config.media(id) : null;
    if (!file) {
      res.status(404).send("No such file");
      return;
    }
    res.type(file.mimeType).send(file.bytes);
  });

  api.use(express.json({ limit: "100kb" }));
  api.use(async (req: Request, res: Response) => {
    const match = ROUTE.exec(req.path);
    if (!match || match[1] !== config.instanceId || match[3] !== config.apiToken) {
      alarm(req);
      res.status(401).json({ error: "Unknown instance or token" });
      return;
    }
    const method = match[2];
    const extra = match[4];
    switch (`${req.method} ${method}`) {
      case "GET receiveNotification": {
        const seconds = Math.min(Math.max(Number(req.query.receiveTimeout) || 5, 5), 60);
        await nextNotification(seconds);
        const first = queue[0];
        res.json(first ? { receiptId: first.receiptId, body: first.body } : null);
        return;
      }
      case "DELETE deleteNotification": {
        const before = queue.length;
        queue = queue.filter((item) => item.receiptId !== Number(extra));
        res.json({ result: queue.length < before });
        return;
      }
      case "POST downloadFile": {
        const { idMessage } = (req.body ?? {}) as { idMessage?: unknown };
        const mediaId = typeof idMessage === "string" ? files.get(idMessage) : undefined;
        if (!mediaId) {
          res.status(400).json({ error: "Message not found" });
          return;
        }
        res.json({ downloadUrl: link(mediaId) });
        return;
      }
      case "GET getSettings":
        res.json(SETTINGS);
        return;
      case "GET getStateInstance":
        res.json({ stateInstance: "authorized" });
        return;
      default:
        alarm(req);
        res.status(403).json({ error: "The sandbox refuses every GreenAPI method but the five read ones" });
    }
  });

  return {
    api,
    enqueue(body, tag) {
      queue.push({ receiptId: (receipts += 1), body, tag });
      for (const wake of [...waiting]) wake();
    },
    queued: (tag) => queue.some((item) => item.tag === tag),
    linkFile(idMessage, mediaId) {
      files.set(idMessage, mediaId);
      return link(mediaId);
    },
    alarms: () => [...alarms],
    toggles,
    reset() {
      queue = [];
      files.clear();
      alarms.length = 0;
      toggles.failNextDownload = false;
      toggles.expireNextLink = false;
    },
  };
}
```

- [ ] **Step 2: Turn the Zernio stand-in into the chat's API on GreenAPI**

```bash
git mv Server/sandbox/zernio.ts Server/sandbox/chat-api.ts
```

In `chat-api.ts`, make these changes:

1. Replace the header comment and the imports with:

```ts
/**
 * The test chat's API and store. A customer's message goes to the stand-in GreenAPI as notifications,
 * one per photo as on WhatsApp, and the chat shows what the server did with each photo.
 * Conversations and photos stay in .data/chat.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import express, { type Request, type Response, type Router } from "express";
import type { Queryable } from "../src/config/pg.js";
import { toMsisdn } from "../src/domains/whatsapp/whatsapp.gateway.js";
import type { GreenApiStandIn } from "./greenapi.js";
```

2. Replace `StandInConfig` with:

```ts
export interface ChatConfig {
  dataDir: string;
  greenapi: GreenApiStandIn;
  /** Where the chat's links open the dashboard. */
  dashboardUrl: string;
  /** Whether OPENROUTER_API_KEY is set, for the chat's banner. */
  aiKey: boolean;
  db: Queryable;
  /** Empties the CRM and the saved passport photos, and puts the sample customers back. */
  resetCrm: () => Promise<void>;
}

export interface SandboxChat {
  chat: Router;
  /** A photo's bytes and type by its media id, for the stand-in's file links. */
  mediaFile(id: string): Promise<{ bytes: Buffer; mimeType: string } | null>;
}
```

3. `Photo` gets `idMessage: string;` (with the comment `/** The id of the WhatsApp message that carries this photo; the server keys it greenapi:<idMessage>. */`).
4. Delete `interface Delivery`. In `ChatMessage`, delete `wamid` and `deliveries`.
5. `State` becomes:

```ts
interface State {
  /** 2 since the chat runs on GreenAPI; an older file starts fresh. */
  version: 2;
  conversations: Conversation[];
  messages: ChatMessage[];
  /** Each photo's type, by its media id. */
  media: Record<string, string>;
  lastMessageId: string | null;
  counter: number;
}
```

`freshState()` returns `{ version: 2, conversations: [{ id: "conv_1", name: "דנה (בדיקה)", phone: "972541112233" }], messages: [], media: {}, lastMessageId: null, counter: 1 }`.

6. `Toggles` becomes `interface Toggles { backdateNext: boolean; }`.
7. `ReplyView` gets `| { state: "none" }`. In `PhotoView`, `| { stage: "delivering" }` and `| { stage: "delivery-failed"; status: number }` become `| { stage: "queued" }`.
8. `OutcomeRow` gets `reply: string | null;`, and `photoOutcomes`' SELECT gets `i.reply,` after `i.status AS intake_status,`.
9. `replyView` starts with:

```ts
  // Read-only: no reply was recorded, so none will go out.
  if (row.reply === null && !row.reply_sent_at) return { state: "none" };
```

10. `photoView` becomes:

```ts
function photoView(message: ChatMessage, photo: Photo, outcomes: Map<string, OutcomeRow>, queued: boolean): PhotoView {
  const row = outcomes.get(`greenapi:${photo.idMessage}`);
  // The server stores a photo before it deletes the notification, so a deleted one without a row was passed over.
  if (!row) return queued ? { stage: "queued" } : { stage: "ignored", old: message.backdated };
```

Keep the rest of the function body, from `if (row.status === "failed")` on, as it was.

11. Replace `export function createStandInZernio(config: StandInConfig): { api: Router; chat: Router } {` and everything up to `// ---- The test chat's API, mounted at /sandbox ----` with:

```ts
export function createSandboxChat(config: ChatConfig): SandboxChat {
  const stateFile = join(config.dataDir, "state.json");
  const mediaDir = join(config.dataDir, "media");
  mkdirSync(mediaDir, { recursive: true });
  const loaded = existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, "utf8")) as Partial<State>) : null;
  let state: State = loaded?.version === 2 ? (loaded as State) : freshState();
  const toggles: Toggles = { backdateNext: false };
  const save = () => writeFileSync(stateFile, JSON.stringify(state));
  const nextId = () => String((state.counter += 1));
  // After a restart, GreenAPI's stand-in can still hand out fresh links to earlier photos.
  for (const message of state.messages) for (const photo of message.photos) config.greenapi.linkFile(photo.idMessage, photo.mediaId);

  async function mediaFile(id: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
    const mimeType = MEDIA_ID.test(id) ? state.media[id] : undefined;
    return mimeType ? { bytes: await readFile(join(mediaDir, id)), mimeType } : null;
  }

  /** A notification in the shape of GreenAPI's incomingMessageReceived. A chat with no number is a WhatsApp username (@lid), which the server leaves alone. */
  function notification(conversation: Conversation, message: ChatMessage, idMessage: string, messageData: Record<string, unknown>): Record<string, unknown> {
    const chatId = conversation.phone ? `${conversation.phone}@c.us` : `${conversation.id}@lid`;
    return {
      typeWebhook: "incomingMessageReceived",
      instanceData: { idInstance: 1101000001, wid: "972500000000@c.us", typeInstance: "whatsapp" },
      timestamp: Math.floor(Date.parse(message.at) / 1000),
      idMessage,
      senderData: { chatId, chatName: conversation.name, sender: chatId, senderName: conversation.name, senderContactName: "" },
      messageData,
    };
  }

  /** Queues a message for the server: its text, then each photo as a message of its own, as on WhatsApp. */
  function enqueueMessage(conversation: Conversation, message: ChatMessage): void {
    if (message.text) {
      config.greenapi.enqueue(
        notification(conversation, message, `SANDBOX-${message.id}-T`, { typeMessage: "textMessage", textMessageData: { textMessage: message.text } }),
        message.id,
      );
    }
    for (const photo of message.photos) {
      config.greenapi.enqueue(
        notification(conversation, message, photo.idMessage, {
          typeMessage: photo.asFile ? "documentMessage" : "imageMessage",
          fileMessageData: {
            downloadUrl: config.greenapi.linkFile(photo.idMessage, photo.mediaId),
            caption: "",
            fileName: `${photo.idMessage}.${photo.mimeType.split("/")[1]}`,
            mimeType: photo.mimeType,
          },
        }),
        message.id,
      );
    }
  }

  async function sendMedia(res: Response, id: string): Promise<void> {
    const file = await mediaFile(id);
    if (!file) {
      res.status(404).json({ error: "Media not found" });
      return;
    }
    res.type(file.mimeType).send(file.bytes);
  }

```

12. In `chat.get("/state", …)`, replace the `res.json` call's object with:

```ts
    res.json({
      conversations: state.conversations,
      messages: state.messages.map((message) => {
        const queued = config.greenapi.queued(message.id);
        return { ...message, photos: message.photos.map((photo) => ({ ...photo, view: photoView(message, photo, outcomes, queued) })) };
      }),
      toggles: { ...toggles, ...config.greenapi.toggles },
      alarms: config.greenapi.alarms(),
      aiKey: config.aiKey,
      dashboardUrl: config.dashboardUrl,
    });
```

13. In `chat.post("/messages", …)`:
- `photos.push(...)` gets `idMessage: ""`. The id is set below, once the message has one.
- After `const id = nextId();`, add `photos.forEach((photo, index) => { photo.idMessage = \`SANDBOX-${id}-${index}\`; });`.
- In the `message` literal, delete `wamid` and `deliveries`.
- Replace everything from `state.messages.push(message);` to `res.json({ ok: true });` with:

```ts
    state.messages.push(message);
    state.lastMessageId = message.id;
    save();
    enqueueMessage(conversation, message);
    res.json({ ok: true });
```

14. Replace the `/redeliver`, `/toggles` and `/reset` handlers and the final `return` with:

```ts
  chat.post("/redeliver", (_req: Request, res: Response) => {
    const message = state.messages.find((candidate) => candidate.id === state.lastMessageId);
    const conversation = message && state.conversations.find((candidate) => candidate.id === message.conversationId);
    if (!message || !conversation) {
      res.status(400).json({ error: "No message yet" });
      return;
    }
    // GreenAPI can deliver a message twice; the server stores each photo once.
    enqueueMessage(conversation, message);
    res.json({ ok: true });
  });

  chat.post("/toggles", (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.backdateNext === "boolean") toggles.backdateNext = body.backdateNext;
    if (typeof body.failNextDownload === "boolean") config.greenapi.toggles.failNextDownload = body.failNextDownload;
    if (typeof body.expireNextLink === "boolean") config.greenapi.toggles.expireNextLink = body.expireNextLink;
    res.json({ toggles: { ...toggles, ...config.greenapi.toggles } });
  });

  chat.post("/reset", async (_req: Request, res: Response) => {
    await config.resetCrm();
    config.greenapi.reset();
    toggles.backdateNext = false;
    rmSync(mediaDir, { recursive: true, force: true });
    mkdirSync(mediaDir, { recursive: true });
    state = freshState();
    save();
    res.json({ ok: true });
  });

  return { chat, mediaFile };
}
```

15. Keep `PHOTO_DATA_URL`, `MEDIA_ID` and `DAY_MS`: the chat still uses them, the last one for backdated messages. `createHmac`, `authorized`, `deliver`, `eventFor` and the `api` router are gone with step 11. If typecheck or lint names anything else as unused, delete it.

- [ ] **Step 3: Wire it in run.ts, start.ts and config.ts**

In `config.ts`, replace the `ACCOUNT_ID` lines with:

```ts
/** The stand-in GreenAPI's instance id; the same on every start. */
export const GREENAPI_INSTANCE_ID = "1101000001";
```

In `run.ts`:
- Replace the `ACCOUNT_ID` import with `GREENAPI_INSTANCE_ID`.
- Replace `import { createStandInZernio } from "./zernio.js";` with:

```ts
import { createSandboxChat, type SandboxChat } from "./chat-api.js";
import { createStandInGreenApi } from "./greenapi.js";
```

- Replace the `const zernio = createStandInZernio({ … });` call with:

```ts
  let chat: SandboxChat | null = null;
  const greenapi = createStandInGreenApi({
    instanceId: GREENAPI_INSTANCE_ID,
    apiToken: process.env.GREENAPI_API_TOKEN ?? "",
    publicUrl: `http://127.0.0.1:${PORT}/greenapi`,
    media: async (id) => (chat ? chat.mediaFile(id) : null),
  });
  chat = createSandboxChat({
    dataDir: join(DATA_DIR, "chat"),
    greenapi,
    dashboardUrl: `http://localhost:${DASHBOARD_PORT}`,
    aiKey: Boolean(process.env.OPENROUTER_API_KEY),
    db: crm,
    resetCrm: async () => {
      await resetSandboxCrm(crm);
      rmSync(filesDir, { recursive: true, force: true });
    },
  });
```

- Replace the two mounts with:

```ts
  sandbox.use("/greenapi", greenapi.api);
  sandbox.use("/sandbox", chat.chat);
```

In `start.ts`:
- Change the header line `- a stand-in for Zernio;` to `- a stand-in for GreenAPI, read-only like the server;`.
- Replace the `ACCOUNT_ID` import with `GREENAPI_INSTANCE_ID`.
- In `Object.assign(process.env, …)`, replace the four `ZERNIO_*` lines with:

```ts
    GREENAPI_API_URL: `http://127.0.0.1:${PORT}/greenapi`,
    GREENAPI_INSTANCE_ID,
    GREENAPI_API_TOKEN: randomBytes(16).toString("hex"),
```

- [ ] **Step 4: Update the chat page**

In `chat/chat.js`, in the Hebrew strings:
- `zernio: "מקרים של Zernio"` becomes `cases: "מקרים של GreenAPI"`.
- `failReply: …` becomes `expireLink: "הקישור הבא לקובץ יפוג"`.
- `redeliver: …` becomes `redeliver: "שליחה חוזרת של ההודעה האחרונה"`.
- `delivering: …` becomes `queued: "בתור של GreenAPI"`.
- Delete `deliveryFailed`.
- After `replyFailed`, add `replyNone: "בלי תשובה: קריאה בלבד",` and `alarm: (calls) => \`אזעקה: השרת קרא ל-GreenAPI מחוץ לחמש פעולות הקריאה: ${calls.join(", ")}\`,`.

In the English strings:
- `zernio: "Zernio's edge cases"` becomes `cases: "GreenAPI's edge cases"`.
- `failReply` becomes `expireLink: "The next file link expires"`.
- `redeliver: "Queue the last message again"`.
- `delivering` becomes `queued: "In GreenAPI's queue"`.
- Delete `deliveryFailed`.
- Add `replyNone: "No reply: read-only",` and `alarm: (calls) => \`Alarm: the server called GreenAPI outside the five read methods: ${calls.join(", ")}\`,`.

In `outcome()`:
- `reply` gets a first line: `if (r.state === "none") add(s.replyNone, "muted"); else`. The existing `if (r.state === "sent")` follows it.
- Replace the `delivering` and `delivery-failed` cases with `case "queued": add(s.queued, "wait"); break;`.

In `render()`:
- Replace `$("t-reply").checked = ui.data.toggles.failNextReply;` with `$("t-expire").checked = ui.data.toggles.expireNextLink;`.
- Add after the banner lines:

```js
  $("alarm").hidden = ui.data.alarms.length === 0;
  $("alarm").textContent = ui.data.alarms.length ? t().alarm(ui.data.alarms) : "";
```

In the toggle wiring, `["t-reply", "failNextReply"]` becomes `["t-expire", "expireNextLink"]`.

In `chat/index.html`:
- `data-t="zernio"` becomes `data-t="cases"`.
- The `t-reply` label becomes `<label class="toggle"><input type="checkbox" id="t-expire" /> <span data-t="expireLink"></span></label>`.
- Before `<div class="banner" id="banner" hidden></div>`, add `<div class="banner alarm" id="alarm" role="alert" hidden></div>`.

In `chat/chat.css`, after the `.banner` rule, add:

```css
.banner.alarm { background: #b42318; color: #fff; border-bottom-color: #8f1c13; font-weight: 600; }
```

In `README.md`, replace the second paragraph with:

```
Try the WhatsApp passport bot without GreenAPI or a phone. It runs on this computer only: a stand-in for GreenAPI (read-only, like the server; any other call shows a red alarm in the chat), a test WhatsApp chat, a throwaway CRM, and the dashboard on that CRM. Designs: [2026-11-08-passport-sandbox-design.md](../../docs/superpowers/specs/2026-11-08-passport-sandbox-design.md), [2026-12-06-passport-greenapi-readonly-design.md](../../docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md).
```

- [ ] **Step 5: Typecheck and lint**

Run: `cd Server && npm run typecheck && npm run lint`
Expected: PASS. Fix whatever the sandbox typecheck names, such as leftover references to `wamid`, `deliveries` or `lastEvent`.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(sandbox): a stand-in GreenAPI drives the test chat, with an alarm on any call but the five read ones

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Full gate and a sandbox run

**Files:** none new. This task fixes whatever the gate finds.

- [ ] **Step 1: The full gate**

```bash
cd Server && npm run typecheck && npm run lint && MONDAY_API_TOKEN=dummy-token-for-tests-only-0000 npx vitest run --reporter=dot
cd ../dashboard && npm run typecheck && npm run lint && npx vitest run --reporter=dot
```

Expected: everything passes.

- [ ] **Step 2: Run the sandbox end to end**

The worktree has no `Server/sandbox/.env`. Copy it from the main checkout without printing it:

```bash
cp /d/work/Ronit-Project/Server/sandbox/.env /d/work/Ronit-Project-passport-greenapi/Server/sandbox/.env
cd /d/work/Ronit-Project-passport-greenapi/Server && npm run sandbox
```

Run the sandbox in the background. Then send the specimen sample (`samples.js`, key `specimen`) through `POST http://localhost:3300/sandbox/messages`, from the default conversation `conv_1`. Poll `GET /sandbox/state` until the photo's `view.stage` is `filed`, `review` or `unreadable`.

Expected:
- the photo is filed;
- its `view.reply` is `{ state: "none" }`;
- `alarms` is `[]`;
- the server log has `WhatsApp passport photos on, read-only through GreenAPI` and `GreenAPI settings checked`;
- no line names a phone number.

Then stop the sandbox.

- [ ] **Step 3: Check the guarantees in the diff**

```bash
git diff origin/main --stat
git grep -n "waInstance" -- Server/src
git grep -n "sendReply\|sendMessage" -- Server/src/domains/passports
```

Expected:
- `waInstance` appears only in `greenapi-client.ts` and its test;
- `sendReply` appears only in `photo-worker.ts`, behind `if (!sender) return 0`, in `zernio-inbox.ts`, which isn't wired, and in tests;
- there is no `sendMessage`.

- [ ] **Step 4: Commit any fixes**

```bash
git add -A
git commit -m "fix(passports): what the full gate found

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

Skip this step when nothing changed. Nothing is pushed: the user decides on the PR.
