# Passport bot and its sandbox: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the WhatsApp side of the passport bot (switched off on the live server), and a sandbox on a developer's computer that tests it end to end without Zernio.

**Architecture:**
- **The bot** follows [the passport design](../specs/2026-11-05-passport-whatsapp-design.md):
  - Zernio's `message.received` events land in a `whatsapp_photos` table through the existing signed webhook;
  - a photo worker downloads each photo, files it through the existing `receivePassportPhoto` intake (now encrypting photos), and replies through Zernio's inbox API.
- **The sandbox** follows [the sandbox design](../specs/2026-11-08-passport-sandbox-design.md). It runs the server's own app, with a stand-in Zernio and a PGlite CRM, plus a plain-HTML test chat and the dashboard's dev server.

**Tech stack:** Node 22, TypeScript (NodeNext, `.js` import extensions), Express 5, Postgres via `pg`, PGlite in tests and the sandbox, Vitest with supertest. Dashboard: React 19, Vite.

## Global constraints

- **The repo is public:**
  - no secrets and no real people's data in code, tests or commits;
  - fixtures and samples use made-up names, or the ICAO 9303 specimen (Utopia, ERIKSSON ANNA MARIA).
- **Server tests on this machine:**
  - from `Server/`, `npx vitest run <files> --no-file-parallelism --pool=threads`; the forks pool doesn't start here;
  - run only the files a task names, once;
  - don't rerun to chase a flake. Report it instead.
- **Type-check and lint:**
  - `Server/`: `npx tsc --noEmit` and `npx eslint <files>`;
  - `dashboard/`: `npx tsc -p .` and `npx eslint <files>`.
- **Settings:** `PASSPORTS_WHATSAPP` defaults to `off`, so merging this changes nothing on the live server.
- **Logs:** never log passport details, image bytes or a reply's text.
- **Replies:** recorded on `passport_intakes`, never in `messages`, because the greetings outbox sends every queued row there.
- **Reply texts, verbatim:**
  - `PASSPORT_MSG_RECEIVED`: `תודה רבה! הדרכון של {שם} התקבל ונשמר אצלנו 🙏`
  - `PASSPORT_MSG_UNREADABLE`: `לא הצלחנו לקרוא את הדרכון מהתמונה. אפשר לשלוח שוב צילום של עמוד הפרטים? חשוב שכל העמוד ייכנס לתמונה, כולל שתי השורות שבתחתית, ושלא יהיה סנוור 🙏`
- **Commits:** every commit message ends with a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **The VPS:** never touched, except Task 10's read-only copy of the OpenRouter key, which is never printed.

## Files

| File | Responsibility | Task |
|---|---|---|
| `Server/src/lib/file-box.ts` (+ test) | AES-256-GCM for photo files | 1 |
| `Server/src/config/env.ts` | `PASSPORTS_WHATSAPP`, `PASSPORT_FILES_KEY`, `PASSPORT_MSG_RECEIVED`, `PASSPORT_MSG_UNREADABLE` | 1 |
| `Server/src/domains/passports/passport.intake.service.ts` (+ test) | encrypted photos (1); `unreadable`, deleted photos, the `reply` column (2); `shownName` (5) | 1, 2, 5 |
| `Server/src/db/migrations/006_whatsapp_passports.ts`, `index.ts`, `test-db.ts`, `migrate.test.ts` | `whatsapp_photos`, the new status, the reply columns | 2 |
| `Server/src/domains/passports/zernio-inbox.ts` (+ test) | download a photo; send a reply | 3 |
| `Server/src/domains/passports/whatsapp-photos.ts` (+ test) | which events are photos to read; storing them | 4 |
| `Server/src/domains/greetings/zernio.webhook.ts` | `message.received`, then kick the worker | 4, 5 |
| `Server/src/domains/passports/photo-worker.ts` (+ test) | download → intake → reply; retries | 5 |
| `Server/src/domains/passports/passports.cron.ts` | start the worker every minute | 5 |
| `Server/src/domains/dashboard/customers.service.ts` (+ new test) | the inbox lists passports only, with `unreadable` | 6 |
| `dashboard/src/...` (types, copy, inbox, overview card, passport card) | the new result and reasons in words | 6 |
| `Server/src/app.ts`, `Server/src/server.ts`, `Server/src/db/startup.ts` (+ tests) | the app split from start-up; `useCrmDatabase` | 7 |
| `Server/sandbox/*.ts`, `Server/tsconfig.sandbox.json`, `Server/package.json`, `Server/.gitignore` | the sandbox's server side | 8 |
| `Server/sandbox/chat/*` | the test WhatsApp chat | 9 |

---

### Task 1: Passport photos encrypted at rest

**Files:**
- Create: `Server/src/lib/file-box.ts`, `Server/src/lib/file-box.test.ts`
- Modify: `Server/src/config/env.ts` (after the `PASSPORTS_ENABLED` line), `Server/src/domains/passports/passport.intake.service.ts`, `Server/src/domains/passports/passport.intake.service.test.ts`

**Interfaces:**
- **Produces:**
  - `sealFile(plain: Buffer, key: Buffer, context: string): Buffer`;
  - `openFile(sealed: Buffer, key: Buffer, context: string): Buffer`;
  - `fileKeyFromBase64(base64: string): Buffer`;
  - `IntakeDeps.filesKey: Buffer | null`;
  - `passportFilesKeyFromEnv(): Buffer | null`;
  - the env fields `PASSPORTS_WHATSAPP: "off" | "test" | "live"`, `PASSPORT_FILES_KEY?: string`, `PASSPORT_MSG_RECEIVED: string` and `PASSPORT_MSG_UNREADABLE: string`.

- [ ] **Step 1: Write the failing test** `Server/src/lib/file-box.test.ts`

```ts
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fileKeyFromBase64, openFile, sealFile } from "./file-box.js";

const key = randomBytes(32);
const photo = Buffer.from("a passport photo's bytes");

describe("file-box", () => {
  it("opens what it sealed, and the sealed bytes don't hold the photo", () => {
    const sealed = sealFile(photo, key, "intake-1");
    expect(sealed.includes(photo)).toBe(false);
    expect(openFile(sealed, key, "intake-1")).toEqual(photo);
  });

  it("uses a new IV every time", () => {
    expect(sealFile(photo, key, "intake-1").equals(sealFile(photo, key, "intake-1"))).toBe(false);
  });

  it("refuses another key, another intake, a changed file, or a file it never sealed", () => {
    const sealed = sealFile(photo, key, "intake-1");
    expect(() => openFile(sealed, randomBytes(32), "intake-1")).toThrow();
    expect(() => openFile(sealed, key, "intake-2")).toThrow();
    const changed = Buffer.from(sealed);
    changed[changed.length - 1] ^= 1;
    expect(() => openFile(changed, key, "intake-1")).toThrow();
    expect(() => openFile(photo, key, "intake-1")).toThrow("Not a sealed passport file");
  });

  it("takes only a 32-byte key", () => {
    expect(fileKeyFromBase64(key.toString("base64"))).toEqual(key);
    expect(() => fileKeyFromBase64(randomBytes(16).toString("base64"))).toThrow("32 bytes");
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd Server && npx vitest run src/lib/file-box.test.ts --no-file-parallelism --pool=threads`
Expected: FAIL, because `./file-box.js` can't be resolved.

- [ ] **Step 3: Write** `Server/src/lib/file-box.ts`

```ts
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for passport photos at rest, under PASSPORT_FILES_KEY (32 bytes, base64). The key
 * lives only in Server/.env and the team's password manager: a lost key means lost photos. The
 * context (the intake's id) is authenticated with the photo, so a file copied onto another intake
 * doesn't open.
 *
 * Format: "PBX1" (4 bytes), IV (12), tag (16), ciphertext.
 */
const MAGIC = Buffer.from("PBX1");
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The key from its base64 form; throws unless it is exactly 32 bytes. */
export function fileKeyFromBase64(base64: string): Buffer {
  const key = Buffer.from(base64.trim(), "base64");
  if (key.length !== 32) throw new Error("PASSPORT_FILES_KEY must be 32 bytes, base64");
  return key;
}

export function sealFile(plain: Buffer, key: Buffer, context: string): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

/** Throws when the file was changed, or sealed under another key or context. */
export function openFile(sealed: Buffer, key: Buffer, context: string): Buffer {
  const head = MAGIC.length + IV_BYTES + TAG_BYTES;
  if (sealed.length < head || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Not a sealed passport file");
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(MAGIC.length, MAGIC.length + IV_BYTES));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(sealed.subarray(MAGIC.length + IV_BYTES, head));
  return Buffer.concat([decipher.update(sealed.subarray(head)), decipher.final()]);
}
```

- [ ] **Step 4: Add the settings** to `Server/src/config/env.ts`, right after the line `PASSPORTS_ENABLED: z.string().default("false").transform((v) => v === "true"),`

```ts
  // Passport photos from WhatsApp, through Zernio (docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md):
  // "off"; "test" reads and answers only RONIT_WA_ALLOWED_NUMBERS; "live" everyone. Needs PASSPORTS_ENABLED,
  // PASSPORT_FILES_KEY and the Zernio settings below.
  PASSPORTS_WHATSAPP: z.enum(["off", "test", "live"]).default("off"),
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
```

- [ ] **Step 5: Update the intake test first.** In `Server/src/domains/passports/passport.intake.service.test.ts`:

  - Change the imports at the top to:

```ts
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
```

  - Add after `import type { PassportReading } from "../../lib/passport-reader.js";`:

```ts
import { openFile } from "../../lib/file-box.js";
```

  - Add after `const SENDER = "972501111111";`:

```ts
const KEY = randomBytes(32);
```

  - Replace the `deps` function with:

```ts
function deps(overrides: Partial<IntakeDeps> = {}): IntakeDeps {
  return { db, filesDir, filesKey: KEY, readPhoto, minConfidence: 0.8, now: () => NOW, ...overrides };
}
```

  - In the test "makes a new card with the sender's number when nobody has the name", replace `expect(await readdir(filesDir)).toEqual([`${outcome.intakeId}.jpg`]);` with:

```ts
    expect(await readdir(filesDir)).toEqual([`${outcome.intakeId}.sealed`]);
    const saved = await readFile(join(filesDir, `${outcome.intakeId}.sealed`));
    expect(saved.includes(Buffer.from("not really a jpeg"))).toBe(false);
    expect(openFile(saved, KEY, outcome.intakeId)).toEqual(Buffer.from("not really a jpeg"));
```

  - Add this test after "refuses a file type it can't keep":

```ts
  it("saves no photo without the key", async () => {
    await expect(receivePassportPhoto(deps({ filesKey: null }), photo())).rejects.toMatchObject({ code: "PASSPORT_FILES_KEY_MISSING" });
    expect(await readdir(filesDir)).toEqual([]);
    expect((await db.query("SELECT 1 FROM passport_intakes")).rows).toHaveLength(0);
  });
```

- [ ] **Step 6: Run the intake test to see it fail**

Run: `cd Server && npx vitest run src/domains/passports/passport.intake.service.test.ts --no-file-parallelism --pool=threads`
Expected: FAIL. It still writes `<id>.jpg` unencrypted, and doesn't refuse without a key. A type error on `filesKey` in `deps` is also expected.

- [ ] **Step 7: Encrypt in the intake.** In `Server/src/domains/passports/passport.intake.service.ts`:

  - Replace the import of `../../lib/errors.js` with:

```ts
import { AppError, NotFoundError, ValidationError } from "../../lib/errors.js";
import { fileKeyFromBase64, openFile, sealFile } from "../../lib/file-box.js";
```

  - Replace the `IntakeDeps` interface with:

```ts
export interface IntakeDeps {
  db: Db;
  /** Where photos are kept, one encrypted file per intake (0600, in a 0700 folder). */
  filesDir: string;
  /** PASSPORT_FILES_KEY: photos are saved encrypted under it; without it none is saved. */
  filesKey: Buffer | null;
  readPhoto: (image: Buffer, mimeType: string) => Promise<PassportReading>;
  minConfidence: number;
  now: () => Date;
}
```

  - Replace the `FILE_EXTENSIONS` constant with:

```ts
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
```

  - Replace `intakeDepsFromEnv` with these two functions:

```ts
let filesKey: Buffer | null | undefined;

/** PASSPORT_FILES_KEY, checked once: null (with an error in the log) when it's missing or not 32 bytes. */
export function passportFilesKeyFromEnv(): Buffer | null {
  if (filesKey !== undefined) return filesKey;
  filesKey = null;
  if (env.PASSPORT_FILES_KEY) {
    try {
      filesKey = fileKeyFromBase64(env.PASSPORT_FILES_KEY);
    } catch (err) {
      logger.error({ err }, "PASSPORT_FILES_KEY is not 32 bytes of base64 — no passport photo will be saved");
    }
  }
  return filesKey;
}

/** The dependencies the server and the ingest script use. */
export function intakeDepsFromEnv(db: Db): IntakeDeps {
  return {
    db,
    filesDir: env.PASSPORT_FILES_DIR,
    filesKey: passportFilesKeyFromEnv(),
    readPhoto: readPassportPhoto,
    minConfidence: env.PASSPORT_MIN_CONFIDENCE,
    now: () => new Date(),
  };
}
```

  - In `receivePassportPhoto`, replace everything from its first line down to the `writeFile(...)` line with:

```ts
export async function receivePassportPhoto(deps: IntakeDeps, photo: PassportPhoto): Promise<IntakeOutcome> {
  if (!PHOTO_TYPES.has(photo.mimeType)) throw new ValidationError(`Unsupported passport photo type: ${photo.mimeType}`);
  if (!deps.filesKey) {
    throw new AppError(503, "PASSPORT_FILES_KEY is not set — passport photos are never saved unencrypted", "PASSPORT_FILES_KEY_MISSING");
  }

  if (photo.externalId) {
    const existing = await findIntakeByExternalId(deps.db, photo.source, photo.externalId);
    if (existing) return outcomeOf(existing);
  }

  const intakeId = randomUUID();
  // Encrypted at rest and keyed to this intake; decrypted only in memory, for the AI.
  const fileName = `${intakeId}.sealed`;
  await mkdir(deps.filesDir, { recursive: true, mode: 0o700 });
  await writeFile(join(deps.filesDir, fileName), sealFile(photo.image, deps.filesKey, intakeId), { mode: 0o600 });
```

  The rest of the function (the `INSERT`, and so on) stays as it is.

  - In `processIntake`, replace the line `const image = await readFile(join(deps.filesDir, intake.photo_path));` with:

```ts
    if (!deps.filesKey) throw new Error("PASSPORT_FILES_KEY is not set");
    const image = openFile(await readFile(join(deps.filesDir, intake.photo_path)), deps.filesKey, intake.id);
```

- [ ] **Step 8: Check nothing else builds `IntakeDeps` by hand**

Run: `cd Server && git grep -n "minConfidence:" -- src`
Expected: only `passport.intake.service.ts` and `passport.intake.service.test.ts`.

- [ ] **Step 9: Run both tests to see them pass**

Run: `cd Server && npx vitest run src/lib/file-box.test.ts src/domains/passports/passport.intake.service.test.ts --no-file-parallelism --pool=threads`
Expected: PASS.

- [ ] **Step 10: Type-check, lint, commit**

```bash
cd Server && npx tsc --noEmit && npx eslint src/lib/file-box.ts src/lib/file-box.test.ts src/config/env.ts src/domains/passports/passport.intake.service.ts src/domains/passports/passport.intake.service.test.ts
cd .. && git add Server/src/lib/file-box.ts Server/src/lib/file-box.test.ts Server/src/config/env.ts Server/src/domains/passports/passport.intake.service.ts Server/src/domains/passports/passport.intake.service.test.ts
git commit -F - <<'EOF'
feat(passports): keep passport photos encrypted, and refuse to save one without the key

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 2: The `unreadable` status, deleted photos and the recorded reply

**Files:**
- Create: `Server/src/db/migrations/006_whatsapp_passports.ts`
- Modify: `Server/src/db/migrations/index.ts`, `Server/src/db/test-db.ts`, `Server/src/db/migrate.test.ts`, `Server/src/domains/passports/passport.intake.service.ts`, `Server/src/domains/passports/passport.intake.service.test.ts`

**Interfaces:**
- **Consumes:** Task 1's `IntakeDeps.filesKey`, `openFile` and `sealFile`.
- **Produces:**
  - the table `whatsapp_photos` (columns below);
  - `passport_intakes` gains `reply`, `reply_claimed_at`, `reply_sent_at`, `reply_message_id` and `reply_failure`, and `photo_path` becomes nullable;
  - `IntakeStatus` gains `"unreadable"`;
  - `export type IntakeReply = "received" | "unreadable"`;
  - `replyFor(source, status): IntakeReply | null`.

- [ ] **Step 1: Write the migration** `Server/src/db/migrations/006_whatsapp_passports.ts`

```ts
/**
 * Passport photos that customers send on WhatsApp, through Zernio.
 * Spec: docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md
 */
export const WHATSAPP_PASSPORTS = `
-- Every photo to read that a customer sent on WhatsApp, as Zernio's message.received announced it.
CREATE TABLE whatsapp_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- WhatsApp's message id and the attachment's index (wamid…#0): the same photo is stored once.
  message_key text NOT NULL UNIQUE,
  -- Zernio's conversation, for the reply.
  conversation_id text NOT NULL,
  sender_phone text,
  sender_name text,
  -- Zernio's media path, /v1/whatsapp/media/<id>.
  media_path text NOT NULL,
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
CREATE INDEX whatsapp_photos_conversation_idx ON whatsapp_photos (conversation_id, created_at);
CREATE INDEX whatsapp_photos_intake_idx ON whatsapp_photos (intake_id);

-- A passport that can't be read is 'unreadable', so 'needs-review' means one thing: whose passport is it.
ALTER TABLE passport_intakes DROP CONSTRAINT passport_intakes_status_check;
ALTER TABLE passport_intakes ADD CONSTRAINT passport_intakes_status_check
  CHECK (status IN ('received', 'matched', 'new-card', 'needs-review', 'unreadable', 'not-passport', 'failed'));

-- The photo of an unreadable passport, or of something else, is deleted, and its path with it.
ALTER TABLE passport_intakes ALTER COLUMN photo_path DROP NOT NULL;

-- The reply to the customer, on the intake itself: the greetings outbox sends every queued row of messages.
ALTER TABLE passport_intakes
  ADD COLUMN reply text CHECK (reply IN ('received', 'unreadable')),
  ADD COLUMN reply_claimed_at timestamptz,
  ADD COLUMN reply_sent_at timestamptz,
  ADD COLUMN reply_message_id text,
  ADD COLUMN reply_failure text;
CREATE INDEX passport_intakes_reply_idx ON passport_intakes (updated_at) WHERE reply IS NOT NULL AND reply_claimed_at IS NULL;
`;
```

- [ ] **Step 2: Register it.** In `Server/src/db/migrations/index.ts`, add the import after the `WHATSAPP_TEMPLATES` import, and add an entry after the `005_whatsapp_templates` one:

```ts
import { WHATSAPP_PASSPORTS } from "./006_whatsapp_passports.js";
```

```ts
  { id: "006_whatsapp_passports", sql: WHATSAPP_PASSPORTS },
```

- [ ] **Step 3: Have the test database empty the new table.** In `Server/src/db/test-db.ts`, change the first line of the `TRUNCATE` from `TRUNCATE audit_log, messages, campaigns, passport_intakes, group_members, groups,` to:

```ts
        TRUNCATE audit_log, messages, campaigns, whatsapp_photos, passport_intakes, group_members, groups,
```

- [ ] **Step 4: List it in the migration test.** In `Server/src/db/migrate.test.ts`, add `"whatsapp_photos",` between `"staff_users",` and `"whatsapp_templates",`.

- [ ] **Step 5: Update the intake tests first.** In `Server/src/domains/passports/passport.intake.service.test.ts`:

  - Replace the `intakeRow` helper with:

```ts
async function intakeRow() {
  const { rows } = await db.query<{
    status: string;
    reason: string;
    extracted: { reading?: PassportReading } | null;
    attempts: number;
    photo_path: string | null;
    reply: string | null;
  }>("SELECT status, reason, extracted, attempts, photo_path, reply FROM passport_intakes");
  return rows[0]!;
}
```

  - Replace the three tests "sends a photo whose MRZ doesn't check out to review, keeping what was read", "sends a reading the model isn't sure of to review" and "files a photo that isn't a passport without keeping what was read" with:

```ts
  it("asks again for a passport whose MRZ doesn't check out, keeping nothing and deleting the photo", async () => {
    // The birth date misread, its check digit as printed: the check fails.
    readPhoto.mockResolvedValue(saraReading({ mrzLine2: SARA_MRZ.line2.replace("900514", "900515") }));

    const outcome = await receivePassportPhoto(deps(), photo());

    expect(outcome).toMatchObject({ status: "unreadable", reason: "mrz-unverified", customerId: null });
    expect((await db.query("SELECT 1 FROM customers")).rows).toHaveLength(0);
    expect(await intakeRow()).toMatchObject({ extracted: null, photo_path: null, reply: "unreadable" });
    expect(await readdir(filesDir)).toEqual([]);
  });

  it("asks again when the model isn't sure of its reading", async () => {
    readPhoto.mockResolvedValue(saraReading({ confidence: 0.5 }));
    expect(await receivePassportPhoto(deps(), photo())).toMatchObject({ status: "unreadable", reason: "low-confidence" });
  });

  it("files a photo that isn't a passport without keeping it or what was read, and without a reply", async () => {
    readPhoto.mockResolvedValue(saraReading({ isPassport: false }));

    expect(await receivePassportPhoto(deps(), photo())).toMatchObject({ status: "not-passport", reason: "not-a-passport" });
    expect(await intakeRow()).toMatchObject({ extracted: null, photo_path: null, reply: null });
    expect(await readdir(filesDir)).toEqual([]);
  });

  it("keeps a passport whose name several cards share for the office, and thanks the sender", async () => {
    await addCustomer("שרה", "כהן", "972502222222");
    await addCustomer("שרה", "כהן", "972503333333");

    expect(await receivePassportPhoto(deps(), photo())).toMatchObject({ status: "needs-review", reason: "several-name-matches" });
    expect(await intakeRow()).toMatchObject({ reply: "received" });
    expect(await readdir(filesDir)).toHaveLength(1);
  });

  it("thanks a WhatsApp sender, and answers nobody for a photo fed by the script", async () => {
    await receivePassportPhoto(deps(), photo());
    await receivePassportPhoto(deps(), photo({ source: "script", externalId: null }));

    const { rows } = await db.query<{ source: string; reply: string | null }>("SELECT source, reply FROM passport_intakes ORDER BY source DESC");
    expect(rows).toEqual([
      { source: "whatsapp", reply: "received" },
      { source: "script", reply: null },
    ]);
  });
```

- [ ] **Step 6: Run them to see them fail**

Run: `cd Server && npx vitest run src/domains/passports/passport.intake.service.test.ts src/db/migrate.test.ts --no-file-parallelism --pool=threads`
Expected: the migration test passes. The intake tests fail, because the status is still `needs-review` and there's no `reply` value.

- [ ] **Step 7: Change the intake.** In `Server/src/domains/passports/passport.intake.service.ts`:

  - Replace the `IntakeStatus` line with:

```ts
export type IntakeStatus = "received" | "matched" | "new-card" | "needs-review" | "unreadable" | "not-passport" | "failed";

/** What a WhatsApp sender is told: thanks, or a request for a clearer photo. */
export type IntakeReply = "received" | "unreadable";

/**
 * Thanks for a passport filed, or waiting for the office to say whose it is; a request for a
 * clearer photo when it can't be read; nothing for anything else, or for the ingest script.
 */
export function replyFor(source: PassportPhoto["source"], status: IntakeStatus): IntakeReply | null {
  if (source !== "whatsapp") return null;
  if (status === "matched" || status === "new-card" || status === "needs-review") return "received";
  if (status === "unreadable") return "unreadable";
  return null;
}
```

  - In `interface IntakeRow`, change `photo_path: string;` to `photo_path: string | null;`.

  - In `processIntake`, replace everything from its line `  try {` down to and including the function's closing `}`. Put this in its place, which also adds `dropPhoto` after the function:

```ts
  let outcome: IntakeOutcome;
  try {
    if (!deps.filesKey) throw new Error("PASSPORT_FILES_KEY is not set");
    if (!intake.photo_path) throw new Error("The photo is no longer kept");
    const image = openFile(await readFile(join(deps.filesDir, intake.photo_path)), deps.filesKey, intake.id);
    const reading = await deps.readPhoto(image, intake.photo_mime);
    const verification = verifyReading(reading, deps.now(), deps.minConfidence);
    outcome = await deps.db.transaction((tx) => fileIntake(tx, intake, reading, verification, deps.now()));
    logger.info({ intakeId, status: outcome.status, reason: outcome.reason }, "Passport intake processed");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await deps.db.query(
      `UPDATE passport_intakes SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1`,
      [intakeId, message.slice(0, 500)],
    );
    logger.warn({ err, intakeId }, "Passport intake failed — will retry");
    return { intakeId, status: "failed", reason: null, customerId: null };
  }
  // The photo of an unreadable passport, or of something else, isn't kept.
  if (outcome.status === "unreadable" || outcome.status === "not-passport") {
    await dropPhoto(deps, intake).catch((err: unknown) => logger.warn({ err, intakeId }, "Passport photo not deleted"));
  }
  return outcome;
}

async function dropPhoto(deps: IntakeDeps, intake: IntakeRow): Promise<void> {
  if (intake.photo_path) await rm(join(deps.filesDir, intake.photo_path), { force: true });
  await deps.db.query("UPDATE passport_intakes SET photo_path = NULL, updated_at = now() WHERE id = $1", [intake.id]);
}
```

  - In `fileIntake`, replace the two early returns with:

```ts
  if (verification.kind === "not-passport") {
    // Nothing kept from the reading: a photo of an ID card would hold an ID number.
    return finishIntake(tx, intake, "not-passport", "not-a-passport", null, null);
  }
  if (verification.kind === "review") {
    // Nothing kept from the reading either: it couldn't be read well enough to trust any of it.
    return finishIntake(tx, intake, "unreadable", verification.reason, null, null);
  }
```

  - In `applyDecision`, change both calls `finishIntake(tx, intake.id, ...)` to `finishIntake(tx, intake, ...)`, with the other arguments unchanged.

  - Replace `finishIntake` with:

```ts
async function finishIntake(
  tx: Queryable,
  intake: IntakeRow,
  status: IntakeStatus,
  reason: string,
  customerId: string | null,
  extracted: Record<string, unknown> | null,
): Promise<IntakeOutcome> {
  // JSON passed as text and cast, which node-postgres and PGlite both read the same way.
  await tx.query(
    `UPDATE passport_intakes
     SET status = $2, reason = $3, customer_id = $4, extracted = $5::text::jsonb, reply = $6, last_error = NULL, updated_at = now()
     WHERE id = $1`,
    [intake.id, status, reason, customerId, extracted === null ? null : JSON.stringify(extracted), replyFor(intake.source, status)],
  );
  return { intakeId: intake.id, status, reason, customerId };
}
```

- [ ] **Step 8: Run the tests to see them pass**

Run: `cd Server && npx vitest run src/domains/passports/passport.intake.service.test.ts src/db/migrate.test.ts --no-file-parallelism --pool=threads`
Expected: PASS.

- [ ] **Step 9: Type-check, lint, commit**

```bash
cd Server && npx tsc --noEmit && npx eslint src/db src/domains/passports
cd .. && git add Server/src/db Server/src/domains/passports
git commit -F - <<'EOF'
feat(passports): a passport that can't be read asks for a clearer photo, and its photo isn't kept

Migration 006 adds whatsapp_photos, the unreadable status and the reply recorded on the intake.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 3: Downloading a photo and replying, through Zernio's inbox

**Files:**
- Create: `Server/src/domains/passports/zernio-inbox.ts`, `Server/src/domains/passports/zernio-inbox.test.ts`

**Interfaces:**
- **Consumes:** `ZernioError(status, code, message)` and `ZernioConfig { apiKey, accountId, baseUrl, fetch?, timeoutMs? }` from `../greetings/zernio.client.js`.
- **Produces:**
  - `MEDIA_PATH: RegExp`;
  - `PHOTO_TYPES` and `isPhotoType(value): value is PhotoType`;
  - `interface ZernioInbox { downloadPhoto(mediaPath): Promise<{ bytes: Buffer; mimeType: PhotoType }>; sendReply(conversationId, text): Promise<{ messageId: string | null }> }`;
  - `createZernioInbox(config)`, `zernioInboxFromEnv(): ZernioInbox | null` and `permanentDownloadFailure(err): boolean`.

- [ ] **Step 1: Write the failing test** `Server/src/domains/passports/zernio-inbox.test.ts`

```ts
import { describe, expect, it, vi } from "vitest";
import { ZernioError } from "../greetings/zernio.client.js";
import { createZernioInbox, permanentDownloadFailure } from "./zernio-inbox.js";

function zernio(answer: () => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return answer();
  }) as unknown as typeof globalThis.fetch;
  const inbox = createZernioInbox({ apiKey: "key-1", accountId: "acc-1", baseUrl: "https://zernio.com/api/v1/", fetch });
  return { calls, inbox };
}

describe("downloadPhoto", () => {
  it("fetches the media path from Zernio's API, with the key", async () => {
    const { calls, inbox } = zernio(() => new Response(new TextEncoder().encode("jpeg bytes"), { headers: { "Content-Type": "image/jpeg" } }));

    expect(await inbox.downloadPhoto("/v1/whatsapp/media/abc123")).toEqual({ bytes: Buffer.from("jpeg bytes"), mimeType: "image/jpeg" });
    expect(calls[0]!.url).toBe("https://zernio.com/api/v1/whatsapp/media/abc123");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer key-1");
  });

  it("fetches nothing but a WhatsApp media path", async () => {
    const { calls, inbox } = zernio(() => new Response("x"));

    await expect(inbox.downloadPhoto("https://elsewhere.example/x.jpg")).rejects.toMatchObject({ code: "BAD_MEDIA_PATH" });
    await expect(inbox.downloadPhoto("/v1/whatsapp/media/..")).rejects.toMatchObject({ code: "BAD_MEDIA_PATH" });
    await expect(inbox.downloadPhoto("/v1/whatsapp/media/a/../../users")).rejects.toMatchObject({ code: "BAD_MEDIA_PATH" });
    expect(calls).toHaveLength(0);
  });

  it("refuses an answer that isn't a photo, or is over 10 MB", async () => {
    const pdf = zernio(() => new Response("%PDF", { headers: { "Content-Type": "application/pdf" } }));
    await expect(pdf.inbox.downloadPhoto("/v1/whatsapp/media/1")).rejects.toMatchObject({ status: 415 });

    const big = zernio(() => new Response(new Uint8Array(11 * 1024 * 1024), { headers: { "Content-Type": "image/png" } }));
    await expect(big.inbox.downloadPhoto("/v1/whatsapp/media/1")).rejects.toMatchObject({ status: 413 });
  });

  it("tells a lasting failure from one worth trying again", async () => {
    const gone = zernio(() => new Response("expired", { status: 400 }));
    expect(permanentDownloadFailure(await gone.inbox.downloadPhoto("/v1/whatsapp/media/1").catch((err: unknown) => err))).toBe(true);

    const busy = zernio(() => new Response("busy", { status: 503 }));
    expect(permanentDownloadFailure(await busy.inbox.downloadPhoto("/v1/whatsapp/media/1").catch((err: unknown) => err))).toBe(false);
    expect(permanentDownloadFailure(new ZernioError(0, "NETWORK_ERROR", "down"))).toBe(false);
  });
});

describe("sendReply", () => {
  it("posts the text in the customer's conversation, for the account", async () => {
    const { calls, inbox } = zernio(() => Response.json({ success: true, data: { messageId: "wamid.reply", conversationId: "conv-1" } }));

    expect(await inbox.sendReply("conv-1", "תודה")).toEqual({ messageId: "wamid.reply" });
    expect(calls[0]!.url).toBe("https://zernio.com/api/v1/inbox/conversations/conv-1/messages");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ accountId: "acc-1", message: "תודה" });
  });

  it("throws Zernio's error", async () => {
    const { inbox } = zernio(() => Response.json({ error: "Outside the window", code: "131047" }, { status: 403 }));
    await expect(inbox.sendReply("conv-1", "x")).rejects.toMatchObject({ status: 403, code: "131047" });
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd Server && npx vitest run src/domains/passports/zernio-inbox.test.ts --no-file-parallelism --pool=threads`
Expected: FAIL, because `./zernio-inbox.js` can't be resolved.

- [ ] **Step 3: Write** `Server/src/domains/passports/zernio-inbox.ts`

```ts
import { env } from "../../config/env.js";
import { ZernioError, type ZernioConfig } from "../greetings/zernio.client.js";

/**
 * Zernio's inbox, for passport photos: a photo a customer sent, and the reply in their
 * conversation. Docs: https://docs.zernio.com/webhooks/inbox#messagereceived (the attachment's
 * url is an authenticated GET /v1/whatsapp/media/<id>) and /messages/send-inbox-message.
 */

/** Where Zernio hands out a WhatsApp message's media. Nothing else in an event is ever fetched. */
export const MEDIA_PATH = /^\/v1\/whatsapp\/media\/(?!\.{1,2}$)[A-Za-z0-9._:=-]{1,200}$/;

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

/** WhatsApp's own limit for images is 5 MB; a photo sent as a file can be bigger. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export function isPhotoType(value: string | null | undefined): value is PhotoType {
  return typeof value === "string" && (PHOTO_TYPES as readonly string[]).includes(value);
}

export interface ZernioInbox {
  /** A photo's bytes and type; only a path of the form /v1/whatsapp/media/<id> is fetched. */
  downloadPhoto(mediaPath: string): Promise<{ bytes: Buffer; mimeType: PhotoType }>;
  /** A free-form reply in a conversation the customer has just written in (WhatsApp's 24-hour window). */
  sendReply(conversationId: string, text: string): Promise<{ messageId: string | null }>;
}

export function createZernioInbox(config: ZernioConfig): ZernioInbox {
  // https://zernio.com/api/v1, and the media path's root, https://zernio.com/api
  const api = config.baseUrl.replace(/\/+$/, "");
  const root = api.replace(/\/v1$/, "");
  const send: typeof fetch = config.fetch ?? ((input, init) => fetch(input, init));

  async function request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await send(url, { ...init, signal: AbortSignal.timeout(config.timeoutMs ?? 20_000) });
    } catch (err) {
      throw new ZernioError(0, "NETWORK_ERROR", err instanceof Error ? err.message : String(err));
    }
  }

  return {
    async downloadPhoto(mediaPath) {
      if (!MEDIA_PATH.test(mediaPath)) throw new ZernioError(400, "BAD_MEDIA_PATH", "Not a WhatsApp media path");
      const response = await request(`${root}${mediaPath}`, { method: "GET", headers: { Authorization: `Bearer ${config.apiKey}` } });
      if (!response.ok) throw new ZernioError(response.status, `HTTP_${response.status}`, response.statusText || "Download failed");
      const mimeType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (!isPhotoType(mimeType)) throw new ZernioError(415, "NOT_A_PHOTO", `Not a photo: ${mimeType || "no type"}`);
      if (Number(response.headers.get("content-length") ?? "0") > MAX_PHOTO_BYTES) {
        throw new ZernioError(413, "TOO_LARGE", "The photo is over 10 MB");
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_PHOTO_BYTES) throw new ZernioError(413, "TOO_LARGE", "The photo is over 10 MB");
      if (bytes.length === 0) throw new ZernioError(422, "EMPTY", "The photo is empty");
      return { bytes, mimeType };
    },

    async sendReply(conversationId, text) {
      const response = await request(`${api}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: config.accountId, message: text }),
      });
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const error = (data ?? {}) as { error?: string; code?: string };
        throw new ZernioError(response.status, error.code ?? `HTTP_${response.status}`, error.error ?? response.statusText);
      }
      const messageId = (data as { data?: { messageId?: unknown } } | null)?.data?.messageId;
      return { messageId: typeof messageId === "string" ? messageId : null };
    },
  };
}

/** The inbox when ZERNIO_API_KEY and ZERNIO_WHATSAPP_ACCOUNT_ID are set; null otherwise. */
export function zernioInboxFromEnv(): ZernioInbox | null {
  if (!env.ZERNIO_API_KEY || !env.ZERNIO_WHATSAPP_ACCOUNT_ID) return null;
  return createZernioInbox({ apiKey: env.ZERNIO_API_KEY, accountId: env.ZERNIO_WHATSAPP_ACCOUNT_ID, baseUrl: env.ZERNIO_API_URL });
}

/** A failure a retry won't change: Meta dropped the media (400), it isn't there, or it isn't a photo we take. */
export function permanentDownloadFailure(err: unknown): boolean {
  return err instanceof ZernioError && [400, 403, 404, 410, 413, 415, 422].includes(err.status);
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `cd Server && npx vitest run src/domains/passports/zernio-inbox.test.ts --no-file-parallelism --pool=threads`
Expected: PASS.

- [ ] **Step 5: Lint and commit**

```bash
cd Server && npx tsc --noEmit && npx eslint src/domains/passports/zernio-inbox.ts src/domains/passports/zernio-inbox.test.ts
cd .. && git add Server/src/domains/passports/zernio-inbox.ts Server/src/domains/passports/zernio-inbox.test.ts
git commit -F - <<'EOF'
feat(passports): download a customer's photo and reply in their conversation through Zernio

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 4: Photos from Zernio's webhook

**Files:**
- Create: `Server/src/domains/passports/whatsapp-photos.ts`, `Server/src/domains/passports/whatsapp-photos.test.ts`
- Modify: `Server/src/domains/greetings/zernio.webhook.ts`

**Interfaces:**
- **Consumes:**
  - `MEDIA_PATH` and `isPhotoType` (Task 3);
  - `passportFilesKeyFromEnv` (Task 1);
  - `toMsisdn(phone)` from `../whatsapp/whatsapp.gateway.js`.
- **Produces:**
  - `REPLY_WINDOW_MS` and `PHOTOS_PER_CONVERSATION_PER_HOUR`;
  - `interface PhotoIntakeSettings { accountId: string; allowedNumbers: ReadonlySet<string> | null }`;
  - `interface IncomingMessageEvent`;
  - `photoIntakeFromEnv(): PhotoIntakeSettings | null`;
  - `storeIncomingPhotos(db, event, settings, now): Promise<number>`;
  - `ZernioWebhookDeps` gains the optional `photoIntake?()` and `photosArrived?()`.

- [ ] **Step 1: Write the failing test** `Server/src/domains/passports/whatsapp-photos.test.ts`

```ts
import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { createZernioWebhookRouter } from "../greetings/zernio.webhook.js";
import { storeIncomingPhotos, type IncomingMessageEvent, type PhotoIntakeSettings } from "./whatsapp-photos.js";

const NOW = new Date("2026-11-08T10:00:00Z");
const LIVE: PhotoIntakeSettings = { accountId: "acc-ronit", allowedNumbers: null };
type Message = NonNullable<IncomingMessageEvent["message"]>;

function event(overrides: Partial<Message> = {}, accountId = "acc-ronit"): IncomingMessageEvent {
  return {
    account: { accountId },
    message: {
      conversationId: "conv-1",
      platform: "whatsapp",
      platformMessageId: "wamid.A",
      direction: "incoming",
      sentAt: "2026-11-08T09:59:00Z",
      sender: { name: "Sara", phoneNumber: "+972501111111" },
      attachments: [{ type: "image", mimeType: "image/jpeg", url: "/v1/whatsapp/media/m1" }],
      ...overrides,
    },
  };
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
});

async function stored() {
  const { rows } = await db.query<Record<string, unknown>>(
    "SELECT message_key, conversation_id, sender_phone, sender_name, media_path, mime_type FROM whatsapp_photos ORDER BY message_key",
  );
  return rows;
}

describe("storeIncomingPhotos", () => {
  it("stores a customer's photo, once", async () => {
    expect(await storeIncomingPhotos(db, event(), LIVE, NOW)).toBe(1);
    expect(await storeIncomingPhotos(db, event(), LIVE, NOW)).toBe(0);
    expect(await stored()).toEqual([
      {
        message_key: "wamid.A#0",
        conversation_id: "conv-1",
        sender_phone: "972501111111",
        sender_name: "Sara",
        media_path: "/v1/whatsapp/media/m1",
        mime_type: "image/jpeg",
      },
    ]);
  });

  it("takes each image of a message, an image sent as a file too, and nothing else", async () => {
    const attachments = [
      { type: "image", mimeType: "image/png", url: "/v1/whatsapp/media/m1" },
      { type: "file", mimeType: "image/jpeg", url: "/v1/whatsapp/media/m2" },
      { type: "file", mimeType: "application/pdf", url: "/v1/whatsapp/media/m3" },
      { type: "sticker", mimeType: "image/webp", url: "/v1/whatsapp/media/m4" },
      { type: "image", mimeType: "image/png", url: "https://elsewhere.example/m5" },
    ];
    expect(await storeIncomingPhotos(db, event({ attachments }), LIVE, NOW)).toBe(2);
    expect((await stored()).map((row) => row.message_key)).toEqual(["wamid.A#0", "wamid.A#1"]);
  });

  it("ignores text, the team's own messages, other accounts, old messages, and everything while off", async () => {
    expect(await storeIncomingPhotos(db, event({ attachments: [] }), LIVE, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event({ direction: "outgoing" }), LIVE, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event({}, "acc-other"), LIVE, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event({ sentAt: "2026-11-07T09:00:00Z" }), LIVE, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event(), null, NOW)).toBe(0);
    expect(await stored()).toEqual([]);
  });

  it("in test mode reads only the numbers on the list", async () => {
    const test: PhotoIntakeSettings = { accountId: "acc-ronit", allowedNumbers: new Set(["972502222222"]) };
    expect(await storeIncomingPhotos(db, event(), test, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event({ sender: { name: "Dana", phoneNumber: "+972502222222" } }), test, NOW)).toBe(1);
    expect(await storeIncomingPhotos(db, event({ platformMessageId: "wamid.B", sender: { name: "No number", phoneNumber: null } }), test, NOW)).toBe(0);
  });

  it("stops at 20 photos per conversation per hour", async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ type: "image", mimeType: "image/jpeg", url: `/v1/whatsapp/media/m${i}` }));
    expect(await storeIncomingPhotos(db, event({ attachments: many }), LIVE, NOW)).toBe(20);
    expect(await storeIncomingPhotos(db, event({ platformMessageId: "wamid.B" }), LIVE, NOW)).toBe(0);

    const nextHour = new Date(NOW.getTime() + 3_600_001);
    expect(await storeIncomingPhotos(db, event({ platformMessageId: "wamid.C", sentAt: "2026-11-08T11:00:00Z" }), LIVE, nextHour)).toBe(1);
  });
});

describe("the Zernio webhook", () => {
  it("stores a signed photo event once, answers at once, and starts the reading", async () => {
    const photosArrived = vi.fn();
    const app = express();
    app.use("/api/zernio/webhook", express.raw({ type: "application/json", limit: "100kb" }));
    app.use(
      "/api/zernio",
      createZernioWebhookRouter({
        db: async () => db,
        secret: () => "s3cret",
        accountId: () => "acc-ronit",
        now: () => NOW,
        photoIntake: () => LIVE,
        photosArrived,
      }),
    );
    const body = JSON.stringify({ id: "evt-1", event: "message.received", ...event() });
    const deliver = () =>
      request(app)
        .post("/api/zernio/webhook")
        .set("Content-Type", "application/json")
        .set("X-Zernio-Signature", createHmac("sha256", "s3cret").update(body).digest("hex"))
        .send(body);

    await deliver().expect(200);
    await deliver().expect(200);

    expect(await stored()).toHaveLength(1);
    expect(photosArrived).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd Server && npx vitest run src/domains/passports/whatsapp-photos.test.ts --no-file-parallelism --pool=threads`
Expected: FAIL, because `./whatsapp-photos.js` can't be resolved.

- [ ] **Step 3: Write** `Server/src/domains/passports/whatsapp-photos.ts`

```ts
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Queryable } from "../../config/pg.js";
import { toMsisdn } from "../whatsapp/whatsapp.gateway.js";
import { passportFilesKeyFromEnv } from "./passport.intake.service.js";
import { MEDIA_PATH, isPhotoType } from "./zernio-inbox.js";

/** WhatsApp lets a business answer freely for 24 hours after the customer wrote; older photos are never read. */
export const REPLY_WINDOW_MS = 24 * 3_600_000;
/** Caps what a flood of photos from one conversation can cost. */
export const PHOTOS_PER_CONVERSATION_PER_HOUR = 20;

export interface PhotoIntakeSettings {
  /** Ronit's WhatsApp account in Zernio; other accounts' events are ignored. */
  accountId: string;
  /** In test mode, the only senders read and answered (digits with the country code); null in live mode: everyone. */
  allowedNumbers: ReadonlySet<string> | null;
}

/** The parts of Zernio's message.received event the intake reads (docs.zernio.com/webhooks/inbox#messagereceived). */
export interface IncomingMessageEvent {
  account?: { accountId?: string };
  message?: {
    conversationId?: string;
    platform?: string;
    platformMessageId?: string;
    direction?: string;
    sentAt?: string;
    sender?: { name?: string | null; phoneNumber?: string | null } | null;
    attachments?: Array<{ type?: string; mimeType?: string | null; url?: string }> | null;
  };
}

/**
 * The intake's settings, or null while it's off. It's on only with PASSPORTS_ENABLED, PASSPORTS_WHATSAPP
 * "test" or "live", a valid PASSPORT_FILES_KEY, and Zernio's key and account.
 */
export function photoIntakeFromEnv(): PhotoIntakeSettings | null {
  if (!env.PASSPORTS_ENABLED || env.PASSPORTS_WHATSAPP === "off") return null;
  if (!env.ZERNIO_API_KEY || !env.ZERNIO_WHATSAPP_ACCOUNT_ID || !passportFilesKeyFromEnv()) return null;
  const list = env.RONIT_WA_ALLOWED_NUMBERS.trim();
  const allowedNumbers =
    env.PASSPORTS_WHATSAPP === "live" || list.toLowerCase() === "all"
      ? null
      : new Set(
          list
            .split(",")
            .map((number) => toMsisdn(number.trim()))
            .filter((number) => number.length > 0),
        );
  return { accountId: env.ZERNIO_WHATSAPP_ACCOUNT_ID, allowedNumbers };
}

function isPhoto(attachment: { type?: string; mimeType?: string | null; url?: string }): boolean {
  if (typeof attachment.url !== "string" || !MEDIA_PATH.test(attachment.url)) return false;
  const mimeType = attachment.mimeType?.toLowerCase() ?? null;
  // Zernio gives the type only "when it knows it": an image of unknown type is checked on download.
  if (attachment.type === "image") return mimeType === null || isPhotoType(mimeType);
  // People send photos as files to keep them sharp; a PDF or anything else is left alone.
  if (attachment.type === "file") return isPhotoType(mimeType);
  return false;
}

/**
 * Stores the photos of one message.received event that are to be read: Ronit's account, WhatsApp,
 * incoming, sent within the last 24 hours, from a number on the list in test mode, and at most 20 per
 * conversation per hour. Each image is a photo of its own. Returns how many new photos it stored; an
 * event delivered again stores none.
 */
export async function storeIncomingPhotos(
  db: Queryable,
  event: IncomingMessageEvent,
  settings: PhotoIntakeSettings | null,
  now: Date,
): Promise<number> {
  const message = event.message;
  if (!settings || !message || event.account?.accountId !== settings.accountId) return 0;
  if (message.platform !== "whatsapp" || message.direction !== "incoming") return 0;
  const { conversationId, platformMessageId } = message;
  if (!conversationId || !platformMessageId) return 0;

  const sentAt = new Date(message.sentAt ?? "");
  if (Number.isNaN(sentAt.getTime()) || now.getTime() - sentAt.getTime() > REPLY_WINDOW_MS) return 0;

  const phone = message.sender?.phoneNumber ? toMsisdn(message.sender.phoneNumber) : null;
  if (settings.allowedNumbers && (phone === null || !settings.allowedNumbers.has(phone))) return 0;

  const photos = (message.attachments ?? []).map((attachment, index) => ({ attachment, index })).filter(({ attachment }) => isPhoto(attachment));
  if (photos.length === 0) return 0;

  const { rows } = await db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM whatsapp_photos WHERE conversation_id = $1 AND created_at > $2",
    [conversationId, new Date(now.getTime() - 3_600_000)],
  );
  const room = Math.max(PHOTOS_PER_CONVERSATION_PER_HOUR - (rows[0]?.count ?? 0), 0);
  if (room < photos.length) logger.warn({ conversationId, photos: photos.length, room }, "WhatsApp photos over the hourly cap — the rest are ignored");

  let stored = 0;
  for (const { attachment, index } of photos.slice(0, room)) {
    const inserted = await db.query(
      `INSERT INTO whatsapp_photos (message_key, conversation_id, sender_phone, sender_name, media_path, mime_type, sent_at, next_try_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $8)
       ON CONFLICT (message_key) DO NOTHING
       RETURNING id`,
      [
        `${platformMessageId}#${index}`,
        conversationId,
        phone,
        message.sender?.name?.trim() || null,
        attachment.url,
        attachment.mimeType ?? null,
        sentAt,
        now,
      ],
    );
    stored += inserted.rows.length;
  }
  return stored;
}
```

- [ ] **Step 4: Hand `message.received` to it.** In `Server/src/domains/greetings/zernio.webhook.ts`:

  - Add to the imports:

```ts
import { photoIntakeFromEnv, storeIncomingPhotos, type IncomingMessageEvent, type PhotoIntakeSettings } from "../passports/whatsapp-photos.js";
```

  - Replace `interface ZernioEvent { ... }` with:

```ts
interface ZernioEvent extends IncomingMessageEvent {
  id?: string;
  event?: string;
  test?: boolean;
  template?: { name?: string; status?: string; reason?: string };
  error?: { code?: string | number } | null;
}
```

  - Add to `interface ZernioWebhookDeps`, after `now: () => Date;`:

```ts
  /** The WhatsApp passport intake's settings, or null while it's off: its photos are then ignored. */
  photoIntake?: () => PhotoIntakeSettings | null;
  /** Called after a delivery stored new photos, so they're read now rather than at the next minute's run. */
  photosArrived?: () => void;
```

  - Replace `const envDeps: ZernioWebhookDeps = { ... };` with:

```ts
const envDeps: ZernioWebhookDeps = {
  db: crmDatabase,
  secret: () => env.ZERNIO_WEBHOOK_SECRET,
  accountId: () => env.ZERNIO_WHATSAPP_ACCOUNT_ID,
  now: () => new Date(),
  photoIntake: photoIntakeFromEnv,
  photosArrived: () => undefined,
};
```

  - Replace the block from `if (!event.test && ours) {` down to and including `res.json({ status: "ok" });` with:

```ts
    let photos = 0;
    if (!event.test && ours) {
      try {
        photos = await db.transaction(async (tx) => {
          // A retried delivery, or a replay of a captured one, changes nothing the second time.
          const { rows } = await tx.query(
            "INSERT INTO zernio_webhook_events (id, event, received_at) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING RETURNING id",
            [eventId, event.event, deps.now()],
          );
          if (rows.length === 0) return 0;
          // A customer's message: only its photos are stored, to be read after the answer below.
          if (event.event === "message.received") return storeIncomingPhotos(tx, event, deps.photoIntake?.() ?? null, deps.now());
          await applyZernioEvent(tx, event, deps.now());
          return 0;
        });
      } catch (err) {
        // A 500 makes Zernio retry the delivery later.
        logger.error({ err, eventId: event.id, event: event.event }, "Zernio webhook failed");
        res.status(500).json({ status: "error", code: "WEBHOOK_FAILED", message: "Try again later" });
        return;
      }
    }
    res.json({ status: "ok" });
    // Zernio waits 5 seconds at most, so photos are read after the answer, never in the request.
    if (photos > 0) deps.photosArrived?.();
```

- [ ] **Step 5: Run the test to see it pass**

Run: `cd Server && npx vitest run src/domains/passports/whatsapp-photos.test.ts --no-file-parallelism --pool=threads`
Expected: PASS.

- [ ] **Step 6: Type-check, lint, commit**

```bash
cd Server && npx tsc --noEmit && npx eslint src/domains/passports/whatsapp-photos.ts src/domains/passports/whatsapp-photos.test.ts src/domains/greetings/zernio.webhook.ts
cd .. && git add Server/src/domains/passports/whatsapp-photos.ts Server/src/domains/passports/whatsapp-photos.test.ts Server/src/domains/greetings/zernio.webhook.ts
git commit -F - <<'EOF'
feat(passports): store the passport photos customers send, from Zernio's signed webhook

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 5: The photo worker and the replies

**Files:**
- Create: `Server/src/domains/passports/photo-worker.ts`, `Server/src/domains/passports/photo-worker.test.ts`
- Modify: `Server/src/domains/passports/passport.intake.service.ts` (export `shownName`), `Server/src/domains/passports/passports.cron.ts`, `Server/src/domains/greetings/zernio.webhook.ts` (`photosArrived`)

**Interfaces:**
- **Consumes:**
  - Task 1: `IntakeDeps` and `intakeDepsFromEnv`;
  - Task 2: `receivePassportPhoto` and `IntakeReply`;
  - Task 3: `ZernioInbox`, `zernioInboxFromEnv` and `permanentDownloadFailure`;
  - Task 4: `REPLY_WINDOW_MS`, `photoIntakeFromEnv`, and `storeIncomingPhotos` (in the tests).
- **Produces:**
  - `RETRY_MINUTES = [1, 5, 15, 60]`;
  - `interface ReplyTexts { received: string; unreadable: string }`;
  - `interface PhotoWorkerDeps { intake: IntakeDeps; inbox: ZernioInbox; texts: ReplyTexts }`;
  - `processDuePhotos(deps, limit?)` and `sendPendingReplies(deps, limit?)`, both `Promise<number>`;
  - `replyText(texts, row, today): string`;
  - `createPhotoWorker(deps): { run(): Promise<void> }`;
  - `registerPhotoWorker(worker)`, `kickPhotoWorker()` and `photoWorkerDepsFromEnv(db)`;
  - `shownName(passport: VerifiedPassport): PersonName | null`.

- [ ] **Step 1: Write the failing test** `Server/src/domains/passports/photo-worker.test.ts`

```ts
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { buildTd3 } from "../../lib/passport-mrz.fixture.js";
import type { PassportReading } from "../../lib/passport-reader.js";
import { ZernioError } from "../greetings/zernio.client.js";
import type { IntakeDeps } from "./passport.intake.service.js";
import { createPhotoWorker, processDuePhotos, replyText, sendPendingReplies, type PhotoWorkerDeps } from "./photo-worker.js";
import { storeIncomingPhotos, type IncomingMessageEvent } from "./whatsapp-photos.js";
import type { ZernioInbox } from "./zernio-inbox.js";

const START = new Date("2026-11-08T10:00:00Z");
const KEY = randomBytes(32);
const SARA_MRZ = buildTd3({ surname: "COHEN", givenNames: "SARAH", number: "31195855", nationality: "ISR", birth: "900514", sex: "F", expiry: "310309" });
const TEXTS = { received: "תודה רבה! הדרכון של {שם} התקבל ונשמר אצלנו 🙏", unreadable: "אפשר צילום ברור יותר?" };

function saraReading(overrides: Partial<PassportReading> = {}): PassportReading {
  return {
    isPassport: true,
    confidence: 0.95,
    documentNumber: "31195855",
    surnameLatin: "COHEN",
    givenNamesLatin: "SARAH",
    surnameHebrew: "כהן",
    givenNamesHebrew: "שרה",
    nationality: "ISR",
    sex: "F",
    birthDate: "1990-05-14",
    issueDate: "2021-03-10",
    expiryDate: "2031-03-09",
    mrzLine1: SARA_MRZ.line1,
    mrzLine2: SARA_MRZ.line2,
    ...overrides,
  };
}

interface FakeInbox extends ZernioInbox {
  media: Map<string, Buffer>;
  sent: Array<{ conversationId: string; text: string }>;
  failDownloads: number;
  failReplies: number;
}

function fakeInbox(): FakeInbox {
  const inbox: FakeInbox = {
    media: new Map(),
    sent: [],
    failDownloads: 0,
    failReplies: 0,
    async downloadPhoto(path) {
      if (inbox.failDownloads > 0) {
        inbox.failDownloads -= 1;
        throw new ZernioError(503, "HTTP_503", "busy");
      }
      const bytes = inbox.media.get(path);
      if (!bytes) throw new ZernioError(400, "HTTP_400", "Meta no longer has it");
      return { bytes, mimeType: "image/jpeg" };
    },
    async sendReply(conversationId, text) {
      if (inbox.failReplies > 0) {
        inbox.failReplies -= 1;
        throw new ZernioError(500, "HTTP_500", "down");
      }
      inbox.sent.push({ conversationId, text });
      return { messageId: `wamid.reply.${inbox.sent.length}` };
    },
  };
  return inbox;
}

let db: TestDb;
let filesDir: string;
let clock: Date;
let inbox: FakeInbox;
const readPhoto = vi.fn<IntakeDeps["readPhoto"]>();

function deps(): PhotoWorkerDeps {
  return { intake: { db, filesDir, filesKey: KEY, readPhoto, minConfidence: 0.8, now: () => clock }, inbox, texts: TEXTS };
}

const minutes = (n: number) => new Date(clock.getTime() + n * 60_000);

async function run(): Promise<void> {
  await processDuePhotos(deps());
  await sendPendingReplies(deps());
}

/** A photo arrives on the webhook, the way Zernio sends it. */
async function photoArrives(id: string, sentAt: Date = clock): Promise<void> {
  const url = `/v1/whatsapp/media/${id}`;
  inbox.media.set(url, Buffer.from(`photo ${id}`));
  const event: IncomingMessageEvent = {
    account: { accountId: "acc-ronit" },
    message: {
      conversationId: "conv-1",
      platform: "whatsapp",
      platformMessageId: `wamid.${id}`,
      direction: "incoming",
      sentAt: sentAt.toISOString(),
      sender: { name: "Sara", phoneNumber: "+972501111111" },
      attachments: [{ type: "image", mimeType: "image/jpeg", url }],
    },
  };
  expect(await storeIncomingPhotos(db, event, { accountId: "acc-ronit", allowedNumbers: null }, clock)).toBe(1);
}

async function photoRows() {
  const { rows } = await db.query<{ message_key: string; status: string; attempts: number; next_try_at: Date; intake_id: string | null }>(
    "SELECT message_key, status, attempts, next_try_at, intake_id FROM whatsapp_photos ORDER BY message_key",
  );
  return rows;
}

async function intakeRows() {
  const { rows } = await db.query<{
    status: string;
    reply: string | null;
    reply_sent_at: Date | null;
    reply_message_id: string | null;
    reply_failure: string | null;
  }>("SELECT status, reply, reply_sent_at, reply_message_id, reply_failure FROM passport_intakes ORDER BY created_at");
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
  filesDir = await mkdtemp(join(tmpdir(), "photos-"));
  clock = START;
  inbox = fakeInbox();
  readPhoto.mockReset();
  readPhoto.mockResolvedValue(saraReading());
});
afterEach(async () => {
  await rm(filesDir, { recursive: true, force: true });
});

describe("the photo worker", () => {
  it("files a customer's passport and thanks them by the passport's name, once", async () => {
    await photoArrives("m1");
    await run();
    await run();

    expect(await photoRows()).toMatchObject([{ message_key: "wamid.m1#0", status: "done" }]);
    expect(await intakeRows()).toMatchObject([{ status: "new-card", reply: "received", reply_message_id: "wamid.reply.1", reply_failure: null }]);
    expect(inbox.sent).toEqual([{ conversationId: "conv-1", text: "תודה רבה! הדרכון של שרה כהן התקבל ונשמר אצלנו 🙏" }]);
  });

  it("asks for a clearer photo at most once an hour per conversation", async () => {
    readPhoto.mockResolvedValue(saraReading({ mrzLine2: null }));
    await photoArrives("m1");
    await photoArrives("m2");
    await run();

    expect(inbox.sent).toEqual([{ conversationId: "conv-1", text: TEXTS.unreadable }]);
    expect((await intakeRows()).map((row) => row.reply_failure)).toEqual([null, "asked-recently"]);

    clock = minutes(61);
    await photoArrives("m3");
    await run();
    expect(inbox.sent).toHaveLength(2);
  });

  it("says nothing about a photo that isn't a passport", async () => {
    readPhoto.mockResolvedValue(saraReading({ isPassport: false }));
    await photoArrives("m1");
    await run();

    expect(await intakeRows()).toMatchObject([{ status: "not-passport", reply: null }]);
    expect(inbox.sent).toEqual([]);
  });

  it("tries a failed download again after 1, 5, 15 and 60 minutes, then gives up without a reply", async () => {
    inbox.failDownloads = 5;
    await photoArrives("m1");
    for (const delay of [1, 5, 15, 60]) {
      await run();
      const [row] = await photoRows();
      expect(row).toMatchObject({ status: "pending" });
      expect(row!.next_try_at).toEqual(minutes(delay));
      clock = minutes(delay);
    }
    await run();

    expect(await photoRows()).toMatchObject([{ status: "failed", attempts: 5, intake_id: null }]);
    expect(await intakeRows()).toEqual([]);
    expect(inbox.sent).toEqual([]);
  });

  it("gives up at once when Meta no longer has the photo", async () => {
    await photoArrives("m1");
    inbox.media.clear();
    await run();

    expect(await photoRows()).toMatchObject([{ status: "failed", attempts: 1 }]);
  });

  it("doesn't send a reply again after a failed send", async () => {
    inbox.failReplies = 1;
    await photoArrives("m1");
    await run();
    await run();

    expect(await intakeRows()).toMatchObject([{ status: "new-card", reply_sent_at: null, reply_failure: "HTTP_500" }]);
    expect(inbox.sent).toEqual([]);
  });

  it("doesn't answer once WhatsApp's 24 hours are over", async () => {
    await photoArrives("m1", minutes(-23 * 60));
    clock = minutes(2 * 60);
    await run();

    expect(await intakeRows()).toMatchObject([{ status: "new-card", reply_failure: "window-closed" }]);
    expect(inbox.sent).toEqual([]);
  });

  it("runs once more when started during a run, never twice at once", async () => {
    const worker = createPhotoWorker(deps());
    await photoArrives("m1");
    await Promise.all([worker.run(), worker.run()]);

    expect(inbox.sent).toHaveLength(1);
  });
});

describe("replyText", () => {
  it("names the passport's holder in Hebrew, or in Latin letters in title case", () => {
    expect(replyText(TEXTS, { reply: "received", extracted: { reading: saraReading() } }, START)).toBe(
      "תודה רבה! הדרכון של שרה כהן התקבל ונשמר אצלנו 🙏",
    );
    const latinOnly = saraReading({ surnameHebrew: null, givenNamesHebrew: null });
    expect(replyText(TEXTS, { reply: "received", extracted: { reading: latinOnly } }, START)).toBe(
      "תודה רבה! הדרכון של Sarah Cohen התקבל ונשמר אצלנו 🙏",
    );
    expect(replyText(TEXTS, { reply: "unreadable", extracted: null }, START)).toBe(TEXTS.unreadable);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd Server && npx vitest run src/domains/passports/photo-worker.test.ts --no-file-parallelism --pool=threads`
Expected: FAIL, because `./photo-worker.js` can't be resolved.

- [ ] **Step 3: Export the name a card shows.** In `Server/src/domains/passports/passport.intake.service.ts`:

  - Add above `function fullName`:

```ts
/** The name a card shows for a passport: its Hebrew name, or its Latin name in title case. */
export function shownName(passport: VerifiedPassport): PersonName | null {
  return passport.hebrew ?? titleCaseName(passport.latin);
}
```

  - In `applyDecision`, change `const shown = passport.hebrew ?? titleCaseName(passport.latin);` to `const shown = shownName(passport);`.

- [ ] **Step 4: Write** `Server/src/domains/passports/photo-worker.ts`

```ts
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import type { PassportReading } from "../../lib/passport-reader.js";
import { ZernioError } from "../greetings/zernio.client.js";
import { intakeDepsFromEnv, receivePassportPhoto, shownName, type IntakeDeps, type IntakeReply } from "./passport.intake.service.js";
import { verifyReading } from "./passport.verify.js";
import { REPLY_WINDOW_MS, photoIntakeFromEnv } from "./whatsapp-photos.js";
import { permanentDownloadFailure, zernioInboxFromEnv, type ZernioInbox } from "./zernio-inbox.js";

/**
 * Reads the passport photos that customers send on WhatsApp: downloads each one from Zernio, files
 * it through the passport intake, and answers in the customer's conversation.
 * Spec: docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md, sections 5 and 6.
 */

/** A failed download is tried again after 1, 5, 15 and 60 minutes; Meta keeps incoming media only for a while. */
export const RETRY_MINUTES = [1, 5, 15, 60];
/** A photo being read is held this long, so a run that dies leaves it to a later one. */
const LEASE_MS = 10 * 60_000;
/** At most one request for a clearer photo per conversation per hour. */
const CLEARER_PHOTO_GAP_MS = 3_600_000;

export interface ReplyTexts {
  /** {שם} becomes the name on the passport. */
  received: string;
  unreadable: string;
}

export interface PhotoWorkerDeps {
  intake: IntakeDeps;
  inbox: ZernioInbox;
  texts: ReplyTexts;
}

interface PhotoRow {
  id: string;
  message_key: string;
  sender_phone: string | null;
  sender_name: string | null;
  media_path: string;
  sent_at: Date;
  attempts: number;
}

/** Downloads and files the photos that are due, oldest first. Returns how many it took. */
export async function processDuePhotos(deps: PhotoWorkerDeps, limit = 10): Promise<number> {
  const { db, now } = deps.intake;
  let taken = 0;
  while (taken < limit) {
    const at = now();
    const { rows } = await db.query<PhotoRow>(
      `UPDATE whatsapp_photos SET attempts = attempts + 1, next_try_at = $2, updated_at = $1
       WHERE id = (
         SELECT id FROM whatsapp_photos WHERE status = 'pending' AND next_try_at <= $1
         ORDER BY next_try_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       RETURNING id, message_key, sender_phone, sender_name, media_path, sent_at, attempts`,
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
    const download = await deps.inbox.downloadPhoto(photo.media_path);
    // A reading that fails is recorded on the intake and retried there; the photo is done either way.
    const outcome = await receivePassportPhoto(deps.intake, {
      source: "whatsapp",
      externalId: photo.message_key,
      senderPhone: photo.sender_phone,
      senderName: photo.sender_name,
      receivedAt: photo.sent_at,
      image: download.bytes,
      mimeType: download.mimeType,
    });
    await db.query("UPDATE whatsapp_photos SET status = 'done', intake_id = $2, last_error = NULL, updated_at = $3 WHERE id = $1", [
      photo.id,
      outcome.intakeId,
      now(),
    ]);
  } catch (err) {
    const delay = RETRY_MINUTES[photo.attempts - 1];
    const giveUp = permanentDownloadFailure(err) || delay === undefined;
    const lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    const nextTry = giveUp ? now() : new Date(now().getTime() + (delay ?? 0) * 60_000);
    await db.query("UPDATE whatsapp_photos SET status = $2, next_try_at = $3, last_error = $4, updated_at = $5 WHERE id = $1", [
      photo.id,
      giveUp ? "failed" : "pending",
      nextTry,
      lastError,
      now(),
    ]);
    const code = err instanceof ZernioError ? err.code : undefined;
    if (giveUp) logger.warn({ photoId: photo.id, attempts: photo.attempts, code }, "WhatsApp photo given up — no reply");
    else logger.warn({ photoId: photo.id, attempts: photo.attempts, code, retryInMinutes: delay }, "WhatsApp photo not filed yet — will retry");
  }
}

interface ReplyRow {
  id: string;
  reply: IntakeReply;
  extracted: { reading?: PassportReading } | null;
  conversation_id: string;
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
  return texts.received.replaceAll("{שם}", name ? `${name.first} ${name.last}` : "").replace(/ {2,}/g, " ");
}

async function skipReason(deps: PhotoWorkerDeps, row: ReplyRow, at: Date): Promise<string | null> {
  if (at.getTime() - row.sent_at.getTime() > REPLY_WINDOW_MS) return "window-closed";
  if (row.reply !== "unreadable") return null;
  const { rows } = await deps.intake.db.query(
    `SELECT 1 FROM passport_intakes i JOIN whatsapp_photos w ON w.intake_id = i.id
     WHERE w.conversation_id = $1 AND i.id <> $2 AND i.reply = 'unreadable' AND i.reply_failure IS NULL AND i.reply_claimed_at > $3
     LIMIT 1`,
    [row.conversation_id, row.id, new Date(at.getTime() - CLEARER_PHOTO_GAP_MS)],
  );
  return rows.length > 0 ? "asked-recently" : null;
}

/**
 * Sends the replies that are due. Each is claimed before it's sent, so it goes out at most once:
 * one cut off mid-send isn't sent again, since a missing thank-you is harmless and a doubled one is noise.
 */
export async function sendPendingReplies(deps: PhotoWorkerDeps, limit = 20): Promise<number> {
  const { db, now } = deps.intake;
  const { rows } = await db.query<ReplyRow>(
    `SELECT i.id, i.reply, i.extracted, w.conversation_id, w.sent_at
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
      const { messageId } = await deps.inbox.sendReply(row.conversation_id, replyText(deps.texts, row, at));
      await db.query("UPDATE passport_intakes SET reply_sent_at = $2, reply_message_id = $3 WHERE id = $1", [row.id, now(), messageId]);
      sent += 1;
    } catch (err) {
      const failure = err instanceof ZernioError ? err.code : "send-failed";
      await db.query("UPDATE passport_intakes SET reply_failure = $2 WHERE id = $1", [row.id, failure.slice(0, 100)]);
      logger.warn({ intakeId: row.id, code: failure }, "Passport reply not sent");
    }
  }
  return sent;
}

export interface PhotoWorker {
  /** Reads the photos that are due and sends the replies; a call during a run makes it run once more after it. */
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

/** The worker's dependencies from the environment, or null while the WhatsApp intake is off. */
export function photoWorkerDepsFromEnv(db: Db): PhotoWorkerDeps | null {
  if (!photoIntakeFromEnv()) return null;
  const inbox = zernioInboxFromEnv();
  if (!inbox) return null;
  return {
    intake: intakeDepsFromEnv(db),
    inbox,
    texts: { received: env.PASSPORT_MSG_RECEIVED, unreadable: env.PASSPORT_MSG_UNREADABLE },
  };
}
```

- [ ] **Step 5: Start it with the passport crons.** Replace `Server/src/domains/passports/passports.cron.ts` with:

```ts
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { intakeDepsFromEnv, retryPendingIntakes } from "./passport.intake.service.js";
import { createPhotoWorker, photoWorkerDepsFromEnv, registerPhotoWorker } from "./photo-worker.js";

export function startPassportCrons(db: Db): void {
  if (!env.PASSPORTS_ENABLED) {
    logger.info("Passport intake retries off (PASSPORTS_ENABLED=false)");
    return;
  }
  const deps = intakeDepsFromEnv(db);
  scheduleExclusive("*/5 * * * *", "passport intake retry", async () => {
    const tried = await retryPendingIntakes(deps);
    if (tried > 0) logger.info({ tried }, "Passport intakes retried");
  });
  logger.info("Passport cron scheduled (retry failed intakes every 5 min) Asia/Jerusalem");

  const workerDeps = photoWorkerDepsFromEnv(db);
  if (!workerDeps) {
    logger.info(
      { mode: env.PASSPORTS_WHATSAPP },
      "WhatsApp passport photos off (needs PASSPORTS_WHATSAPP test or live, PASSPORT_FILES_KEY, and Zernio's key and account)",
    );
    return;
  }
  const worker = createPhotoWorker(workerDeps);
  registerPhotoWorker(worker);
  // The webhook starts it as photos arrive; every minute catches retries, restarts, and replies after an intake's retry.
  scheduleExclusive("* * * * *", "passport photo worker", () => worker.run());
  logger.info({ mode: env.PASSPORTS_WHATSAPP }, "WhatsApp passport photos on: the worker runs every minute");
}
```

- [ ] **Step 6: Kick it from the webhook.** In `Server/src/domains/greetings/zernio.webhook.ts`:

  - Add to the imports:

```ts
import { kickPhotoWorker } from "../passports/photo-worker.js";
```

  - In `envDeps`, change `photosArrived: () => undefined,` to `photosArrived: kickPhotoWorker,`.

- [ ] **Step 7: Run the tests to see them pass**

Run: `cd Server && npx vitest run src/domains/passports/photo-worker.test.ts src/domains/passports/whatsapp-photos.test.ts src/domains/passports/passport.intake.service.test.ts --no-file-parallelism --pool=threads`
Expected: PASS.

- [ ] **Step 8: Type-check, lint, commit**

```bash
cd Server && npx tsc --noEmit && npx eslint src/domains/passports src/domains/greetings/zernio.webhook.ts
cd .. && git add Server/src/domains/passports Server/src/domains/greetings/zernio.webhook.ts
git commit -F - <<'EOF'
feat(passports): read each WhatsApp photo, file it, and thank the customer or ask for a clearer photo

Downloads are retried after 1, 5, 15 and 60 minutes; a reply is claimed before it's sent; the
clearer-photo request goes out at most once an hour per conversation. Off unless PASSPORTS_WHATSAPP
is test or live.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 6: The dashboard: passports only, the new result, and reasons in words

**Files:**
- Create: `Server/src/domains/dashboard/customers.intakes.test.ts`
- Modify:
  - Server: `Server/src/domains/dashboard/customers.service.ts`;
  - types and helpers: `dashboard/src/data/types.ts`, `dashboard/src/screens/customers/customer-helpers.ts`;
  - wording: `dashboard/src/content/customers.he.ts`, `customers.en.ts`, `overview.he.ts`, `overview.en.ts`;
  - screens: `dashboard/src/screens/customers/IntakeInbox.tsx`, `dashboard/src/screens/customers/PassportCard.tsx`, `dashboard/src/screens/overview/PassportsCard.tsx`, `dashboard/src/screens/overview/overview-model.ts`.

**Interfaces:**
- **Consumes:** Task 2's statuses.
- **Produces:**
  - `IntakeResult` gains `"unreadable"` on both sides;
  - `IntakeReason` (dashboard);
  - `reasonWords(words, code): string`.

- [ ] **Step 1: Write the failing server test** `Server/src/domains/dashboard/customers.intakes.test.ts`

```ts
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { listIntakes } from "./customers.service.js";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});

describe("listIntakes", () => {
  it("lists passports only, newest first, with the new unreadable result", async () => {
    const intakes: Array<[string, string | null]> = [
      ["matched", "name"],
      ["new-card", "no-match"],
      ["needs-review", "several-name-matches"],
      ["unreadable", "mrz-unverified"],
      ["not-passport", "not-a-passport"],
      ["failed", null],
      ["received", null],
    ];
    for (const [index, [status, reason]] of intakes.entries()) {
      await db.query(
        `INSERT INTO passport_intakes (source, external_id, sender_phone, sender_name, received_at, photo_path, photo_mime, status, reason)
         VALUES ('whatsapp', $1, '972501111111', $2, $3, NULL, 'image/jpeg', $4, $5)`,
        [`wamid.${index}`, `Sender ${index}`, new Date(Date.UTC(2026, 10, 8, 9, index)), status, reason],
      );
    }

    expect((await listIntakes(db)).map((intake) => [intake.result, intake.reason])).toEqual([
      ["unreadable", "mrz-unverified"],
      ["needs-review", "several-name-matches"],
      ["new-card", "no-match"],
      ["matched", "name"],
    ]);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd Server && npx vitest run src/domains/dashboard/customers.intakes.test.ts --no-file-parallelism --pool=threads`
Expected: FAIL. Every intake is listed, and `not-passport` and the others show as `needs-review`.

- [ ] **Step 3: List passports only.** In `Server/src/domains/dashboard/customers.service.ts`:

  - Change `export type IntakeResult = "matched" | "new-card" | "needs-review";` to:

```ts
export type IntakeResult = "matched" | "new-card" | "needs-review" | "unreadable";
```

  - In `listIntakes`, change the doc comment to `/** Passports that arrived on WhatsApp, newest first. Other photos, failed ones and photos still being read stay out. */`.
  - Change the SQL's last two lines to:

```sql
     FROM passport_intakes i LEFT JOIN customers c ON c.id = i.customer_id
     WHERE i.status IN ('matched', 'new-card', 'needs-review', 'unreadable')
     ORDER BY i.received_at DESC LIMIT 100`,
```

  - Change the `result:` line of the mapping to `result: row.status as IntakeResult,`.

- [ ] **Step 4: Run it to see it pass**

Run: `cd Server && npx vitest run src/domains/dashboard/customers.intakes.test.ts --no-file-parallelism --pool=threads`
Expected: PASS.

- [ ] **Step 5: The dashboard's types.** In `dashboard/src/data/types.ts`, replace the `IntakeResult` line with:

```ts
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
```

- [ ] **Step 6: The words, in Hebrew.** In `dashboard/src/content/customers.he.ts`:

  - Add `IntakeReason` to the type import on line 2, keeping the list alphabetical: `..., IntakeReason, IntakeResult, ...`.
  - In `inbox.result`, after `"needs-review": "דורש בדיקה",` add `unreadable: "ביקשנו צילום ברור יותר",`.
  - In `inbox.resultShort`, after `"needs-review": "בדיקה",` add `unreadable: "צילום חוזר",`.
  - After the `resultShort` object's closing line (`} satisfies Record<IntakeResult, string>,`), add:

```ts
    /** The intake's reason codes, in words. */
    reason: {
      name: "השם תאם לכרטיס",
      "name-and-phone": "השם והטלפון תאמו לכרטיס",
      "no-match": "אין כרטיס בשם הזה",
      "phone-of-other-customer": "המספר שייך ללקוח אחר",
      "several-name-matches": "כמה כרטיסים באותו שם",
      "mrz-unverified": "השורות שבתחתית הדרכון לא נקראו",
      "low-confidence": "הצילום לא ברור מספיק",
      "no-name": "השם לא נקרא",
    } satisfies Record<IntakeReason, string>,
```

  - In `passport.match`, after the `"needs-review"` line add:

```ts
      unreadable: (reason: string) => `${reason}. ביקשנו מהלקוח צילום ברור יותר.`,
```

  - In `passport.matchPhone`, after the `"needs-review"` line add:

```ts
      unreadable: (reason: string) => `${reason}. ביקשנו צילום ברור יותר.`,
```

- [ ] **Step 7: The words, in English.** In `dashboard/src/content/customers.en.ts`:
  - **`inbox.result`:** add `unreadable: "Asked for a clearer photo",` after its `"needs-review"` line.
  - **`inbox.resultShort`:** add `unreadable: "Clearer photo",` after its `"needs-review"` line.
  - **`inbox.reason`:** add this after the `resultShort` object:

```ts
    reason: {
      name: "The name matched a card",
      "name-and-phone": "The name and phone matched a card",
      "no-match": "No card has this name",
      "phone-of-other-customer": "The number belongs to another customer",
      "several-name-matches": "Several cards have this name",
      "mrz-unverified": "The two lines at the bottom couldn't be read",
      "low-confidence": "The photo isn't clear enough",
      "no-name": "The name couldn't be read",
    },
```

  - **`passport.match`:** add after its `"needs-review"` line:

```ts
      unreadable: (reason) => `${reason}. We asked the customer for a clearer photo.`,
```

  - **`passport.matchPhone`:** add after its `"needs-review"` line:

```ts
      unreadable: (reason) => `${reason}. We asked for a clearer photo.`,
```

- [ ] **Step 8: The overview's words.**
  - In `dashboard/src/content/overview.he.ts`:
    - add `unreadable: "צילום חוזר"` to `passports.result`;
    - add `unreadable: "ביקשנו צילום דרכון ברור יותר"` to `activity.passport`.
  - In `dashboard/src/content/overview.en.ts`:
    - add `unreadable: "Clearer photo"` to `passports.result`;
    - add `unreadable: "Asked for a clearer passport photo"` to `activity.passport`.

- [ ] **Step 9: A helper for the reasons.** In `dashboard/src/screens/customers/customer-helpers.ts`:

  - Change the type import to `import type { Customer, GroupSummary, IntakeReason, Passport, PassportIntake } from "../../data/types";`.
  - Add at the end:

```ts
/** An intake's reason code in words; a code the dashboard doesn't know shows as it is. */
export function reasonWords(words: Readonly<Record<IntakeReason, string>>, code: string): string {
  return (words as Readonly<Record<string, string>>)[code] ?? code;
}
```

- [ ] **Step 10: Use them on the screens.**
  - **`dashboard/src/screens/customers/IntakeInbox.tsx`:**
    - Add `unreadable: "neutral",` to `RESULT_TONE`.
    - Change the helpers import to `import { initialOf, intakesOn, reasonWords } from "./customer-helpers";`.
    - In `IntakeTile`, change `: intake.reason}` to `: reasonWords(copy.inbox.reason, intake.reason)}`.
    - In `IntakeTile`, replace the `) : ( ... <Button size="sm" onDark disabled> ... </Button> )}` branch with:

```tsx
        ) : intake.result === "needs-review" ? (
          // Reviewing a passport has no service yet, so the button is shown but disabled.
          <Button size="sm" onDark disabled>
            {copy.inbox.review}
            <span className="sr-only">{copy.inbox.whose(intake.name)}</span>
          </Button>
        ) : null}
```

    - In `IntakeList`, change `: intake.reason}` to `: reasonWords(copy.inbox.reason, intake.reason)}`.

  - **`dashboard/src/screens/overview/overview-model.ts`:** add `unreadable: "neutral",` to `INTAKE_TONE`.
  - **`dashboard/src/screens/overview/PassportsCard.tsx`:**
    - Change `const { overview } = useCopy();` to `const { overview, customersCopy } = useCopy();`.
    - Add `import { reasonWords } from "../customers/customer-helpers";`.
    - Change `<bdi>{intake.reason}</bdi>` to `<bdi>{reasonWords(customersCopy.inbox.reason, intake.reason)}</bdi>`.
    - Change the comment above it to `{/* A match says what happened to the card; otherwise why, in words. */}`.
  - **`dashboard/src/screens/customers/PassportCard.tsx`:**
    - Change `[intake.result](intake.reason)` to `[intake.result](reasonWords(copy.inbox.reason, intake.reason))`.
    - Import `reasonWords` from `./customer-helpers`, in the existing import from that file if there is one.

- [ ] **Step 11: Type-check and lint the dashboard and the server**

```bash
cd dashboard && npx tsc -p . && npx eslint src/data/types.ts src/content src/screens/customers src/screens/overview
cd ../Server && npx tsc --noEmit && npx eslint src/domains/dashboard/customers.service.ts src/domains/dashboard/customers.intakes.test.ts
```

Expected: no errors. A `satisfies Record<IntakeResult, …>` error means an `unreadable` entry is missing.

- [ ] **Step 12: Commit**

```bash
cd .. && git add Server/src/domains/dashboard dashboard/src
git commit -F - <<'EOF'
feat(dashboard): the WhatsApp passport inbox lists passports only, says why in words, and shows "asked for a clearer photo"

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 7: The app apart from its start-up, and a database handed in

**Files:**
- Create: `Server/src/app.ts`, `Server/src/app.test.ts`, `Server/src/db/startup.test.ts`
- Modify: `Server/src/server.ts`, `Server/src/db/startup.ts`

**Interfaces:**
- **Produces:**
  - `export const app: Express` from `src/app.ts`: the middleware, the pages, `/api` and the error handler. It doesn't listen or start crons.
  - `useCrmDatabase(db: Db): void` from `src/db/startup.ts`.
- **A small change from the spec:** the spec names this `createApp()`. It's a module-level `app` here, so that moving the code is a pure move with no re-indenting, and the app holds no state of its own.

- [ ] **Step 1: Write the failing tests**

`Server/src/app.test.ts`:

```ts
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "./app.js";

describe("app", () => {
  it("answers the health check, and 404 for an unknown route", async () => {
    expect((await request(app).get("/health").expect(200)).body.status).toBe("ok");
    await request(app).get("/nowhere").expect(404);
  });
});
```

`Server/src/db/startup.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

vi.mock("../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { crmDatabase, useCrmDatabase } from "./startup.js";
import { createTestDb, TEST_DB_TIMEOUT_MS } from "./test-db.js";

describe("useCrmDatabase", () => {
  it(
    "hands out the database it was given",
    async () => {
      const db = await createTestDb();
      useCrmDatabase(db);
      expect(await crmDatabase()).toBe(db);
      await db.close();
    },
    TEST_DB_TIMEOUT_MS,
  );
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd Server && npx vitest run src/app.test.ts src/db/startup.test.ts --no-file-parallelism --pool=threads`
Expected: FAIL. `./app.js` can't be resolved, and `useCrmDatabase` isn't exported.

- [ ] **Step 3: Split `server.ts`.** It has 293 lines:
  - 1–23 are the imports, of which 18–23 are the cron and start-up imports;
  - 30 is `const app = express();`;
  - 264 is `app.use(globalErrorHandler);`;
  - 266–293 are the listening and the shutdown.

  Run from `Server/src`:

```bash
{ printf '%s\n' \
    '/**' \
    ' * The Express app: middleware, the public pages, the /api routes and the error handler. server.ts listens' \
    ' * and starts the crons; the passport sandbox (Server/sandbox) mounts the same app.' \
    ' */'; \
  head -n 264 server.ts | sed -e '18,23d' -e 's/^const app = express();/export const app = express();/'; } > app.ts
{ printf '%s\n' \
    'import { app } from "./app.js";' \
    'import { env } from "./config/env.js";' \
    'import { logger } from "./config/logger.js";' \
    'import { startWhatsAppCrons } from "./domains/whatsapp/cron.js";' \
    'import { startMetaCrons } from "./domains/meta/meta.cron.js";' \
    'import { startMondayCrons } from "./domains/monday/monday.cron.js";' \
    'import { startCallsCrons } from "./domains/calls/calls.cron.js";' \
    'import { startCrmAutomations } from "./db/startup.js";' \
    'import { startLeadSheetSync } from "./domains/lead-sheet/lead-sheet.cron.js";' \
    ''; \
  tail -n +266 server.ts; } > server.next.ts && mv server.next.ts server.ts
grep -n "export const app = express()" app.ts && grep -c "startWhatsAppCrons" app.ts; head -n 12 server.ts
```

The working copy has Windows line endings, so the `sed` pattern has no `$` anchor.

Expected:
- `export const app = express();` is found in `app.ts`;
- `app.ts` has `0` mentions of `startWhatsAppCrons`;
- `server.ts` starts with the nine imports, then `// --- Graceful shutdown ---`.

- [ ] **Step 4: Let a database be handed in.** In `Server/src/db/startup.ts`, add after `crmDatabase()`:

```ts
/**
 * Uses this database instead of DATABASE_URL's: for the passport sandbox, which keeps its CRM in
 * PGlite. Call it before anything asks crmDatabase() for the database.
 */
export function useCrmDatabase(db: Db): void {
  ready = migrate(db).then(
    () => db,
    (err: unknown) => {
      logger.error({ err }, "CRM database migration failed");
      return null;
    },
  );
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `cd Server && npx vitest run src/app.test.ts src/db/startup.test.ts --no-file-parallelism --pool=threads`
Expected: PASS.

- [ ] **Step 6: Type-check, lint, commit**

```bash
cd Server && npx tsc --noEmit && npx eslint src/app.ts src/server.ts src/app.test.ts src/db/startup.ts src/db/startup.test.ts
cd .. && git add Server/src/app.ts Server/src/server.ts Server/src/app.test.ts Server/src/db/startup.ts Server/src/db/startup.test.ts
git commit -F - <<'EOF'
refactor(server): the Express app apart from listening and the crons, and a CRM database that can be handed in

Both for the passport sandbox, which runs the same app on its own throwaway CRM.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 8: The sandbox's server side

**Files:**
- Create: `Server/sandbox/config.ts`, `Server/sandbox/start.ts`, `Server/sandbox/run.ts`, `Server/sandbox/crm.ts`, `Server/sandbox/zernio.ts`, `Server/sandbox/.env.example`, `Server/sandbox/README.md`, `Server/tsconfig.sandbox.json`
- Modify: `Server/package.json` (scripts), `Server/.gitignore`

**Interfaces:**
- **Consumes:**
  - Task 7: `app` and `useCrmDatabase`;
  - Task 5: `startPassportCrons`;
  - `migrate`, `newToken`, `hashToken`, `setSessionCookie` and `toMsisdn`.
- **Produces:** the sandbox's HTTP surface, which Task 9's chat uses:

| Route | What it does |
|---|---|
| `GET /sandbox/state` | `{ conversations, messages (each photo with a view), toggles, aiKey, dashboardUrl }` |
| `GET /sandbox/media/:id` | a photo, for the chat |
| `POST /sandbox/conversations` | `{ name, phone }` → `{ conversation }` |
| `POST /sandbox/messages` | `{ conversationId, text, photos: [{ dataUrl, asFile, label }] }` |
| `POST /sandbox/redeliver` | the last event again |
| `POST /sandbox/toggles` | `{ failNextDownload?, failNextReply?, backdateNext? }` |
| `POST /sandbox/reset` | empties everything |
| `GET /api/sandbox/enter?to=<path>` | signs in, through the dashboard's proxy |

- **The photo views:**
  - `stage` is one of `delivering`, `delivery-failed{status}`, `ignored{old}`, `waiting`, `retry{at}`, `gave-up`, `reading`, `read-failed`, `filed{result, customerId, name, reply}`, `review{reply}`, `unreadable{reason, reply}` or `not-passport`;
  - `reply` is `{ state: "sent" | "pending" } | { state: "skipped", why } | { state: "failed", code }`.

- [ ] **Step 1: Write** `Server/sandbox/config.ts`

```ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The sandbox's places and ports. Imports nothing from src/, so start.ts can read it before the settings are set. */
export const SANDBOX_DIR = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(SANDBOX_DIR, ".data");
export const PORT = 3300;
export const DASHBOARD_PORT = 5180;
/** The stand-in's WhatsApp account in Zernio; the same on every start. */
export const ACCOUNT_ID = "acc_sandbox";
```

- [ ] **Step 2: Write** `Server/sandbox/crm.ts`

```ts
import { PGlite, types } from "@electric-sql/pglite";
import type { Request, Response } from "express";
import type { Db, Queryable } from "../src/config/pg.js";
import { migrate } from "../src/db/migrate.js";
import { setSessionCookie } from "../src/domains/auth/auth.cookies.js";
import { hashToken, newToken } from "../src/lib/tokens.js";

/** The sandbox's throwaway CRM: PGlite, saved in a folder, with the server's migrations. */
export interface SandboxCrm extends Db {
  close(): Promise<void>;
}

type PgliteLike = Pick<PGlite, "query" | "exec">;

function queryable(pg: PgliteLike): Queryable {
  return {
    async query<R>(text: string, values?: unknown[]) {
      const result = await pg.query<R>(text, values);
      return { rows: result.rows };
    },
    async exec(sql: string) {
      await pg.exec(sql);
    },
  };
}

/** Made-up customers: ישראל ישראלי owns the Israeli sample passport; two cards share שרה לוי's name. */
const CUSTOMERS: Array<[string, string, string | null, string | null, string]> = [
  ["ישראל", "ישראלי", "ISRAEL", "ISRAELI", "972500000101"],
  ["שרה", "לוי", null, null, "972500000201"],
  ["שרה", "לוי", null, null, "972500000202"],
  ["דוד", "כהן", null, null, "972500000301"],
  ["מרים", "אברהם", null, null, "972500000302"],
  ["יוסף", "מזרחי", null, null, "972500000303"],
];

async function seed(db: Queryable): Promise<void> {
  for (const [first, last, firstLatin, lastLatin, phone] of CUSTOMERS) {
    await db.query(
      "INSERT INTO customers (first_name, last_name, first_name_latin, last_name_latin, phone, source) VALUES ($1, $2, $3, $4, $5, 'manual')",
      [first, last, firstLatin, lastLatin, phone],
    );
  }
  // No automatic sign-out while testing; the chat's links sign in again anyway.
  await db.query("UPDATE security_settings SET auto_sign_out = false");
}

export async function openSandboxCrm(dataDir: string): Promise<SandboxCrm> {
  // DATE as "YYYY-MM-DD", the same as config/pg.ts sets for node-postgres.
  const pglite = await PGlite.create({ dataDir, parsers: { [types.DATE]: (value: string) => value } });
  const db: SandboxCrm = {
    ...queryable(pglite),
    transaction: (fn) => pglite.transaction((tx) => fn(queryable(tx))),
    close: () => pglite.close(),
  };
  await migrate(db);
  const { rows } = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM customers");
  if ((rows[0]?.count ?? 0) === 0) await seed(db);
  return db;
}

/** Empties the passports, the customers and what hangs off them, and puts the sample customers back. */
export async function resetSandboxCrm(db: Db): Promise<void> {
  await db.exec(
    "TRUNCATE whatsapp_photos, passport_intakes, passports, audit_log, customer_notes, group_members, messages, customers, zernio_webhook_events CASCADE",
  );
  await seed(db);
}

const SANDBOX_EMAIL = "sandbox@localhost";

/**
 * GET /api/sandbox/enter?to=/customers/<id>: signs the browser in as the sandbox's admin (with passport
 * access) and opens that page. It's reached through the dashboard's dev server, so the session cookie
 * belongs to the dashboard. Only the sandbox has this route.
 */
export function sandboxEnter(db: Db) {
  return async (req: Request, res: Response): Promise<void> => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO staff_users (email, name, role, passport_access, google_sub, last_sign_in_at)
       VALUES ($1, 'Sandbox', 'admin', true, 'sandbox', now())
       ON CONFLICT (email) DO UPDATE SET last_sign_in_at = now(), disabled_at = NULL
       RETURNING id`,
      [SANDBOX_EMAIL],
    );
    const token = newToken();
    await db.query(
      `INSERT INTO staff_sessions (user_id, token_hash, remember, created_at, last_seen_at, expires_at)
       VALUES ($1, $2, true, now(), now(), now() + interval '30 days')`,
      [rows[0]!.id, hashToken(token)],
    );
    setSessionCookie(res, token, true);
    const to = typeof req.query.to === "string" && /^\/(?!\/)/.test(req.query.to) ? req.query.to : "/";
    res.redirect(to);
  };
}
```

- [ ] **Step 3: Write** `Server/sandbox/zernio.ts`

```ts
/**
 * The sandbox's stand-in for Zernio, on Zernio's own paths:
 * - it sends the bot signed message.received events (docs.zernio.com/webhooks/inbox#messagereceived);
 * - it hands out photos only with the API key;
 * - it takes the bot's replies (docs.zernio.com/messages/send-inbox-message).
 * It also serves the test chat's API. Conversations and photos stay in .data/zernio.
 */
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import express, { type Request, type Response, type Router } from "express";
import type { Queryable } from "../src/config/pg.js";
import { toMsisdn } from "../src/domains/whatsapp/whatsapp.gateway.js";

export interface StandInConfig {
  dataDir: string;
  accountId: string;
  apiKey: string;
  webhookSecret: string;
  /** The bot's webhook: POST /api/zernio/webhook. */
  webhookUrl: string;
  /** Where the chat's links open the dashboard. */
  dashboardUrl: string;
  /** Whether OPENROUTER_API_KEY is set, for the chat's banner. */
  aiKey: boolean;
  db: Queryable;
  /** Empties the CRM and the saved passport photos, and puts the sample customers back. */
  resetCrm: () => Promise<void>;
}

interface Conversation {
  id: string;
  name: string;
  /** Digits with the country code, or null: some WhatsApp senders have no number. */
  phone: string | null;
}

interface Photo {
  mediaId: string;
  mimeType: string;
  asFile: boolean;
  /** A sample's key, or the file's name. */
  label: string | null;
}

interface Delivery {
  status: number;
  error?: string;
}

interface ChatMessage {
  id: string;
  conversationId: string;
  from: "customer" | "ronit";
  at: string;
  text: string | null;
  photos: Photo[];
  /** The customer's message's WhatsApp id; the bot keys each photo `${wamid}#${index}`. */
  wamid: string | null;
  backdated: boolean;
  /** Each delivery of its event to the bot, with the bot's answer. */
  deliveries: Delivery[];
}

interface State {
  conversations: Conversation[];
  messages: ChatMessage[];
  /** Each photo's type, by its media id. */
  media: Record<string, string>;
  lastEvent: { id: string; messageId: string; body: string } | null;
  counter: number;
}

interface Toggles {
  failNextDownload: boolean;
  failNextReply: boolean;
  backdateNext: boolean;
}

type ReplyView = { state: "sent" } | { state: "pending" } | { state: "skipped"; why: string } | { state: "failed"; code: string };

type PhotoView =
  | { stage: "delivering" }
  | { stage: "delivery-failed"; status: number }
  | { stage: "ignored"; old: boolean }
  | { stage: "waiting" }
  | { stage: "retry"; at: string }
  | { stage: "gave-up" }
  | { stage: "reading" }
  | { stage: "read-failed" }
  | { stage: "filed"; result: "matched" | "new-card"; customerId: string; name: string; reply: ReplyView }
  | { stage: "review"; reply: ReplyView }
  | { stage: "unreadable"; reason: string; reply: ReplyView }
  | { stage: "not-passport" };

interface OutcomeRow {
  message_key: string;
  status: "pending" | "done" | "failed";
  next_try_at: Date;
  last_error: string | null;
  intake_status: string | null;
  reason: string | null;
  customer_id: string | null;
  customer_name: string | null;
  reply_sent_at: Date | null;
  reply_failure: string | null;
}

const PHOTO_DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const MEDIA_ID = /^[a-f0-9]{32}$/;
const DAY_MS = 86_400_000;

function freshState(): State {
  return { conversations: [{ id: "conv_1", name: "דנה (בדיקה)", phone: "972541112233" }], messages: [], media: {}, lastEvent: null, counter: 1 };
}

/** What the bot recorded for every photo, by its message key. */
async function photoOutcomes(db: Queryable): Promise<Map<string, OutcomeRow>> {
  const { rows } = await db.query<OutcomeRow>(
    `SELECT w.message_key, w.status, w.next_try_at, w.last_error,
            i.status AS intake_status, i.reason, i.customer_id, i.reply_sent_at, i.reply_failure,
            NULLIF(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), '') AS customer_name
     FROM whatsapp_photos w
     LEFT JOIN passport_intakes i ON i.id = w.intake_id
     LEFT JOIN customers c ON c.id = i.customer_id`,
  );
  return new Map(rows.map((row) => [row.message_key, row]));
}

function replyView(row: OutcomeRow): ReplyView {
  if (row.reply_sent_at) return { state: "sent" };
  if (row.reply_failure === "asked-recently" || row.reply_failure === "window-closed") return { state: "skipped", why: row.reply_failure };
  if (row.reply_failure) return { state: "failed", code: row.reply_failure };
  return { state: "pending" };
}

function photoView(message: ChatMessage, index: number, outcomes: Map<string, OutcomeRow>): PhotoView {
  const last = message.deliveries.at(-1);
  if (!last) return { stage: "delivering" };
  const row = outcomes.get(`${message.wamid}#${index}`);
  if (!row) {
    // The webhook stores a photo before it answers, so a 2xx without a row means the bot passed it over.
    return last.status >= 200 && last.status < 300 ? { stage: "ignored", old: message.backdated } : { stage: "delivery-failed", status: last.status };
  }
  if (row.status === "failed") return { stage: "gave-up" };
  if (row.status === "pending") return row.last_error ? { stage: "retry", at: row.next_try_at.toISOString() } : { stage: "waiting" };
  switch (row.intake_status) {
    case "matched":
    case "new-card":
      return { stage: "filed", result: row.intake_status, customerId: row.customer_id ?? "", name: row.customer_name ?? "", reply: replyView(row) };
    case "needs-review":
      return { stage: "review", reply: replyView(row) };
    case "unreadable":
      return { stage: "unreadable", reason: row.reason ?? "", reply: replyView(row) };
    case "not-passport":
      return { stage: "not-passport" };
    case "failed":
      return { stage: "read-failed" };
    default:
      return { stage: "reading" };
  }
}

export function createStandInZernio(config: StandInConfig): { api: Router; chat: Router } {
  const stateFile = join(config.dataDir, "state.json");
  const mediaDir = join(config.dataDir, "media");
  mkdirSync(mediaDir, { recursive: true });
  let state: State = existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, "utf8")) as State) : freshState();
  const toggles: Toggles = { failNextDownload: false, failNextReply: false, backdateNext: false };
  const save = () => writeFileSync(stateFile, JSON.stringify(state));
  const nextId = () => String((state.counter += 1));
  const authorized = (req: Request) => req.get("authorization") === `Bearer ${config.apiKey}`;

  async function deliver(body: string, eventId: string): Promise<Delivery> {
    const signature = createHmac("sha256", config.webhookSecret).update(body).digest("hex");
    try {
      const res = await fetch(config.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Zernio-Signature": signature, "X-Zernio-Event-Id": eventId },
        body,
        // Zernio waits 5 seconds for an answer.
        signal: AbortSignal.timeout(5_000),
      });
      return res.ok ? { status: res.status } : { status: res.status, error: (await res.text()).slice(0, 300) };
    } catch (err) {
      return { status: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** A message.received event in the shape of Zernio's docs. */
  function eventFor(conversation: Conversation, message: ChatMessage, eventId: string, now: Date): object {
    return {
      id: eventId,
      event: "message.received",
      profiles: [],
      account: { accountId: config.accountId, profileId: "prof_sandbox" },
      message: {
        id: message.id,
        conversationId: conversation.id,
        platform: "whatsapp",
        platformMessageId: message.wamid,
        direction: "incoming",
        text: message.text,
        attachments: message.photos.map((photo) => ({
          type: photo.asFile ? "file" : "image",
          mimeType: photo.mimeType,
          url: `/v1/whatsapp/media/${photo.mediaId}`,
          payload: {},
        })),
        sender: {
          id: conversation.phone ?? `bsuid_${conversation.id}`,
          name: conversation.name,
          phoneNumber: conversation.phone ? `+${conversation.phone}` : null,
        },
        sentAt: message.at,
        isRead: false,
        sentVia: null,
      },
      conversation: { id: conversation.id },
      metadata: null,
      timestamp: now.toISOString(),
    };
  }

  async function sendMedia(res: Response, id: string): Promise<void> {
    const mimeType = MEDIA_ID.test(id) ? state.media[id] : undefined;
    if (!mimeType) {
      res.status(404).json({ error: "Media not found" });
      return;
    }
    res.type(mimeType).send(await readFile(join(mediaDir, id)));
  }

  // ---- Zernio's own paths, mounted at /zernio/api ----
  const api = express.Router();

  api.get("/v1/whatsapp/media/:id", async (req: Request, res: Response) => {
    if (!authorized(req)) {
      res.status(401).json({ error: "Invalid API key" });
      return;
    }
    if (toggles.failNextDownload) {
      toggles.failNextDownload = false;
      res.status(500).json({ error: "The sandbox failed this download on purpose" });
      return;
    }
    await sendMedia(res, String(req.params.id));
  });

  api.post("/v1/inbox/conversations/:conversationId/messages", express.json(), (req: Request, res: Response) => {
    if (!authorized(req)) {
      res.status(401).json({ error: "Invalid API key" });
      return;
    }
    const conversation = state.conversations.find((candidate) => candidate.id === req.params.conversationId);
    const body = (req.body ?? {}) as { accountId?: unknown; message?: unknown };
    if (!conversation || body.accountId !== config.accountId || typeof body.message !== "string" || !body.message.trim()) {
      res.status(400).json({ error: "Unknown conversation, another account, or no message", code: "BAD_REQUEST" });
      return;
    }
    if (toggles.failNextReply) {
      toggles.failNextReply = false;
      res.status(500).json({ error: "The sandbox failed this reply on purpose", code: "SANDBOX_FAILURE" });
      return;
    }
    const message: ChatMessage = {
      id: nextId(),
      conversationId: conversation.id,
      from: "ronit",
      at: new Date().toISOString(),
      text: body.message,
      photos: [],
      wamid: null,
      backdated: false,
      deliveries: [],
    };
    state.messages.push(message);
    save();
    res.json({ success: true, data: { messageId: `wamid.sandbox.reply.${message.id}`, conversationId: conversation.id } });
  });

  // ---- The test chat's API, mounted at /sandbox ----
  const chat = express.Router();
  chat.use(express.json({ limit: "40mb" }));

  chat.get("/state", async (_req: Request, res: Response) => {
    const outcomes = await photoOutcomes(config.db);
    res.json({
      conversations: state.conversations,
      messages: state.messages.map((message) => ({
        ...message,
        photos: message.photos.map((photo, index) => ({ ...photo, view: photoView(message, index, outcomes) })),
      })),
      toggles,
      aiKey: config.aiKey,
      dashboardUrl: config.dashboardUrl,
    });
  });

  chat.get("/media/:id", async (req: Request, res: Response) => {
    await sendMedia(res, String(req.params.id));
  });

  chat.post("/conversations", (req: Request, res: Response) => {
    const { name, phone } = (req.body ?? {}) as { name?: unknown; phone?: unknown };
    const digits = typeof phone === "string" ? phone.replace(/\D/g, "") : "";
    const conversation: Conversation = {
      id: `conv_${nextId()}`,
      name: typeof name === "string" && name.trim() ? name.trim().slice(0, 40) : `לקוח ${state.conversations.length + 1}`,
      phone: digits ? toMsisdn(digits) : null,
    };
    state.conversations.push(conversation);
    save();
    res.json({ conversation });
  });

  chat.post("/messages", async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { conversationId?: unknown; text?: unknown; photos?: unknown };
    const conversation = state.conversations.find((candidate) => candidate.id === body.conversationId);
    if (!conversation) {
      res.status(400).json({ error: "Unknown conversation" });
      return;
    }
    const text = typeof body.text === "string" && body.text.trim() ? body.text.trim() : null;
    const photos: Photo[] = [];
    for (const item of Array.isArray(body.photos) ? body.photos : []) {
      const { dataUrl, asFile, label } = (item ?? {}) as { dataUrl?: unknown; asFile?: unknown; label?: unknown };
      const match = typeof dataUrl === "string" ? PHOTO_DATA_URL.exec(dataUrl) : null;
      if (!match) {
        res.status(400).json({ error: "Only JPEG, PNG or WebP photos" });
        return;
      }
      const mediaId = randomUUID().replace(/-/g, "");
      writeFileSync(join(mediaDir, mediaId), Buffer.from(match[2], "base64"));
      state.media[mediaId] = match[1];
      photos.push({ mediaId, mimeType: match[1], asFile: asFile === true, label: typeof label === "string" ? label.slice(0, 80) : null });
    }
    if (!text && photos.length === 0) {
      res.status(400).json({ error: "Nothing to send" });
      return;
    }

    const now = new Date();
    const backdated = toggles.backdateNext;
    toggles.backdateNext = false;
    const id = nextId();
    const message: ChatMessage = {
      id,
      conversationId: conversation.id,
      from: "customer",
      at: new Date(backdated ? now.getTime() - 2 * DAY_MS : now.getTime()).toISOString(),
      text,
      photos,
      wamid: `wamid.sandbox.${id}`,
      backdated,
      deliveries: [],
    };
    state.messages.push(message);
    const eventId = randomUUID();
    const eventBody = JSON.stringify(eventFor(conversation, message, eventId, now));
    state.lastEvent = { id: eventId, messageId: message.id, body: eventBody };
    save();
    message.deliveries.push(await deliver(eventBody, eventId));
    save();
    res.json({ ok: true });
  });

  chat.post("/redeliver", async (_req: Request, res: Response) => {
    const last = state.lastEvent;
    if (!last) {
      res.status(400).json({ error: "No event yet" });
      return;
    }
    const answer = await deliver(last.body, last.id);
    state.messages.find((message) => message.id === last.messageId)?.deliveries.push(answer);
    save();
    res.json({ ok: true });
  });

  chat.post("/toggles", (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    for (const key of Object.keys(toggles) as Array<keyof Toggles>) {
      const value = body[key];
      if (typeof value === "boolean") toggles[key] = value;
    }
    res.json({ toggles });
  });

  chat.post("/reset", async (_req: Request, res: Response) => {
    await config.resetCrm();
    rmSync(mediaDir, { recursive: true, force: true });
    mkdirSync(mediaDir, { recursive: true });
    state = freshState();
    save();
    res.json({ ok: true });
  });

  return { api, chat };
}
```

- [ ] **Step 4: Write** `Server/sandbox/run.ts`

```ts
/** The sandbox itself. start.ts loads it once every setting is in place, since src/ reads them as it loads. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import express from "express";
import { app as serverApp } from "../src/app.js";
import { useCrmDatabase } from "../src/db/startup.js";
import { startPassportCrons } from "../src/domains/passports/passports.cron.js";
import { ACCOUNT_ID, DASHBOARD_PORT, DATA_DIR, PORT, SANDBOX_DIR } from "./config.js";
import { openSandboxCrm, resetSandboxCrm, sandboxEnter } from "./crm.js";
import { createStandInZernio } from "./zernio.js";

export async function runSandbox(): Promise<void> {
  const crm = await openSandboxCrm(join(DATA_DIR, "crm"));
  useCrmDatabase(crm);
  const filesDir = join(DATA_DIR, "passports");
  const zernio = createStandInZernio({
    dataDir: join(DATA_DIR, "zernio"),
    accountId: ACCOUNT_ID,
    apiKey: process.env.ZERNIO_API_KEY ?? "",
    webhookSecret: process.env.ZERNIO_WEBHOOK_SECRET ?? "",
    webhookUrl: `http://127.0.0.1:${PORT}/api/zernio/webhook`,
    dashboardUrl: `http://localhost:${DASHBOARD_PORT}`,
    aiKey: Boolean(process.env.OPENROUTER_API_KEY),
    db: crm,
    resetCrm: async () => {
      await resetSandboxCrm(crm);
      rmSync(filesDir, { recursive: true, force: true });
    },
  });

  const sandbox = express();
  // Before the server's app, whose 404 handler ends every other request.
  sandbox.use("/zernio/api", zernio.api);
  sandbox.use("/sandbox", zernio.chat);
  sandbox.get("/api/sandbox/enter", sandboxEnter(crm));
  sandbox.use(express.static(join(SANDBOX_DIR, "chat")));
  sandbox.use(serverApp);
  await new Promise<void>((resolve, reject) => {
    const server = sandbox.listen(PORT, "127.0.0.1", () => resolve());
    server.once("error", reject);
  });
  startPassportCrons(crm);
}
```

- [ ] **Step 5: Write** `Server/sandbox/start.ts`

```ts
/**
 * The passport bot's sandbox. It runs:
 * - the server's own app and photo worker, on a throwaway CRM;
 * - a stand-in for Zernio;
 * - a test WhatsApp chat on http://localhost:3300, and the dashboard on http://localhost:5180.
 *
 *   npm run sandbox
 *
 * Never on the live server: it lives outside src/, so the build leaves it out.
 * Spec: docs/superpowers/specs/2026-11-08-passport-sandbox-design.md
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import dotenv from "dotenv";
import { ACCOUNT_ID, DASHBOARD_PORT, DATA_DIR, PORT, SANDBOX_DIR } from "./config.js";

function fail(message: string): never {
  console.error(`Sandbox: ${message}`);
  process.exit(1);
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "127.0.0.1");
  });
}

async function main(): Promise<void> {
  // The only .env the server will read is the sandbox's own.
  process.chdir(SANDBOX_DIR);
  dotenv.config({ path: join(SANDBOX_DIR, ".env"), quiet: true });
  if (process.env.NODE_ENV === "production") fail("NODE_ENV is production. The sandbox never runs on the live server.");
  if (process.env.DATABASE_URL) fail("DATABASE_URL is set. The sandbox only ever uses its own throwaway CRM.");
  for (const port of [PORT, DASHBOARD_PORT]) {
    if (!(await portFree(port))) fail(`port ${port} is busy. Stop what uses it, then run this again.`);
  }

  mkdirSync(DATA_DIR, { recursive: true });
  const keyFile = join(DATA_DIR, "passport-files.key");
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });

  Object.assign(process.env, {
    NODE_ENV: "development",
    PORT: String(PORT),
    BACKEND_URL: `http://localhost:${PORT}`,
    ALLOWED_ORIGINS: `http://localhost:${DASHBOARD_PORT},http://localhost:${PORT}`,
    DATABASE_URL: "",
    DB_FILE_PATH: join(DATA_DIR, "crm.sqlite"),
    PASSPORTS_ENABLED: "true",
    PASSPORTS_WHATSAPP: "live",
    PASSPORT_FILES_DIR: join(DATA_DIR, "passports"),
    PASSPORT_FILES_KEY: readFileSync(keyFile, "utf8").trim(),
    ZERNIO_API_URL: `http://127.0.0.1:${PORT}/zernio/api/v1`,
    ZERNIO_API_KEY: `sandbox_${randomBytes(12).toString("hex")}`,
    ZERNIO_WEBHOOK_SECRET: randomBytes(24).toString("hex"),
    ZERNIO_WHATSAPP_ACCOUNT_ID: ACCOUNT_ID,
    DASHBOARD_URL: `http://localhost:${DASHBOARD_PORT}`,
    AUTH_SECRET: randomBytes(32).toString("hex"),
    // Sign-in's settings must be there for the dashboard's routes; the sandbox's own sign-in never calls them.
    GOOGLE_CLIENT_ID: "sandbox",
    GOOGLE_CLIENT_SECRET: "sandbox",
    SMTP_HOST: "localhost",
    SMTP_USER: "sandbox",
    SMTP_PASSWORD: "sandbox",
    MAIL_FROM: "sandbox@localhost",
    GREETINGS_ENABLED: "false",
    GREETINGS_CHANNEL: "dry-run",
    LEAD_SHEET_ENABLED: "false",
    MONDAY_COPY_ENABLED: "false",
    RONIT_WA_ALLOWED_NUMBERS: "",
  });

  const { runSandbox } = await import("./run.js");
  await runSandbox();

  const dashboard = spawn("npx", ["vite", "--port", String(DASHBOARD_PORT), "--strictPort"], {
    cwd: join(SANDBOX_DIR, "..", "..", "dashboard"),
    env: { ...process.env, VITE_API_URL: "", VITE_API_PROXY: `http://127.0.0.1:${PORT}` },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  dashboard.on("exit", (code) => {
    if (code) console.error(`Sandbox: the dashboard stopped (exit ${code}).`);
  });
  const stop = () => {
    dashboard.kill();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  console.log(
    [
      "",
      "Passport bot sandbox",
      `  Test WhatsApp chat  http://localhost:${PORT}`,
      `  Dashboard           http://localhost:${DASHBOARD_PORT} (the chat's links open it signed in)`,
      `  AI key              ${process.env.OPENROUTER_API_KEY ? "found" : "missing: put OPENROUTER_API_KEY in Server/sandbox/.env and start again"}`,
      "",
    ].join("\n"),
  );
}

void main();
```

- [ ] **Step 6: The settings example, the README and the ignore rules**

`Server/sandbox/.env.example`:

```
# The OpenRouter key the sandbox reads passport photos with: the live server's, copied by hand.
# Copy this file to .env (git ignores it).
OPENROUTER_API_KEY=
# Optional, as on the server:
# OPENROUTER_PASSPORT_MODEL=google/gemini-2.5-flash
# PASSPORT_MIN_CONFIDENCE=0.8
```

`Server/sandbox/README.md`:

```markdown
# Passport bot sandbox

Try the WhatsApp passport bot without Zernio. It runs on this computer only: a stand-in for Zernio, a test WhatsApp chat, a throwaway CRM, and the dashboard on that CRM. Design: [2026-11-08-passport-sandbox-design.md](../../docs/superpowers/specs/2026-11-08-passport-sandbox-design.md).

1. Put the OpenRouter key in `Server/sandbox/.env`, as in `.env.example`. Git ignores that file.
2. Run `npm run sandbox` in `Server/`.
3. Open http://localhost:3300 for the chat. Its links open the dashboard on http://localhost:5180, signed in.

Use the sample photos or other made-up documents, never real passports. Everything lives in `Server/sandbox/.data`, which git ignores. "Reset everything" in the chat empties it.
```

In `Server/.gitignore`, add a line:

```
sandbox/.data/
```

- [ ] **Step 7: The script and the type-check.**

`Server/tsconfig.sandbox.json`:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "noEmit": true,
    "rootDir": "."
  },
  "include": ["src/**/*", "sandbox/**/*.ts"]
}
```

In `Server/package.json` `scripts`, add `"sandbox": "tsx sandbox/start.ts",` after `"dev"`, and change `"typecheck"` to:

```json
    "typecheck": "tsc --noEmit && tsc -p tsconfig.sandbox.json",
```

- [ ] **Step 8: Type-check and lint**

Run: `cd Server && npx tsc --noEmit && npx tsc -p tsconfig.sandbox.json && npx eslint sandbox`
Expected: no errors.

- [ ] **Step 9: Commit**

```bash
cd .. && git add Server/sandbox Server/tsconfig.sandbox.json Server/package.json Server/.gitignore
git status --short Server/sandbox
git commit -F - <<'EOF'
feat(sandbox): a stand-in Zernio and a throwaway CRM to try the passport bot without Zernio

npm run sandbox runs the server's own app and photo worker on PGlite, with a stand-in for Zernio's
webhook, media and reply endpoints, an automatic sign-in for the local dashboard, and the dashboard's
dev server. Never built into the server's image.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

Expected from `git status --short Server/sandbox`: neither `.env` nor `.data` is listed.

---

### Task 9: The test WhatsApp chat

**Files:**
- Create: `Server/sandbox/chat/index.html`, `Server/sandbox/chat/chat.css`, `Server/sandbox/chat/chat.js`, `Server/sandbox/chat/samples.js`

**Interfaces:**
- **Consumes:** the routes and photo views from Task 8.
- **Produces:** the page at `http://localhost:3300/`.

- [ ] **Step 1: Write** `Server/sandbox/chat/index.html`

```html
<!doctype html>
<html lang="he" dir="rtl">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Passport bot sandbox</title>
    <link rel="stylesheet" href="chat.css" />
  </head>
  <body>
    <div class="app">
      <aside class="side">
        <header class="side-head">
          <div class="brand"><span class="brand-dot"></span><span data-t="title"></span></div>
          <button class="lang" id="lang" type="button"></button>
        </header>
        <section class="block">
          <h2 data-t="customers"></h2>
          <ul class="convos" id="convos"></ul>
          <form class="new-convo" id="new-convo">
            <input id="new-name" data-ph="name" maxlength="40" />
            <input id="new-phone" data-ph="phone" inputmode="tel" maxlength="20" dir="ltr" />
            <button type="submit" data-t="add"></button>
          </form>
        </section>
        <section class="block">
          <h2 data-t="zernio"></h2>
          <label class="toggle"><input type="checkbox" id="t-download" /> <span data-t="failDownload"></span></label>
          <label class="toggle"><input type="checkbox" id="t-reply" /> <span data-t="failReply"></span></label>
          <label class="toggle"><input type="checkbox" id="t-backdate" /> <span data-t="backdate"></span></label>
          <button class="ghost" id="redeliver" type="button" data-t="redeliver"></button>
        </section>
        <section class="block foot">
          <a class="ghost" id="dashboard" target="_blank" rel="noopener" data-t="openDashboard"></a>
          <button class="ghost danger" id="reset" type="button" data-t="reset"></button>
        </section>
      </aside>
      <main class="chat" id="chat">
        <header class="chat-head">
          <div class="avatar" id="avatar"></div>
          <div>
            <div class="who" id="who"></div>
            <div class="phone" id="phone" dir="ltr"></div>
          </div>
        </header>
        <div class="banner" id="banner" hidden></div>
        <div class="thread" id="thread"></div>
        <div class="samples" id="samples"></div>
        <div class="pending" id="pending" hidden></div>
        <form class="composer" id="composer">
          <label class="attach"><input type="file" id="file" accept="image/jpeg,image/png,image/webp" multiple hidden />📎</label>
          <label class="as-file"><input type="checkbox" id="as-file" /> <span data-t="asFile"></span></label>
          <input class="text" id="text" autocomplete="off" />
          <button class="send" type="submit" id="send" data-t="send"></button>
        </form>
      </main>
    </div>
    <script type="module" src="chat.js"></script>
  </body>
</html>
```

- [ ] **Step 2: Write** `Server/sandbox/chat/chat.css`

```css
:root {
  --bg: #eae6df;
  --panel: #ffffff;
  --line: #e2ddd5;
  --ink: #111b21;
  --mute: #667781;
  --green: #00a884;
  --out: #d9fdd3;
  --in: #ffffff;
  --wall: #efeae2;
  --good: #1f8a4c;
  --warn: #b26a00;
  --bad: #c2392b;
  font-family: "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
  color: var(--ink);
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); }
button, input { font: inherit; color: inherit; }

.app { display: grid; grid-template-columns: 320px 1fr; height: 100vh; max-width: 1400px; margin: 0 auto; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.08); }
.side { background: var(--panel); border-inline-end: 1px solid var(--line); display: flex; flex-direction: column; overflow-y: auto; }
.side-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 16px; background: #f0f2f5; }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 600; }
.brand-dot { width: 12px; height: 12px; border-radius: 50%; background: var(--green); flex: none; }
.lang { border: 1px solid var(--line); background: #fff; border-radius: 999px; padding: 4px 12px; cursor: pointer; font-size: 13px; }
.block { padding: 14px 16px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
.block h2 { margin: 0 0 4px; font-size: 12px; font-weight: 600; color: var(--mute); letter-spacing: 0.04em; text-transform: uppercase; }
.convos { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.convo { width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px; border: 0; background: none; border-radius: 10px; cursor: pointer; text-align: start; }
.convo:hover { background: #f5f6f6; }
.convo.active { background: #e9edef; }
.convo-text { display: flex; flex-direction: column; min-width: 0; }
.convo-name { font-weight: 500; }
.convo-phone { font-size: 13px; color: var(--mute); text-align: start; }
.avatar { width: 40px; height: 40px; border-radius: 50%; background: #dfe5e7; color: #54656f; display: grid; place-items: center; font-weight: 600; flex: none; }
.avatar.small { width: 34px; height: 34px; font-size: 14px; }
.new-convo { display: grid; gap: 6px; }
.new-convo input, .text { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; background: #fff; }
.new-convo button, .send { border: 0; background: var(--green); color: #fff; border-radius: 8px; padding: 8px 14px; cursor: pointer; font-weight: 600; }
.toggle { display: flex; align-items: center; gap: 8px; font-size: 14px; cursor: pointer; }
.ghost { display: block; border: 1px solid var(--line); background: #fff; border-radius: 8px; padding: 8px 10px; cursor: pointer; text-align: center; text-decoration: none; color: var(--ink); font-size: 14px; }
.ghost:hover { background: #f5f6f6; }
.danger { color: var(--bad); }
.foot { margin-top: auto; border-bottom: 0; }

.chat { display: flex; flex-direction: column; min-width: 0; background: var(--wall); }
.chat-head { display: flex; align-items: center; gap: 12px; padding: 10px 16px; background: #f0f2f5; border-bottom: 1px solid var(--line); }
.who { font-weight: 600; }
.phone { font-size: 13px; color: var(--mute); text-align: start; }
.banner { background: #fff4e5; color: #7a4b00; padding: 10px 16px; font-size: 14px; border-bottom: 1px solid #f3dcb8; }
.thread {
  flex: 1;
  overflow-y: auto;
  padding: 20px 6%;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background-image: radial-gradient(rgba(0, 0, 0, 0.035) 1px, transparent 1px);
  background-size: 18px 18px;
}
.msg { max-width: min(420px, 78%); padding: 6px 8px 4px; border-radius: 10px; box-shadow: 0 1px 1px rgba(0, 0, 0, 0.08); display: flex; flex-direction: column; gap: 6px; }
.msg.out { align-self: flex-end; background: var(--out); }
.msg.in { align-self: flex-start; background: var(--in); }
.msg-who { font-size: 13px; font-weight: 600; color: var(--green); }
.msg-text { margin: 0; padding: 0 2px; white-space: pre-wrap; line-height: 1.45; }
.msg-meta { align-self: flex-end; font-size: 11px; color: var(--mute); }
.photo { margin: 0; display: flex; flex-direction: column; gap: 4px; position: relative; }
.photo img { width: 100%; max-height: 300px; object-fit: cover; border-radius: 8px; display: block; background: #ddd; }
.photo.as-file img { max-height: 120px; object-fit: contain; background: #f4f4f4; }
.file-tag { position: absolute; top: 8px; inset-inline-start: 8px; background: rgba(0, 0, 0, 0.6); color: #fff; font-size: 12px; padding: 2px 8px; border-radius: 999px; }
figcaption { display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: 12.5px; line-height: 1.4; }
.step { color: var(--mute); }
.step.good { color: var(--good); }
.step.warn { color: var(--warn); }
.step.bad { color: var(--bad); }
.step.wait::after { content: ""; display: inline-block; width: 6px; height: 6px; margin-inline-start: 6px; border-radius: 50%; background: currentColor; vertical-align: middle; animation: pulse 1s infinite; }
@keyframes pulse { 50% { opacity: 0.2; } }
figcaption a { color: #027eb5; text-decoration: none; font-weight: 500; }
figcaption a:hover { text-decoration: underline; }

.samples { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 16px 0; }
.samples-label { font-size: 12px; color: var(--mute); margin-inline-end: 4px; }
.sample { border: 1px solid var(--line); background: #fff; border-radius: 999px; padding: 4px 10px; font-size: 13px; cursor: pointer; }
.sample:hover { border-color: var(--green); }
.pending { display: flex; flex-wrap: wrap; gap: 10px; padding: 10px 16px 0; }
.pending[hidden] { display: none; }
.chip { position: relative; }
.chip img { width: 72px; height: 52px; object-fit: cover; border-radius: 6px; border: 1px solid var(--line); display: block; }
.chip button { position: absolute; top: -6px; inset-inline-end: -6px; width: 20px; height: 20px; border-radius: 50%; border: 0; background: #54656f; color: #fff; font-size: 13px; line-height: 20px; padding: 0; cursor: pointer; }
.composer { display: flex; align-items: center; gap: 8px; padding: 10px 16px 14px; }
.attach { font-size: 22px; cursor: pointer; padding: 4px; }
.as-file { display: flex; align-items: center; gap: 4px; font-size: 13px; color: var(--mute); white-space: nowrap; }
.text { flex: 1; min-width: 0; padding: 10px 12px; border-radius: 10px; }
.send:disabled { opacity: 0.5; cursor: default; }

@media (max-width: 860px) {
  .app { grid-template-columns: 1fr; height: auto; min-height: 100vh; }
  .side { order: 2; }
  .chat { height: 100vh; }
}
```

- [ ] **Step 3: Write** `Server/sandbox/chat/samples.js`

```js
// Made-up documents for trying the passport bot. None is a real person's: the first is ICAO 9303's
// "Utopia" specimen, and the Israeli names are the usual placeholders.

const W = 1400;
const H = 980;
const MRZ_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** ICAO 9303 check digit: weights 7, 3, 1; digits as themselves, A–Z as 10–35, "<" as 0. */
function checkDigit(field) {
  let sum = 0;
  for (let i = 0; i < field.length; i += 1) {
    const value = field[i] === "<" ? 0 : MRZ_CHARS.indexOf(field[i]);
    sum += value * [7, 3, 1][i % 3];
  }
  return String(sum % 10);
}

/** A passport's two machine-readable lines (TD3), with correct check digits. Dates are YYMMDD. */
function mrzLines({ surname, givenNames, number, nationality, birth, sex, expiry }) {
  const pad = (value, length) => (value + "<".repeat(length)).slice(0, length);
  const withCheck = (value) => value + checkDigit(value);
  const documentNumber = withCheck(pad(number, 9));
  const birthDate = withCheck(birth);
  const expiryDate = withCheck(expiry);
  const personal = withCheck(pad("", 14));
  const composite = checkDigit(documentNumber + birthDate + expiryDate + personal);
  const names = `${surname.replace(/ /g, "<")}<<${givenNames.replace(/ /g, "<")}`;
  return [pad(`P<${nationality}${names}`, 44), documentNumber + nationality + birthDate + sex + expiryDate + personal + composite];
}

const SPECIMEN = {
  paper: ["#f3efe2", "#dfe9ef"],
  header: "UTOPIA · PASSPORT",
  headerHe: null,
  fields: [
    ["Type / Code / Passport No.", "P   UTO   L898902C3"],
    ["Surname", "ERIKSSON"],
    ["Given names", "ANNA MARIA"],
    ["Nationality", "UTOPIAN"],
    ["Date of birth / Sex", "12 AUG 1974    F"],
    ["Place of birth", "ZENITH"],
    ["Date of issue / Date of expiry", "16 APR 2024    15 APR 2034"],
  ],
  mrz: { surname: "ERIKSSON", givenNames: "ANNA MARIA", number: "L898902C3", nationality: "UTO", birth: "740812", sex: "F", expiry: "340415" },
};

function israeli(person) {
  return {
    paper: ["#eef3f7", "#dce6f0"],
    header: "STATE OF ISRAEL · PASSPORT",
    headerHe: "מדינת ישראל · דרכון",
    fields: [
      ["Type / Code / Passport No.", `P   ISR   ${person.number}`],
      ["Surname / שם משפחה", `${person.surname} / ${person.surnameHe}`],
      ["Given names / שם פרטי", `${person.given} / ${person.givenHe}`],
      ["Nationality / אזרחות", "ISRAELI / ישראלית"],
      ["Date of birth / Sex", `${person.birthText}    ${person.sex}`],
      ["Place of birth", person.place],
      ["Date of issue / Date of expiry", `${person.issueText}    ${person.expiryText}`],
    ],
    mrz: { surname: person.surname, givenNames: person.given, number: person.number, nationality: "ISR", birth: person.birth, sex: person.sex, expiry: person.expiry },
  };
}

const ISRAEL = israeli({
  surname: "ISRAELI", surnameHe: "ישראלי", given: "ISRAEL", givenHe: "ישראל", number: "40000001",
  birth: "850321", birthText: "21 MAR 1985", sex: "M", issueText: "10 JAN 2022", expiry: "320109", expiryText: "09 JAN 2032", place: "JERUSALEM",
});
const SARA = israeli({
  surname: "LEVI", surnameHe: "לוי", given: "SARA", givenHe: "שרה", number: "40000002",
  birth: "900702", birthText: "02 JUL 1990", sex: "F", issueText: "01 MAY 2023", expiry: "330430", expiryText: "30 APR 2033", place: "HAIFA",
});

function canvas(width = W, height = H) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  const ctx = element.getContext("2d");
  ctx.direction = "ltr";
  ctx.textAlign = "left";
  return { element, ctx };
}

function roundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function table(ctx, width, height) {
  const wood = ctx.createLinearGradient(0, 0, width, height);
  wood.addColorStop(0, "#c9b59a");
  wood.addColorStop(1, "#a88f70");
  ctx.fillStyle = wood;
  ctx.fillRect(0, 0, width, height);
}

function card(ctx, x, y, width, height, colors) {
  const paper = ctx.createLinearGradient(x, y, x + width, y + height);
  paper.addColorStop(0, colors[0]);
  paper.addColorStop(1, colors[1]);
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  roundedRect(ctx, x, y, width, height, 20);
  ctx.fillStyle = paper;
  ctx.fill();
  ctx.restore();
}

function portrait(ctx, x, y, width, height) {
  ctx.fillStyle = "#cdd6de";
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = "#8d9ba8";
  ctx.beginPath();
  ctx.arc(x + width / 2, y + height * 0.38, width * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.beginPath();
  ctx.ellipse(x + width / 2, y + height * 1.02, width * 0.46, height * 0.42, 0, Math.PI, 0);
  ctx.fill();
  ctx.restore();
}

function monospaced(ctx, text, x, y, width) {
  const step = width / text.length;
  ctx.textAlign = "center";
  for (let i = 0; i < text.length; i += 1) ctx.fillText(text[i], x + step * (i + 0.5), y);
  ctx.textAlign = "left";
}

/** A passport's data page, its two machine-readable lines included. */
function passport(doc) {
  const { element, ctx } = canvas();
  table(ctx, W, H);
  const x = 50;
  const y = 50;
  const width = W - 100;
  const height = H - 100;
  card(ctx, x, y, width, height, doc.paper);

  ctx.strokeStyle = "rgba(40, 80, 120, 0.07)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 36; i += 1) {
    ctx.beginPath();
    ctx.ellipse(x + width * 0.66, y + height * 0.42, 90 + i * 14, 40 + i * 7, 0.25, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = "#1c3a57";
  ctx.font = "bold 40px Arial, sans-serif";
  ctx.fillText(doc.header, x + 44, y + 72);
  if (doc.headerHe) {
    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.fillText(doc.headerHe, x + width - 44, y + 72);
    ctx.direction = "ltr";
    ctx.textAlign = "left";
  }

  portrait(ctx, x + 44, y + 120, 300, 380);

  let fieldY = y + 132;
  for (const [label, value] of doc.fields) {
    ctx.fillStyle = "#4b6378";
    ctx.font = "22px Arial, sans-serif";
    ctx.fillText(label, x + 390, fieldY);
    ctx.fillStyle = "#0f1a24";
    ctx.font = "bold 34px Arial, sans-serif";
    ctx.fillText(value, x + 390, fieldY + 38);
    fieldY += 78;
  }

  const [line1, line2] = mrzLines(doc.mrz);
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.fillRect(x, y + height - 200, width, 176);
  ctx.fillStyle = "#000";
  ctx.font = "bold 40px 'Courier New', Courier, monospace";
  monospaced(ctx, line1, x + 44, y + height - 120, width - 88);
  monospaced(ctx, line2, x + 44, y + height - 52, width - 88);
  return element;
}

/** A made-up Israeli ID card: not a passport, so the bot should say nothing. */
function idCard() {
  const { element, ctx } = canvas();
  table(ctx, W, H);
  const x = 230;
  const y = 190;
  const width = 940;
  const height = 600;
  card(ctx, x, y, width, height, ["#eaf4ec", "#d6e8f1"]);
  ctx.fillStyle = "#1c3a57";
  ctx.font = "bold 34px Arial, sans-serif";
  ctx.fillText("STATE OF ISRAEL · IDENTITY CARD", x + 40, y + 64);
  portrait(ctx, x + 40, y + 110, 220, 280);
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.font = "bold 38px Arial, sans-serif";
  ctx.fillText("מדינת ישראל · תעודת זהות", x + width - 40, y + 120);
  const fields = [["מספר זהות", "000000018"], ["שם משפחה", "כהן"], ["שם פרטי", "דנה"], ["תאריך לידה", "14.02.1992"], ["מקום לידה", "תל אביב"]];
  let fieldY = y + 190;
  for (const [label, value] of fields) {
    ctx.fillStyle = "#4b6378";
    ctx.font = "24px Arial, sans-serif";
    ctx.fillText(label, x + width - 40, fieldY);
    ctx.fillStyle = "#0f1a24";
    ctx.font = "bold 34px Arial, sans-serif";
    ctx.fillText(value, x + width - 300, fieldY);
    fieldY += 70;
  }
  return element;
}

/** An ordinary photo: a beach. */
function ordinaryPhoto() {
  const { element, ctx } = canvas();
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.6);
  sky.addColorStop(0, "#5aa0e6");
  sky.addColorStop(1, "#cfe6f7");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#ffd25e";
  ctx.beginPath();
  ctx.arc(W * 0.78, H * 0.22, 80, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2f7fb8";
  ctx.fillRect(0, H * 0.56, W, H * 0.44);
  ctx.fillStyle = "#e8d39b";
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.quadraticCurveTo(W * 0.45, H * 0.68, W, H * 0.84);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  return element;
}

function blurred(source) {
  const { element, ctx } = canvas(source.width, source.height);
  ctx.filter = "blur(7px)";
  ctx.drawImage(source, 0, 0);
  return element;
}

/** The top of a photo only: a passport with its two bottom lines cut off. */
function cropped(source, keep = 0.72) {
  const height = Math.round(source.height * keep);
  const { element, ctx } = canvas(source.width, height);
  ctx.drawImage(source, 0, 0, source.width, height, 0, 0, source.width, height);
  return element;
}

export const SAMPLES = [
  { key: "specimen", draw: () => passport(SPECIMEN) },
  { key: "israeli", draw: () => passport(ISRAEL) },
  { key: "shared", draw: () => passport(SARA) },
  { key: "blurred", draw: () => blurred(passport(SPECIMEN)) },
  { key: "cropped", draw: () => cropped(passport(SPECIMEN)) },
  { key: "idCard", draw: () => idCard() },
  { key: "ordinary", draw: () => ordinaryPhoto() },
];

/** A sample as a JPEG data URL, as a phone camera sends one. */
export function sampleDataUrl(sample) {
  return sample.draw().toDataURL("image/jpeg", 0.9);
}
```

- [ ] **Step 4: Write** `Server/sandbox/chat/chat.js`

```js
import { SAMPLES, sampleDataUrl } from "./samples.js";

const STRINGS = {
  he: {
    dir: "rtl",
    title: "ארגז חול לבוט הדרכונים",
    customers: "לקוחות",
    name: "שם",
    phone: "טלפון (לא חובה)",
    add: "לקוח חדש",
    zernio: "מקרים של Zernio",
    failDownload: "ההורדה הבאה תיכשל",
    failReply: "התשובה הבאה תיכשל",
    backdate: "ההודעה הבאה נשלחה לפני יומיים",
    redeliver: "שליחה חוזרת של האירוע האחרון",
    openDashboard: "פתיחת הדשבורד",
    reset: "איפוס הכול",
    resetConfirm: "למחוק את כל השיחות, הדרכונים והלקוחות ולהחזיר את לקוחות הדוגמה?",
    asFile: "כקובץ",
    send: "שליחה",
    textPlaceholder: "הודעה",
    samples: "תמונות לדוגמה:",
    noPhone: "בלי מספר",
    noKey: "אין מפתח AI: הוסיפו OPENROUTER_API_KEY לקובץ Server/sandbox/.env והפעילו מחדש. בינתיים כל תמונה תיכשל בקריאה.",
    ronit: "רונית",
    backdated: "נשלחה לפני יומיים",
    sendFailed: "השליחה נכשלה",
    remove: "הסרה",
    delivering: "נשלחת לבוט",
    deliveryFailed: (status) => `Zernio לא הצליח למסור (${status || "אין חיבור"}). Zernio היה מנסה שוב.`,
    ignored: "הבוט לא קרא את התמונה",
    ignoredOld: "הבוט לא קרא: ההודעה ישנה מ-24 שעות",
    waiting: "התקבלה, ממתינה להורדה",
    retry: (time) => `ההורדה נכשלה, ניסיון נוסף ב-${time}`,
    gaveUp: "ההורדה נכשלה סופית, בלי תשובה",
    reading: "בקריאה",
    readFailed: "הקריאה נכשלה, ננסה שוב בעוד כמה דקות",
    filed: { matched: (name) => `נשמר בכרטיס של ${name}`, "new-card": (name) => `נפתח כרטיס חדש: ${name}` },
    review: "נשמר לבדיקת המשרד: כמה כרטיסים באותו שם",
    unreadable: (reason) => `לא הצלחנו לקרוא: ${reason}`,
    reasons: { "mrz-unverified": "השורות שבתחתית לא נקראו", "low-confidence": "הצילום לא ברור מספיק", "no-name": "השם לא נקרא" },
    notPassport: "לא דרכון, בלי תשובה",
    replySent: "התשובה נשלחה",
    replyPending: "התשובה בדרך",
    replySkipped: { "asked-recently": "בלי בקשה נוספת: כבר ביקשנו בשעה האחרונה", "window-closed": "בלי תשובה: עברו 24 שעות" },
    replyFailed: (code) => `התשובה נכשלה (${code}) ולא תישלח שוב`,
    openCard: "פתיחת הכרטיס",
    openInbox: "לתיבת הדרכונים",
    sampleNames: {
      specimen: "דרכון לדוגמה (Utopia)",
      israeli: "הדרכון של ישראל ישראלי",
      shared: "שרה לוי (שם של שני כרטיסים)",
      blurred: "דרכון מטושטש",
      cropped: "דרכון בלי השורות למטה",
      idCard: "תעודת זהות",
      ordinary: "תמונה רגילה",
    },
  },
  en: {
    dir: "ltr",
    title: "Passport bot sandbox",
    customers: "Customers",
    name: "Name",
    phone: "Phone (optional)",
    add: "New customer",
    zernio: "Zernio's edge cases",
    failDownload: "The next download fails",
    failReply: "The next reply fails",
    backdate: "The next message is 2 days old",
    redeliver: "Deliver the last event again",
    openDashboard: "Open the dashboard",
    reset: "Reset everything",
    resetConfirm: "Delete every chat, passport and customer, and bring back the sample customers?",
    asFile: "As a file",
    send: "Send",
    textPlaceholder: "Message",
    samples: "Sample photos:",
    noPhone: "No number",
    noKey: "No AI key: add OPENROUTER_API_KEY to Server/sandbox/.env and start again. Until then every photo fails to be read.",
    ronit: "Ronit",
    backdated: "sent 2 days ago",
    sendFailed: "Sending failed",
    remove: "Remove",
    delivering: "Going to the bot",
    deliveryFailed: (status) => `Zernio couldn't deliver it (${status || "no connection"}). Zernio would try again.`,
    ignored: "The bot didn't read it",
    ignoredOld: "The bot didn't read it: older than 24 hours",
    waiting: "Received, waiting to download",
    retry: (time) => `Download failed, trying again at ${time}`,
    gaveUp: "Download failed for good, no reply",
    reading: "Reading",
    readFailed: "Reading failed, tried again in a few minutes",
    filed: { matched: (name) => `Filed on ${name}'s card`, "new-card": (name) => `New card opened: ${name}` },
    review: "Kept for the office: several cards have this name",
    unreadable: (reason) => `Couldn't read it: ${reason}`,
    reasons: { "mrz-unverified": "the two bottom lines didn't read", "low-confidence": "the photo isn't clear enough", "no-name": "the name didn't read" },
    notPassport: "Not a passport, no reply",
    replySent: "Reply sent",
    replyPending: "Reply on its way",
    replySkipped: { "asked-recently": "No second request: already asked within the hour", "window-closed": "No reply: 24 hours have passed" },
    replyFailed: (code) => `Reply failed (${code}) and won't be sent again`,
    openCard: "Open the card",
    openInbox: "Passport inbox",
    sampleNames: {
      specimen: "Specimen passport (Utopia)",
      israeli: "Israel Israeli's passport",
      shared: "Sara Levi (two cards' name)",
      blurred: "Blurred passport",
      cropped: "Passport without its bottom lines",
      idCard: "ID card",
      ordinary: "Ordinary photo",
    },
  },
};

const $ = (id) => document.getElementById(id);
const ui = { data: null, rendered: "", conversationId: null, pending: [], lang: "he", stickToBottom: true };
try {
  if (localStorage.getItem("passport-sandbox-lang") === "en") ui.lang = "en";
} catch {
  // Storage off: Hebrew.
}
const t = () => STRINGS[ui.lang];

async function api(path, body) {
  const init = body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = await fetch(`/sandbox${path}`, init);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function time(iso) {
  const date = new Date(iso);
  const today = date.toDateString() === new Date().toDateString();
  const options = today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
  return date.toLocaleString(ui.lang === "he" ? "he-IL" : "en-GB", options);
}

const initial = (name) => (name.trim()[0] ?? "?").toUpperCase();
const enterUrl = (to) => `${ui.data.dashboardUrl}/api/sandbox/enter?to=${encodeURIComponent(to)}`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function outcome(view) {
  const s = t();
  const line = element("figcaption");
  const add = (text, tone = "") => line.append(element("span", `step ${tone}`, text));
  const link = (text, to) => {
    const anchor = element("a", "", text);
    anchor.href = enterUrl(to);
    anchor.target = "_blank";
    anchor.rel = "noopener";
    line.append(anchor);
  };
  const reply = (r) => {
    if (r.state === "sent") add(s.replySent, "good");
    else if (r.state === "pending") add(s.replyPending, "wait");
    else if (r.state === "skipped") add(s.replySkipped[r.why] ?? r.why, "muted");
    else add(s.replyFailed(r.code), "bad");
  };
  switch (view.stage) {
    case "delivering": add(s.delivering, "wait"); break;
    case "delivery-failed": add(s.deliveryFailed(view.status), "bad"); break;
    case "ignored": add(view.old ? s.ignoredOld : s.ignored, "muted"); break;
    case "waiting": add(s.waiting, "wait"); break;
    case "retry": add(s.retry(time(view.at)), "bad"); break;
    case "gave-up": add(s.gaveUp, "bad"); break;
    case "reading": add(s.reading, "wait"); break;
    case "read-failed": add(s.readFailed, "bad"); break;
    case "filed": add(s.filed[view.result](view.name), "good"); link(s.openCard, `/customers/${view.customerId}`); reply(view.reply); break;
    case "review": add(s.review, "warn"); link(s.openInbox, "/customers"); reply(view.reply); break;
    case "unreadable": add(s.unreadable(s.reasons[view.reason] ?? view.reason), "warn"); link(s.openInbox, "/customers"); reply(view.reply); break;
    case "not-passport": add(s.notPassport, "muted"); break;
    default: break;
  }
  return line;
}

function photoFigure(photo) {
  const figure = element("figure", photo.asFile ? "photo as-file" : "photo");
  const image = element("img");
  image.src = `/sandbox/media/${photo.mediaId}`;
  image.alt = t().sampleNames[photo.label] ?? photo.label ?? "";
  figure.append(image);
  if (photo.asFile) figure.append(element("span", "file-tag", t().asFile));
  figure.append(outcome(photo.view));
  return figure;
}

function bubble(message) {
  const node = element("div", message.from === "customer" ? "msg out" : "msg in");
  if (message.from === "ronit") node.append(element("div", "msg-who", t().ronit));
  for (const photo of message.photos) node.append(photoFigure(photo));
  if (message.text) {
    const text = element("p", "msg-text", message.text);
    text.dir = "auto";
    node.append(text);
  }
  node.append(element("div", "msg-meta", [message.backdated ? t().backdated : null, time(message.at)].filter(Boolean).join(" · ")));
  return node;
}

function renderConversations() {
  $("convos").replaceChildren(
    ...ui.data.conversations.map((conversation) => {
      const item = element("li");
      const button = element("button", conversation.id === ui.conversationId ? "convo active" : "convo");
      button.type = "button";
      const text = element("span", "convo-text");
      const phone = element("span", "convo-phone", conversation.phone ? `+${conversation.phone}` : t().noPhone);
      phone.dir = "ltr";
      text.append(element("span", "convo-name", conversation.name), phone);
      button.append(element("span", "avatar small", initial(conversation.name)), text);
      button.addEventListener("click", () => {
        ui.conversationId = conversation.id;
        ui.stickToBottom = true;
        render(true);
      });
      item.append(button);
      return item;
    }),
  );
}

function renderThread() {
  const thread = $("thread");
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
  thread.replaceChildren(...ui.data.messages.filter((message) => message.conversationId === ui.conversationId).map(bubble));
  if (atBottom || ui.stickToBottom) thread.scrollTop = thread.scrollHeight;
  ui.stickToBottom = false;
}

function render(force = false) {
  if (!ui.data) return;
  const snapshot = JSON.stringify([ui.data, ui.conversationId, ui.lang]);
  if (!force && snapshot === ui.rendered) return;
  ui.rendered = snapshot;
  if (!ui.data.conversations.some((conversation) => conversation.id === ui.conversationId)) {
    ui.conversationId = ui.data.conversations[0]?.id ?? null;
  }
  const conversation = ui.data.conversations.find((candidate) => candidate.id === ui.conversationId);
  $("who").textContent = conversation?.name ?? "";
  $("phone").textContent = conversation?.phone ? `+${conversation.phone}` : t().noPhone;
  $("avatar").textContent = initial(conversation?.name ?? "");
  $("t-download").checked = ui.data.toggles.failNextDownload;
  $("t-reply").checked = ui.data.toggles.failNextReply;
  $("t-backdate").checked = ui.data.toggles.backdateNext;
  $("banner").hidden = ui.data.aiKey;
  $("banner").textContent = t().noKey;
  $("dashboard").href = enterUrl("/");
  renderConversations();
  renderThread();
}

function renderSamples() {
  const buttons = SAMPLES.map((sample) => {
    const button = element("button", "sample", t().sampleNames[sample.key]);
    button.type = "button";
    button.addEventListener("click", () => addPending({ dataUrl: sampleDataUrl(sample), label: sample.key }));
    return button;
  });
  $("samples").replaceChildren(element("span", "samples-label", t().samples), ...buttons);
}

function addPending(item) {
  ui.pending.push(item);
  renderPending();
}

function renderPending() {
  $("pending").replaceChildren(
    ...ui.pending.map((item, index) => {
      const chip = element("div", "chip");
      const image = element("img");
      image.src = item.dataUrl;
      image.alt = t().sampleNames[item.label] ?? item.label ?? "";
      const remove = element("button", "", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", t().remove);
      remove.addEventListener("click", () => {
        ui.pending.splice(index, 1);
        renderPending();
      });
      chip.append(image, remove);
      return chip;
    }),
  );
  $("pending").hidden = ui.pending.length === 0;
}

function readFiles(files) {
  for (const file of files) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) continue;
    const reader = new FileReader();
    reader.onload = () => addPending({ dataUrl: String(reader.result), label: file.name });
    reader.readAsDataURL(file);
  }
}

function applyStrings() {
  const s = t();
  document.documentElement.lang = ui.lang;
  document.documentElement.dir = s.dir;
  for (const node of document.querySelectorAll("[data-t]")) node.textContent = s[node.dataset.t];
  for (const node of document.querySelectorAll("[data-ph]")) node.placeholder = s[node.dataset.ph];
  $("text").placeholder = s.textPlaceholder;
  $("lang").textContent = ui.lang === "he" ? "English" : "עברית";
  renderSamples();
  renderPending();
  render(true);
}

async function refresh() {
  ui.data = await api("/state");
  render(true);
}

async function poll() {
  try {
    ui.data = await api("/state");
    render();
  } catch {
    // The sandbox is restarting; the next poll tries again.
  }
  setTimeout(poll, 1000);
}

$("composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("text").value.trim();
  if (!ui.conversationId || (!text && ui.pending.length === 0)) return;
  const photos = ui.pending.map((item) => ({ dataUrl: item.dataUrl, label: item.label, asFile: $("as-file").checked }));
  $("send").disabled = true;
  try {
    await api("/messages", { conversationId: ui.conversationId, text, photos });
    ui.pending = [];
    renderPending();
    $("text").value = "";
    ui.stickToBottom = true;
    await refresh();
  } catch {
    alert(t().sendFailed);
  } finally {
    $("send").disabled = false;
  }
});

$("new-convo").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { conversation } = await api("/conversations", { name: $("new-name").value.trim(), phone: $("new-phone").value.trim() });
  $("new-name").value = "";
  $("new-phone").value = "";
  ui.conversationId = conversation.id;
  await refresh();
});

for (const [id, key] of [["t-download", "failNextDownload"], ["t-reply", "failNextReply"], ["t-backdate", "backdateNext"]]) {
  $(id).addEventListener("change", (event) => {
    void api("/toggles", { [key]: event.target.checked });
  });
}

$("redeliver").addEventListener("click", () => {
  void api("/redeliver", {}).then(refresh);
});

$("reset").addEventListener("click", async () => {
  if (!confirm(t().resetConfirm)) return;
  await api("/reset", {});
  ui.conversationId = null;
  await refresh();
});

$("lang").addEventListener("click", () => {
  ui.lang = ui.lang === "he" ? "en" : "he";
  try {
    localStorage.setItem("passport-sandbox-lang", ui.lang);
  } catch {
    // Storage off: the choice lasts until the page reloads.
  }
  applyStrings();
});

$("file").addEventListener("change", (event) => {
  readFiles(event.target.files);
  event.target.value = "";
});
$("chat").addEventListener("dragover", (event) => event.preventDefault());
$("chat").addEventListener("drop", (event) => {
  event.preventDefault();
  readFiles(event.dataTransfer.files);
});

applyStrings();
void poll();
```

- [ ] **Step 5: Lint, which only parses the browser files, and commit**

```bash
cd Server && npx eslint sandbox
cd .. && git add Server/sandbox/chat
git commit -F - <<'EOF'
feat(sandbox): a test WhatsApp chat with made-up sample passports and Zernio's edge cases

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 10: The AI key, a run, and the handover

**Files:** `Server/sandbox/.env`, which is never committed.

- [ ] **Step 1: Copy the live server's OpenRouter settings without printing them.** This reads the VPS only.

```bash
ssh -i ~/.ssh/ronit_vps -o BatchMode=yes root@72.60.32.31 \
  "grep -E '^(OPENROUTER_API_KEY|OPENROUTER_PASSPORT_MODEL|PASSPORT_MIN_CONFIDENCE)=' /root/ronit-crm/Server/.env" \
  > Server/sandbox/.env
cut -d= -f1 Server/sandbox/.env
git -C . check-ignore -q Server/sandbox/.env && echo "ignored"
```

Expected:
- only the names print, `OPENROUTER_API_KEY` among them;
- `ignored` prints.

- [ ] **Step 2: Run the server-side tests that touch the webhook and the intakes, once**

Run: `cd Server && npx vitest run src/domains/dashboard/dashboard.routes.test.ts src/domains/greetings/whatsapp-templates.test.ts src/domains/passports --no-file-parallelism --pool=threads`
Expected: PASS. Report anything that fails, but don't loop on it.

- [ ] **Step 3: Start the sandbox in the background**

Run: `cd Server && npm run sandbox`, in the background.

Expected in its output:
- `Passport bot sandbox`;
- the two addresses;
- `AI key found`;
- Vite's `Local: http://localhost:5180/`.

- [ ] **Step 4: One smoke check of the plumbing.** Send a tiny plain image, which goes all the way to the AI:

```bash
PNG="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
curl -s -X POST http://127.0.0.1:3300/sandbox/messages -H "Content-Type: application/json" \
  -d "{\"conversationId\":\"conv_1\",\"text\":null,\"photos\":[{\"dataUrl\":\"$PNG\",\"asFile\":false,\"label\":\"smoke\"}]}"
```

Wait about 20 seconds, then run:

```bash
curl -s http://127.0.0.1:3300/sandbox/state | python -X utf8 -c "import json,sys; d=json.load(sys.stdin); print([p['view']['stage'] for m in d['messages'] for p in m['photos']])"
```

Expected: `['not-passport']`. A single pixel isn't a passport, so the webhook, download, decryption, AI and filing all ran.
- `reading` means the AI is slow; check again once.
- `read-failed` means the AI key or model failed; look at the sandbox's log.

Then click "Reset everything" in the chat, or `curl -s -X POST http://127.0.0.1:3300/sandbox/reset -H "Content-Type: application/json" -d "{}"`.

- [ ] **Step 5: Hand over.** Tell the user:
  - **Where to open it:** the chat at http://localhost:3300, and the dashboard through the chat's links.
  - **What each sample should do:** the table in the sandbox design, section 5.
  - **The edge-case switches** in the side panel.
  - **That the bot's live side is still off**, and nothing is deployed.
  - **Pushing the branch:** only with their go.
