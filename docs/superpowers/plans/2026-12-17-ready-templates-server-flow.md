# Ready templates: server flow implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move a custom message's steps onto the 8 ready WhatsApp templates. Continue to approval picks the ready template for the message's wording and file at once, with nothing sent to Meta. The test and the approval work on that template and count only a test sent since the content last changed. The queue fills the template's two values for each person. The message's DTO gives the dashboard the wording around the text.

**Architecture:** Four files change behaviour:
- `messages.service.ts`: the DTO's `frame`, `content_at`, and `testedBy`.
- `dashboard.validator.ts`: the 800-character limit.
- `holidays.service.ts`: queueing.
- `messages.steps.ts`: submit, test and approve.

A small test fixture, `ready-templates.fixture.ts`, seeds the 8 ready template rows, so every test that assumed one template per message now seeds the shared ones. The routes, the API's shapes (except `ad` → `frame`) and `SenderDeps` stay as they are.

**Tech Stack:** Node 22, Express 5, TypeScript (ESM, NodeNext, `.js` import suffixes), Postgres (node-postgres in production, PGlite in tests), vitest 4, supertest.

**Spec:** `docs/superpowers/specs/2026-12-17-ready-templates-design.md`, section "The message's steps". **Contract (binding):** `docs/superpowers/plans/2026-12-17-ready-templates-contract.md`, section "Server flow". This is the second of four plans. It is built after the server foundation plan (`docs/superpowers/plans/2026-12-17-ready-templates-server-foundation.md`) and before the dashboard and sandbox plans.

## Global Constraints

- **Worktree:** `D:\work\Ronit-Project-ready-templates`, branch `feat/ready-templates`. Every path below is relative to the worktree root. Test commands start from the root with `cd Server && …`; `git` commands run from the root.
- **Start only after the server foundation's four commits are in.** `git log --oneline` must show "Add migration 017: ready templates…", "Add the ready templates' wording, names and values", "Create the 8 ready WhatsApp templates with their samples, and never discard them" and "Re-check the ready templates hourly, and run every template check from the 5-minute job". From them this plan uses:
  - migration 017: `whatsapp_templates.purpose` takes `'ready'`; `whatsapp_templates.ready_ad`; `campaigns.content_at timestamptz NOT NULL DEFAULT now()`. Its reset sets `content_at = now()`, so a message it put back needs a new test.
  - `Server/src/domains/greetings/ready-templates.ts` with the contract's exports.
  - `discardTemplate` never deletes a `ready` template.
- **Nothing is sent for real.** Tests use the existing stand-ins and PGlite, with no network.
- **Never start the server or the sandbox with the real Zernio keys while building, and never touch the live server or any server's `.env`.**
- **Real sending stays off:** `GREETINGS_ENABLED` and `GREETINGS_CHANNEL` stay unset, and `RONIT_WA_ALLOWED_NUMBERS` stays at the user's number only.
- **The repo is public:** made-up data only, and no real phone numbers. The tests below use the made-up numbers the test files already use.
- **Never commit** `.impeccable/`, `.superpowers/` or any `.env`. Stage files by their exact paths, as each commit step lists them; never `git add -A` or `git add .`.
- **Every commit message ends with** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **No push, merge or deploy.** Commit locally only.
- **Commands:** `cd Server && npx vitest run <file>`, and `cd Server && npm run typecheck` (it checks `src/`, test files included, and `sandbox/`). If `Server/node_modules` is missing, run `cd Server && npm ci` first.
- **Known failures that are already on main** and can be ignored:
  - Server: `src/domains/monday/monday.client.test.ts`, 11 tests, because there is no `Server/.env`.
  - Dashboard: 5 tests in `src/app/routes.test.tsx` and `src/app/desktop/DesktopShell.test.tsx`. This plan doesn't touch `dashboard/`.
- **Running the full suites in parallel** with other heavy work can push a few tests past vitest's 5 s timeout. Rerun a file alone before treating it as broken.
- **Names, strings and codes come from the contract exactly.** Never rename one.
  - Error, missing template: `new AppError(503, "WhatsApp isn't ready for messages yet; try again in a few minutes", "READY_TEMPLATES_MISSING")`.
  - Error, unusable template: `new AppError(409, "WhatsApp's message template can't be used right now", "READY_TEMPLATE_UNUSABLE")`.
  - Text over `READY_TEXT_LIMIT` (800): the existing `problemError("too-long")`, which is 400 `TOO_LONG`.
  - The DTO: `ad` is removed and `frame: ReadyFrame` is added. Nothing else in the DTO changes, and the routes don't change.
  - `testedBy`: `last_test_by === userId && last_test_at !== null && last_test_at >= content_at`.
- **Out of scope here:**
  - Creating or re-checking the ready templates, the cron job, `discardTemplate` and migration 017 (server foundation plan).
  - `dashboard/` (dashboard plan).
  - `Server/sandbox/` (sandbox plan). `sandbox/sending.ts` builds a `SenderDeps` and calls `runGreetingsTick(deps)` with one argument; both keep compiling.
- **Expected red between Task 2 and Task 3:** after Task 2, these 6 tests in `Server/src/domains/dashboard/messages.routes.test.ts` fail until Task 3 rewrites them:
  - "is reviewed with its file, tested, approved, sent and tracked"
  - "stops: whatever hasn't gone out is cancelled"
  - "sends again to the ones that failed, except where it can't help"
  - "sends again only where it can't double-send: not after an uncertain failure"
  - "does not send again a send that a restart cut off, which may have gone out"
  - "does not offer to send again after a Zernio 502, which may have gone out"

  The old per-message submit can't coexist with the new queue.

## Files

| File | Status | Job | Task |
|---|---|---|---|
| `Server/src/domains/dashboard/messages.service.ts` | change | DTO `frame` in place of `ad`; `content_at` read, written and used by `testedBy` | 1 |
| `Server/src/domains/dashboard/dashboard.validator.ts` | change | Message text `.max(READY_TEXT_LIMIT)` | 1 |
| `Server/src/domains/dashboard/messages.routes.test.ts` | change | Writing tests (1); the sending describe rewritten on ready templates (3) | 1, 3 |
| `Server/src/domains/greetings/ready-templates.fixture.ts` | new | `seedReadyTemplates` for tests | 2 |
| `Server/src/domains/greetings/holidays.service.ts` | change | Queueing on the ready templates | 2 |
| `Server/src/domains/greetings/greetings.cron.ts` | change | `runGreetingsTick` passes the sender name on | 2 |
| `Server/src/domains/greetings/holidays.service.test.ts` | change | Custom-message tests on ready templates | 2 |
| `Server/src/domains/dashboard/messages.steps.ts` | change | Submit, test and approve on the ready templates | 3 |
| `Server/src/domains/greetings/custom-text.ts` | change | Keeps `adFooter` only | 4 |
| `Server/src/domains/greetings/custom-templates.test.ts` | change | Drops the per-message text tests | 4 |
| `Server/src/domains/greetings/messages.safety.test.ts` | change | A custom message on a ready template; `ready-templates.ts` in the code check | 4 |
| `Server/src/domains/greetings/outbox.repository.test.ts` | change | Ready templates and two values | 4 |
| `Server/src/domains/greetings/outbox.sender.test.ts` | change | Ready templates and two values | 4 |

The server builds or reads the DTO's `ad` in only two places: `MessageDto.ad` and the line in `getMessage` (`messages.service.ts:92` and `:313`). One routes test also reads it (`messages.routes.test.ts:212`). `Server/sandbox/` has none.

## Choices this plan makes inside the contract

- **The sender name reaches the queue as a parameter:**
  - `queueDueCampaigns(db, now, senderName)`.
  - `runGreetingsTick(deps, senderName = env.MESSAGES_SENDER_NAME)`.

  `SenderDeps` gains no field: `Server/sandbox/sending.ts` builds one, and it is out of scope and typechecked.
- **`messages.body` is `readyFilledBody(isAd, MESSAGES_SENDER_NAME, params)`**, the contract's helper, not the stored template body. The two differ only if the sender name changes after the templates were made, and that would need `ready_v2_*` wording anyway.
- **Custom messages check their text in `messages.steps.ts`**, using `readyText` and `toTemplate(...).tokens`:
  - not with `templateProblem`, which holiday and birthday greetings keep, starts and ends checks included;
  - not in `custom-text.ts`, which `ready-templates.ts` imports, so it would make an import cycle.
- **Submit checks in this order:**
  - `WHATSAPP_NOT_CONNECTED`, `WRONG_STAGE`, `EMPTY_MESSAGE`, `TOO_LONG`, `EMPTY_AUDIENCE`, `PLACEHOLDER_NOT_ALLOWED`;
  - then `READY_TEMPLATES_MISSING` / `READY_TEMPLATE_UNUSABLE`;
  - then `CHANGED_MEANWHILE`.

  The first part is the order the dashboard plan's demo uses.
- **The claim guards more than the contract lists:** `t.purpose = 'ready'`, `t.ready_ad = c.is_ad`, the header kind, and `t.status IN ('APPROVED', 'PENDING', 'IN_APPEAL')`.
  - Without the status guard, a REJECTED verdict landing between the read and the claim would leave the message in review on a rejected template for good.
  - That rare case answers `CHANGED_MEANWHILE`. Pressing again gives `READY_TEMPLATE_UNUSABLE`.
- **Submit's `CHANGED_MEANWHILE` now says "The message changed meanwhile; look at it again"**, the approval's wording, because there is no per-message review to "send again". The code is unchanged.
- **`dropLeftovers` still calls `discardTemplate` after an edit or a delete.** The foundation makes it refuse ready templates; Task 3 checks that the 8 survive edits, here and at the fake Zernio.
- **`customTemplateText` and `AD_LINE` are deleted**, since nothing uses them after Tasks 2 and 3. `adFooter` stays, because `ready-templates.ts` uses it. `submitTemplate`'s header and footer options stay, though only a test passes them now.
- **The test's values:**
  - `{{1}}` is `READY_SAMPLE_NAME`.
  - `{שם הקבוצה}` is the trip's name, falling back to `TEMPLATE_EXAMPLES.groupName` as today.
  - The file is the message's own (`row.media_token`), never the template's sample.
- **The server's stage for `in-review` stays `"review"`.** The dashboard plan maps it to its Approve step.

---

### Task 1: The message's frame, the 800-character limit, and the content time

**Files:**
- Modify: `Server/src/domains/dashboard/messages.service.ts`:
  - `:4` (import), `:14-19` (doc)
  - `:91-92` (`MessageDto.ad`), `:133-134` (`senderName` doc)
  - `:173`, `:177` (`MessageRow`), `:194-195` (`MESSAGE_SELECT`)
  - `:297-300` (`testedBy`), `:313` (`getMessage`), `:436` (doc)
  - `:455-456` (`createMessage`), `:473-476` and `:527` (`updateMessage`), `:560` and `:583-584` (`attachMedia`)
- Modify: `Server/src/domains/dashboard/dashboard.validator.ts:5` (import) and `:181-193` (the two schemas)
- Test: `Server/src/domains/dashboard/messages.routes.test.ts`: line 212, and four new tests at the end of `describe("writing a custom message", …)`

**Interfaces:**
- Consumes (server foundation, exact):
  - `export function readyFrame(isAd: boolean, senderName: string): ReadyFrame` and `export interface ReadyFrame { before: string; after: string; footer: string | null }` from `Server/src/domains/greetings/ready-templates.ts`.
  - `export const READY_TEXT_LIMIT = 800` from the same file.
  - Migration 017's `campaigns.content_at timestamptz NOT NULL DEFAULT now()`.
- Produces:
  - `MessageDto.frame: ReadyFrame`; `MessageDto.ad` no longer exists.
  - `MessageRow.content_at: Date` in place of `template_created_at`, selected by `MESSAGE_SELECT`.
  - `export function testedBy(row: MessageRow, userId: string): boolean`: `row.last_test_by === userId && row.last_test_at !== null && row.last_test_at >= row.content_at`.
  - `campaigns.content_at` = `deps.now()`:
    - in `createMessage`;
    - in `updateMessage` when the text, the advertisement switch or the file changes (its `contentChanged`);
    - in `attachMedia`.
  - `MessagePatchSchema.message` and `AudienceCountSchema.message` are `z.string().max(READY_TEXT_LIMIT)`.

- [ ] **Step 1: Write the failing tests**

In `Server/src/domains/dashboard/messages.routes.test.ts`, in the first test, "starts a draft, saves each part, and counts who it would go to", delete line 212. The new frame test below covers the wording.

```ts
      ad: { firstLine: "פרסומת", footer: "רונית ברש. להסרה השיבו הסר" },
```

Then add these four tests at the end of `describe("writing a custom message", …)`, after the test "shows and changes people only for roles that see them, and is closed to roles without greetings" (before the block's closing `});`). The file already has everything they use.

```ts
  it("frames the text in the chosen wording: an advertisement, or a plain update", async () => {
    const draft = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
    expect(draft).not.toHaveProperty("ad");
    expect(draft.frame).toEqual({
      before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
      after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    const plain = (await post(shira, `/messages/${draft.id}`, { isAd: false }).expect(200)).body.data;
    expect(plain.frame).toEqual({
      before: "שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:",
      after: "לשאלות אפשר להשיב להודעה הזאת.",
      footer: null,
    });
  });

  it("takes up to 800 characters of text, in the editor and in its live count", async () => {
    const { id } = (await post(shira, "/messages", { title: "הודעה ארוכה" }).expect(201)).body.data;
    expect((await post(shira, `/messages/${id}`, { message: "א".repeat(800) }).expect(200)).body.data.message).toHaveLength(800);
    expect((await post(shira, `/messages/${id}`, { message: "א".repeat(801) }).expect(400)).body.code).toBe("VALIDATION_ERROR");
    const count = await post(shira, "/messages/audience-count", { audience: { ...NOBODY, allCustomers: true }, message: "א".repeat(801) }).expect(400);
    expect(count.body.code).toBe("VALIDATION_ERROR");
  });

  it("records when the text, the advertisement switch or the file last changed", async () => {
    const contentAt = async (id: string) =>
      (await db.query<{ content_at: Date }>("SELECT content_at FROM campaigns WHERE id = $1", [id])).rows[0]!.content_at.toISOString();
    const later = () => {
      clock = new Date(clock.getTime() + 60_000);
    };
    const created = clock.toISOString();
    const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
    expect(await contentAt(id)).toBe(created);

    // The title, the people and the time aren't what WhatsApp gets.
    later();
    await post(shira, `/messages/${id}`, { title: "עדכון 2", audience: { ...NOBODY, customerIds: [sara] }, sendAt: "2026-12-09T08:00:00.000Z" }).expect(200);
    expect(await contentAt(id)).toBe(created);

    // The text, the switch, a new file and taking the file off are.
    for (const change of [{ message: "הטיסה זזה ל-10:00" }, { isAd: false }]) {
      later();
      await post(shira, `/messages/${id}`, change).expect(200);
      expect(await contentAt(id)).toBe(clock.toISOString());
    }
    later();
    await upload(shira, id, PNG, "image/png").expect(200);
    expect(await contentAt(id)).toBe(clock.toISOString());
    later();
    await post(shira, `/messages/${id}`, { removeMedia: true }).expect(200);
    expect(await contentAt(id)).toBe(clock.toISOString());
  });

  it("counts a test toward approval only when it went after the text, the switch or the file last changed", async () => {
    const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון" }).expect(200);
    const testedByYou = async (who: Person) => (await get(who, `/messages/${id}`).expect(200)).body.data.testedByYou;
    // A test that reached Ronit a minute later ("sending a custom message" sends them for real).
    clock = new Date(clock.getTime() + 60_000);
    await db.query("UPDATE campaigns SET last_test_at = $2, last_test_by = $3 WHERE id = $1", [id, clock, ronit.id]);
    expect(await testedByYou(ronit)).toBe(true);
    expect(await testedByYou(shira)).toBe(false);

    // New people or a new time keep it; a new text doesn't.
    clock = new Date(clock.getTime() + 60_000);
    await post(ronit, `/messages/${id}`, { audience: { ...NOBODY, customerIds: [sara] }, sendAt: "2026-12-09T08:00:00.000Z" }).expect(200);
    expect(await testedByYou(ronit)).toBe(true);
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון חדש" }).expect(200);
    expect(await testedByYou(ronit)).toBe(false);
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd Server && npx vitest run src/domains/dashboard/messages.routes.test.ts`
Expected: FAIL, 4 failed and 23 passed:
- "frames the text…" fails on `not.toHaveProperty("ad")`.
- "takes up to 800 characters…" fails with `expected 400 "Bad Request", got 200 "OK"`.
- "records when…" fails: `content_at` is the database's own time (the column's default), not `2026-12-08T10:00:00.000Z`.
- "counts a test…" fails with `expected false to be true`, because `testedBy` still looks for the template's creation time.

- [ ] **Step 3: Write the DTO, the content time and the rule in `messages.service.ts`**

In `Server/src/domains/dashboard/messages.service.ts`:

1. Replace the import on line 4 and keep the rest of the import block, so lines 3-9 read:

```ts
import { EMPTY_AUDIENCE, resolveAudience, singleGroupId, type Audience, type AudienceLeadStatus, type LeftOut } from "../greetings/audience.js";
import { MESSAGE_TOKENS } from "../greetings/greetings.tokens.js";
import { MediaError, removeMediaIfUnused, storeMedia, type FileProblem, type MediaKind, type MediaRow, type MediaType } from "../greetings/message-media.js";
import { isQuietTime, quietEndsAt } from "../greetings/quiet-times.js";
import { readyFrame, type ReadyFrame } from "../greetings/ready-templates.js";
import { discardTemplate } from "../greetings/whatsapp-templates.js";
import type { TemplateStatus, ZernioClient } from "../greetings/zernio.client.js";
```

2. Replace the file's doc comment (lines 14-19) with:

```ts
/**
 * Custom messages on the dashboard: the office's own WhatsApp text, with an optional picture, video
 * or PDF, to people it picks. A custom message is a campaigns row with kind 'custom'. This file reads
 * and changes them; messages.steps.ts moves them on to approval on a ready template, tests, approves,
 * stops and sends again.
 * Specs: docs/superpowers/specs/2026-12-10-custom-messages-design.md, docs/superpowers/specs/2026-12-17-ready-templates-design.md
 */
```

3. In `MessageDto`, replace lines 91-92:

```ts
  /** The advertisement's two lines, shown in the editor and never edited there. */
  ad: { firstLine: string; footer: string };
```

with:

```ts
  /** The ready template's wording around the text, for the editor's preview: the lines before and after it, and the footer. */
  frame: ReadyFrame;
```

4. In `MessagesDeps`, replace lines 133-134:

```ts
  /** The advertisement footer's sender (MESSAGES_SENDER_NAME). */
  senderName: string;
```

with:

```ts
  /** The sender the ready templates' wording and the advertisement footer name (MESSAGES_SENDER_NAME). */
  senderName: string;
```

5. In `MessageRow`, delete line 173:

```ts
  template_created_at: Date | null;
```

and after `updated_at: Date;` (line 177 before the deletion) add:

```ts
  /** When the text, the advertisement switch or the file last changed: only a test sent since counts. */
  content_at: Date;
```

6. In `MESSAGE_SELECT`, replace lines 194-195:

```ts
    c.template_name, t.status AS template_status, t.reason AS template_reason, t.created_at AS template_created_at,
    c.approved_at, c.approved_by, c.saved_by, c.updated_at, c.last_test_at, c.last_test_by, c.stopped_at, c.stopped_by,
```

with:

```ts
    c.template_name, t.status AS template_status, t.reason AS template_reason,
    c.approved_at, c.approved_by, c.saved_by, c.updated_at, c.content_at, c.last_test_at, c.last_test_by, c.stopped_at, c.stopped_by,
```

7. Replace `testedBy` with its doc comment (lines 297-300):

```ts
/** Someone may approve only once a test went to them after the text, the file and the advertisement switch last changed. */
export function testedBy(row: MessageRow, userId: string): boolean {
  return row.last_test_by === userId && row.last_test_at !== null && row.last_test_at >= row.content_at;
}
```

8. In `getMessage`, replace line 313:

```ts
    ad: { firstLine: AD_LINE, footer: adFooter(deps.senderName) },
```

with:

```ts
    frame: readyFrame(row.is_ad, deps.senderName),
```

9. Replace `dropLeftovers`' doc comment (line 436):

```ts
/** After a change: the old text's template (at WhatsApp too), and a file nothing uses any more. */
```

with:

```ts
/**
 * After a change: the template it had, if nothing uses it any more (discardTemplate never deletes a ready one), and a
 * file nothing uses any more.
 */
```

10. In `createMessage`, replace the statement's two SQL lines (455-456):

```ts
    `INSERT INTO campaigns (kind, title, message, audience_kind, audience_customer_ids, audience_lead_ids, saved_by, created_at, updated_at)
     VALUES ('custom', $1, '', 'mixed', $2::uuid[], $3::uuid[], $4, $5, $5) RETURNING id`,
```

with:

```ts
    `INSERT INTO campaigns (kind, title, message, audience_kind, audience_customer_ids, audience_lead_ids, saved_by, created_at, updated_at, content_at)
     VALUES ('custom', $1, '', 'mixed', $2::uuid[], $3::uuid[], $4, $5, $5, $5) RETURNING id`,
```

11. Replace `updateMessage`'s doc comment (lines 473-476):

```ts
/**
 * Saves the editor. What WhatsApp reviews (the text, the advertisement switch, the file) going new
 * sends it back to writing. New people or a new time after approval send it back to approval.
 */
```

with:

```ts
/**
 * Saves the editor. What WhatsApp gets (the text, the advertisement switch, the file) going new sends it back to
 * writing and records when (content_at): a test from before no longer counts. New people or a new time after
 * approval send it back to approval.
 */
```

and in its `UPDATE`, replace line 527:

```ts
         saved_by = $14, updated_at = $15
```

with:

```ts
         content_at = CASE WHEN $13 THEN $15 ELSE content_at END,
         saved_by = $14, updated_at = $15
```

(`$13` is `contentChanged` and `$15` is `now`, as the parameter list already has them.)

12. Replace `attachMedia`'s doc comment (line 560):

```ts
/** Attaches a file, in place of any file it had. The message goes back to writing: WhatsApp reviews the file too. */
```

with:

```ts
/** Attaches a file, in place of any file it had. The message goes back to writing: WhatsApp gets the file too, so it needs a new test. */
```

and in its `UPDATE`, replace lines 583-584:

```ts
        `UPDATE campaigns SET media_id = $2, status = 'draft', template_name = NULL, approved_at = NULL, approved_by = NULL,
           saved_by = $3, updated_at = $4
```

with:

```ts
        `UPDATE campaigns SET media_id = $2, status = 'draft', template_name = NULL, approved_at = NULL, approved_by = NULL,
           saved_by = $3, updated_at = $4, content_at = $4
```

- [ ] **Step 4: Limit the text to 800 characters in the validator**

In `Server/src/domains/dashboard/dashboard.validator.ts`, add after the import on line 5 (`import { LEAD_STATUSES as AUDIENCE_LEAD_STATUSES } from "../greetings/audience.js";`):

```ts
import { READY_TEXT_LIMIT } from "../greetings/ready-templates.js";
```

and replace lines 181-193 (the doc comment, `MessagePatchSchema` and `AudienceCountSchema`) with:

```ts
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
```

(The validator reads `READY_TEXT_LIMIT` when it loads. That is safe: no module that `ready-templates.ts` imports, directly or not, imports dashboard code.)

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd Server && npx vitest run src/domains/dashboard/messages.routes.test.ts`
Expected: PASS, 27 tests.

- [ ] **Step 6: Typecheck**

Run: `cd Server && npm run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add Server/src/domains/dashboard/messages.service.ts Server/src/domains/dashboard/dashboard.validator.ts Server/src/domains/dashboard/messages.routes.test.ts
git commit -m "Give a custom message its ready template's frame, an 800-character limit and the time its content last changed

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Queueing on the ready templates

**Files:**
- Create: `Server/src/domains/greetings/ready-templates.fixture.ts`
- Modify: `Server/src/domains/greetings/holidays.service.ts` (the whole file)
- Modify: `Server/src/domains/greetings/greetings.cron.ts:16-21` (`runGreetingsTick`'s doc comment, signature and first line)
- Test: `Server/src/domains/greetings/holidays.service.test.ts` (the whole file)

**Interfaces:**
- Consumes:
  - Server foundation, from `./ready-templates.js`:
    - `READY_VARIANTS: readonly ReadyVariant[]` and `readyTemplateName(variant: ReadyVariant): string`;
    - `readyBody(isAd: boolean, senderName: string): string` and `readyFooter(isAd: boolean, senderName: string): string | null`;
    - `readyParams(firstName: string | null | undefined, filledText: string): [string, string] | null`;
    - `readyFilledBody(isAd: boolean, senderName: string, params: readonly [string, string]): string`.
  - Server foundation, schema: migration 017's `whatsapp_templates.ready_ad` and purpose `'ready'`.
  - Existing:
    - from `./whatsapp-templates.js`: `TEMPLATE_BODY_LIMIT` (1024), `templateParams(tokens, values): string[] | null`, and `type TemplatePurpose` (it has `"ready"` since the foundation);
    - from `./greetings.tokens.js`: `fillMessage(template, values)` and `MESSAGE_TOKENS.firstName` (`"{שם פרטי}"`);
    - from `./message-media.js`: `type MediaKind`;
    - from `./zernio.client.js`: `type TemplateStatus`;
    - `env.MESSAGES_SENDER_NAME`.
- Produces:
  - `Server/src/domains/greetings/ready-templates.fixture.ts`: `export async function seedReadyTemplates(db: Queryable, status: TemplateStatus = "APPROVED", senderName = "רונית ברש"): Promise<string[]>`.
    - It inserts the 8 rows as the 5-minute job records them: purpose `'ready'`, `ready_ad`, `header_kind`, `footer`, `tokens '{}'`, `source_text` = `body` = `readyBody`, all with `status`. `header_media_id` stays NULL.
    - It returns their names in `READY_VARIANTS` order. Tasks 3 and 4 use it.
  - `export async function queueDueCampaigns(db: Db, now: Date, senderName: string): Promise<number>`.
  - `export async function runGreetingsTick(deps: SenderDeps, senderName = env.MESSAGES_SENDER_NAME): Promise<void>`.
  - A queued custom message's `messages` row has:
    - `template_name`: the ready template;
    - `template_params`: `[first name or "רב", the text filled and flattened]`;
    - `body`: `readyFilledBody(is_ad, senderName, params)`.

    It is `skipped` with failure `'too-long'` when that body passes 1,024 characters, and `'missing-value'` when the text fills to nothing.
  - A scheduled custom message whose approved template isn't the ready one for its wording and file kind goes back to `draft`, with the existing warning.

- [ ] **Step 1: Add the test fixture**

Create `Server/src/domains/greetings/ready-templates.fixture.ts`:

```ts
import type { Queryable } from "../../config/pg.js";
import { READY_VARIANTS, readyBody, readyFooter, readyTemplateName } from "./ready-templates.js";
import type { TemplateStatus } from "./zernio.client.js";

/**
 * For tests: the 8 ready templates as the 5-minute job records them, all with one verdict from Meta, without Zernio
 * and without the sample files (header_media_id stays empty). Returns their names, in READY_VARIANTS order.
 */
export async function seedReadyTemplates(db: Queryable, status: TemplateStatus = "APPROVED", senderName = "רונית ברש"): Promise<string[]> {
  const names: string[] = [];
  for (const variant of READY_VARIANTS) {
    const name = readyTemplateName(variant);
    const body = readyBody(variant.isAd, senderName);
    await db.query(
      `INSERT INTO whatsapp_templates (name, language, purpose, ready_ad, source_text, body, tokens, status, header_kind, footer)
       VALUES ($1, 'he', 'ready', $2, $3, $3, '{}', $4, $5, $6)`,
      [name, variant.isAd, body, status, variant.kind, readyFooter(variant.isAd, senderName)],
    );
    names.push(name);
  }
  return names;
}
```

- [ ] **Step 2: Write the failing tests**

Replace the whole of `Server/src/domains/greetings/holidays.service.test.ts` with the following. The holiday tests are as before, with `SENDER` passed. The custom-message tests are new.

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { EMPTY_AUDIENCE, type Audience } from "./audience.js";
import { completeFinishedCampaigns, queueDueCampaigns } from "./holidays.service.js";
import type { MediaKind } from "./message-media.js";
import { seedReadyTemplates } from "./ready-templates.fixture.js";
import { readyTemplateName } from "./ready-templates.js";
import { toTemplate } from "./whatsapp-templates.js";

// Hanukkah eve, 4 December 2026, 16:00 in Israel.
const NOW = new Date("2026-12-04T14:00:00Z");
/** The ready templates' sender (MESSAGES_SENDER_NAME). */
const SENDER = "רונית ברש";

let db: TestDb;

async function addCustomer(firstName: string, phone: string | null, optOut = false): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO customers (first_name, last_name, phone, greetings_opt_out) VALUES ($1, 'כהן', $2, $3) RETURNING id",
    [firstName, phone, optOut],
  );
  return rows[0]!.id;
}

async function addCampaign(options: {
  holiday?: string;
  message?: string;
  status?: string;
  sendAt?: Date;
  rate?: [number, number];
  groupIds?: string[];
  /** Its text approved on WhatsApp, as every greeting Ronit approves is. False: no template for it. */
  reviewed?: boolean;
}): Promise<string> {
  const [messages, everyMinutes] = options.rate ?? [50, 10];
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message, audience_kind, audience_group_ids, rate_messages, rate_every_minutes, status)
     VALUES ($8, 5787, '2026-12-04', $1, $2, $3, $4::uuid[], $5, $6, $7)
     RETURNING id`,
    [
      options.sendAt ?? new Date(NOW.getTime() - 60_000),
      options.message ?? "חג אורים שמח {שם פרטי}",
      options.groupIds ? "groups" : "all",
      options.groupIds ?? [],
      messages,
      everyMinutes,
      options.status ?? "scheduled",
      options.holiday ?? "hanukkah",
    ],
  );
  const id = rows[0]!.id;
  if (options.reviewed !== false) {
    const text = options.message ?? "חג אורים שמח {שם פרטי}";
    const { body, tokens } = toTemplate(text);
    await db.query(
      `INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, tokens, status) VALUES ($1, 'he', 'holiday', $2, $3, $4, 'APPROVED')`,
      [`t_${id.replace(/-/g, "")}`, text, body, tokens],
    );
    await db.query("UPDATE campaigns SET template_name = $2 WHERE id = $1", [id, `t_${id.replace(/-/g, "")}`]);
  }
  return id;
}

/** A scheduled custom message as approval leaves it: on the ready template for its wording and file, or on `template`. */
async function addCustomMessage(
  options: { message?: string; isAd?: boolean; audience?: Partial<Audience>; media?: { id: string; kind: MediaKind }; template?: string } = {},
): Promise<string> {
  const message = options.message ?? "{שם פרטי}, נפתחה טיסה חדשה לאומן";
  const isAd = options.isAd ?? true;
  const audience: Audience = { ...EMPTY_AUDIENCE, allCustomers: true, ...options.audience };
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO campaigns (kind, title, message, is_ad, media_id, audience_kind, audience_all_customers, audience_group_ids,
       audience_lead_statuses, audience_customer_ids, audience_lead_ids, send_at, status, template_name)
     VALUES ('custom', 'טיסה חדשה', $1, $2, $3, 'mixed', $4, $5::uuid[], $6::text[], $7::uuid[], $8::uuid[], $9, 'scheduled', $10) RETURNING id`,
    [
      message,
      isAd,
      options.media?.id ?? null,
      audience.allCustomers,
      audience.groupIds,
      audience.leadStatuses,
      audience.customerIds,
      audience.leadIds,
      new Date(NOW.getTime() - 60_000),
      options.template ?? readyTemplateName({ isAd, kind: options.media?.kind ?? null }),
    ],
  );
  return rows[0]!.id;
}

const MEDIA_TYPES: Record<MediaKind, string> = { image: "image/png", video: "video/mp4", document: "application/pdf" };
let mediaCount = 0;
async function addMedia(kind: MediaKind = "image"): Promise<{ id: string; kind: MediaKind }> {
  mediaCount += 1;
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ($1, $2, $3, 'x', 10) RETURNING id",
    [`token-${mediaCount}`, kind, MEDIA_TYPES[kind]],
  );
  return { id: rows[0]!.id, kind };
}

async function messages() {
  const { rows } = await db.query<{ body: string; send_at: Date; status: string }>(
    "SELECT body, send_at, status FROM messages ORDER BY send_at, body",
  );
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
  // The 5-minute job made the ready templates, and Meta approved them.
  await seedReadyTemplates(db);
});

describe("queueDueCampaigns", () => {
  it("queues one message per recipient, staggered at the campaign's rate", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    await addCustomer("גילה", "972503333333");
    const campaignId = await addCampaign({ rate: [2, 10] });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(3);

    const queued = await messages();
    expect(queued.map((message) => message.body)).toEqual(["חג אורים שמח אביגיל", "חג אורים שמח בתיה", "חג אורים שמח גילה"]);
    expect(queued.map((message) => message.send_at.toISOString())).toEqual([
      "2026-12-04T14:00:00.000Z",
      "2026-12-04T14:00:00.000Z",
      "2026-12-04T14:10:00.000Z",
    ]);
    const { rows } = await db.query("SELECT status FROM campaigns WHERE id = $1", [campaignId]);
    expect(rows).toEqual([{ status: "sending" }]);
  });

  it("queues a campaign only once", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCampaign({});
    await queueDueCampaigns(db, NOW, SENDER);
    expect(await queueDueCampaigns(db, new Date(NOW.getTime() + 60_000), SENDER)).toBe(0);
  });

  it("leaves a campaign that isn't approved or isn't due yet", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCampaign({ status: "awaiting-approval" });
    await addCampaign({ holiday: "tuBishvat", sendAt: new Date(NOW.getTime() + 60_000) });
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(0);
  });

  it("sends to the chosen groups only, naming the group", async () => {
    const inGroup = await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO groups (name, kind, starts_on) VALUES ('אומן · חנוכה', 'flight', '2026-12-06') RETURNING id",
    );
    const groupId = rows[0]!.id;
    await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [groupId, inGroup]);
    await addCampaign({ groupIds: [groupId], message: "{שם פרטי}, נתראה ב{שם הקבוצה}" });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    expect((await messages()).map((message) => message.body)).toEqual(["אביגיל, נתראה באומן · חנוכה"]);
  });

  it("skips customers without a phone or who opted out", async () => {
    await addCustomer("אביגיל", null);
    await addCustomer("בתיה", "972502222222", true);
    await addCampaign({});
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(0);
  });

  it("sends each message as the approved template, with its values", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCampaign({});
    await queueDueCampaigns(db, NOW, SENDER);
    const { rows } = await db.query<{ template_language: string; template_params: string[] }>("SELECT template_language, template_params FROM messages");
    expect(rows).toEqual([{ template_language: "he", template_params: ["אביגיל"] }]);
  });

  it("sends nothing whose text WhatsApp hasn't approved, and puts the greeting back to writing", async () => {
    await addCustomer("אביגיל", "972501111111");
    const unreviewed = await addCampaign({ reviewed: false });
    const changed = await addCampaign({ holiday: "tuBishvat" });
    // Its text changed after the review, behind the dashboard's back.
    await db.query("UPDATE campaigns SET message = 'חג אילנות שמח {שם פרטי}!' WHERE id = $1", [changed]);
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(0);
    const { rows } = await db.query<{ id: string; status: string }>("SELECT id, status FROM campaigns ORDER BY id");
    expect(rows.map((row) => row.status)).toEqual(["draft", "draft"]);
    expect(rows.map((row) => row.id).sort()).toEqual([unreviewed, changed].sort());
  });
});

describe("completeFinishedCampaigns", () => {
  it("completes a campaign once nothing is left to send", async () => {
    await addCustomer("אביגיל", "972501111111");
    const campaignId = await addCampaign({});
    await queueDueCampaigns(db, NOW, SENDER);

    expect(await completeFinishedCampaigns(db, NOW)).toBe(0);
    await db.query("UPDATE messages SET status = 'sent'");
    expect(await completeFinishedCampaigns(db, NOW)).toBe(1);
    const { rows } = await db.query("SELECT status FROM campaigns WHERE id = $1", [campaignId]);
    expect(rows).toEqual([{ status: "completed" }]);
  });
});

describe("queueing a custom message", () => {
  it("queues one message per number on the ready template, with the first name, the filled text and the file", async () => {
    await addCustomer("אביגיל", "0501111111");
    // The same number written another way, on a newer card: one message, by the older card's name.
    const newer = await addCustomer("בתיה", "972501111111");
    await db.query("UPDATE customers SET created_at = created_at + interval '1 minute' WHERE id = $1", [newer]);
    await addCustomer("גילה", "972503333333");
    const media = await addMedia("image");
    const id = await addCustomMessage({ media });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(2);
    const { rows } = await db.query(
      `SELECT kind, dedup_key, to_phone, body, template_name, template_language, template_params, media_id, status, failure
       FROM messages ORDER BY send_at, to_phone`,
    );
    expect(rows).toEqual([
      {
        kind: "custom",
        dedup_key: `custom:${id}:972501111111`,
        to_phone: "972501111111",
        body: "פרסומת\nשלום אביגיל, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\nאביגיל, נפתחה טיסה חדשה לאומן\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
        template_name: "ready_v1_ad_image",
        template_language: "he",
        template_params: ["אביגיל", "אביגיל, נפתחה טיסה חדשה לאומן"],
        media_id: media.id,
        status: "queued",
        failure: null,
      },
      {
        kind: "custom",
        dedup_key: `custom:${id}:972503333333`,
        to_phone: "972503333333",
        body: "פרסומת\nשלום גילה, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\nגילה, נפתחה טיסה חדשה לאומן\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
        template_name: "ready_v1_ad_image",
        template_language: "he",
        template_params: ["גילה", "גילה, נפתחה טיסה חדשה לאומן"],
        media_id: media.id,
        status: "queued",
        failure: null,
      },
    ]);
    expect(await queueDueCampaigns(db, new Date(NOW.getTime() + 60_000), SENDER)).toBe(0);
  });

  it("fills the trip's name, and greets someone without a first name with רב when the text doesn't use one", async () => {
    const member = await addCustomer("אביגיל", "972501111111");
    const nameless = await addCustomer(" ", "972502222222");
    await addCustomer("בתיה", "972503333333");
    const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind) VALUES ('אומן ראש השנה', 'flight') RETURNING id");
    for (const customerId of [member, nameless]) {
      await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [rows[0]!.id, customerId]);
    }
    await addCustomMessage({ message: "מחכים לך ב{שם הקבוצה}!", isAd: false, audience: { allCustomers: false, groupIds: [rows[0]!.id] } });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(2);
    const { rows: queued } = await db.query("SELECT to_phone, body, template_name, template_params FROM messages ORDER BY to_phone");
    expect(queued).toEqual([
      {
        to_phone: "972501111111",
        body: "שלום אביגיל, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\nמחכים לך באומן ראש השנה!\nלשאלות אפשר להשיב להודעה הזאת.",
        template_name: "ready_v1_plain_text",
        template_params: ["אביגיל", "מחכים לך באומן ראש השנה!"],
      },
      {
        to_phone: "972502222222",
        body: "שלום רב, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\nמחכים לך באומן ראש השנה!\nלשאלות אפשר להשיב להודעה הזאת.",
        template_name: "ready_v1_plain_text",
        template_params: ["רב", "מחכים לך באומן ראש השנה!"],
      },
    ]);
  });

  it("leaves out someone without a first name when the text uses one", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCustomer(" ", "972502222222");
    await addCustomMessage();
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });

  it("skips a message that would pass WhatsApp's 1,024 characters, which only a very long name does", async () => {
    await addCustomer("גילה", "972501111111");
    await addCustomer("ש".repeat(60), "972502222222");
    await addCustomer("ש".repeat(70), "972503333333");
    // 800 characters: the most the editor takes.
    await addCustomMessage({ message: `{שם פרטי}, ${"א".repeat(789)}` });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(3);
    const { rows } = await db.query<{ to_phone: string; body: string; template_params: string[] | null; status: string; failure: string | null }>(
      "SELECT to_phone, body, template_params, status, failure FROM messages ORDER BY to_phone",
    );
    expect(rows.map(({ body, template_params, ...row }) => ({ ...row, length: body.length, params: template_params?.length ?? null }))).toEqual([
      { to_phone: "972501111111", status: "queued", failure: null, length: 902, params: 2 },
      { to_phone: "972502222222", status: "queued", failure: null, length: 1014, params: 2 },
      { to_phone: "972503333333", status: "skipped", failure: "too-long", length: 1034, params: null },
    ]);
  });

  it("sends back to writing a message whose template isn't the approved ready one for its wording and file", async () => {
    await addCustomer("אביגיל", "972501111111");
    // An old message's own template, approved before the ready templates.
    await db.query(
      "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, tokens, status) VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x', '{}', 'APPROVED')",
    );
    const fine = await addCustomMessage();
    const otherWording = await addCustomMessage({ template: "ready_v1_plain_text" });
    const otherFile = await addCustomMessage({ media: await addMedia("video"), template: "ready_v1_ad_text" });
    const fileGone = await addCustomMessage({ template: "ready_v1_ad_image" });
    const ownTemplate = await addCustomMessage({ template: "message_aaaaaa" });
    // Meta paused the video version after the message was approved.
    const paused = await addCustomMessage({ media: await addMedia("video") });
    await db.query("UPDATE whatsapp_templates SET status = 'PAUSED' WHERE name = 'ready_v1_ad_video'");

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    const { rows } = await db.query<{ id: string; status: string }>("SELECT id, status FROM campaigns");
    const statusOf = new Map(rows.map((row) => [row.id, row.status]));
    expect(statusOf.get(fine)).toBe("sending");
    for (const id of [otherWording, otherFile, fileGone, ownTemplate, paused]) expect(statusOf.get(id)).toBe("draft");
  });
});

describe("opt-outs and numbers in holiday greetings", () => {
  it("skips numbers on the opt-out list, and writes every number as digits with the country code", async () => {
    await addCustomer("אביגיל", "050-111-1111");
    await addCustomer("בתיה", "972502222222");
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972502222222', 'replied-stop')");
    await addCampaign({});

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });

  it("skips a landline card", async () => {
    await addCustomer("אביגיל", "02-1234567");
    await addCampaign({});
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(0);
  });

  it("leaves an opted-out number out of a custom message", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972502222222', 'replied-stop')");
    await addCustomMessage({});
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd Server && npx vitest run src/domains/greetings/holidays.service.test.ts`
Expected: FAIL, 6 failed and 10 passed. The holiday tests pass. All 5 tests in "queueing a custom message", and "leaves an opted-out number out of a custom message", fail with numbers like `expected 0 to be 2`. Today's queue compares a custom message's text with the template's `source_text`, which a ready template never matches, so every custom message goes back to writing.

- [ ] **Step 4: Queue custom messages on the ready templates**

Replace the whole of `Server/src/domains/greetings/holidays.service.ts` with:

```ts
import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { resolveAudience, singleGroupId, type Audience, type AudienceLeadStatus } from "./audience.js";
import { fillMessage, MESSAGE_TOKENS, type MessageToken } from "./greetings.tokens.js";
import type { MediaKind } from "./message-media.js";
import { isMessageable, numberOf } from "./numbers.js";
import { optedOutNumbers } from "./opt-outs.js";
import { readyFilledBody, readyParams } from "./ready-templates.js";
import { TEMPLATE_BODY_LIMIT, templateParams, type TemplatePurpose } from "./whatsapp-templates.js";

interface CampaignRow {
  id: string;
  kind: "holiday" | "custom";
  message: string;
  is_ad: boolean;
  media_id: string | null;
  /** A custom message's file kind; null without a file. */
  media_kind: MediaKind | null;
  audience_kind: "all" | "groups" | "mixed";
  audience_group_ids: string[];
  audience_all_customers: boolean;
  audience_lead_statuses: AudienceLeadStatus[];
  audience_customer_ids: string[];
  audience_lead_ids: string[];
  rate_messages: number;
  rate_every_minutes: number;
  /** Its WhatsApp template while Meta approves it; null when there's none (the queue then puts it back to writing). */
  template_name: string | null;
  template_language: string | null;
  template_tokens: MessageToken[] | null;
  template_source: string | null;
  template_purpose: TemplatePurpose | null;
  /** A ready template's wording: true for the advertisement. */
  template_ready_ad: boolean | null;
  template_header_kind: MediaKind | null;
}

/** One message to queue: its number, the values for its placeholders, and whose card it is. */
interface Outgoing {
  dedupKey: string;
  phone: string;
  values: { firstName: string; groupName: string };
  customerId: string | null;
  leadId: string | null;
}

/** One person's message: what they get (the history keeps it), the template's values, and why it's skipped, if it is. */
interface Filled {
  body: string;
  params: string[] | null;
  failure: "missing-value" | "too-long" | null;
}

/**
 * Queues every scheduled campaign whose send time has come, holiday greetings and custom messages
 * alike: one message per recipient, staggered at the campaign's rate (50 every 10 minutes by
 * default), then moves the campaign to 'sending'. senderName (MESSAGES_SENDER_NAME) is the ready
 * templates' sender, for the history of what each custom message said. Returns how many messages it queued.
 */
export async function queueDueCampaigns(db: Db, now: Date, senderName: string): Promise<number> {
  const { rows: due } = await db.query<{ id: string }>(
    "SELECT id FROM campaigns WHERE status = 'scheduled' AND send_at <= $1 ORDER BY send_at",
    [now],
  );
  let queued = 0;
  for (const { id } of due) queued += await db.transaction((tx) => queueCampaign(tx, id, now, senderName));
  return queued;
}

/**
 * Whether WhatsApp approves what would go out: a greeting's own text, or, for a custom message, the ready template
 * for its wording (advertisement or plain update) and its file's kind.
 */
function approvedNow(campaign: CampaignRow): boolean {
  if (campaign.template_name === null) return false;
  if (campaign.kind === "holiday") return campaign.template_source === campaign.message;
  return (
    campaign.template_purpose === "ready" &&
    campaign.template_ready_ad === campaign.is_ad &&
    campaign.template_header_kind === campaign.media_kind
  );
}

async function queueCampaign(tx: Queryable, campaignId: string, now: Date, senderName: string): Promise<number> {
  // Re-read under a row lock: another run may have queued it in the meantime.
  const { rows: campaigns } = await tx.query<CampaignRow>(
    `SELECT c.id, c.kind, c.message, c.is_ad, c.media_id, x.kind AS media_kind, c.audience_kind,
       c.audience_group_ids::text[] AS audience_group_ids, c.audience_all_customers, c.audience_lead_statuses,
       c.audience_customer_ids::text[] AS audience_customer_ids, c.audience_lead_ids::text[] AS audience_lead_ids,
       c.rate_messages, c.rate_every_minutes,
       t.name AS template_name, t.language AS template_language, t.tokens AS template_tokens, t.source_text AS template_source,
       t.purpose AS template_purpose, t.ready_ad AS template_ready_ad, t.header_kind AS template_header_kind
     FROM campaigns c
     LEFT JOIN whatsapp_templates t ON t.name = c.template_name AND t.status = 'APPROVED'
     LEFT JOIN message_media x ON x.id = c.media_id
     WHERE c.id = $1 AND c.status = 'scheduled' FOR UPDATE OF c`,
    [campaignId],
  );
  const campaign = campaigns[0];
  if (!campaign) return 0;
  // Only what WhatsApp approves goes out. A scheduled campaign without it (Meta paused or disabled the template
  // since, or it changed behind the screens' back) goes back to writing.
  if (!approvedNow(campaign)) {
    await tx.query("UPDATE campaigns SET status = 'draft', approved_at = NULL, approved_by = NULL, updated_at = now() WHERE id = $1", [campaign.id]);
    logger.warn({ campaignId: campaign.id, kind: campaign.kind }, "A scheduled campaign's text isn't approved on WhatsApp now: back to writing");
    return 0;
  }

  const outgoing = campaign.kind === "custom" ? await customRecipients(tx, campaign) : await holidayRecipients(tx, campaign);
  let queued = 0;
  for (const [index, person] of outgoing.entries()) {
    const batch = Math.floor(index / campaign.rate_messages);
    const sendAt = new Date(now.getTime() + batch * campaign.rate_every_minutes * 60_000);
    const filled = campaign.kind === "custom" ? fillCustom(campaign, person.values, senderName) : fillHoliday(campaign, person.values);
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
        filled.body,
        sendAt,
        campaign.template_name,
        campaign.template_language,
        filled.params ? JSON.stringify(filled.params) : null,
        campaign.kind === "custom" ? campaign.media_id : null,
        filled.failure ? "skipped" : "queued",
        filled.failure,
      ],
    );
    queued += rows.length;
  }

  await tx.query("UPDATE campaigns SET status = 'sending', queued_at = $2, updated_at = now() WHERE id = $1", [campaign.id, now]);
  return queued;
}

/** A greeting on its own template: every placeholder a value. Someone without one is skipped, not sent a gap. */
function fillHoliday(campaign: CampaignRow, values: Outgoing["values"]): Filled {
  const params = templateParams(campaign.template_tokens ?? [], values);
  return { body: fillMessage(campaign.message, values), params, failure: params ? null : "missing-value" };
}

/**
 * A custom message on its ready template: {{1}} is the first name, or רב without one, and {{2}} the office's text
 * filled for this person. The history keeps the wording with both values, as the person gets it. A message past
 * WhatsApp's 1,024 characters (only a very long name or trip name gets there) is skipped.
 */
function fillCustom(campaign: CampaignRow, values: Outgoing["values"], senderName: string): Filled {
  const text = fillMessage(campaign.message, values);
  const params = readyParams(values.firstName, text);
  if (!params) return { body: text, params: null, failure: "missing-value" };
  const body = readyFilledBody(campaign.is_ad, senderName, params);
  if (body.length > TEMPLATE_BODY_LIMIT) return { body, params: null, failure: "too-long" };
  return { body, params, failure: null };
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

/**
 * A custom message's audience, once per number; the trip's name when it goes to one trip. Someone without a first
 * name is left out only when the text uses {שם פרטי}: otherwise the greeting says "שלום רב".
 */
async function customRecipients(tx: Queryable, campaign: CampaignRow): Promise<Outgoing[]> {
  const audience: Audience = {
    allCustomers: campaign.audience_all_customers,
    groupIds: campaign.audience_group_ids,
    leadStatuses: campaign.audience_lead_statuses,
    customerIds: campaign.audience_customer_ids,
    leadIds: campaign.audience_lead_ids,
  };
  const { recipients } = await resolveAudience(tx, audience, { needsFirstName: campaign.message.includes(MESSAGE_TOKENS.firstName) });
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

- [ ] **Step 5: Pass the sender name from the minute's run**

In `Server/src/domains/greetings/greetings.cron.ts`, replace `runGreetingsTick`'s doc comment, signature and first line (lines 16-21):

```ts
/**
 * One minute's work: queue campaigns whose time has come, fail sends a dead run left behind, drop
 * holiday and birthday greetings whose day is over, send what's due, and close campaigns with nothing left.
 */
export async function runGreetingsTick(deps: SenderDeps): Promise<void> {
  const queued = await queueDueCampaigns(deps.db, deps.now());
```

with:

```ts
/**
 * One minute's work: queue campaigns whose time has come, fail sends a dead run left behind, drop
 * holiday and birthday greetings whose day is over, send what's due, and close campaigns with nothing left.
 * senderName is the ready templates' sender (MESSAGES_SENDER_NAME), for the history of what each custom message said.
 */
export async function runGreetingsTick(deps: SenderDeps, senderName = env.MESSAGES_SENDER_NAME): Promise<void> {
  const queued = await queueDueCampaigns(deps.db, deps.now(), senderName);
```

`env` is already imported on line 1. `startGreetingsCrons` and `Server/sandbox/sending.ts` keep calling `runGreetingsTick(deps)`.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd Server && npx vitest run src/domains/greetings/holidays.service.test.ts`
Expected: PASS, 16 tests.

Run: `cd Server && npx vitest run src/domains/greetings/greetings.cron.test.ts`
Expected: PASS, 2 tests (the server foundation's file).
- That file replaces `./ready-templates.js` with a stand-in that has only `READY_SAMPLES_DIR` and `runTemplateChecks`. The queue reads its new imports only when a tick runs, which that file never does.
- If it fails with `[vitest] No "readyParams" export is defined on the "./ready-templates.js" mock`, make that mock keep the module's other exports. Replace its `vi.mock("./ready-templates.js", …)` call with:

```ts
vi.mock("./ready-templates.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ready-templates.js")>()),
  READY_SAMPLES_DIR: "/app/public/ready-samples",
  runTemplateChecks: vi.fn(async () => undefined),
}));
```

  Rerun it, and add `Server/src/domains/greetings/greetings.cron.test.ts` to this task's commit.

- [ ] **Step 7: Typecheck**

Run: `cd Server && npm run typecheck`
Expected: no errors. The sandbox's one-argument `runGreetingsTick(deps)` still compiles.

- [ ] **Step 8: See the expected red in the routes file**

Run: `cd Server && npx vitest run src/domains/dashboard/messages.routes.test.ts`
Expected: FAIL, 6 failed and 21 passed. These are exactly the 6 tests that Global Constraints lists:
- "is reviewed with its file, tested, approved, sent and tracked"
- "stops: whatever hasn't gone out is cancelled"
- "sends again to the ones that failed, except where it can't help"
- "sends again only where it can't double-send: not after an uncertain failure"
- "does not send again a send that a restart cut off, which may have gone out"
- "does not offer to send again after a Zernio 502, which may have gone out"

Their message still goes through the old per-message review, and the queue now sends only on a ready template. Task 3 rewrites them. Any other failure here is a bug in this task.

- [ ] **Step 9: Commit**

```bash
git add Server/src/domains/greetings/ready-templates.fixture.ts Server/src/domains/greetings/holidays.service.ts Server/src/domains/greetings/greetings.cron.ts Server/src/domains/greetings/holidays.service.test.ts
git commit -m "Queue custom messages on the ready templates: the first name or רב, the filled text, the wording in the history

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Continue to approval, the test and the approval on the ready templates

**Files:**
- Modify: `Server/src/domains/dashboard/messages.steps.ts:1-204`, from the first import through the end of `approveMessage`. `stopMessage`, `FINAL_FAILURES` and `resendFailed` stay as they are.
- Test: `Server/src/domains/dashboard/messages.routes.test.ts`: its imports, and the whole `describe("sending a custom message", …)` block.

**Interfaces:**
- Consumes:
  - Server foundation, from `../greetings/ready-templates.js`:
    - `readyTemplateFor(db: Queryable, isAd: boolean, kind: MediaKind | null): Promise<{ name: string; status: TemplateStatus } | null>`;
    - `readyText(text: string): string` and `readyParams(firstName, filledText): [string, string] | null`;
    - `READY_TEXT_LIMIT` (800), `READY_SAMPLE_NAME` (`"שרה"`), `READY_VARIANTS` and `readyTemplateName`.
  - Server foundation: `discardTemplate` never deletes a ready template.
  - Task 1: `testedBy(row, userId)` with `content_at`; `MessageRow.media_kind`, `MessageRow.media_token` and `MessageRow.content_at`.
  - Task 2: `seedReadyTemplates(db, status?, senderName?)` and `runGreetingsTick(deps, senderName?)`.
  - Existing, from `./greetings.service.js`:
    - `problemError(problem: string): AppError`, which is 400 with the problem's code: `"too-long"` → `TOO_LONG`, `"placeholder-not-allowed"` → `PLACEHOLDER_NOT_ALLOWED`;
    - `whatsappOff()`, `whatsappFailed(err)`, `testNumber(deps, userId)`, `TEST_COOLDOWN_MS` and `TESTS_PER_DAY`.
  - Existing elsewhere:
    - `toTemplate(text): { body: string; tokens: MessageToken[] }` and `TEMPLATE_EXAMPLES` from `../greetings/whatsapp-templates.js`;
    - `fillMessage` from `../greetings/greetings.tokens.js`;
    - `applyTemplateStatus` and `refreshWaitingTemplates` (tests).
- Produces (signatures unchanged, so the routes don't change):
  - `export async function submitMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto>`.
    - Errors, in order: 503 `WHATSAPP_NOT_CONNECTED`, 409 `WRONG_STAGE`, 400 `EMPTY_MESSAGE`, 400 `TOO_LONG`, 400 `EMPTY_AUDIENCE`, 400 `PLACEHOLDER_NOT_ALLOWED`, 503 `READY_TEMPLATES_MISSING`, 409 `READY_TEMPLATE_UNUSABLE`, 409 `CHANGED_MEANWHILE`.
    - On success, `template_name` is the ready template. The status is `awaiting-approval` (APPROVED) or `in-review` (PENDING, IN_APPEAL).
    - It makes no Zernio call and discards nothing.
  - `export async function sendMessageTest(…)`. It sends `{ to, name, language, params, headerLink? }`:
    - `name` is the ready template;
    - `params` is `[READY_SAMPLE_NAME, the text filled with the sample name and the group's name, flattened]`;
    - `headerLink` is the message's own file.
  - `export async function approveMessage(…)`. Its guarded update requires all of:
    - `t.status = 'APPROVED'`, `t.purpose = 'ready'` and `t.ready_ad = c.is_ad`;
    - `t.header_kind IS NOT DISTINCT FROM` the file's kind;
    - `c.last_test_by = approver AND c.last_test_at >= c.content_at`;
    - the same text and switch as were read.

- [ ] **Step 1: Write the failing tests**

In `Server/src/domains/dashboard/messages.routes.test.ts`, add these two imports after `import type { SenderDeps } from "../greetings/outbox.sender.js";`:

```ts
import { seedReadyTemplates } from "../greetings/ready-templates.fixture.js";
import { READY_VARIANTS, readyTemplateName } from "../greetings/ready-templates.js";
```

Replace the whole `describe("sending a custom message", …)` block with the code below. The block runs from the line `describe("sending a custom message", () => {` down to the `});` that closes it, the line before `describe("cards, history and the security log", () => {`.
- The tests "approves only after a test that went, in time, and when someone would get it", "refuses an approval of a message that is already past it", and the stop and send-again tests are as before. Only one changes: "sends again to the ones that failed…" now expects Sara's two values.
- The three tests about templates and changes during review are replaced by "never puts a message on a template when it changed meanwhile" and "goes straight to approval when Meta's verdict lands just before the message goes on".

```ts
describe("sending a custom message", () => {
  const WEBHOOK_SECRET = "zernio-test-secret";
  /** The 8 ready templates' names, sorted. */
  const READY_NAMES = READY_VARIANTS.map(readyTemplateName).sort();

  /** Meta approves every template in review, and the 5-minute job reads its verdicts. */
  const approveAll = async () => {
    for (const template of zernio.templates.values()) template.status = "APPROVED";
    await refreshWaitingTemplates({ db, zernio, now: () => clock });
  };
  /** The minute's run, as the server makes it, through the fake Zernio. */
  const tick = (overrides: Partial<SenderDeps> = {}) =>
    runGreetingsTick(
      {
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
      },
      "רונית ברש",
    );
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
  /** Written, gone on to approval, tested and approved by Ronit: it goes at the next run. */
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
    // The 5-minute job made the 8 ready templates, here and at WhatsApp; Meta hasn't decided on them yet.
    for (const name of await seedReadyTemplates(db, "PENDING")) {
      zernio.templates.set(name, { name, language: "he", body: "", examples: [], status: "PENDING" });
    }
  });

  describe("Continue to approval", () => {
    /** Runs `change` right before the step puts the message on its template, as another tab saving in between would. */
    const beforeClaim = (change: () => Promise<unknown>) => {
      const original = db.query;
      db.query = (async (text: string, values?: unknown[]) => {
        if (text.includes("SET template_name = t.name")) {
          db.query = original;
          await change();
        }
        return original.call(db, text, values);
      }) as typeof db.query;
      return () => {
        db.query = original;
      };
    };

    it("goes on at once on the ready template for its wording, and waits only for Meta's first approval", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      // Meta hasn't approved the ready templates yet: it waits, and moves on by itself.
      expect((await post(shira, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({
        status: "in-review",
        stage: "review",
        template: { status: "PENDING", reason: null },
      });
      await approveAll();
      expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({
        status: "awaiting-approval",
        stage: "approve",
        template: { status: "APPROVED" },
      });

      // From then on, a message goes straight to approval.
      const { id: next } = (await post(shira, "/messages", { title: "שינוי שעה" }).expect(201)).body.data;
      await post(shira, `/messages/${next}`, { message: "הטיסה זזה ל-10:00", isAd: false, audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      expect((await post(shira, `/messages/${next}/submit`).expect(200)).body.data).toMatchObject({
        status: "awaiting-approval",
        template: { status: "APPROVED" },
      });

      const templateOf = async (messageId: string) =>
        (await db.query<{ template_name: string }>("SELECT template_name FROM campaigns WHERE id = $1", [messageId])).rows[0]!.template_name;
      expect(await templateOf(id)).toBe("ready_v1_ad_text");
      expect(await templateOf(next)).toBe("ready_v1_plain_text");
      // Nothing went to WhatsApp: no template was made or deleted, and nothing was sent.
      expect([...zernio.templates.keys()].sort()).toEqual(READY_NAMES);
      expect(zernio.sent).toEqual([]);
    });

    it("refuses while the ready template is missing or can't be used, and takes one in appeal", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "הטיסה זזה ל-10:00", isAd: false, audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      await upload(shira, id, PDF, "application/pdf", "תוכנית.pdf").expect(200);

      // The plain wording with a PDF.
      for (const status of ["REJECTED", "PAUSED", "DISABLED", "PENDING_DELETION"] as const) {
        await applyTemplateStatus(db, "ready_v1_plain_document", status, undefined, clock);
        expect((await post(shira, `/messages/${id}/submit`).expect(409)).body).toMatchObject({
          code: "READY_TEMPLATE_UNUSABLE",
          message: "WhatsApp's message template can't be used right now",
        });
      }
      await applyTemplateStatus(db, "ready_v1_plain_document", "IN_APPEAL", undefined, clock);
      expect((await post(shira, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({
        status: "in-review",
        template: { status: "IN_APPEAL" },
      });

      // Before the job has made a version (a new server, or MEDIA_PUBLIC_URL only just set).
      await post(shira, `/messages/${id}`, { isAd: true }).expect(200);
      await db.query("DELETE FROM whatsapp_templates WHERE name = 'ready_v1_ad_document'");
      expect((await post(shira, `/messages/${id}/submit`).expect(503)).body).toMatchObject({
        code: "READY_TEMPLATES_MISSING",
        message: "WhatsApp isn't ready for messages yet; try again in a few minutes",
      });
      expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "draft", template: null });
    });

    it("takes up to 800 characters as WhatsApp gets them, and only placeholders its people can fill", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("EMPTY_MESSAGE");
      await post(shira, at(), { message: "{שם פרטי}" }).expect(200);
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("EMPTY_AUDIENCE");
      await post(shira, at(), { audience: { ...NOBODY, customerIds: [sara] } }).expect(200);

      // WhatsApp gets the text as one paragraph. The editor takes 800 characters; a text saved before that can be longer.
      const write = (message: string) => db.query("UPDATE campaigns SET message = $2 WHERE id = $1", [id, message]);
      await write(`${"א".repeat(396)}\n\n\n${"ב".repeat(395)}{שם פרטי}`); // 803 as written, 801 as WhatsApp gets it
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("TOO_LONG");
      await write(`${"א".repeat(395)}\n\n\n${"ב".repeat(395)}{שם פרטי}`); // 802 as written, 800 as WhatsApp gets it
      expect((await post(shira, at("/submit")).expect(200)).body.data).toMatchObject({ status: "in-review" });

      // A placeholder may open or close the text. {שם הקבוצה} needs one trip or group, and {גיל} is a birthday's.
      await post(shira, at(), { message: "{שם פרטי}, נתראה ב{שם הקבוצה}" }).expect(200);
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("PLACEHOLDER_NOT_ALLOWED");
      await post(shira, at(), { message: "{שם פרטי}, מזל טוב ליום הולדת {גיל}" }).expect(200);
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("PLACEHOLDER_NOT_ALLOWED");
      await post(shira, at(), { message: "{שם פרטי}, נתראה ב{שם הקבוצה}", audience: { ...NOBODY, groupIds: [uman] } }).expect(200);
      expect((await post(shira, at("/submit")).expect(200)).body.data).toMatchObject({ status: "in-review" });
    });

    it("never puts a message on a template when it changed meanwhile", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}!", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      connected = null;
      expect((await post(shira, `/messages/${id}/submit`).expect(503)).body.code).toBe("WHATSAPP_NOT_CONNECTED");
      connected = zernio;

      // Another tab turns the advertisement switch off, then changes the people, while it goes on.
      const changes = [
        () => db.query("UPDATE campaigns SET is_ad = false WHERE id = $1", [id]),
        () => db.query("UPDATE campaigns SET audience_customer_ids = $2::uuid[] WHERE id = $1", [id, [sara, dana]]),
      ];
      for (const change of changes) {
        const restore = beforeClaim(change);
        try {
          expect((await post(shira, `/messages/${id}/submit`).expect(409)).body.code).toBe("CHANGED_MEANWHILE");
        } finally {
          restore();
        }
        expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "draft", template: null });
      }
    });

    it("goes straight to approval when Meta's verdict lands just before the message goes on", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      // WhatsApp's webhook approves the template after it was read as PENDING. Nothing would move the message on
      // after that, so the step itself must see it.
      const restore = beforeClaim(() => applyTemplateStatus(db, "ready_v1_ad_text", "APPROVED", "NONE", clock));
      try {
        expect((await post(shira, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({
          status: "awaiting-approval",
          stage: "approve",
          template: { status: "APPROVED" },
        });
      } finally {
        restore();
      }
    });
  });

  describe("the test and the approval", () => {
    it("goes on with its file, is tested, approved, sent and tracked", async () => {
      const { id } = (await post(shira, "/messages", { title: "הרשמה לאומן" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      await post(ronit, at(), { message: "{שם פרטי}, נפתחה הרשמה לאומן!", audience: { ...NOBODY, customerIds: [sara], leadStatuses: ["new"] } }).expect(200);
      await upload(ronit, id, PNG, "image/png").expect(200);
      const { rows: files } = await db.query<{ token: string }>("SELECT token FROM message_media");
      const link = `${MEDIA_URL}/${files[0]!.token}`;

      const inReview = (await post(ronit, at("/submit")).expect(200)).body.data;
      expect(inReview).toMatchObject({ status: "in-review", stage: "review", template: { status: "PENDING", reason: null } });
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NOT_REVIEWED");

      await approveAll();
      expect((await get(shira, at()).expect(200)).body.data).toMatchObject({ status: "awaiting-approval", stage: "approve", template: { status: "APPROVED" } });
      // Approving needs your own test of this very text and file.
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
      const tested = (await post(ronit, at("/test")).expect(200)).body.data;
      expect(tested).toMatchObject({ lastTest: { at: clock.toISOString(), toUserId: ronit.id }, testedByYou: true });
      // The advertisement's picture version, with the sample name and the message's own file: no customer's details.
      expect(zernio.sent).toEqual([
        { to: "972501112233", name: "ready_v1_ad_image", language: "he", params: ["שרה", "שרה, נפתחה הרשמה לאומן!"], headerLink: link },
      ]);
      expect((await post(ronit, at("/test")).expect(429)).body.code).toBe("TEST_TOO_SOON");
      // Ronit's test is hers: Shira needs her own before she approves.
      expect((await post(shira, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");

      const approved = (await post(ronit, at("/approve")).expect(200)).body.data;
      expect(approved).toMatchObject({ status: "scheduled", stage: "track", approvedByUserId: ronit.id, sendAt: clock.toISOString() });

      // The next minute's run sends it on the ready template with the file, once per person, each with their own values.
      await tick();
      const sends = zernio.sent.slice(1).sort((a, b) => a.to.localeCompare(b.to));
      expect(sends).toEqual([
        { to: "972501111111", name: "ready_v1_ad_image", language: "he", params: ["שרה", "שרה, נפתחה הרשמה לאומן!"], headerLink: link },
        { to: "972505555555", name: "ready_v1_ad_image", language: "he", params: ["אבי", "אבי, נפתחה הרשמה לאומן!"], headerLink: link },
      ]);
      // The history keeps what Sara got: the wording with her values.
      const { rows: sent } = await db.query<{ provider_message_id: string; body: string }>(
        "SELECT provider_message_id, body FROM messages WHERE campaign_id = $1 ORDER BY to_phone",
        [id],
      );
      expect(sent[0]!.body).toBe(
        "פרסומת\nשלום שרה, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\nשרה, נפתחה הרשמה לאומן!\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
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
      // Nothing was made or deleted at WhatsApp along the way.
      expect([...zernio.templates.keys()].sort()).toEqual(READY_NAMES);
    });

    it("tests with the sample name, the trip's name and the message's own file, never the template's sample", async () => {
      // The job stored a sample picture for the picture versions, for Meta's reviewers. A test never sends it.
      const { rows: samples } = await db.query<{ id: string }>(
        "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('sample-token', 'image', 'image/jpeg', 'ready-sample.jpg', 10) RETURNING id",
      );
      await db.query("UPDATE whatsapp_templates SET header_media_id = $1 WHERE header_kind = 'image'", [samples[0]!.id]);
      await approveAll();
      const trip = await group("ראש השנה באומן", [sara]);
      const { id } = (await post(ronit, "/messages", { title: "לנוסעי ראש השנה" }).expect(201)).body.data;
      await post(ronit, `/messages/${id}`, { message: "שלום לנוסעי {שם הקבוצה},\nהטיסה זזה ל-06:30.", isAd: false, audience: { ...NOBODY, groupIds: [trip] } }).expect(
        200,
      );
      const { media } = (await upload(ronit, id, PNG, "image/png", "כרטיס טיסה.png").expect(200)).body.data;
      const { rows: files } = await db.query<{ token: string }>("SELECT token FROM message_media WHERE id = $1", [media.id]);
      expect((await post(ronit, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({ status: "awaiting-approval" });

      await post(ronit, `/messages/${id}/test`).expect(200);
      // One paragraph, as WhatsApp takes a value.
      expect(zernio.sent).toEqual([
        {
          to: "972501112233",
          name: "ready_v1_plain_image",
          language: "he",
          params: ["שרה", "שלום לנוסעי ראש השנה באומן, הטיסה זזה ל-06:30."],
          headerLink: `${MEDIA_URL}/${files[0]!.token}`,
        },
      ]);
    });

    it("approves only after a test sent since the text, the switch or the file last changed", async () => {
      await approveAll();
      const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      const later = () => {
        clock = new Date(clock.getTime() + 60_000);
      };
      await post(ronit, at(), { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      await post(ronit, at("/submit")).expect(200);
      await post(ronit, at("/test")).expect(200);

      // New people keep the test: WhatsApp gets the same text, switch and file.
      later();
      await post(ronit, at(), { audience: { ...NOBODY, customerIds: [sara, dana] } }).expect(200);
      expect((await get(ronit, at()).expect(200)).body.data).toMatchObject({ status: "awaiting-approval", testedByYou: true });

      // A new text needs a new test, though it goes on the same ready template.
      await post(ronit, at(), { message: "שלום {שם פרטי}, יש עדכון חדש" }).expect(200);
      await post(ronit, at("/submit")).expect(200);
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
      later();
      await post(ronit, at("/test")).expect(200);

      // So does a file. The next test is of the picture version, with the message's own picture.
      later();
      await upload(ronit, id, PNG, "image/png").expect(200);
      await post(ronit, at("/submit")).expect(200);
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
      later();
      await post(ronit, at("/test")).expect(200);
      const { rows: files } = await db.query<{ token: string }>("SELECT token FROM message_media");
      expect(zernio.sent.at(-1)).toMatchObject({ name: "ready_v1_ad_image", headerLink: `${MEDIA_URL}/${files[0]!.token}` });
      expect((await post(ronit, at("/approve")).expect(200)).body.data).toMatchObject({ status: "scheduled", approvedByUserId: ronit.id });

      // The ready templates stay, here and at WhatsApp: a change never deletes one.
      expect([...zernio.templates.keys()].sort()).toEqual(READY_NAMES);
      const { rows: kept } = await db.query<{ name: string }>("SELECT name FROM whatsapp_templates WHERE purpose = 'ready'");
      expect(kept.map((row) => row.name).sort()).toEqual(READY_NAMES);
    });

    it("approves only on the approved ready template for its wording and file", async () => {
      await approveAll();
      const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      await post(ronit, at(), { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      await post(ronit, at("/submit")).expect(200);
      await post(ronit, at("/test")).expect(200);

      // Behind the screens' back, it ends up on another approved template: the plain wording's, a video version's, a
      // holiday greeting's. None of them is this message's.
      await db.query(
        "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status) VALUES ('hanukkah_5787_aaaaaa', 'he', 'holiday', 'שלום {שם פרטי}, יש עדכון', 'שלום {{1}}, יש עדכון', 'APPROVED')",
      );
      for (const other of ["ready_v1_plain_text", "ready_v1_ad_video", "hanukkah_5787_aaaaaa"]) {
        await db.query("UPDATE campaigns SET template_name = $2 WHERE id = $1", [id, other]);
        expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("CHANGED_MEANWHILE");
      }
      await db.query("UPDATE campaigns SET template_name = 'ready_v1_ad_text' WHERE id = $1", [id]);
      // Nor while Meta has paused its own.
      await applyTemplateStatus(db, "ready_v1_ad_text", "PAUSED", undefined, clock);
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NOT_REVIEWED");
      await applyTemplateStatus(db, "ready_v1_ad_text", "APPROVED", undefined, clock);
      expect((await post(ronit, at("/approve")).expect(200)).body.data).toMatchObject({ status: "scheduled", approvedByUserId: ronit.id });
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

    it("refuses an approval of a message that is already past it", async () => {
      const id = await approvedMessage({ ...NOBODY, customerIds: [sara] });
      expect((await post(ronit, `/messages/${id}/approve`).expect(409)).body.code).toBe("WRONG_STAGE");
    });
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
    expect(zernio.sent.at(-1)).toMatchObject({ to: "972501111111", params: ["שרה", "שלום שרה, יש עדכון"] });
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "completed", stats: { sent: 1, failed: 2 } });
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
    const { rows } = await db.query<{ details: object }>("SELECT details FROM audit_log WHERE action = 'message-resend'");
    expect(rows).toEqual([{ details: { title: "עדכון", count: 1 } }]);
  });

  it("sends again only where it can't double-send: not after an uncertain failure", async () => {
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara, dana] });
    await tick();
    const fail = (phone: string, failure: string) =>
      db.query("UPDATE messages SET status = 'failed', failure = $2 WHERE campaign_id = $1 AND to_phone = $3", [id, failure, phone]);
    await fail("972501111111", "zernio:NETWORK_ERROR");
    await fail("972502222222", "zernio:NETWORK_UNCERTAIN");
    await tick();
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(200)).body.data).toMatchObject({ stats: { waiting: 1, failed: 1 } });
    await tick();
    await fail("972501111111", "blocked");
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
  });

  it("does not send again a send that a restart cut off, which may have gone out", async () => {
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara] });
    await tick();
    await db.query("UPDATE messages SET status = 'failed', failure = 'interrupted' WHERE campaign_id = $1", [id]);
    await tick();
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
  });

  it("does not offer to send again after a Zernio 502, which may have gone out", async () => {
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara] });
    const gatewayTimeout = {
      ...zernio,
      sendTemplate: async () => {
        throw new ZernioError(502, "BAD_GATEWAY", "Bad gateway");
      },
    };
    await tick({ channel: zernioChannel(gatewayTimeout) });
    const { rows } = await db.query<{ failure: string }>("SELECT failure FROM messages WHERE campaign_id = $1 AND status = 'failed'", [id]);
    expect(rows.map((r) => r.failure)).toContain("zernio:NETWORK_UNCERTAIN");
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
  });

  it("stops a scheduled message before anything went out, and logs it", async () => {
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara] });
    const stopped = (await post(shira, `/messages/${id}/stop`).expect(200)).body.data;
    expect(stopped).toMatchObject({ status: "stopped", stoppedByUserId: shira.id, stats: { waiting: 0 } });
    await tick();
    expect(zernio.sent).toHaveLength(1);
    const { rows } = await db.query<{ details: object }>("SELECT details FROM audit_log WHERE action = 'message-stop' AND campaign_id = $1", [id]);
    expect(rows).toEqual([{ details: { title: "עדכון", cancelled: 0 } }]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd Server && npx vitest run src/domains/dashboard/messages.routes.test.ts`
Expected: FAIL, 13 failed and 19 passed:
- In "Continue to approval", 4 fail: "goes on at once…", "refuses while…", "takes up to 800 characters…" and "goes straight to approval…". Today's submit makes a template per message, never looks at the ready ones, and still checks the start and end of the text.
- In "the test and the approval", 4 fail: "goes on with its file…", "tests with the sample name…", "approves only after a test sent since…" and "approves only on the approved ready template…".
- These 5 fail because nothing is queued on the old templates: "stops: whatever hasn't gone out is cancelled", "sends again to the ones that failed…", "sends again only where it can't double-send…", "does not send again a send that a restart cut off…" and "does not offer to send again after a Zernio 502…".
- Already passing: "never puts a message on a template when it changed meanwhile" (it guards the claim), "approves only after a test that went, in time…", "refuses an approval…", "stops a scheduled message…", and every test outside this block.

- [ ] **Step 3: Write submit, test and approve on the ready templates**

In `Server/src/domains/dashboard/messages.steps.ts`, replace everything from the first line through the end of `approveMessage` (lines 1-204). That is the whole file above the comment `/** Stops it: whatever hasn't gone out is cancelled, and the message shows as Stopped. */`. The new code:

```ts
import { AppError, NotFoundError } from "../../lib/errors.js";
import { isEmptyAudience, singleGroupId } from "../greetings/audience.js";
import { fillMessage, type MessageToken } from "../greetings/greetings.tokens.js";
import { mediaLink } from "../greetings/message-media.js";
import { optedOutNumbers } from "../greetings/opt-outs.js";
import { READY_SAMPLE_NAME, READY_TEXT_LIMIT, readyParams, readyTemplateFor, readyText } from "../greetings/ready-templates.js";
import { TEMPLATE_EXAMPLES, toTemplate } from "../greetings/whatsapp-templates.js";
import type { TemplateStatus } from "../greetings/zernio.client.js";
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
 * A custom message's steps after writing: going on to approval on one of the ready WhatsApp templates, a test to
 * the approver's own WhatsApp, the approval, and stopping or sending again once it goes out.
 * Specs: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 1, and
 * docs/superpowers/specs/2026-12-17-ready-templates-design.md, "The message's steps".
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

/** Meta's verdicts that leave a ready template unusable: no message goes on with it. */
const UNUSABLE: readonly TemplateStatus[] = ["REJECTED", "PAUSED", "DISABLED", "PENDING_DELETION"];

/**
 * Continue to approval: the message goes on, at once, with the ready template for its wording and file. Nothing goes
 * to Meta: the 8 ready templates were reviewed once. Until Meta has approved that template, the message waits in
 * review and moves on by itself when it does (applyTemplateStatus).
 */
export async function submitMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  if (!deps.zernio) throw whatsappOff();
  const row = await messageRow(deps.db, id);
  if (row.status !== "draft") throw new AppError(409, "This message isn't being written", "WRONG_STAGE");
  // Counted as WhatsApp gets the text: one paragraph, with its placeholders not filled yet.
  const text = readyText(row.message);
  if (!text) throw new AppError(400, "A message needs some text", "EMPTY_MESSAGE");
  if (text.length > READY_TEXT_LIMIT) throw problemError("too-long");
  if (isEmptyAudience(audienceOf(row))) throw nobody();
  // A placeholder may open or close the text: the text sits inside the template's wording.
  const allowed = tokensFor(row);
  if (toTemplate(row.message).tokens.some((token) => !allowed.includes(token))) throw problemError("placeholder-not-allowed");

  const template = await readyTemplateFor(deps.db, row.is_ad, row.media_kind);
  if (!template) throw new AppError(503, "WhatsApp isn't ready for messages yet; try again in a few minutes", "READY_TEMPLATES_MISSING");
  if (UNUSABLE.includes(template.status)) throw new AppError(409, "WhatsApp's message template can't be used right now", "READY_TEMPLATE_UNUSABLE");

  // Only if the message is still the one that was checked, and only on the ready template for its wording and file.
  // The stage comes from the template as it stands now, not as it was read: Meta's verdict can land on the webhook
  // in between, and nothing would move the message on after it.
  const { rows: claimed } = await deps.db.query(
    `UPDATE campaigns c
     SET template_name = t.name, updated_at = $3,
       status = CASE t.status WHEN 'APPROVED' THEN 'awaiting-approval' ELSE 'in-review' END
     FROM whatsapp_templates t
     WHERE t.name = $2 AND t.purpose = 'ready' AND t.ready_ad = c.is_ad AND t.status IN ('APPROVED', 'PENDING', 'IN_APPEAL')
       AND t.header_kind IS NOT DISTINCT FROM (SELECT x.kind FROM message_media x WHERE x.id = c.media_id)
       AND c.id = $1 AND c.kind = 'custom' AND c.status = 'draft' AND c.message = $4 AND c.is_ad = $5
       AND c.media_id IS NOT DISTINCT FROM $6::uuid
       AND c.audience_all_customers IS NOT DISTINCT FROM $7::boolean
       AND c.audience_group_ids IS NOT DISTINCT FROM $8::uuid[]
       AND c.audience_lead_statuses IS NOT DISTINCT FROM $9::text[]
       AND c.audience_customer_ids IS NOT DISTINCT FROM $10::uuid[]
       AND c.audience_lead_ids IS NOT DISTINCT FROM $11::uuid[]
     RETURNING c.id`,
    [
      id,
      template.name,
      deps.now(),
      row.message,
      row.is_ad,
      row.media_id,
      row.audience_all_customers,
      row.audience_group_ids,
      row.audience_lead_statuses,
      row.audience_customer_ids,
      row.audience_lead_ids,
    ],
  );
  if (claimed.length === 0) throw new AppError(409, "The message changed meanwhile; look at it again", "CHANGED_MEANWHILE");
  return getMessage(deps, viewer, id);
}

/**
 * Sends the message, on its ready template, to the signed-in person's own WhatsApp: the sample name, the text with
 * the sample name and the group's name filled in, and the message's own file, never a customer's details. Only while
 * it waits to go out. Approving needs one. Each test is counted and logged, with the number, before it goes.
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

  const { rows } = await deps.db.query<{ language: string; group_name: string | null }>(
    `SELECT t.language, (SELECT g.name FROM groups g WHERE g.id = $2::uuid) AS group_name
     FROM whatsapp_templates t WHERE t.name = $1`,
    [templateName, singleGroupId(audienceOf(row))],
  );
  const template = rows[0];
  const params = readyParams(
    READY_SAMPLE_NAME,
    fillMessage(row.message, { firstName: READY_SAMPLE_NAME, groupName: template.group_name ?? TEMPLATE_EXAMPLES.groupName }),
  );
  if (!params) throw new AppError(400, "A value for the test is missing", "MISSING_VALUE");
  // The message's own file, never the sample Meta's reviewers saw.
  const headerLink = row.media_token ? fileLink(deps, row.media_token) : undefined;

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
 * The approval: it goes out at its time, or now. Only on the approved ready template for its wording and file, only
 * after the approver's own test sent since the text, the switch or the file last changed, and only while someone
 * would get it.
 */
export async function approveMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const now = deps.now();
  const row = await messageRow(deps.db, id);
  if (row.status === "scheduled" || row.status === "sending" || row.status === "completed" || row.status === "stopped") {
    throw new AppError(409, "This message has already been approved", "WRONG_STAGE");
  }
  if (row.status !== "awaiting-approval" || row.template_status !== "APPROVED") {
    throw new AppError(409, "WhatsApp hasn't approved this message yet", "NOT_REVIEWED");
  }
  if (!testedBy(row, viewer.userId)) throw new AppError(409, "Send yourself a test of this message first", "NEEDS_TEST");
  if (row.send_at && row.send_at <= now) throw new AppError(409, "Its time has passed; pick a new one", "SEND_TIME_PASSED");
  const { recipients } = await countAudience(deps.db, audienceOf(row), row.message);
  if (recipients === 0) throw nobody();
  // Checked again in the statement that schedules it: a change landing in between can't leave a message scheduled
  // on a template that isn't its own, or without a test of what it says now.
  const { rows } = await deps.db.query(
    `UPDATE campaigns c SET status = 'scheduled', send_at = COALESCE(c.send_at, $2), approved_at = $2, approved_by = $3, updated_at = $2
     FROM whatsapp_templates t
     WHERE c.id = $1 AND c.kind = 'custom' AND c.status = 'awaiting-approval'
       AND t.name = c.template_name AND t.status = 'APPROVED' AND t.purpose = 'ready' AND t.ready_ad = c.is_ad
       AND t.header_kind IS NOT DISTINCT FROM (SELECT x.kind FROM message_media x WHERE x.id = c.media_id)
       AND c.message = $4 AND c.is_ad = $5
       AND c.last_test_by = $3 AND c.last_test_at >= c.content_at
       AND (c.send_at IS NULL OR c.send_at > $2)
     RETURNING c.id`,
    [id, now, viewer.userId, row.message, row.is_ad],
  );
  if (rows.length === 0) throw new AppError(409, "The message changed meanwhile; look at it again", "CHANGED_MEANWHILE");
  await recordMessageAudit(deps.db, now, "message-approve", viewer.userId, id, { title: row.title, recipients });
  return getMessage(deps, viewer, id);
}
```

The rest of the file (`stopMessage`, `FINAL_FAILURES`, `resendFailed`) stays as it is. It still uses `NotFoundError`, `optedOutNumbers` and `MessageStatus`, which the import block keeps.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd Server && npx vitest run src/domains/dashboard/messages.routes.test.ts`
Expected: PASS, 32 tests.

- [ ] **Step 5: Run the neighbouring suites**

Run: `cd Server && npx vitest run src/domains/dashboard src/domains/greetings`
Expected: PASS. Nothing in these folders fails. If a file fails with a timeout, rerun it alone.

- [ ] **Step 6: Typecheck**

Run: `cd Server && npm run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add Server/src/domains/dashboard/messages.steps.ts Server/src/domains/dashboard/messages.routes.test.ts
git commit -m "Move custom messages on to approval on the ready templates, and test and approve on them

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The other tests on the ready templates, and the per-message text helper goes

**Files:**
- Modify: `Server/src/domains/greetings/custom-text.ts` (the whole file)
- Modify: `Server/src/domains/greetings/custom-templates.test.ts` (the whole file)
- Modify: `Server/src/domains/greetings/messages.safety.test.ts:17-23` (imports, `NOW`), `:38-49` (`customMessage`), `:102`, `:138-150` (the file list)
- Modify: `Server/src/domains/greetings/outbox.repository.test.ts:8-15` (imports, constants), `:42`, `:61-66` (`addTemplate`), `:101-120` (one test)
- Modify: `Server/src/domains/greetings/outbox.sender.test.ts:8-13` (imports, `NOW`), `:55`, `:62-79` (`addCustomMessage`), `:95-96` (`beforeEach`), `:196-205`, `:230`

**Interfaces:**
- Consumes: Task 2's `seedReadyTemplates(db: Queryable, status?: TemplateStatus, senderName?: string): Promise<string[]>`.
- Produces: `custom-text.ts` exports only `adFooter(senderName: string): string`. `AD_LINE` and `customTemplateText` are gone, because nothing uses them after Tasks 1-3.

- [ ] **Step 1: Check what still uses the per-message text**

Run: `cd Server && grep -rn "customTemplateText\|AD_LINE" src sandbox`
Expected: only lines in `src/domains/greetings/custom-text.ts` and `src/domains/greetings/custom-templates.test.ts`. If any other file shows up, an earlier task left a use behind: fix that first.

- [ ] **Step 2: Put the safety test's custom message on a ready template**

In `Server/src/domains/greetings/messages.safety.test.ts`:

1. After `import { sendDueMessages, type SenderDeps, type WhatsAppChannel } from "./outbox.sender.js";` add:

```ts
import { seedReadyTemplates } from "./ready-templates.fixture.js";
```

2. After `const NOW = new Date("2026-12-08T10:00:00Z");` add:

```ts
/** A custom message's two values: the first name, and the office's text filled for her. */
const PARAMS = ["שרה", "שלום שרה, נפתחה הרשמה לאומן"];
```

3. Replace `customMessage` with its doc comment (lines 38-49):

```ts
/** A custom message that is due, as the queue writes it: on a ready template, with the first name and the text it carries. */
async function customMessage(): Promise<string> {
  await seedReadyTemplates(db);
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, template_name, template_language, template_params)
     VALUES ('custom', 'custom:safety:972501111111', '972501111111', 'שלום שרה', $1, 'ready_v1_ad_text', 'he', $2::text::jsonb) RETURNING id`,
    [new Date(NOW.getTime() - 60_000), JSON.stringify(PARAMS)],
  );
  return rows[0]!.id;
}
```

4. Replace line 102:

```ts
    expect(sendTemplate).toHaveBeenCalledWith({ to: "972501111111", name: "message_1", language: "he", params: ["שרה"] });
```

with:

```ts
    expect(sendTemplate).toHaveBeenCalledWith({ to: "972501111111", name: "ready_v1_ad_text", language: "he", params: PARAMS });
```

5. In the list of files in "names nothing that sends through GreenAPI or the old gateway", add the ready templates' module after `"domains/greetings/quiet-times.ts",`:

```ts
      "domains/greetings/ready-templates.ts",
```

- [ ] **Step 3: Put the outbox repository's test messages on ready templates**

In `Server/src/domains/greetings/outbox.repository.test.ts`:

1. After `import { claimDueMessages, dropLateBirthdayGreetings, dropLateHolidayGreetings, requeue } from "./outbox.repository.js";` add:

```ts
import { seedReadyTemplates } from "./ready-templates.fixture.js";
```

2. After `const open = { quiet: () => false, dailyLimit: 250 };` add:

```ts
/** A custom message's two values, as the queue stores them: the first name, and the office's text filled for her. */
const PARAMS = ["שרה", "שלום שרה, נפתחה הרשמה לאומן"];
```

3. In `addMessage`, replace line 42:

```ts
      options.template ? '["שרה"]' : null,
```

with:

```ts
      options.template ? JSON.stringify(PARAMS) : null,
```

4. Delete `addTemplate` (lines 61-66, and the blank line after it):

```ts
async function addTemplate(name: string, status: string): Promise<void> {
  await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status) VALUES ($1, 'he', 'custom', 'x', 'x', $2)", [
    name,
    status,
  ]);
}
```

5. Replace the test "holds messages whose template WhatsApp doesn't approve now" (lines 101-120) with:

```ts
  it("holds messages whose template WhatsApp doesn't approve now", async () => {
    await seedReadyTemplates(db);
    await db.query("UPDATE whatsapp_templates SET status = 'PAUSED' WHERE name = 'ready_v1_plain_text'");
    const ok = await addMessage({ template: "ready_v1_ad_text", to: "972501111111" });
    const paused = await addMessage({ template: "ready_v1_plain_text", to: "972502222222" });
    // An old message's own template, deleted since.
    const gone = await addMessage({ template: "message_deleted", to: "972503333333" });

    expect(await claimDueMessages(db, NOW, 10, open)).toEqual([
      {
        id: ok,
        kind: "custom",
        to_phone: "972501111111",
        body: "שלום",
        template: { name: "ready_v1_ad_text", language: "he", params: PARAMS },
        mediaToken: null,
      },
    ]);
    expect((await statusOf(paused)).status).toBe("queued");
    expect((await statusOf(gone)).status).toBe("queued");
  });
```

- [ ] **Step 4: Put the outbox sender's custom messages on ready templates**

In `Server/src/domains/greetings/outbox.sender.test.ts`:

1. After `import { RETRY_AFTER_MS, sendDueMessages, type SenderDeps, type WhatsAppChannel } from "./outbox.sender.js";` add:

```ts
import { seedReadyTemplates } from "./ready-templates.fixture.js";
```

2. After `const NOW = new Date("2026-12-04T14:00:00Z");` add:

```ts
/** A custom message's two values, as the queue stores them: the first name, and the office's text filled for her. */
const PARAMS = ["שרה", "שלום שרה, נפתחה הרשמה לאומן"];
```

3. In `addMessage`, replace line 55:

```ts
      options.template ? '["שרה"]' : null,
```

with:

```ts
      options.template ? JSON.stringify(PARAMS) : null,
```

4. Replace `addCustomMessage` with its doc comment (lines 62-79):

```ts
/** A custom message, as the queue writes it: on its ready template with both values, and its file when it has one. */
async function addCustomMessage(options: { media?: boolean } = {}): Promise<{ id: string; token: string | null }> {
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
  const id = await addMessage({ kind: "custom", template: options.media ? "ready_v1_ad_image" : "ready_v1_ad_text", ...(mediaId ? { mediaId } : {}) });
  return { id, token };
}
```

5. In `beforeEach`, after `await db.reset();` add:

```ts
  // The ready templates the custom messages go on, approved.
  await seedReadyTemplates(db);
```

6. In "sends a custom message as its template, with its file's public link as the header", replace the expectation (lines 199-204):

```ts
    expect(sendTemplate).toHaveBeenCalledWith("972501111111", {
      name: "message_1",
      language: "he",
      params: ["שרה"],
      headerLink: `https://srv.test/api/media/${token}`,
    });
```

with:

```ts
    expect(sendTemplate).toHaveBeenCalledWith("972501111111", {
      name: "ready_v1_ad_image",
      language: "he",
      params: PARAMS,
      headerLink: `https://srv.test/api/media/${token}`,
    });
```

7. In "skips the rest of a batch when the office presses Stop mid-run", replace line 230:

```ts
    const second = await addMessage({ kind: "custom", template: "message_1", to: "972502222222", sendAt: new Date(NOW.getTime() - 30_000) });
```

with:

```ts
    const second = await addMessage({ kind: "custom", template: "ready_v1_ad_text", to: "972502222222", sendAt: new Date(NOW.getTime() - 30_000) });
```

- [ ] **Step 5: Run the changed tests**

Run: `cd Server && npx vitest run src/domains/greetings/messages.safety.test.ts src/domains/greetings/outbox.repository.test.ts src/domains/greetings/outbox.sender.test.ts`
Expected: PASS, 10 + 15 + 16 tests. The outbox doesn't care which template a message names, so these tests now describe what the queue writes without changing what they check.

- [ ] **Step 6: Drop the per-message text, and its tests**

Replace the whole of `Server/src/domains/greetings/custom-text.ts` with:

```ts
/**
 * Israel's spam law (section 30A of the Communications Law): an advertisement opens with "פרסומת",
 * names its sender and says how to stop. The ready templates' advertisement wording opens with that
 * line and names the sender (ready-templates.ts); this footer says how to stop. None of it can be edited.
 * Specs: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2, and
 * docs/superpowers/specs/2026-12-17-ready-templates-design.md
 */

/** An advertisement's footer: who sent it and how to stop. MESSAGES_SENDER_NAME is at most 40 characters, so it fits WhatsApp's 60. */
export function adFooter(senderName: string): string {
  return `${senderName.trim()}. להסרה השיבו הסר`;
}
```

Replace the whole of `Server/src/domains/greetings/custom-templates.test.ts` with the following. Custom messages' text checks are now in the routes tests (Task 3), and `submitTemplate`'s file and footer still have their test.

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { adFooter } from "./custom-text.js";
import { submitTemplate } from "./whatsapp-templates.js";
import type { TemplateDraft, ZernioClient } from "./zernio.client.js";

const NOW = new Date("2026-12-08T10:00:00Z");

describe("the advertisement footer", () => {
  it("names the sender and how to stop, within WhatsApp's 60 characters", () => {
    expect(adFooter("רונית ברש")).toBe("רונית ברש. להסרה השיבו הסר");
    expect(adFooter("א".repeat(40)).length).toBeLessThanOrEqual(60);
  });
});

describe("submitTemplate with a file and a footer", () => {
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
        sourceText: "פרסומת\nשלום {שם פרטי}, יש מקומות!",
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

- [ ] **Step 7: Check that nothing uses them, then run the tests and the typecheck**

Run: `cd Server && grep -rn "customTemplateText\|AD_LINE" src sandbox`
Expected: no output.

Run: `cd Server && npx vitest run src/domains/greetings/custom-templates.test.ts src/domains/greetings/messages.safety.test.ts src/domains/greetings/outbox.repository.test.ts src/domains/greetings/outbox.sender.test.ts src/domains/greetings/holidays.service.test.ts src/domains/dashboard/messages.routes.test.ts`
Expected: PASS, 3 + 10 + 15 + 16 + 16 + 32 tests.

Run: `cd Server && npm run typecheck`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add Server/src/domains/greetings/custom-text.ts Server/src/domains/greetings/custom-templates.test.ts Server/src/domains/greetings/messages.safety.test.ts Server/src/domains/greetings/outbox.repository.test.ts Server/src/domains/greetings/outbox.sender.test.ts
git commit -m "Custom messages' tests on the ready templates; drop the per-message template text

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: The whole server suite

**Files:** none new. This task checks the server foundation and this plan together, and commits only a fix if one is needed.

**Interfaces:**
- Consumes: everything Tasks 1-4 produce, and the server foundation's commits.
- Produces: a green server suite, apart from the known failures, ready for the dashboard and sandbox plans.

- [ ] **Step 1: Run every server test**

Run: `cd Server && npx vitest run`
Expected: everything passes except the 11 known failures in `src/domains/monday/monday.client.test.ts` (no `Server/.env`). If another file fails with a timeout, rerun it alone (`cd Server && npx vitest run <file>`) before treating it as broken. Any other failure is a bug in this plan's tasks: fix it with a test that shows it.

- [ ] **Step 2: Typecheck**

Run: `cd Server && npm run typecheck`
Expected: no errors. This covers `src/`, the test files, and `sandbox/`, which still calls `runGreetingsTick(deps)` with one argument.

- [ ] **Step 3: Lint the files this plan touched**

Run: `cd Server && npx eslint src/domains/dashboard/messages.service.ts src/domains/dashboard/messages.steps.ts src/domains/dashboard/dashboard.validator.ts src/domains/dashboard/messages.routes.test.ts src/domains/greetings/holidays.service.ts src/domains/greetings/holidays.service.test.ts src/domains/greetings/greetings.cron.ts src/domains/greetings/ready-templates.fixture.ts src/domains/greetings/custom-text.ts src/domains/greetings/custom-templates.test.ts src/domains/greetings/messages.safety.test.ts src/domains/greetings/outbox.repository.test.ts src/domains/greetings/outbox.sender.test.ts`
Expected: no output. Fix any problem in lines this plan wrote. Leave problems in lines it didn't touch, and note them in the hand-off.

- [ ] **Step 4: Check that nothing of the per-message flow is left**

Run: `cd Server && grep -rn "submitTemplate\|discardTemplate\|templateProblem\|templateParams\|customTemplateText" src/domains/dashboard/messages.steps.ts src/domains/greetings/custom-text.ts`
Expected: no output.

Run: `cd Server && grep -rn "template_created_at\|firstLine" src sandbox`
Expected: no output.

Run: `git status --short`
Expected:
- no change from this plan left unstaged or uncommitted;
- nothing under `.impeccable/` or `.superpowers/`, and no `.env`, staged.

- [ ] **Step 5: Commit a fix only if one was needed**

If Steps 1-4 needed a fix, commit it with its exact paths, for example:

```bash
git add Server/src/domains/greetings/holidays.service.ts Server/src/domains/greetings/holidays.service.test.ts
git commit -m "Fix <what was wrong> in queueing custom messages on the ready templates

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

If nothing needed a fix, there is nothing to commit.

---

## Spec and contract coverage

| Requirement | Task |
|---|---|
| DTO: `ad` removed, `frame: ReadyFrame` from the row's `is_ad` and `deps.senderName`; nothing else in the DTO changes, the routes don't change | 1 |
| Validators: `MessagePatchSchema.message` and `AudienceCountSchema.message` `.max(READY_TEXT_LIMIT)` | 1 |
| `content_at` = now on create, on `updateMessage`'s `contentChanged`, on `attachMedia`; selected in `MESSAGE_SELECT` / `MessageRow` | 1 |
| `testedBy`: `last_test_by === userId && last_test_at !== null && last_test_at >= content_at` | 1 (DTO), 3 (approval) |
| Submit checks: Zernio connected, `draft`, text not empty after flattening, at most 800 flattened with placeholders unfilled, audience not empty, `{שם פרטי}` plus `{שם הקבוצה}` only for one trip or group, no starts/ends checks | 3 |
| Submit: the ready template by (`is_ad`, file kind or none); none → 503 `READY_TEMPLATES_MISSING`; REJECTED, PAUSED, DISABLED, PENDING_DELETION → 409 `READY_TEMPLATE_UNUSABLE` | 3 |
| Submit: the same guarded claim; APPROVED → `awaiting-approval`, PENDING or IN_APPEAL → `in-review`; the stage read at the claim; no Zernio call, no discard | 3 |
| Test: `{{1}}` = `שרה`, `{{2}}` = the flattened text with the sample name and the group's name; the message's own file; limits, logging, allow-list unchanged | 3 |
| Approve: the tested rule; the guarded update requires APPROVED, `purpose = 'ready'`, `ready_ad = is_ad`, header kind = the file's kind (or both null), the test rule, the same text and switch | 3 |
| Queue: the same variant check, else back to `draft` | 2 |
| Queue: left out for no first name only when the text has `{שם פרטי}` (count and approval already do) | 2 |
| Queue: params `[firstName ?? "רב", templateValue(fillMessage(text, …))]` stored on the row; `messages.body` = the wording with both values | 2 |
| Queue: a filled body over 1,024 → `skipped`, failure `too-long` | 2 |
| Unchanged: pacing, quiet times, daily limit, opt-outs, Send again | 2, 3 (existing tests kept) |
| Ready templates survive edits (foundation's `discardTemplate` guard) | 3 |
| Tests that assumed per-message templates seed ready templates (`seedReadyTemplates`) | 2, 3, 4 |
| Full server suite and typecheck, known failures named | 5 |
