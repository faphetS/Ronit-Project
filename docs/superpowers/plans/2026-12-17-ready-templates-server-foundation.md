# Ready templates: server foundation implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the server the 8 ready WhatsApp templates: the database columns they need (migration 017), their wording and values, the job that creates them at Zernio once and re-reads Meta's verdicts on them, and a guard that never deletes them.

**Architecture:** One new module, `Server/src/domains/greetings/ready-templates.ts`, holds the pure wording helpers and the I/O that creates (`ensureReadyTemplates`), re-reads (`recheckReadyTemplates`) and finds (`readyTemplateFor`) the ready templates. `runTemplateChecks` chains those two steps with the existing `refreshWaitingTemplates`, and the existing 5-minute "WhatsApp templates" cron calls it. The samples Meta reviews are the committed files in `Server/public/ready-samples/`, stored once as ordinary `message_media` rows, so they are served at `MEDIA_PUBLIC_URL/<token>` like any message file. Migration 017 widens `whatsapp_templates`, adds `campaigns.content_at`, and sends open custom messages back to writing.

**Tech Stack:** Node 22, Express 5, TypeScript (ESM, NodeNext, `.js` import suffixes), Postgres (node-postgres in production, PGlite in tests), vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-17-ready-templates-design.md` (commit 49f18e0). **Contract (binding):** `docs/superpowers/plans/2026-12-17-ready-templates-contract.md`. This is the first of four plans; the server flow plan builds on what this one produces, then the dashboard and sandbox plans.

## Global Constraints

- **Worktree:** `D:\work\Ronit-Project-ready-templates`, branch `feat/ready-templates`. Every path below is relative to the worktree root. Test commands start from the root with `cd Server && …`; `git` commands run from the root.
- **Nothing is sent for real.** Tests use the existing stand-ins and PGlite, with no network.
- **Never start the server or the sandbox with the real Zernio keys while building.** With `ZERNIO_API_KEY` and `ZERNIO_WHATSAPP_ACCOUNT_ID` set, the 5-minute job this plan wires up submits the 8 templates to Meta. That happens only at go-live, with the user's OK. Never touch the live server or any server's `.env`.
- **Real sending stays off:** `GREETINGS_ENABLED` and `GREETINGS_CHANNEL` stay unset, and `RONIT_WA_ALLOWED_NUMBERS` stays at the user's number only.
- **The repo is public:** made-up data only, and no real phone numbers.
- **Never commit** `.impeccable/`, `.superpowers/` or any `.env`. Stage files by their exact paths, as each commit step lists them; never `git add -A` or `git add .`.
- **Every commit message ends with** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **No push, merge or deploy.** Commit locally only.
- **Commands:** `cd Server && npx vitest run <file>`, and `cd Server && npm run typecheck` (it checks `src/` including the test files, and `sandbox/`).
- **Known failures that are already on main** and can be ignored:
  - Server: `src/domains/monday/monday.client.test.ts`, 11 tests, because there is no `Server/.env`.
  - Dashboard: 5 tests in `src/app/routes.test.tsx` and `src/app/desktop/DesktopShell.test.tsx`.
- **Running the full suites in parallel** with other heavy work can push a few tests past vitest's 5 s timeout. Rerun a file alone before treating it as broken.
- **Names, strings, SQL and codes come from the contract exactly:** `READY_VERSION`, `READY_TEXT_LIMIT`, `NO_NAME_GREETING`, `READY_SAMPLE_NAME`, `ReadyVariant`, `READY_VARIANTS`, `readyTemplateName`, `readyBody`, `readyFooter`, `readyExamples`, `readyText`, `readyParams`, `readyFilledBody`, `ReadyFrame`, `readyFrame`, `READY_SAMPLES_DIR`, `ReadyTemplateDeps`, `ensureReadyTemplates`, `recheckReadyTemplates`, `readyTemplateFor`, `runTemplateChecks`, migration id `017_ready_templates`. Never rename one.
- **Out of scope here:** submit, test, approve, queueing, the message DTO and the validators (server flow plan); `dashboard/` (dashboard plan); `Server/sandbox/` (sandbox plan; `sandbox/sending.ts` keeps calling `refreshWaitingTemplates` until that plan switches it).
- **Migration ids are never renamed.** `017_ready_templates` is this plan's. (The unreleased branch feat/trip-update also used 017; it moves to 018 later, outside this plan.)

## Files

| File | Status | Job | Task |
|---|---|---|---|
| `Server/src/db/migrations/017_ready_templates.ts` | new | The migration's SQL | 1 |
| `Server/src/db/migrations/index.ts` | change | Registers 017 after 016 | 1 |
| `Server/src/db/migrate.test.ts` | change | Tests 017; the 015 test stops at 016 | 1 |
| `Server/src/domains/greetings/ready-templates.ts` | new | Wording helpers (task 2), creating and finding (task 3), re-checks and the job's run (task 4) | 2, 3, 4 |
| `Server/src/domains/greetings/ready-templates.test.ts` | new | The wording helpers, no database | 2 |
| `Server/src/domains/greetings/ready-templates.db.test.ts` | new | Creating, finding, keeping, re-checking, against PGlite and a fake Zernio | 3, 4 |
| `Server/src/domains/greetings/whatsapp-templates.ts` | change | `TemplatePurpose` gains `"ready"`; `discardTemplate` keeps ready templates | 3 |
| `Server/src/domains/greetings/greetings.cron.ts` | change | The 5-minute job calls `runTemplateChecks` | 4 |
| `Server/src/domains/greetings/greetings.cron.test.ts` | new | The job's schedule, settings and gate | 4 |

## Choices this plan makes inside the contract

- **`READY_SAMPLES_DIR` is resolved from the module's own file, never from `process.cwd()`** (the contract as changed on 2026-12-17): `join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "ready-samples")`, mirroring `Server/src/app.ts:26`. The sandbox's `start.ts` moves the working directory to `Server/sandbox` before the server loads, so a cwd-based path would miss. This gives `Server/public/ready-samples` from `src/` (tests, tsx, the sandbox) and `/app/public/ready-samples` from the Docker image's `dist/` (the Dockerfile copies `public/` beside `dist/`). A test checks that the three sample files are there.
- **A new ready template's row gets `checked_at` = its creation time**, since Zernio just gave its status. "Re-read after an hour" then counts from creation.
- **The insert is `ON CONFLICT (name) DO NOTHING`.** During a deploy two server processes can run the job in the same minute. The second one's create fails at Zernio, it adopts the name, and its insert is a no-op.
- **`failed` also takes a variant whose sample couldn't be stored or whose row couldn't be written**, not only one Zernio refused and doesn't know. Each variant is tried on its own, so one bad sample never stops the others. The error is logged, and the next run tries again.
- **`recheckReadyTemplates` returns how many templates changed status**, like `refreshWaitingTemplates`. A template whose status didn't change, or that Zernio no longer has, gets `checked_at` = now. The second case also logs a warning.
- **The reset in 017 also sets `content_at = now()`** (the contract as changed on 2026-12-17). Sending a test never changes `updated_at`, so a content time taken from `updated_at` could be older than a test of the message's old template, and that test would count for the new wording. Every message the reset puts back needs a new test.
- **The existing test "clears the waiting board labels when 015 runs…" migrates only up to 016.** Today it runs every remaining migration and pins the list `["015…", "016…"]`, which 017 would break.

---

### Task 1: Migration 017

**Files:**
- Create: `Server/src/db/migrations/017_ready_templates.ts`
- Modify: `Server/src/db/migrations/index.ts` (imports end at line 16, `MIGRATIONS` ends at line 41)
- Test: `Server/src/db/migrate.test.ts` (line 136, and two new tests at the end of `describe("migrate", …)`)

**Interfaces:**
- Consumes: the schema from migrations 001 (`campaigns.status`, `send_at`, `approved_at`, `approved_by`, `created_at`, `updated_at`), 005 (`whatsapp_templates`, `campaigns.template_name`) and 014 (`campaigns.kind`, the `whatsapp_templates_purpose_check` constraint by that name).
- Produces:
  - `export const READY_TEMPLATES: string` in `017_ready_templates.ts`, registered as `{ id: "017_ready_templates", sql: READY_TEMPLATES }`.
  - `whatsapp_templates.purpose` takes `'holiday' | 'birthday' | 'custom' | 'ready'`.
  - `whatsapp_templates.ready_ad boolean`, set exactly when `purpose = 'ready'` (constraint `whatsapp_templates_ready_ad`).
  - `campaigns.content_at timestamptz NOT NULL DEFAULT now()`, backfilled from `updated_at`.
  - Open custom campaigns (`draft`, `in-review`, `awaiting-approval`, `scheduled`) are back in `draft`, with no template and no approval, no `send_at` that had already passed, and `content_at` = the migration's time, so a test sent of their old template never counts for the new wording.

- [ ] **Step 1: Write the failing tests**

In `Server/src/db/migrate.test.ts`, the test "clears the waiting board labels when 015 runs on a database with 001–014" ends its migrations at 016. Replace this line (line 136):

```ts
        expect(await migrate(old)).toEqual(["015_crm_owned_leads", "016_lead_earlier_rows"]);
```

with:

```ts
        expect(await migrate(old, MIGRATIONS.slice(0, 16))).toEqual(["015_crm_owned_leads", "016_lead_earlier_rows"]);
```

Then add these two tests at the end of the `describe("migrate", …)` block, after the test "keeps the rows a lead followed before: none to begin with, never null" (before the block's closing `});`). The file already imports everything they use.

```ts
  it(
    "puts open custom messages back to writing when 017 runs on a database with 001–016, and asks for a new test of each one",
    async () => {
      const pg = await PGlite.create({ parsers: { [types.DATE]: (value: string) => value } });
      const old = asDb(pg);
      try {
        await migrate(old, MIGRATIONS.slice(0, 16));
        const [office] = (
          await old.query<{ id: string }>("INSERT INTO staff_users (email, name, role) VALUES ('office@example.com', 'משרד', 'office') RETURNING id")
        ).rows;
        await old.query(
          `INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status)
           VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x', 'APPROVED'), ('hanukkah_5787_aaaaaa', 'he', 'holiday', 'x', 'x', 'APPROVED')`,
        );
        const past = new Date("2020-01-01T10:00:00Z");
        const future = new Date("2099-01-01T10:00:00Z");
        const edited = new Date("2025-11-20T08:00:00Z");
        const approved = new Date("2025-11-21T08:00:00Z");
        const custom = `INSERT INTO campaigns (kind, title, message, audience_kind, status, template_name, approved_at, approved_by, send_at, updated_at)
                        VALUES ('custom', $1, 'הטיסה זזה ל-10:00', 'mixed', $2, $3, $4, $5, $6, $7)`;
        await old.query(custom, ["draft, time passed", "draft", null, null, null, past, edited]);
        await old.query(custom, ["in review", "in-review", "message_aaaaaa", null, null, null, edited]);
        await old.query(custom, ["awaiting approval", "awaiting-approval", "message_aaaaaa", null, null, future, edited]);
        await old.query(custom, ["scheduled, time passed", "scheduled", "message_aaaaaa", approved, office.id, past, edited]);
        await old.query(custom, ["scheduled", "scheduled", "message_aaaaaa", approved, office.id, future, edited]);
        await old.query(custom, ["sending", "sending", "message_aaaaaa", approved, office.id, past, edited]);
        await old.query(custom, ["completed", "completed", "message_aaaaaa", approved, office.id, past, edited]);
        await old.query(
          `INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message, status, template_name, approved_at, approved_by, updated_at)
           VALUES ('hanukkah', 5787, '2026-12-04', $1, 'חג שמח', 'scheduled', 'hanukkah_5787_aaaaaa', $2, $3, $4)`,
          [future, approved, office.id, edited],
        );

        expect(await migrate(old, MIGRATIONS.slice(0, 17))).toEqual(["017_ready_templates"]);

        const { rows } = await old.query<{ name: string }>(
          `SELECT COALESCE(title, holiday) AS name, status, template_name, approved_at, approved_by, send_at,
                  CASE WHEN content_at = $1 THEN 'last edit'
                       WHEN content_at > $1 AND content_at = updated_at THEN 'migration'
                       ELSE 'other' END AS content
           FROM campaigns`,
          [edited],
        );
        // Back to writing: no template, no approval, no time that has passed. Its content time is the migration's,
        // so a test sent of its old template never counts for the new wording.
        const back = (sendAt: Date | null) => ({
          status: "draft",
          template_name: null,
          approved_at: null,
          approved_by: null,
          send_at: sendAt,
          content: "migration",
        });
        // Every other message keeps its content time from its last edit.
        const kept = (status: string, template: string, sendAt: Date) => ({
          status,
          template_name: template,
          approved_at: approved,
          approved_by: office.id,
          send_at: sendAt,
          content: "last edit",
        });
        expect(Object.fromEntries(rows.map(({ name, ...row }) => [name, row]))).toEqual({
          "draft, time passed": back(null),
          "in review": back(null),
          "awaiting approval": back(future),
          "scheduled, time passed": back(null),
          scheduled: back(future),
          sending: kept("sending", "message_aaaaaa", past),
          completed: kept("completed", "message_aaaaaa", past),
          hanukkah: kept("scheduled", "hanukkah_5787_aaaaaa", future),
        });
      } finally {
        await pg.close();
      }
    },
    TEST_DB_TIMEOUT_MS,
  );

  it("takes a ready template only with its wording's switch, and gives every message the time its content last changed", async () => {
    await db.reset();
    const template = "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, ready_ad) VALUES ($1, 'he', $2, 'x', 'x', $3)";
    await db.query(template, ["ready_v1_ad_text", "ready", true]);
    await db.query(template, ["ready_v1_plain_text", "ready", false]);
    await db.query(template, ["message_aaaaaa", "custom", null]);
    // A ready template has its switch and no other template has one; the purposes are these four.
    await expect(db.query(template, ["ready_v1_ad_image", "ready", null])).rejects.toThrow();
    await expect(db.query(template, ["message_bbbbbb", "custom", true])).rejects.toThrow();
    await expect(db.query(template, ["other_aaaaaa", "reminder", null])).rejects.toThrow();

    const { rows } = await db.query<{ id: string; content_at: Date | null }>(
      "INSERT INTO campaigns (kind, title, message, audience_kind) VALUES ('custom', 'טיסה חדשה', '', 'mixed') RETURNING id, content_at",
    );
    expect(rows[0]!.content_at).toBeInstanceOf(Date);
    await expect(db.query("UPDATE campaigns SET content_at = NULL WHERE id = $1", [rows[0]!.id])).rejects.toThrow();
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd Server && npx vitest run src/db/migrate.test.ts`
Expected: FAIL, 2 failed and 10 passed. "puts open custom messages back to writing…" fails with `expected [] to deeply equal [ '017_ready_templates' ]`, because there is no 017 yet. "takes a ready template only…" fails with `column "ready_ad" of relation "whatsapp_templates" does not exist`.

- [ ] **Step 3: Write the migration**

Create `Server/src/db/migrations/017_ready_templates.ts`. The SQL is the contract's, statement for statement:

```ts
/**
 * Ready templates (spec 2026-12-17): 8 WhatsApp templates that Meta approves once carry every custom message's text,
 * so a message no longer gets a template of its own. A ready template records its wording (an advertisement or a
 * plain update). A message records when its text, advertisement switch or file last changed, and only a test sent
 * after that counts. Open custom messages go back to writing, since their own templates aren't used any more.
 * Spec: docs/superpowers/specs/2026-12-17-ready-templates-design.md
 */
export const READY_TEMPLATES = `
-- One of the 8 ready templates, and which wording it has.
ALTER TABLE whatsapp_templates DROP CONSTRAINT whatsapp_templates_purpose_check;
ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_purpose_check
  CHECK (purpose IN ('holiday', 'birthday', 'custom', 'ready'));
ALTER TABLE whatsapp_templates ADD COLUMN ready_ad boolean;
ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_ready_ad
  CHECK ((purpose = 'ready') = (ready_ad IS NOT NULL));

-- When a message's text, advertisement switch or file last changed.
ALTER TABLE campaigns ADD COLUMN content_at timestamptz;
UPDATE campaigns SET content_at = COALESCE(updated_at, created_at);
ALTER TABLE campaigns ALTER COLUMN content_at SET DEFAULT now();
ALTER TABLE campaigns ALTER COLUMN content_at SET NOT NULL;

-- Open custom messages go back to writing: their template and approval go, and a time that has already passed.
-- Their wording changes to the ready template's, so a test sent before this never counts: content_at is now.
UPDATE campaigns
SET status = 'draft', template_name = NULL, approved_at = NULL, approved_by = NULL,
  send_at = CASE WHEN send_at <= now() THEN NULL ELSE send_at END, content_at = now(), updated_at = now()
WHERE kind = 'custom' AND status IN ('draft', 'in-review', 'awaiting-approval', 'scheduled');
`;
```

- [ ] **Step 4: Register it**

In `Server/src/db/migrations/index.ts`, add the import after the `LEAD_EARLIER_ROWS` import (line 16):

```ts
import { READY_TEMPLATES } from "./017_ready_templates.js";
```

and add the entry after `{ id: "016_lead_earlier_rows", sql: LEAD_EARLIER_ROWS },` (line 41), so the list ends:

```ts
  { id: "016_lead_earlier_rows", sql: LEAD_EARLIER_ROWS },
  { id: "017_ready_templates", sql: READY_TEMPLATES },
];
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd Server && npx vitest run src/db/migrate.test.ts`
Expected: PASS, 12 tests.

- [ ] **Step 6: Commit**

```bash
git add Server/src/db/migrations/017_ready_templates.ts Server/src/db/migrations/index.ts Server/src/db/migrate.test.ts
git commit -m "Add migration 017: ready templates, each message's content time, open custom messages back to writing

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The ready templates' wording and values

**Files:**
- Create: `Server/src/domains/greetings/ready-templates.ts`
- Test: `Server/src/domains/greetings/ready-templates.test.ts`

**Interfaces:**
- Consumes (existing code, unchanged):
  - `templateValue(value: string | number | null | undefined): string | null` from `./whatsapp-templates.js`. It turns line breaks and tabs into one space, cuts runs of 4+ spaces to 3, trims, and gives null for an empty value.
  - `adFooter(senderName: string): string` from `./custom-text.js`, which gives `` `${senderName.trim()}. להסרה השיבו הסר` ``.
  - `MESSAGE_TOKENS.firstName` (`"{שם פרטי}"`) from `./greetings.tokens.js`.
  - `type MediaKind = "image" | "video" | "document"` from `./message-media.js`.
  - `TEMPLATE_BODY_LIMIT = 1024` from `./whatsapp-templates.js` (test only).
- Produces (all exported from `Server/src/domains/greetings/ready-templates.ts`, exactly as the contract has them):
  ```ts
  export const READY_VERSION = "v1";
  export const READY_TEXT_LIMIT = 800;
  export const NO_NAME_GREETING = "רב";
  export const READY_SAMPLE_NAME = "שרה";
  export interface ReadyVariant { isAd: boolean; kind: MediaKind | null }
  export const READY_VARIANTS: readonly ReadyVariant[];   // ad text, ad image, ad video, ad document, plain text, plain image, plain video, plain document
  export function readyTemplateName(variant: ReadyVariant): string;   // "ready_v1_ad_text" … "ready_v1_plain_document"
  export function readyBody(isAd: boolean, senderName: string): string;
  export function readyFooter(isAd: boolean, senderName: string): string | null;
  export function readyExamples(isAd: boolean): [string, string];
  export function readyText(text: string): string;
  export function readyParams(firstName: string | null | undefined, filledText: string): [string, string] | null;
  export function readyFilledBody(isAd: boolean, senderName: string, params: readonly [string, string]): string;
  export interface ReadyFrame { before: string; after: string; footer: string | null }
  export function readyFrame(isAd: boolean, senderName: string): ReadyFrame;
  ```

- [ ] **Step 1: Write the failing test**

Create `Server/src/domains/greetings/ready-templates.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  NO_NAME_GREETING,
  READY_SAMPLE_NAME,
  READY_TEXT_LIMIT,
  READY_VARIANTS,
  READY_VERSION,
  readyBody,
  readyExamples,
  readyFilledBody,
  readyFooter,
  readyFrame,
  readyParams,
  readyTemplateName,
  readyText,
} from "./ready-templates.js";
import { TEMPLATE_BODY_LIMIT } from "./whatsapp-templates.js";

const SENDER = "רונית ברש";

describe("the ready templates' names", () => {
  it("names the 8 versions: two wordings, each as text only and with a picture, a video or a PDF", () => {
    expect(READY_VERSION).toBe("v1");
    expect(READY_VARIANTS.map(readyTemplateName)).toEqual([
      "ready_v1_ad_text",
      "ready_v1_ad_image",
      "ready_v1_ad_video",
      "ready_v1_ad_document",
      "ready_v1_plain_text",
      "ready_v1_plain_image",
      "ready_v1_plain_video",
      "ready_v1_plain_document",
    ]);
  });
});

describe("the wording", () => {
  it("opens an advertisement with פרסומת and the sender, then the office's text, then how to answer", () => {
    expect(readyBody(true, ` ${SENDER} `)).toBe(
      "פרסומת\nשלום {{1}}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\n{{2}}\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
    );
    expect(readyFooter(true, SENDER)).toBe("רונית ברש. להסרה השיבו הסר");
  });

  it("words a plain update without the advertisement's lines", () => {
    expect(readyBody(false, SENDER)).toBe("שלום {{1}}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\n{{2}}\nלשאלות אפשר להשיב להודעה הזאת.");
    expect(readyFooter(false, SENDER)).toBeNull();
  });

  it("shows Meta's reviewers a sample name and a text that fits each wording", () => {
    expect(READY_SAMPLE_NAME).toBe("שרה");
    expect(readyExamples(true)).toEqual(["שרה", "ההרשמה לטיסה לראש השנה נפתחה, ומספר המקומות מוגבל."]);
    expect(readyExamples(false)).toEqual(["שרה", "שעת ההמראה עודכנה ל-06:30. נא להגיע לשדה שלוש שעות לפני."]);
  });

  it("leaves room in WhatsApp's 1,024 characters for 800 characters of text and a 40-letter name, with the longest sender name", () => {
    expect(READY_TEXT_LIMIT).toBe(800);
    const longest = "א".repeat(40);
    for (const isAd of [true, false]) {
      expect(readyFilledBody(isAd, longest, ["ש".repeat(40), "ב".repeat(READY_TEXT_LIMIT)]).length).toBeLessThanOrEqual(TEMPLATE_BODY_LIMIT);
    }
  });
});

describe("the values", () => {
  it("flattens the office's text the way Meta takes a value: one paragraph, no runs of 4 spaces", () => {
    expect(readyText("  הטיסה זזה.\nנא להגיע\t\tמוקדם.     תודה  ")).toBe("הטיסה זזה. נא להגיע מוקדם.   תודה");
    expect(readyText(" \n\t ")).toBe("");
  });

  it("fills {{1}} with the first name, or רב when there's none, and {{2}} with the filled text", () => {
    expect(NO_NAME_GREETING).toBe("רב");
    expect(readyParams(" שרה\n", "נתראה בטיסה\nלאומן")).toEqual(["שרה", "נתראה בטיסה לאומן"]);
    expect(readyParams(null, "נתראה")).toEqual(["רב", "נתראה"]);
    expect(readyParams(undefined, "נתראה")).toEqual(["רב", "נתראה"]);
    expect(readyParams("  ", "נתראה")).toEqual(["רב", "נתראה"]);
    expect(readyParams("שרה", " \n ")).toBeNull();
  });

  it("writes the message as the person got it, for the history: the wording with both values, no footer", () => {
    expect(readyFilledBody(true, SENDER, ["שרה", "ההרשמה נפתחה."])).toBe(
      "פרסומת\nשלום שרה, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\nההרשמה נפתחה.\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
    );
    expect(readyFilledBody(false, SENDER, ["רב", "הטיסה זזה."])).toBe(
      "שלום רב, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\nהטיסה זזה.\nלשאלות אפשר להשיב להודעה הזאת.",
    );
  });

  it("keeps a value as written, even one that looks like a placeholder or a replacement pattern", () => {
    expect(readyFilledBody(false, SENDER, ["{{2}}", "מחיר: $& ו-$1"])).toBe(
      "שלום {{2}}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\nמחיר: $& ו-$1\nלשאלות אפשר להשיב להודעה הזאת.",
    );
  });
});

describe("readyFrame", () => {
  it("splits each wording around the office's text, for the dashboard's preview", () => {
    expect(readyFrame(true, SENDER)).toEqual({
      before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
      after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    expect(readyFrame(false, SENDER)).toEqual({
      before: "שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:",
      after: "לשאלות אפשר להשיב להודעה הזאת.",
      footer: null,
    });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd Server && npx vitest run src/domains/greetings/ready-templates.test.ts`
Expected: FAIL. The file can't load, because `./ready-templates.js` doesn't exist yet ("Failed to load url ./ready-templates.js" or "Cannot find module").

- [ ] **Step 3: Write the module**

Create `Server/src/domains/greetings/ready-templates.ts`:

```ts
import { adFooter } from "./custom-text.js";
import { MESSAGE_TOKENS } from "./greetings.tokens.js";
import type { MediaKind } from "./message-media.js";
import { templateValue } from "./whatsapp-templates.js";

/**
 * Ready templates: 8 WhatsApp templates Meta approves once, each with a slot for the office's text, so a custom
 * message never waits on Meta again. Two wordings, an advertisement and a plain update, each as text only and with a
 * picture, a video or a PDF above the text. Meta approved these exact words: a new wording gets new names
 * (READY_VERSION "v2") and one new review, never an edit.
 * Spec: docs/superpowers/specs/2026-12-17-ready-templates-design.md
 */

/** In every ready template's name. */
export const READY_VERSION = "v1";

/**
 * The most a message's text may hold, counted as written: flattened, placeholders not yet filled. With the wording
 * around it, it stays within WhatsApp's 1,024 characters for any normal name.
 */
export const READY_TEXT_LIMIT = 800;

/** {{1}} for someone without a first name: "שלום רב,". */
export const NO_NAME_GREETING = "רב";

/** The first name Meta's reviewers see, and the office's tests. */
export const READY_SAMPLE_NAME = "שרה";

/** One of the 8: the wording, and the kind of file above the text (null for text only). */
export interface ReadyVariant {
  isAd: boolean;
  kind: MediaKind | null;
}

export const READY_VARIANTS: readonly ReadyVariant[] = [
  { isAd: true, kind: null },
  { isAd: true, kind: "image" },
  { isAd: true, kind: "video" },
  { isAd: true, kind: "document" },
  { isAd: false, kind: null },
  { isAd: false, kind: "image" },
  { isAd: false, kind: "video" },
  { isAd: false, kind: "document" },
];

/** ready_v1_ad_text, ready_v1_plain_document… */
export function readyTemplateName(variant: ReadyVariant): string {
  return `ready_${READY_VERSION}_${variant.isAd ? "ad" : "plain"}_${variant.kind ?? "text"}`;
}

/**
 * What Meta reviews: {{1}} is the first name and {{2}} the office's text. An advertisement opens with "פרסומת" and
 * names its sender (Israel's spam law; see custom-text.ts).
 */
export function readyBody(isAd: boolean, senderName: string): string {
  const s = senderName.trim();
  return isAd
    ? `פרסומת\nשלום {{1}}, יש עדכון מ${s} (אור הצדיק) על הנסיעות לאומן:\n{{2}}\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.`
    : `שלום {{1}}, עדכון מ${s} (אור הצדיק) לגבי הנסיעה לאומן:\n{{2}}\nלשאלות אפשר להשיב להודעה הזאת.`;
}

/** An advertisement's footer: who sent it and how to stop. A plain update has none. */
export function readyFooter(isAd: boolean, senderName: string): string | null {
  return isAd ? adFooter(senderName) : null;
}

/** The values Meta's reviewers see for {{1}} and {{2}}. */
export function readyExamples(isAd: boolean): [string, string] {
  return [
    READY_SAMPLE_NAME,
    isAd ? "ההרשמה לטיסה לראש השנה נפתחה, ומספר המקומות מוגבל." : "שעת ההמראה עודכנה ל-06:30. נא להגיע לשדה שלוש שעות לפני.",
  ];
}

/** The office's text as it goes into {{2}}: one paragraph (Meta refuses line breaks in a value), or "" when there's nothing. */
export function readyText(text: string): string {
  return templateValue(text) ?? "";
}

/**
 * One person's two values: the first name, or רב without one, and the text with its placeholders already filled
 * (fillMessage), flattened. Null when the text flattens to nothing, which Meta refuses.
 */
export function readyParams(firstName: string | null | undefined, filledText: string): [string, string] | null {
  const text = templateValue(filledText);
  return text ? [templateValue(firstName) ?? NO_NAME_GREETING, text] : null;
}

/** The message as the person got it, for the history (messages.body): the wording with both values, without the footer. */
export function readyFilledBody(isAd: boolean, senderName: string, params: readonly [string, string]): string {
  // One pass with a function: a "$&" in the text, or a "{{2}}" in a name, stays as written.
  return readyBody(isAd, senderName).replace(/\{\{([12])\}\}/g, (_match, n: string) => (n === "1" ? params[0] : params[1]));
}

/** The wording around the office's text, for the dashboard's preview. */
export interface ReadyFrame {
  /** The lines before the text, with {{1}} as {שם פרטי}, so the preview fills the sample name like any placeholder. */
  before: string;
  /** The lines after the text. */
  after: string;
  footer: string | null;
}

export function readyFrame(isAd: boolean, senderName: string): ReadyFrame {
  const [before, after] = readyBody(isAd, senderName).split("\n{{2}}\n");
  return { before: before.replace("{{1}}", MESSAGE_TOKENS.firstName), after, footer: readyFooter(isAd, senderName) };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd Server && npx vitest run src/domains/greetings/ready-templates.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Typecheck**

Run: `cd Server && npm run typecheck`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add Server/src/domains/greetings/ready-templates.ts Server/src/domains/greetings/ready-templates.test.ts
git commit -m "Add the ready templates' wording, names and values

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Create the ready templates with their samples, and never discard them

**Files:**
- Modify: `Server/src/domains/greetings/ready-templates.ts` (its import block; new code at the end)
- Modify: `Server/src/domains/greetings/whatsapp-templates.ts:17` (`TemplatePurpose`) and `:200-218` (`discardTemplate`)
- Test: `Server/src/domains/greetings/ready-templates.db.test.ts` (new)

**Interfaces:**
- Consumes:
  - Task 1's schema: `whatsapp_templates.purpose = 'ready'`, `whatsapp_templates.ready_ad`.
  - Task 2's `READY_VARIANTS`, `readyTemplateName`, `readyBody`, `readyFooter`, `readyExamples`.
  - From `./message-media.js`: `storeMedia(db: Queryable, dir: string, input: { bytes: Buffer; type: string; fileName?: string; createdBy: string | null; now: Date }): Promise<MediaRow>`, `mediaLink(baseUrl: string | undefined, token: string): string | null`, `MEDIA_COLUMNS`, `type MediaRow = { id; token; kind; mime_type; file_name; size_bytes }`, `type MediaType`.
  - From `./zernio.client.js`: `ZernioClient` (`createTemplate(TemplateDraft): Promise<{ status }>`, `templateStatus(name, language): Promise<TemplateStatus | null>`, `deleteTemplate`, `sendTemplate`), `TemplateStatus`, `TemplateDraft`, and `ZernioError` (tests).
  - From `./whatsapp-templates.js`: `discardTemplate(deps: { db; zernio; now }, name: string | null): Promise<void>`.
  - The committed files `Server/public/ready-samples/sample.jpg`, `sample.mp4`, `sample.pdf`.
- Produces:
  ```ts
  // ready-templates.ts
  export const READY_SAMPLES_DIR: string;   // join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "ready-samples")
  export interface ReadyTemplateDeps {
    db: Db; zernio: ZernioClient; language: string; senderName: string;
    mediaDir: string; mediaPublicUrl: string | undefined; samplesDir: string; now: () => Date;
  }
  export async function ensureReadyTemplates(deps: ReadyTemplateDeps):
    Promise<{ created: string[]; adopted: string[]; skipped: string[]; failed: string[] }>;   // each list in READY_VARIANTS order
  export async function readyTemplateFor(db: Queryable, isAd: boolean, kind: MediaKind | null):
    Promise<{ name: string; status: TemplateStatus } | null>;
  // whatsapp-templates.ts
  export type TemplatePurpose = "holiday" | "birthday" | "custom" | "ready";
  // discardTemplate: same signature; never deletes a 'ready' template, at Zernio or in the database.
  ```
  - Sample rows: `message_media` with `created_by` NULL and `file_name` `ready-sample.jpg` / `ready-sample.mp4` / `ready-sample.pdf`, stored once and found again by `file_name` + `created_by IS NULL`.
  - Template rows: `purpose 'ready'`, `ready_ad`, `header_kind` and `header_media_id` (both NULL for text), `footer`, `tokens '{}'`, `source_text` = `body` = `readyBody(...)`, the status Zernio gave, `created_by` NULL, `created_at` = `status_at` = `checked_at` = now.
  - Log lines: `logger.info({ skipped }, "Ready WhatsApp templates with a file wait for MEDIA_PUBLIC_URL")` once per run while files wait; `logger.error({ err, template }, "Couldn't add a ready WhatsApp template; the next run tries again")` per failed variant; `logger.info({ created, adopted }, "Ready WhatsApp templates added")` when any were added.
  - Test harness in `ready-templates.db.test.ts` that task 4 reuses: `fakeZernio()` returning a `FakeZernio` with `templates: Map<string, TemplateStatus>` (what Zernio holds), `drafts: TemplateDraft[]` (every template created), `checked: string[]` (every name asked about), `refuse: Map<string, Error>` (names whose creation fails). It answers 409 `TEMPLATE_EXISTS` for a name it already holds. There are also the `let` variables `db`, `zernio`, `mediaDir` and `clock`, a `deps(overrides?: Partial<ReadyTemplateDeps>): ReadyTemplateDeps` builder, and the constants `MEDIA_URL`, `START`, `ALL` (the 8 names), `TEXT_ONLY` and `WITH_FILES`.

- [ ] **Step 1: Write the failing tests**

Create `Server/src/domains/greetings/ready-templates.db.test.ts`:

```ts
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { logger } from "../../config/logger.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import {
  ensureReadyTemplates,
  READY_SAMPLES_DIR,
  READY_VARIANTS,
  readyBody,
  readyExamples,
  readyTemplateFor,
  readyTemplateName,
  type ReadyTemplateDeps,
} from "./ready-templates.js";
import { discardTemplate } from "./whatsapp-templates.js";
import { ZernioError, type TemplateDraft, type TemplateStatus, type ZernioClient } from "./zernio.client.js";

/**
 * The ready templates against the test database, a fake Zernio and a temporary folder for files. The samples are the
 * committed ones in Server/public/ready-samples. Nothing is sent anywhere.
 */

const MEDIA_URL = "https://srv.example.com/api/media";
const START = new Date("2026-12-17T10:00:00Z");
const ALL = READY_VARIANTS.map(readyTemplateName);
const TEXT_ONLY = ["ready_v1_ad_text", "ready_v1_plain_text"];
const WITH_FILES = ALL.filter((name) => !TEXT_ONLY.includes(name));
const WAITING = "Ready WhatsApp templates with a file wait for MEDIA_PUBLIC_URL";

interface FakeZernio extends ZernioClient {
  /** What Zernio holds: each template it has, and Meta's verdict on it. */
  templates: Map<string, TemplateStatus>;
  /** Every template it was asked to create and took, in order. */
  drafts: TemplateDraft[];
  /** Every name it was asked about, in order. */
  checked: string[];
  /** Names whose creation fails, with the error. */
  refuse: Map<string, Error>;
}

function fakeZernio(): FakeZernio {
  const fake: FakeZernio = {
    templates: new Map(),
    drafts: [],
    checked: [],
    refuse: new Map(),
    async createTemplate(draft) {
      const refused = fake.refuse.get(draft.name);
      if (refused) throw refused;
      // WhatsApp never takes a name twice; the sandbox's stand-in answers 409.
      if (fake.templates.has(draft.name)) throw new ZernioError(409, "TEMPLATE_EXISTS", "A template with this name already exists");
      fake.drafts.push(draft);
      fake.templates.set(draft.name, "PENDING");
      return { status: "PENDING" };
    },
    async templateStatus(name) {
      fake.checked.push(name);
      return fake.templates.get(name) ?? null;
    },
    async deleteTemplate(name) {
      fake.templates.delete(name);
    },
    async sendTemplate() {
      throw new Error("nothing is sent in these tests");
    },
  };
  return fake;
}

let db: TestDb;
let zernio: FakeZernio;
let mediaDir: string;
let clock: Date;

const deps = (overrides: Partial<ReadyTemplateDeps> = {}): ReadyTemplateDeps => ({
  db,
  zernio,
  language: "he",
  senderName: "רונית ברש",
  mediaDir,
  mediaPublicUrl: MEDIA_URL,
  samplesDir: READY_SAMPLES_DIR,
  now: () => clock,
  ...overrides,
});

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  vi.clearAllMocks();
  zernio = fakeZernio();
  clock = START;
  mediaDir = await mkdtemp(path.join(os.tmpdir(), "ready-templates-"));
  return () => rm(mediaDir, { recursive: true, force: true });
});

describe("READY_SAMPLES_DIR", () => {
  it("holds the three committed sample files, wherever the process started", async () => {
    for (const file of ["sample.jpg", "sample.mp4", "sample.pdf"]) {
      expect((await stat(path.join(READY_SAMPLES_DIR, file))).isFile()).toBe(true);
    }
  });
});

describe("ensureReadyTemplates", () => {
  it("creates the 8 templates: the wording, the footer, the sample file and Meta's examples", async () => {
    expect(await ensureReadyTemplates(deps())).toEqual({ created: ALL, adopted: [], skipped: [], failed: [] });

    const sample = async (fileName: string) =>
      (await db.query<{ id: string; token: string }>("SELECT id, token FROM message_media WHERE file_name = $1", [fileName])).rows[0]!;
    const jpg = await sample("ready-sample.jpg");
    const mp4 = await sample("ready-sample.mp4");
    const pdf = await sample("ready-sample.pdf");

    const ad = { language: "he", body: readyBody(true, "רונית ברש"), examples: readyExamples(true), footer: "רונית ברש. להסרה השיבו הסר" };
    const plain = { language: "he", body: readyBody(false, "רונית ברש"), examples: readyExamples(false) };
    const header = (kind: string, token: string) => ({ header: { kind, sampleLink: `${MEDIA_URL}/${token}` } });
    expect(zernio.drafts).toEqual([
      { name: "ready_v1_ad_text", ...ad },
      { name: "ready_v1_ad_image", ...ad, ...header("image", jpg.token) },
      { name: "ready_v1_ad_video", ...ad, ...header("video", mp4.token) },
      { name: "ready_v1_ad_document", ...ad, ...header("document", pdf.token) },
      { name: "ready_v1_plain_text", ...plain },
      { name: "ready_v1_plain_image", ...plain, ...header("image", jpg.token) },
      { name: "ready_v1_plain_video", ...plain, ...header("video", mp4.token) },
      { name: "ready_v1_plain_document", ...plain, ...header("document", pdf.token) },
    ]);

    const { rows } = await db.query<{ name: string }>(
      `SELECT name, language, purpose, ready_ad, source_text, body, tokens, status, header_kind, header_media_id, footer, created_by, checked_at
       FROM whatsapp_templates`,
    );
    const row = (isAd: boolean, kind: string | null, mediaId: string | null) => ({
      language: "he",
      purpose: "ready",
      ready_ad: isAd,
      source_text: readyBody(isAd, "רונית ברש"),
      body: readyBody(isAd, "רונית ברש"),
      tokens: [],
      status: "PENDING",
      header_kind: kind,
      header_media_id: mediaId,
      footer: isAd ? "רונית ברש. להסרה השיבו הסר" : null,
      created_by: null,
      checked_at: START,
    });
    expect(Object.fromEntries(rows.map(({ name, ...rest }) => [name, rest]))).toEqual({
      ready_v1_ad_text: row(true, null, null),
      ready_v1_ad_image: row(true, "image", jpg.id),
      ready_v1_ad_video: row(true, "video", mp4.id),
      ready_v1_ad_document: row(true, "document", pdf.id),
      ready_v1_plain_text: row(false, null, null),
      ready_v1_plain_image: row(false, "image", jpg.id),
      ready_v1_plain_video: row(false, "video", mp4.id),
      ready_v1_plain_document: row(false, "document", pdf.id),
    });

    // The samples are message files like any other, made by nobody, each stored on disk under its id.
    const size = async (file: string) => (await stat(path.join(READY_SAMPLES_DIR, file))).size;
    const { rows: media } = await db.query("SELECT kind, mime_type, file_name, size_bytes, created_by FROM message_media ORDER BY file_name");
    expect(media).toEqual([
      { kind: "image", mime_type: "image/jpeg", file_name: "ready-sample.jpg", size_bytes: await size("sample.jpg"), created_by: null },
      { kind: "video", mime_type: "video/mp4", file_name: "ready-sample.mp4", size_bytes: await size("sample.mp4"), created_by: null },
      { kind: "document", mime_type: "application/pdf", file_name: "ready-sample.pdf", size_bytes: await size("sample.pdf"), created_by: null },
    ]);
    expect((await readdir(mediaDir)).sort()).toEqual([jpg.id, mp4.id, pdf.id].sort());
    expect((await readFile(path.join(mediaDir, mp4.id))).equals(await readFile(path.join(READY_SAMPLES_DIR, "sample.mp4")))).toBe(true);
  });

  it("stores each sample once, and adds nothing on the next run", async () => {
    await ensureReadyTemplates(deps());
    expect(await ensureReadyTemplates(deps())).toEqual({ created: [], adopted: [], skipped: [], failed: [] });
    expect(zernio.drafts).toHaveLength(8);
    const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM message_media");
    expect(rows[0]!.n).toBe(3);
  });

  it("never takes a file someone uploaded under a sample's name", async () => {
    const [office] = (
      await db.query<{ id: string }>("INSERT INTO staff_users (email, name, role) VALUES ('office@example.com', 'משרד', 'office') RETURNING id")
    ).rows;
    await db.query(
      "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes, created_by) VALUES ('t-upload', 'image', 'image/jpeg', 'ready-sample.jpg', 10, $1)",
      [office.id],
    );
    await ensureReadyTemplates(deps());
    const { rows } = await db.query(
      "SELECT m.created_by FROM whatsapp_templates t JOIN message_media m ON m.id = t.header_media_id WHERE t.name = 'ready_v1_ad_image'",
    );
    expect(rows).toEqual([{ created_by: null }]);
  });

  it("waits with the picture, video and PDF versions while there's no MEDIA_PUBLIC_URL, with one log line per run", async () => {
    expect(await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }))).toEqual({
      created: TEXT_ONLY,
      adopted: [],
      skipped: WITH_FILES,
      failed: [],
    });
    const waits = vi.mocked(logger.info).mock.calls.filter(([, message]) => message === WAITING);
    expect(waits).toEqual([[{ skipped: WITH_FILES }, WAITING]]);
    expect((await db.query("SELECT id FROM message_media")).rows).toEqual([]);

    // Once the server has a public link, the next run adds them.
    expect(await ensureReadyTemplates(deps())).toEqual({ created: WITH_FILES, adopted: [], skipped: [], failed: [] });
  });

  it("adopts a template Zernio already has when creating it fails", async () => {
    // A run that stopped after Zernio took the template, before it was recorded here.
    zernio.templates.set("ready_v1_ad_text", "APPROVED");
    expect(await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }))).toEqual({
      created: ["ready_v1_plain_text"],
      adopted: ["ready_v1_ad_text"],
      skipped: WITH_FILES,
      failed: [],
    });
    expect(zernio.checked).toEqual(["ready_v1_ad_text"]);
    const { rows } = await db.query("SELECT status, purpose, ready_ad FROM whatsapp_templates WHERE name = 'ready_v1_ad_text'");
    expect(rows).toEqual([{ status: "APPROVED", purpose: "ready", ready_ad: true }]);
  });

  it("logs a failure when Zernio refuses a name it doesn't know, and tries again on the next run", async () => {
    const refused = new ZernioError(400, "INVALID_TEMPLATE", "The name was used by a deleted template");
    zernio.refuse.set("ready_v1_plain_text", refused);
    expect(await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }))).toEqual({
      created: ["ready_v1_ad_text"],
      adopted: [],
      skipped: WITH_FILES,
      failed: ["ready_v1_plain_text"],
    });
    expect(logger.error).toHaveBeenCalledWith(
      { err: refused, template: "ready_v1_plain_text" },
      "Couldn't add a ready WhatsApp template; the next run tries again",
    );
    expect((await db.query("SELECT name FROM whatsapp_templates")).rows).toEqual([{ name: "ready_v1_ad_text" }]);

    zernio.refuse.clear();
    expect((await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }))).created).toEqual(["ready_v1_plain_text"]);
  });

  it("still adds the text versions when the samples can't be read", async () => {
    expect(await ensureReadyTemplates(deps({ samplesDir: path.join(mediaDir, "missing") }))).toEqual({
      created: TEXT_ONLY,
      adopted: [],
      skipped: [],
      failed: WITH_FILES,
    });
  });
});

describe("readyTemplateFor", () => {
  it("finds the template for a message's wording and file, or nothing before it's made", async () => {
    expect(await readyTemplateFor(db, false, "video")).toBeNull();
    await ensureReadyTemplates(deps());
    await db.query("UPDATE whatsapp_templates SET status = 'APPROVED' WHERE name = 'ready_v1_ad_text'");
    expect(await readyTemplateFor(db, true, null)).toEqual({ name: "ready_v1_ad_text", status: "APPROVED" });
    expect(await readyTemplateFor(db, false, "video")).toEqual({ name: "ready_v1_plain_video", status: "PENDING" });
    expect(await readyTemplateFor(db, true, "document")).toEqual({ name: "ready_v1_ad_document", status: "PENDING" });
  });
});

describe("discardTemplate", () => {
  it("never deletes a ready template, at Zernio or here, and still deletes a custom one nothing uses", async () => {
    await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }));
    await discardTemplate({ db, zernio, now: () => clock }, "ready_v1_ad_text");
    expect(zernio.templates.has("ready_v1_ad_text")).toBe(true);
    expect((await db.query("SELECT name FROM whatsapp_templates WHERE name = 'ready_v1_ad_text'")).rows).toHaveLength(1);

    zernio.templates.set("message_aaaaaa", "APPROVED");
    await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x')");
    await discardTemplate({ db, zernio, now: () => clock }, "message_aaaaaa");
    expect(zernio.templates.has("message_aaaaaa")).toBe(false);
    expect((await db.query("SELECT name FROM whatsapp_templates WHERE name = 'message_aaaaaa'")).rows).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd Server && npx vitest run src/domains/greetings/ready-templates.db.test.ts`
Expected: FAIL, 10 failed. `READY_SAMPLES_DIR`, `ensureReadyTemplates` and `readyTemplateFor` don't exist yet, so every test fails (`… is not a function`, or a `TypeError` from `path.join` on `undefined`).

- [ ] **Step 3: Let a template be a ready one, and never discard one**

In `Server/src/domains/greetings/whatsapp-templates.ts`, replace line 17:

```ts
export type TemplatePurpose = "holiday" | "birthday" | "custom";
```

with:

```ts
/** "ready": one of the 8 ready templates every custom message shares (ready-templates.ts). */
export type TemplatePurpose = "holiday" | "birthday" | "custom" | "ready";
```

and replace `discardTemplate`'s doc comment and query (lines 200-210) so the function starts:

```ts
/**
 * Deletes a template nothing uses any more, at Meta too. Best effort: a leftover template costs nothing. A ready
 * template is never deleted: every custom message shares it, and WhatsApp never takes a deleted name back.
 */
export async function discardTemplate(deps: Omit<TemplateDeps, "language">, name: string | null): Promise<void> {
  if (!name) return;
  const { rows } = await deps.db.query<{ language: string }>(
    `SELECT t.language FROM whatsapp_templates t
     WHERE t.name = $1 AND t.purpose <> 'ready'
       AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.template_name = t.name)
       AND NOT EXISTS (SELECT 1 FROM birthday_settings b WHERE t.name IN (b.template_name, b.pending_template_name))
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.template_name = t.name)`,
    [name],
  );
```

The rest of `discardTemplate` (`if (!rows[0]) return;` and the `try` that deletes at Zernio, then here) stays as it is.

- [ ] **Step 4: Create and find the ready templates**

In `Server/src/domains/greetings/ready-templates.ts`, replace the import block at the top (the 4 `import` lines) with:

```ts
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { adFooter } from "./custom-text.js";
import { MESSAGE_TOKENS } from "./greetings.tokens.js";
import { MEDIA_COLUMNS, mediaLink, storeMedia, type MediaKind, type MediaRow, type MediaType } from "./message-media.js";
import { templateValue } from "./whatsapp-templates.js";
import type { TemplateStatus, ZernioClient } from "./zernio.client.js";
```

Then add at the end of the file:

```ts
/**
 * The sample files Meta's reviewers see, committed in Server/public/ready-samples. Resolved from this file, as app.ts
 * does for public/, never from the working directory (the sandbox's start.ts moves it): Server/public/ready-samples
 * from src/, and /app/public/ready-samples from the Docker image's dist/, which has public/ beside it.
 */
export const READY_SAMPLES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "ready-samples");

/** Each kind's sample: the committed file, and the name of its message_media row, which finds it again. */
const READY_SAMPLES: Record<MediaKind, { file: string; type: MediaType; fileName: string }> = {
  image: { file: "sample.jpg", type: "image/jpeg", fileName: "ready-sample.jpg" },
  video: { file: "sample.mp4", type: "video/mp4", fileName: "ready-sample.mp4" },
  document: { file: "sample.pdf", type: "application/pdf", fileName: "ready-sample.pdf" },
};

export interface ReadyTemplateDeps {
  db: Db;
  zernio: ZernioClient;
  /** ZERNIO_TEMPLATE_LANGUAGE. */
  language: string;
  /** MESSAGES_SENDER_NAME. */
  senderName: string;
  /** MESSAGE_MEDIA_DIR: the samples are stored there like any message file. */
  mediaDir: string;
  /** MEDIA_PUBLIC_URL: where Zernio fetches a sample from. Unset: the picture, video and PDF versions wait. */
  mediaPublicUrl: string | undefined;
  /** READY_SAMPLES_DIR, or a test's own folder. */
  samplesDir: string;
  now: () => Date;
}

/** The kind's sample as a message file, served at MEDIA_PUBLIC_URL/<token>. Stored the first time it's needed, then found again. */
async function readySample(deps: ReadyTemplateDeps, kind: MediaKind): Promise<MediaRow> {
  const sample = READY_SAMPLES[kind];
  const { rows } = await deps.db.query<MediaRow>(
    `SELECT ${MEDIA_COLUMNS} FROM message_media WHERE file_name = $1 AND created_by IS NULL ORDER BY created_at LIMIT 1`,
    [sample.fileName],
  );
  if (rows[0]) return rows[0];
  const bytes = await readFile(join(deps.samplesDir, sample.file));
  return storeMedia(deps.db, deps.mediaDir, { bytes, type: sample.type, fileName: sample.fileName, createdBy: null, now: deps.now() });
}

/**
 * Asks Zernio for one ready template and records it. When Zernio refuses, the name may already be Meta's: a run that
 * stopped before recording it. Zernio's real answer to that isn't known (the sandbox's stand-in says 409), so any
 * refusal asks, and a template Zernio knows is adopted with its status. Throws when it's neither.
 */
async function addReadyTemplate(deps: ReadyTemplateDeps, variant: ReadyVariant, name: string): Promise<"created" | "adopted"> {
  const sample = variant.kind ? await readySample(deps, variant.kind) : null;
  const body = readyBody(variant.isAd, deps.senderName);
  const footer = readyFooter(variant.isAd, deps.senderName);
  let status: TemplateStatus;
  let outcome: "created" | "adopted" = "created";
  try {
    ({ status } = await deps.zernio.createTemplate({
      name,
      language: deps.language,
      body,
      examples: readyExamples(variant.isAd),
      // The caller skips a file's versions while MEDIA_PUBLIC_URL is unset, so there is a link.
      ...(sample ? { header: { kind: sample.kind, sampleLink: mediaLink(deps.mediaPublicUrl, sample.token)! } } : {}),
      ...(footer ? { footer } : {}),
    }));
  } catch (err) {
    const known = await deps.zernio.templateStatus(name, deps.language).catch(() => null);
    if (!known) throw err;
    status = known;
    outcome = "adopted";
  }
  const now = deps.now();
  // DO NOTHING: another server process (during a deploy) may have recorded it a moment ago.
  await deps.db.query(
    `INSERT INTO whatsapp_templates (name, language, purpose, ready_ad, source_text, body, tokens, status, header_kind, header_media_id, footer,
       created_by, created_at, status_at, checked_at)
     VALUES ($1, $2, 'ready', $3, $4, $4, '{}', $5, $6, $7, $8, NULL, $9, $9, $9)
     ON CONFLICT (name) DO NOTHING`,
    [name, deps.language, variant.isAd, body, status, variant.kind, sample?.id ?? null, footer, now],
  );
  return outcome;
}

/**
 * Creates the ready templates that have no row yet, at Zernio and here: the first step of the 5-minute "WhatsApp
 * templates" job. The picture, video and PDF versions wait while MEDIA_PUBLIC_URL is unset, since Zernio fetches their
 * sample from it. Each version is tried on its own; a failure is logged and left for the next run.
 */
export async function ensureReadyTemplates(
  deps: ReadyTemplateDeps,
): Promise<{ created: string[]; adopted: string[]; skipped: string[]; failed: string[] }> {
  const result: { created: string[]; adopted: string[]; skipped: string[]; failed: string[] } = { created: [], adopted: [], skipped: [], failed: [] };
  const { rows } = await deps.db.query<{ name: string }>("SELECT name FROM whatsapp_templates WHERE name = ANY($1::text[])", [
    READY_VARIANTS.map(readyTemplateName),
  ]);
  const recorded = new Set(rows.map((row) => row.name));
  for (const variant of READY_VARIANTS) {
    const name = readyTemplateName(variant);
    if (recorded.has(name)) continue;
    if (variant.kind && !deps.mediaPublicUrl) {
      result.skipped.push(name);
      continue;
    }
    try {
      const outcome = await addReadyTemplate(deps, variant, name);
      result[outcome].push(name);
    } catch (err) {
      logger.error({ err, template: name }, "Couldn't add a ready WhatsApp template; the next run tries again");
      result.failed.push(name);
    }
  }
  if (result.skipped.length > 0) logger.info({ skipped: result.skipped }, "Ready WhatsApp templates with a file wait for MEDIA_PUBLIC_URL");
  if (result.created.length > 0 || result.adopted.length > 0) {
    logger.info({ created: result.created, adopted: result.adopted }, "Ready WhatsApp templates added");
  }
  return result;
}

/** The ready template for a message's wording and file (kind null: text only), as it stands; null before it's made. */
export async function readyTemplateFor(
  db: Queryable,
  isAd: boolean,
  kind: MediaKind | null,
): Promise<{ name: string; status: TemplateStatus } | null> {
  const { rows } = await db.query<{ name: string; status: TemplateStatus }>(
    "SELECT name, status FROM whatsapp_templates WHERE name = $1 AND purpose = 'ready'",
    [readyTemplateName({ isAd, kind })],
  );
  return rows[0] ?? null;
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd Server && npx vitest run src/domains/greetings/ready-templates.db.test.ts src/domains/greetings/ready-templates.test.ts src/domains/greetings/custom-templates.test.ts`
Expected: PASS, 10 + 10 + 5 tests.

- [ ] **Step 6: Typecheck**

Run: `cd Server && npm run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add Server/src/domains/greetings/ready-templates.ts Server/src/domains/greetings/ready-templates.db.test.ts Server/src/domains/greetings/whatsapp-templates.ts
git commit -m "Create the 8 ready WhatsApp templates with their samples, and never discard them

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Re-check the ready templates hourly, and run every check from the 5-minute job

**Files:**
- Modify: `Server/src/domains/greetings/ready-templates.ts` (the `./whatsapp-templates.js` import; new code at the end)
- Modify: `Server/src/domains/greetings/greetings.cron.ts:13` (an import) and `:62-76` (`startTemplateChecks`)
- Test: `Server/src/domains/greetings/ready-templates.db.test.ts` (its imports; two new `describe` blocks at the end)
- Test: `Server/src/domains/greetings/greetings.cron.test.ts` (new)

**Interfaces:**
- Consumes:
  - Task 3's `ensureReadyTemplates`, `ReadyTemplateDeps` and `READY_SAMPLES_DIR`, and its test harness in `ready-templates.db.test.ts`: `fakeZernio()` (`templates`, `drafts`, `checked`, `refuse`), the `db`, `zernio`, `mediaDir` and `clock` variables, `deps(overrides?)`, `START`, `ALL` and `TEXT_ONLY`.
  - From `./whatsapp-templates.js`: `applyTemplateStatus(db: Queryable, name: string, status: TemplateStatus, reason: string | null | undefined, at: Date): Promise<boolean>`. With `reason` undefined it keeps the stored reason, sets `status`, `status_at` and `checked_at` to `at`, and returns false when the status didn't change. Also `refreshWaitingTemplates(deps: { db: Queryable; zernio: ZernioClient; now: () => Date }, limit = 20): Promise<number>`.
  - `scheduleExclusive(expression: string, label: string, job: () => Promise<void>): void` from `../../lib/cron-job.js`, and `zernioFromEnv(): ZernioClient | null` from `./zernio.client.js`.
  - `env.ZERNIO_TEMPLATE_LANGUAGE`, `env.MESSAGES_SENDER_NAME`, `env.MESSAGE_MEDIA_DIR`, `env.MEDIA_PUBLIC_URL` from `../../config/env.js`.
- Produces:
  ```ts
  // ready-templates.ts
  export async function recheckReadyTemplates(
    deps: { db: Db; zernio: ZernioClient; now: () => Date },
    olderThanMs?: number,   // default 3_600_000
  ): Promise<number>;       // how many ready templates changed status
  export async function runTemplateChecks(deps: ReadyTemplateDeps): Promise<void>;
  //   ensureReadyTemplates → recheckReadyTemplates → refreshWaitingTemplates, each step's error caught and logged on its own
  ```
  - `greetings.cron.ts`: while `zernioFromEnv()` gives a client, `scheduleExclusive("*/5 * * * *", "WhatsApp templates", () => runTemplateChecks(deps))`, with `deps` built from env. Without one, nothing is scheduled, and it logs "WhatsApp templates off (ZERNIO_API_KEY or ZERNIO_WHATSAPP_ACCOUNT_ID not set)" as it does today.
  - The sandbox plan calls `runTemplateChecks` from `Server/sandbox/sending.ts`. This plan doesn't touch that file.

- [ ] **Step 1: Write the failing tests for the re-check and the run**

In `Server/src/domains/greetings/ready-templates.db.test.ts`, replace these imports:

```ts
import { logger } from "../../config/logger.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import {
  ensureReadyTemplates,
  READY_SAMPLES_DIR,
  READY_VARIANTS,
  readyBody,
  readyExamples,
  readyTemplateFor,
  readyTemplateName,
  type ReadyTemplateDeps,
} from "./ready-templates.js";
```

with:

```ts
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import {
  ensureReadyTemplates,
  READY_SAMPLES_DIR,
  READY_VARIANTS,
  readyBody,
  readyExamples,
  recheckReadyTemplates,
  readyTemplateFor,
  readyTemplateName,
  runTemplateChecks,
  type ReadyTemplateDeps,
} from "./ready-templates.js";
```

Then add at the end of the file:

```ts
describe("recheckReadyTemplates", () => {
  it("re-reads a ready template an hour after its last check, so a pause lands even when the webhook missed it", async () => {
    await ensureReadyTemplates(deps());
    // Meta approved them all, and the webhook said so.
    for (const name of ALL) zernio.templates.set(name, "APPROVED");
    await db.query("UPDATE whatsapp_templates SET status = 'APPROVED'");
    // A custom message's template, checked long ago: not this step's.
    await db.query(
      "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status, checked_at) VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x', 'APPROVED', $1)",
      [new Date("2026-12-01T10:00:00Z")],
    );
    zernio.checked.length = 0;

    clock = new Date(START.getTime() + 59 * 60_000);
    expect(await recheckReadyTemplates({ db, zernio, now: () => clock })).toBe(0);
    expect(zernio.checked).toEqual([]);

    // Meta paused one, and the webhook missed it.
    zernio.templates.set("ready_v1_ad_image", "PAUSED");
    clock = new Date(START.getTime() + 61 * 60_000);
    expect(await recheckReadyTemplates({ db, zernio, now: () => clock })).toBe(1);
    expect([...zernio.checked].sort()).toEqual([...ALL].sort());
    const { rows } = await db.query<{ name: string; status: string; checked_at: Date }>(
      "SELECT name, status, checked_at FROM whatsapp_templates WHERE purpose = 'ready' ORDER BY name",
    );
    expect(rows.filter((row) => row.status !== "APPROVED")).toEqual([{ name: "ready_v1_ad_image", status: "PAUSED", checked_at: clock }]);
    expect(rows.every((row) => row.checked_at.getTime() === clock.getTime())).toBe(true);

    // Just checked: nothing to ask until the next hour.
    zernio.checked.length = 0;
    clock = new Date(clock.getTime() + 5 * 60_000);
    expect(await recheckReadyTemplates({ db, zernio, now: () => clock })).toBe(0);
    expect(zernio.checked).toEqual([]);
  });

  it("keeps the status when Zernio no longer has a ready template, and says so", async () => {
    await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }));
    zernio.templates.delete("ready_v1_plain_text");
    clock = new Date(START.getTime() + 2 * 3_600_000);
    expect(await recheckReadyTemplates({ db, zernio, now: () => clock })).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith({ template: "ready_v1_plain_text" }, "Zernio doesn't have a ready WhatsApp template any more");
    const { rows } = await db.query("SELECT status, checked_at FROM whatsapp_templates WHERE name = 'ready_v1_plain_text'");
    expect(rows).toEqual([{ status: "PENDING", checked_at: clock }]);
  });
});

describe("runTemplateChecks", () => {
  it("adds the ready templates, then reads Meta's verdicts in the same run", async () => {
    // Meta decides right after a template arrives, before any webhook: the run's last step reads it.
    const create = zernio.createTemplate;
    zernio.createTemplate = async (draft) => {
      const answer = await create(draft);
      zernio.templates.set(draft.name, "APPROVED");
      return answer;
    };
    await runTemplateChecks(deps());
    const { rows } = await db.query("SELECT status, count(*)::int AS n FROM whatsapp_templates GROUP BY status");
    expect(rows).toEqual([{ status: "APPROVED", n: 8 }]);
  });

  it("goes on with the next steps when one fails", async () => {
    // A ready template checked two hours ago that Meta has paused since, and a custom message's template in review
    // that Meta has approved since.
    await db.query(
      `INSERT INTO whatsapp_templates (name, language, purpose, ready_ad, source_text, body, status, checked_at)
       VALUES ('ready_v1_ad_text', 'he', 'ready', true, 'x', 'x', 'APPROVED', $1),
              ('message_aaaaaa', 'he', 'custom', NULL, 'x', 'x', 'PENDING', NULL)`,
      [new Date(START.getTime() - 2 * 3_600_000)],
    );
    zernio.templates.set("ready_v1_ad_text", "PAUSED");
    zernio.templates.set("message_aaaaaa", "APPROVED");
    // The database fails the run's first query, which is the step that adds the ready templates.
    const lost = new Error("connection lost");
    let first = true;
    const flaky: Db = {
      ...db,
      async query<R>(text: string, values?: unknown[]) {
        if (first) {
          first = false;
          throw lost;
        }
        return db.query<R>(text, values);
      },
    };

    await runTemplateChecks(deps({ db: flaky }));

    expect(logger.error).toHaveBeenCalledWith({ err: lost }, "Couldn't add the ready WhatsApp templates");
    const { rows } = await db.query("SELECT name, status FROM whatsapp_templates ORDER BY name");
    expect(rows).toEqual([
      { name: "message_aaaaaa", status: "APPROVED" },
      { name: "ready_v1_ad_text", status: "PAUSED" },
    ]);
  });
});
```

- [ ] **Step 2: Write the failing test for the job**

Create `Server/src/domains/greetings/greetings.cron.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return {
    env: {
      ...actual.env,
      GREETINGS_ENABLED: false,
      ZERNIO_TEMPLATE_LANGUAGE: "he",
      MESSAGES_SENDER_NAME: "רונית ברש",
      MESSAGE_MEDIA_DIR: "/data/message-media",
      MEDIA_PUBLIC_URL: "https://srv.example.com/api/media",
    },
  };
});
vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../lib/cron-job.js", () => ({ scheduleExclusive: vi.fn() }));
vi.mock("./zernio.client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./zernio.client.js")>()),
  zernioFromEnv: vi.fn(),
}));
vi.mock("./ready-templates.js", () => ({
  READY_SAMPLES_DIR: "/app/public/ready-samples",
  runTemplateChecks: vi.fn(async () => undefined),
}));

import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { startGreetingsCrons } from "./greetings.cron.js";
import { runTemplateChecks } from "./ready-templates.js";
import { zernioFromEnv, type ZernioClient } from "./zernio.client.js";

const db = {} as Db;
const notUsed = async (): Promise<never> => {
  throw new Error("not used");
};
const zernio: ZernioClient = { createTemplate: notUsed, templateStatus: notUsed, deleteTemplate: notUsed, sendTemplate: notUsed };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the WhatsApp templates job", () => {
  it("runs the template checks every 5 minutes with the server's settings while Zernio is connected", async () => {
    vi.mocked(zernioFromEnv).mockReturnValue(zernio);
    startGreetingsCrons(db);
    // Sending is off, so this is the only job.
    const calls = vi.mocked(scheduleExclusive).mock.calls;
    expect(calls.map(([schedule, label]) => [schedule, label])).toEqual([["*/5 * * * *", "WhatsApp templates"]]);

    await calls[0]![2]();
    expect(runTemplateChecks).toHaveBeenCalledWith({
      db,
      zernio,
      language: "he",
      senderName: "רונית ברש",
      mediaDir: "/data/message-media",
      mediaPublicUrl: "https://srv.example.com/api/media",
      samplesDir: "/app/public/ready-samples",
      now: expect.any(Function),
    });
  });

  it("schedules nothing without Zernio's keys", () => {
    vi.mocked(zernioFromEnv).mockReturnValue(null);
    startGreetingsCrons(db);
    expect(scheduleExclusive).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith("WhatsApp templates off (ZERNIO_API_KEY or ZERNIO_WHATSAPP_ACCOUNT_ID not set)");
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd Server && npx vitest run src/domains/greetings/ready-templates.db.test.ts src/domains/greetings/greetings.cron.test.ts`
Expected: FAIL, 5 failed and 11 passed.
- In `ready-templates.db.test.ts`, the 4 new tests fail with `recheckReadyTemplates is not a function` / `runTemplateChecks is not a function`. Task 3's 10 tests pass.
- In `greetings.cron.test.ts`, "runs the template checks every 5 minutes…" fails: the job still calls `refreshWaitingTemplates`, which throws `TypeError: deps.db.query is not a function` on the stand-in `db`. "schedules nothing without Zernio's keys" passes already; it pins the unchanged gate.

- [ ] **Step 4: Add the re-check and the run**

In `Server/src/domains/greetings/ready-templates.ts`, replace:

```ts
import { templateValue } from "./whatsapp-templates.js";
```

with:

```ts
import { applyTemplateStatus, refreshWaitingTemplates, templateValue } from "./whatsapp-templates.js";
```

Then add at the end of the file:

```ts
/** How long a ready template's status is trusted before Zernio is asked again. */
const READY_RECHECK_MS = 3_600_000;

/**
 * Re-reads the ready templates Zernio hasn't been asked about for an hour, so a PAUSED or DISABLED verdict lands even
 * when the webhook missed it: approved templates are otherwise never asked about again. Returns how many changed.
 */
export async function recheckReadyTemplates(
  deps: { db: Db; zernio: ZernioClient; now: () => Date },
  olderThanMs = READY_RECHECK_MS,
): Promise<number> {
  const { rows } = await deps.db.query<{ name: string; language: string }>(
    `SELECT name, language FROM whatsapp_templates
     WHERE purpose = 'ready' AND (checked_at IS NULL OR checked_at < $1)
     ORDER BY checked_at NULLS FIRST, name`,
    [new Date(deps.now().getTime() - olderThanMs)],
  );
  let changed = 0;
  for (const template of rows) {
    const now = deps.now();
    try {
      const status = await deps.zernio.templateStatus(template.name, template.language);
      if (status && (await applyTemplateStatus(deps.db, template.name, status, undefined, now))) {
        changed += 1;
        continue;
      }
      // Zernio not having it means it was deleted at Meta, and sends on it would fail: a developer needs to know.
      if (!status) logger.warn({ template: template.name }, "Zernio doesn't have a ready WhatsApp template any more");
      await deps.db.query("UPDATE whatsapp_templates SET checked_at = $2 WHERE name = $1", [template.name, now]);
    } catch (err) {
      logger.warn({ err, template: template.name }, "Couldn't re-check a ready WhatsApp template");
    }
  }
  return changed;
}

/**
 * One run of the "WhatsApp templates" job (every 5 minutes on the server, every 10 seconds in the sandbox): add the
 * ready templates still missing, re-read the ready ones checked over an hour ago, then read Meta's verdicts on every
 * template in review. Each step's failure is logged on its own, so one failing step never stops the next.
 */
export async function runTemplateChecks(deps: ReadyTemplateDeps): Promise<void> {
  try {
    await ensureReadyTemplates(deps);
  } catch (err) {
    logger.error({ err }, "Couldn't add the ready WhatsApp templates");
  }
  try {
    const changed = await recheckReadyTemplates(deps);
    if (changed > 0) logger.info({ changed }, "Ready WhatsApp templates re-checked");
  } catch (err) {
    logger.error({ err }, "Couldn't re-check the ready WhatsApp templates");
  }
  try {
    const changed = await refreshWaitingTemplates(deps);
    if (changed > 0) logger.info({ changed }, "WhatsApp template verdicts");
  } catch (err) {
    logger.error({ err }, "Couldn't read the verdicts on WhatsApp templates in review");
  }
}
```

- [ ] **Step 5: Wire the job**

In `Server/src/domains/greetings/greetings.cron.ts`, replace the import on line 13:

```ts
import { refreshWaitingTemplates } from "./whatsapp-templates.js";
```

with:

```ts
import { READY_SAMPLES_DIR, runTemplateChecks, type ReadyTemplateDeps } from "./ready-templates.js";
```

and replace `startTemplateChecks` with its doc comment (lines 62-76, to the end of the file) by:

```ts
/**
 * WhatsApp's templates, every 5 minutes, whenever Zernio is connected: the 8 ready templates are made and re-read
 * hourly, and Meta's verdicts on templates in review are read. Ronit prepares and approves messages before sending is
 * switched on. The webhook usually says first.
 */
function startTemplateChecks(db: Db): void {
  const zernio = zernioFromEnv();
  if (!zernio) {
    logger.info("WhatsApp templates off (ZERNIO_API_KEY or ZERNIO_WHATSAPP_ACCOUNT_ID not set)");
    return;
  }
  const deps: ReadyTemplateDeps = {
    db,
    zernio,
    language: env.ZERNIO_TEMPLATE_LANGUAGE,
    senderName: env.MESSAGES_SENDER_NAME,
    mediaDir: env.MESSAGE_MEDIA_DIR,
    mediaPublicUrl: env.MEDIA_PUBLIC_URL,
    samplesDir: READY_SAMPLES_DIR,
    now: () => new Date(),
  };
  scheduleExclusive("*/5 * * * *", "WhatsApp templates", () => runTemplateChecks(deps));
}
```

Leave `runGreetingsTick` and `startGreetingsCrons` as they are.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd Server && npx vitest run src/domains/greetings/ready-templates.db.test.ts src/domains/greetings/greetings.cron.test.ts`
Expected: PASS, 14 + 2 tests.

- [ ] **Step 7: Typecheck**

Run: `cd Server && npm run typecheck`
Expected: no errors (this also checks `Server/sandbox/`, which still calls `refreshWaitingTemplates`).

- [ ] **Step 8: Run the whole server suite**

Run: `cd Server && npx vitest run`
Expected: everything passes except the 11 known failures in `src/domains/monday/monday.client.test.ts`. If another file fails with a timeout, rerun it alone before treating it as broken.

- [ ] **Step 9: Commit**

```bash
git add Server/src/domains/greetings/ready-templates.ts Server/src/domains/greetings/ready-templates.db.test.ts Server/src/domains/greetings/greetings.cron.ts Server/src/domains/greetings/greetings.cron.test.ts
git commit -m "Re-check the ready templates hourly, and run every template check from the 5-minute job

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Spec and contract coverage

| Requirement | Task |
|---|---|
| Migration 017: purpose `ready`, `ready_ad` and its CHECK, `content_at` backfilled from `updated_at` then `NOT NULL DEFAULT now()`, the reset of open custom campaigns (template, approval, passed `send_at`, `content_at` = now) | 1 |
| 8 names `ready_v1_{ad,plain}_{text,image,video,document}`, bodies, footer, examples, `{{1}}` fallback `רב`, flattening, filled body for `messages.body`, the preview frame, the 800 limit | 2 |
| Each variant created once with purpose `ready`, `ready_ad`, `header_kind`, `header_media_id` = sample, `footer`, empty `tokens`, the status Zernio gave | 3 |
| Samples from `Server/public/ready-samples` (`READY_SAMPLES_DIR`, resolved from the module, with a test that the three files are there), stored once as `message_media` rows (`createdBy` null, `ready-sample.*`), linked at `MEDIA_PUBLIC_URL/<token>` | 3 |
| Picture, video and PDF versions skipped while `MEDIA_PUBLIC_URL` is unset, one log line per run | 3 |
| On a creation error: adopt when `templateStatus` knows the name, otherwise `failed`, logged, retried next run | 3 |
| `discardTemplate` never deletes a `ready` template, at Zernio or in the database | 3 |
| `readyTemplateFor` for the server flow | 3 |
| Ready templates re-read when `checked_at` is over an hour old | 4 |
| `runTemplateChecks`: ensure → recheck → refresh, each step's error caught on its own | 4 |
| The 5-minute job calls it with deps from env, still gated on the Zernio keys | 4 |
