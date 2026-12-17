# Ready templates: sandbox implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The sandbox makes the 8 ready templates at its stand-in Zernio by itself (on its first start and after "Reset everything"), the stand-in refuses the template values WhatsApp refuses, and the click-through becomes write → Continue to approval → Send me a test → Approve → the message on the stand-in's page, filled into the template.

**Architecture:** The sandbox's sending loop (`Server/sandbox/sending.ts`) runs the server's `runTemplateChecks` every 10 seconds in place of `refreshWaitingTemplates`, with the sandbox's own media folder, media address and samples folder. The stand-in already takes the ready templates' shape and approves them after `reviewMs`. "Reset everything" already empties the stand-in's templates, so the next run makes the templates and their samples again; the reset now runs between two template runs, never during one. The stand-in gains WhatsApp's rule on values: none empty, none with a line break, a tab or more than 4 spaces in a row.

**Tech Stack:** Node 22, Express 5, TypeScript (ESM, `.js` import suffixes), PGlite, vitest. The sandbox's HTML pages don't change.

**Spec:** `docs/superpowers/specs/2026-12-17-ready-templates-design.md`, section "Sandbox". **Contract:** `docs/superpowers/plans/2026-12-17-ready-templates-contract.md`, section "Sandbox (sandbox plan)". **Built last**, after the server foundation, server flow and dashboard plans. Task 1 depends on none of them. Task 2 needs the server foundation's `Server/src/domains/greetings/ready-templates.ts` and migration 017. The user's click-through at the end needs all three.

## Global Constraints

From the contract (every task):

- **Nothing is sent for real.** Tests use the existing stand-ins and PGlite, with no network beyond `127.0.0.1`. The sandbox refuses real keys and numbers; keep it that way: don't touch `settings.ts`, the checks in `start.ts`, or the `unsafeSettings` check in `run.ts`.
- **The repo is public:** made-up data only, and no real phone numbers. Use only the sandbox's made-up `9725000xxxxx` numbers (`people.ts`).
- **Never commit** `.impeccable/`, `.superpowers/` or any `.env`. Each commit's `git add` names its files.
- **Every commit message ends with** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Commands:** from `Server/`: `npx vitest run <file>`, `npm run typecheck` (it checks the server and the sandbox, `tsconfig.sandbox.json`) and `npm run lint`. If vitest's default pool doesn't start on this machine, add `--no-file-parallelism --pool=threads`.
- **Known failures already on main**, to ignore: the server's `src/domains/monday/monday.client.test.ts`, 11 tests, because there is no `Server/.env`. The dashboard's 5 tests in `src/app/routes.test.tsx` and `src/app/desktop/DesktopShell.test.tsx` are not run by this plan.
- **Running the full suite in parallel** with other heavy work can push a few tests past vitest's 5 s timeout. Rerun a file alone before treating it as broken.

For this plan:

- **Worktree:** `D:\work\Ronit-Project-ready-templates`, branch `feat/ready-templates`. Paths are relative to the worktree. Use Git Bash: run `npm` and `npx` from `Server/`, and `git` from the worktree root. If `Server/node_modules` is missing, run `npm ci` in `Server/` once.
- **Scope:** `Server/sandbox/` only. No server code outside it, no dashboard code. If a step seems to need a change there, stop and report it.
- **Never open or print any `.env` file**, `Server/sandbox/.env` included.
- **Agents never start the sandbox** (`npm run sandbox`, ports 3300 and 5180). The click-through at the end is the user's. No push, merge or deploy.

## Two things the real code decides

**The samples folder.** The contract says `sending.ts` passes `samplesDir: READY_SAMPLES_DIR`, which the contract resolves from the working directory. `start.ts` moves the working directory to `Server/sandbox` before the server's code loads, so that the server reads `Server/sandbox/.env`. In the sandbox, a `READY_SAMPLES_DIR` resolved from `process.cwd()` is `Server/sandbox/public/ready-samples`, which doesn't exist. So the sandbox passes its own `SAMPLE_FILES_DIR`, found from its own folder: `Server/public/ready-samples`. (The server's `app.ts` finds `public/` from its module's location for the same kind of reason.) Task 2's first test checks that the three files are there.

**"Reset everything".** The stand-in needs no change for it:
- `ZernioStandIn.reset()` already sets `state = freshState()`, so it forgets every template, deleted or not.
- The reset also empties the CRM's `whatsapp_templates` and `message_media`, and removes `MESSAGE_MEDIA_DIR`.
- The next templates run therefore finds nothing anywhere and makes the 8 templates and 3 samples afresh, with no 409.
- The adopt path (the stand-in's 409 `TEMPLATE_EXISTS`, then its GET answering the status) is still tested, for a CRM that lost its rows while the stand-in kept them (Task 2).

What can go wrong is timing:
- `run.ts` empties the CRM first and the stand-in last, with awaits in between.
- The templates job runs every 10 seconds on the same event loop.
- A run that lands in that gap finds no rows, gets 409 from the stand-in (not reset yet), and adopts all 8 as APPROVED.
- The reset then makes the stand-in forget them and removes the sample files. Every send fails with `TEMPLATE_NOT_FOUND` until the next reset.

Task 3 makes the reset wait for a running templates run, and holds the next run until the reset ends.

## File map

| File | Change | Job | Task |
|---|---|---|---|
| `Server/sandbox/zernio.ts` | modify | The stand-in refuses a value WhatsApp refuses (`valueProblem`) | 1 |
| `Server/sandbox/zernio.test.ts` | modify | Its test | 1 |
| `Server/sandbox/config.ts` | modify | `SAMPLE_FILES_DIR` | 2 |
| `Server/sandbox/sending.ts` | modify | The templates job runs `runTemplateChecks` (Task 2); `oneAtATime` and `betweenTemplateChecks` (Task 3) | 2, 3 |
| `Server/sandbox/ready-templates.test.ts` | create | The ready templates against the stand-in: made, approved, sent, adopted (Task 2); back after the reset (Task 3) | 2, 3 |
| `Server/sandbox/crm.ts` | modify | `resetCrmAndZernio` | 3 |
| `Server/sandbox/run.ts` | modify | The reset goes through `betweenTemplateChecks` and `resetCrmAndZernio` | 3 |
| `Server/sandbox/sending.test.ts` | create | `oneAtATime`'s test | 3 |
| `Server/sandbox/README.md` | modify | The ready templates, the value check, the click-through | 3 |

---

### Task 1: The stand-in refuses the values WhatsApp refuses

**Files:**
- Modify: `Server/sandbox/zernio.ts` (module comment, lines 6–7; a new `valueProblem` after `filledText`, which ends at line 126; the send's checks, lines 485–489)
- Test: `Server/sandbox/zernio.test.ts` (one new test, the last inside `describe("sends", …)`, before line 319)

**Interfaces:**
- Consumes: the existing stand-in (`createStandInZernio`, `ZernioStandIn`) and the server's `createZernioClient`, whose `sendTemplate` throws a `ZernioError` with `status` and `code`. Nothing from the other plans.
- Produces: `export function valueProblem(value: string): string | null` in `Server/sandbox/zernio.ts`, returning `"is empty"`, `"has a line break"`, `"has a tab"`, `"has more than 4 spaces in a row"` or null. `POST /zernio/api/v1/inbox/conversations` refuses a send with such a value:
  - HTTP 400, code `INVALID_TEMPLATE_PARAMS`.
  - It is kept as a refused send whose `refused` reads `Value <n> <why>, which WhatsApp refuses`.
  - It raises no alarm, the same as the existing values-count refusal.
  - The server's sender records it as failure `zernio:INVALID_TEMPLATE_PARAMS`.

- [ ] **Step 1: Write the failing test**

In `Server/sandbox/zernio.test.ts`, add this test as the last one inside `describe("sends", () => { … })`: right after the test `answers 'too many requests' when asked, and refuses what WhatsApp would refuse`, before the `});` on line 319 that closes the describe (the line before `describe("the alarm", …)`).

```ts
  it("refuses a value WhatsApp refuses: empty, or with a line break, a tab or more than 4 spaces in a row", async () => {
    // Two values, as in a ready template: the first name, then the office's text.
    await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ('message_kkkkkk', 'he', 'custom', 'x', 'x')");
    await zernio.createTemplate({
      name: "message_kkkkkk",
      language: "he",
      body: "שלום {{1}}, עדכון לגבי הנסיעה:\n{{2}}\nלשאלות השיבו להודעה.",
      examples: ["שרה", "שעת ההמראה עודכנה."],
    });
    await vi.waitFor(async () => expect(await templateStatusInCrm("message_kkkkkk")).toBe("APPROVED"), WAIT);
    const send = { to: "972500000401", name: "message_kkkkkk", language: "he" };
    const refused = ["נשארו מקומות.\nלפרטים השיבו.", "נשארו מקומות.\tלפרטים השיבו.", `נשארו מקומות.${" ".repeat(5)}לפרטים השיבו.`, "   "];
    for (const text of refused) {
      await expect(zernio.sendTemplate({ ...send, params: ["אורי", text] })).rejects.toMatchObject({ status: 400, code: "INVALID_TEMPLATE_PARAMS" });
    }
    // Four spaces in a row are still a value WhatsApp takes.
    const fourSpaces = `נשארו מקומות.${" ".repeat(4)}לפרטים השיבו.`;
    const { messageId } = await zernio.sendTemplate({ ...send, params: ["אורי", fourSpaces] });

    expect(standIn.sends().map((entry) => entry.refused)).toEqual([
      null,
      "Value 2 is empty, which WhatsApp refuses",
      "Value 2 has more than 4 spaces in a row, which WhatsApp refuses",
      "Value 2 has a tab, which WhatsApp refuses",
      "Value 2 has a line break, which WhatsApp refuses",
    ]);
    expect(standIn.sends()[0]).toMatchObject({ id: messageId, text: `שלום אורי, עדכון לגבי הנסיעה:\n${fourSpaces}\nלשאלות השיבו להודעה.` });
    expect(standIn.alarms()).toEqual([]);
  });
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run sandbox/zernio.test.ts`
Expected: FAIL, 1 failed and 13 passed. The new test's first `rejects` gets a resolved promise, because the stand-in still sends a value with a line break.

- [ ] **Step 3: Add the check to the stand-in**

(a) In `Server/sandbox/zernio.ts`, in the module comment, replace these two lines:

```ts
 * - a send: kept for the Zernio page, its file fetched from its link as WhatsApp does for each send,
 *   then "delivered" and "read" posted to the server's webhook, signed as Zernio signs;
```

with:

```ts
 * - a send: kept for the Zernio page, its file fetched from its link as WhatsApp does for each send,
 *   then "delivered" and "read" posted to the server's webhook, signed as Zernio signs. A value WhatsApp
 *   refuses (empty, or with a line break, a tab or more than 4 spaces in a row) is refused here too;
```

(b) Right after the function `filledText` (it ends at line 126), add:

```ts

/**
 * Why WhatsApp would refuse a send's value, or null. A value can't be empty, and can't carry a line break,
 * a tab or more than 4 spaces in a row (WhatsApp's 132018). The server flattens every value (templateValue).
 */
export function valueProblem(value: string): string | null {
  if (!value.trim()) return "is empty";
  if (/[\r\n]/.test(value)) return "has a line break";
  if (value.includes("\t")) return "has a tab";
  if (/ {5,}/.test(value)) return "has more than 4 spaces in a row";
  return null;
}
```

(c) In the handler of `api.post("/api/v1/inbox/conversations", …)`, replace:

```ts
    const needed = placeholderCount(template.body);
    if (draft.params.length !== needed) {
      refuse(400, `Values: the template has ${needed}, the send ${draft.params.length}`, "INVALID_TEMPLATE_PARAMS");
      return;
    }
```

with:

```ts
    const needed = placeholderCount(template.body);
    if (draft.params.length !== needed) {
      refuse(400, `Values: the template has ${needed}, the send ${draft.params.length}`, "INVALID_TEMPLATE_PARAMS");
      return;
    }
    for (const [index, value] of draft.params.entries()) {
      const why = valueProblem(value);
      if (why) {
        refuse(400, `Value ${index + 1} ${why}, which WhatsApp refuses`, "INVALID_TEMPLATE_PARAMS");
        return;
      }
    }
```

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run sandbox/zernio.test.ts`
Expected: PASS, 14 tests.

- [ ] **Step 5: Type-check and lint**

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run lint`
Expected: no errors.

- [ ] **Step 6: Commit** (from the worktree root)

```bash
git add Server/sandbox/zernio.ts Server/sandbox/zernio.test.ts
git commit -m "Sandbox: the stand-in Zernio refuses a template value WhatsApp refuses

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The sandbox makes the ready templates

**Files:**
- Modify: `Server/sandbox/config.ts` (add `SAMPLE_FILES_DIR` at the end)
- Modify: `Server/sandbox/sending.ts` (the whole file, below)
- Create (test): `Server/sandbox/ready-templates.test.ts`

**Interfaces:**
- Consumes, from the server foundation plan (contract, "New server module"), all from `Server/src/domains/greetings/ready-templates.ts`:
  - `runTemplateChecks(deps: ReadyTemplateDeps): Promise<void>`
  - `ensureReadyTemplates(deps: ReadyTemplateDeps): Promise<{ created: string[]; adopted: string[]; skipped: string[]; failed: string[] }>`
  - `interface ReadyTemplateDeps { db: Db; zernio: ZernioClient; language: string; senderName: string; mediaDir: string; mediaPublicUrl: string | undefined; samplesDir: string; now: () => Date }`
  - `READY_VARIANTS: readonly ReadyVariant[]`, where `ReadyVariant` is `{ isAd: boolean; kind: MediaKind | null }`
  - `readyTemplateName(variant: ReadyVariant): string`
  - `readyBody(isAd: boolean, senderName: string): string`
  - `readyFooter(isAd: boolean, senderName: string): string | null`
  - `readyParams(firstName: string | null | undefined, filledText: string): [string, string] | null`
  - `readyFilledBody(isAd: boolean, senderName: string, params: readonly [string, string]): string`
- Consumes, also from the server foundation: migration 017 (`whatsapp_templates.purpose = 'ready'`, `ready_ad`), and the sample rows `ready-sample.jpg`, `ready-sample.mp4` and `ready-sample.pdf` in `message_media`, with `created_by` NULL.
- Consumes, existing code: `storeMedia`, `createMediaRouter` and `MediaKind` (`message-media.ts`); `createZernioClient` and `ZernioClient`; `createZernioWebhookRouter`; `createTestDb` and `TEST_DB_TIMEOUT_MS`; `createStandInZernio` and `ZernioStandIn`, with Task 1's check on values.
- Produces:
  - `export const SAMPLE_FILES_DIR: string` in `Server/sandbox/config.ts`, which is `Server/public/ready-samples`.
  - `startSandboxSending(db)` runs `runTemplateChecks` every `TEMPLATE_CHECK_MS` (10 000 ms) with `{ db, zernio, language: env.ZERNIO_TEMPLATE_LANGUAGE, senderName: env.MESSAGES_SENDER_NAME, mediaDir: env.MESSAGE_MEDIA_DIR, mediaPublicUrl: env.MEDIA_PUBLIC_URL, samplesDir: SAMPLE_FILES_DIR, now }`.
  - For Task 3, in `Server/sandbox/ready-templates.test.ts`: the module-level `db: TestDb`, `standIn: ZernioStandIn` and `media: string` (the message files' folder); the helpers `readyDeps(): ReadyTemplateDeps` and `allApproved(): Promise<void>`; the constant `READY_NAMES: string[]` (the 8 names, sorted).

- [ ] **Step 1: Check that the server foundation is built**

Run (from `Server/`): `grep -cE "export (async function (runTemplateChecks|ensureReadyTemplates)|const READY_VARIANTS)" src/domains/greetings/ready-templates.ts && ls src/db/migrations/017_ready_templates.ts`
Expected: `3`, then the migration's path. If not, stop: the server foundation plan isn't built yet.

- [ ] **Step 2: Write the failing test**

Create `Server/sandbox/ready-templates.test.ts`:

```ts
import { existsSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../src/db/test-db.js";
import { createMediaRouter, storeMedia, type MediaKind } from "../src/domains/greetings/message-media.js";
import {
  ensureReadyTemplates,
  READY_VARIANTS,
  readyBody,
  readyFilledBody,
  readyFooter,
  readyParams,
  readyTemplateName,
  runTemplateChecks,
  type ReadyTemplateDeps,
} from "../src/domains/greetings/ready-templates.js";
import { createZernioClient, type ZernioClient } from "../src/domains/greetings/zernio.client.js";
import { createZernioWebhookRouter } from "../src/domains/greetings/zernio.webhook.js";
import { SAMPLE_FILES_DIR } from "./config.js";
import { createStandInZernio, type ZernioStandIn } from "./zernio.js";

const KEY = "ready-test-key";
const ACCOUNT = "ready-test-account";
const SECRET = "ready-test-secret";
/** A made-up sender, in place of MESSAGES_SENDER_NAME. */
const SENDER = "משרד לדוגמה";
/** Short, but long enough that a template is still in review right after it's made. */
const TIMING = { reviewMs: 300, deliveredMs: 200, readMs: 400 };
const WAIT = { timeout: 5_000 };
/** The first bytes of a JPEG, padded to 100 bytes: a message's own picture. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(96)]);
/** Each header kind's sample, as committed in Server/public/ready-samples. */
const SAMPLES: Record<MediaKind, { file: string; mimeType: string }> = {
  image: { file: "sample.jpg", mimeType: "image/jpeg" },
  video: { file: "sample.mp4", mimeType: "video/mp4" },
  document: { file: "sample.pdf", mimeType: "application/pdf" },
};
const READY_NAMES = READY_VARIANTS.map(readyTemplateName).sort();

let db: TestDb;
let server: Server;
let base: string;
let dir: string;
/** The server's message files (MESSAGE_MEDIA_DIR): a folder of its own, as in the sandbox, so a reset can remove it. */
let media: string;
let standIn: ZernioStandIn;
let zernio: ZernioClient;

beforeAll(async () => {
  db = await createTestDb();
  // The stand-in beside the server's own file route and webhook, as in the sandbox.
  const app = express();
  app.use("/zernio", (req, res, next) => standIn.api(req, res, next));
  app.use("/api/media", createMediaRouter({ db: async () => db, dir: () => media }));
  app.use(
    "/api/zernio",
    express.raw({ type: "application/json" }),
    createZernioWebhookRouter({ db: async () => db, secret: () => SECRET, accountId: () => ACCOUNT, now: () => new Date() }),
  );
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, TEST_DB_TIMEOUT_MS);

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.close();
});

beforeEach(async () => {
  await db.reset();
  dir = await mkdtemp(path.join(os.tmpdir(), "ready-templates-"));
  media = path.join(dir, "message-media");
  standIn = createStandInZernio({
    apiKey: KEY,
    accountId: ACCOUNT,
    webhookSecret: SECRET,
    webhookUrl: `${base}/api/zernio/webhook`,
    mediaUrl: `${base}/api/media`,
    dataDir: path.join(dir, "zernio"),
    timing: TIMING,
  });
  zernio = createZernioClient({ apiKey: KEY, accountId: ACCOUNT, baseUrl: `${base}/zernio/api/v1` });
  return async () => {
    standIn.reset();
    await rm(dir, { recursive: true, force: true });
  };
});

/** What sending.ts gives the templates job, with this test's stand-in and folders. */
function readyDeps(): ReadyTemplateDeps {
  return {
    db,
    zernio,
    language: "he",
    senderName: SENDER,
    mediaDir: media,
    mediaPublicUrl: `${base}/api/media`,
    samplesDir: SAMPLE_FILES_DIR,
    now: () => new Date(),
  };
}

/** Waits until the CRM has all 8 ready templates, approved: the stand-in's verdicts came in on the webhook. */
async function allApproved(): Promise<void> {
  await vi.waitFor(async () => {
    const { rows } = await db.query<{ status: string; n: number }>(
      "SELECT status, count(*)::int AS n FROM whatsapp_templates WHERE purpose = 'ready' GROUP BY status",
    );
    expect(rows).toEqual([{ status: "APPROVED", n: 8 }]);
  }, WAIT);
}

describe("the ready templates at the stand-in Zernio", () => {
  it("have their three samples where the sandbox looks for them", () => {
    for (const sample of Object.values(SAMPLES)) expect(existsSync(path.join(SAMPLE_FILES_DIR, sample.file))).toBe(true);
  });

  it("are made by the templates job with their samples, in the shape the stand-in takes, and approved a moment later", async () => {
    await runTemplateChecks(readyDeps());

    const made = new Map(standIn.templates().map((template) => [template.name, template]));
    expect([...made.keys()].sort()).toEqual(READY_NAMES);
    for (const variant of READY_VARIANTS) {
      const template = made.get(readyTemplateName(variant))!;
      expect(template).toMatchObject({
        language: "he",
        category: "MARKETING",
        body: readyBody(variant.isAd, SENDER),
        footer: readyFooter(variant.isAd, SENDER),
      });
      if (variant.kind === null) {
        expect(template.header).toBeNull();
      } else {
        // The stand-in fetched the sample from the server's file route, as Zernio does for WhatsApp's review.
        const sample = SAMPLES[variant.kind];
        expect(template.header).toEqual({
          format: variant.kind,
          link: expect.stringContaining(`${base}/api/media/`),
          mimeType: sample.mimeType,
          size: statSync(path.join(SAMPLE_FILES_DIR, sample.file)).size,
        });
      }
    }
    // Each sample is stored once, and both wordings' templates use it.
    for (const kind of ["image", "video", "document"] as const) {
      expect(made.get(readyTemplateName({ isAd: true, kind }))!.header!.link).toBe(made.get(readyTemplateName({ isAd: false, kind }))!.header!.link);
    }
    const { rows: samples } = await db.query<{ file_name: string }>(
      "SELECT file_name FROM message_media WHERE created_by IS NULL ORDER BY file_name",
    );
    expect(samples.map((row) => row.file_name)).toEqual(["ready-sample.jpg", "ready-sample.mp4", "ready-sample.pdf"]);

    await allApproved();
    expect(standIn.alarms()).toEqual([]);
  });

  it("carry a message's two values and its own file to the stand-in, filled into the template as the person reads it", async () => {
    await runTemplateChecks(readyDeps());
    await allApproved();
    const own = await storeMedia(db, media, { bytes: JPEG, type: "image/jpeg", fileName: "trip.jpg", createdBy: null, now: new Date() });
    const link = `${base}/api/media/${own.token}`;
    const ad = readyParams("שרה", "ההרשמה לטיסה נפתחה.\nנשארו מקומות אחרונים.")!;
    const plain = readyParams(null, "שעת ההמראה עודכנה ל-06:30.")!;
    // The text is one paragraph, as WhatsApp takes it, and "רב" stands in for a missing first name.
    expect(ad).toEqual(["שרה", "ההרשמה לטיסה נפתחה. נשארו מקומות אחרונים."]);
    expect(plain).toEqual(["רב", "שעת ההמראה עודכנה ל-06:30."]);

    const first = await zernio.sendTemplate({ to: "972500000201", name: "ready_v1_ad_image", language: "he", params: ad, headerLink: link });
    const second = await zernio.sendTemplate({ to: "972500000301", name: "ready_v1_plain_text", language: "he", params: plain });

    // The stand-in fetches the file after it answers, as WhatsApp does for each send.
    await vi.waitFor(() => expect(standIn.sends()[1]!.header).toEqual({ link, mimeType: "image/jpeg", size: JPEG.length, problem: null }), WAIT);
    expect(standIn.sends()).toMatchObject([
      { id: second.messageId, template: "ready_v1_plain_text", params: plain, refused: null, text: readyFilledBody(false, SENDER, plain), footer: null, header: null },
      { id: first.messageId, template: "ready_v1_ad_image", params: ad, refused: null, text: readyFilledBody(true, SENDER, ad), footer: readyFooter(true, SENDER) },
    ]);
    // What the person reads, which is also the CRM's history of the message (messages.body).
    expect(standIn.sends()[0]!.text).toBe(
      "שלום רב, עדכון ממשרד לדוגמה (אור הצדיק) לגבי הנסיעה לאומן:\nשעת ההמראה עודכנה ל-06:30.\nלשאלות אפשר להשיב להודעה הזאת.",
    );
    expect(standIn.alarms()).toEqual([]);
  });

  it("are adopted when the CRM lost them but the stand-in kept them: its 409, then its status", async () => {
    await runTemplateChecks(readyDeps());
    await allApproved();
    await db.query("DELETE FROM whatsapp_templates WHERE purpose = 'ready'");

    const outcome = await ensureReadyTemplates(readyDeps());
    expect({ ...outcome, adopted: [...outcome.adopted].sort() }).toEqual({ created: [], adopted: READY_NAMES, skipped: [], failed: [] });
    expect(standIn.templates()).toHaveLength(8);
    await allApproved();
  });
});
```

- [ ] **Step 3: Run it and see it fail**

Run: `npx vitest run sandbox/ready-templates.test.ts`
Expected: FAIL, because `SAMPLE_FILES_DIR` isn't in `config.ts` yet. Either the file doesn't load (the export is missing), or the four tests fail:
- `have their three samples…` fails on an undefined path (`The "path" argument must be of type string`).
- The second test finds no picture, video or PDF templates.
- The last two time out in `allApproved`.

- [ ] **Step 4: Add the samples folder to the sandbox's config**

At the end of `Server/sandbox/config.ts`, add:

```ts
/**
 * The ready templates' sample files, committed in Server/public/ready-samples. Found from this folder, not from
 * the working directory: start.ts moves that to Server/sandbox before the server's code loads.
 */
export const SAMPLE_FILES_DIR = join(SANDBOX_DIR, "..", "public", "ready-samples");
```

- [ ] **Step 5: Run it and see it pass**

Run: `npx vitest run sandbox/ready-templates.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 6: Run the templates job in the sandbox**

Replace `Server/sandbox/sending.ts` with:

```ts
/**
 * The sandbox's sending, in place of the server's greetings crons (src/domains/greetings/greetings.cron.ts):
 * the same tick every 5 seconds instead of every minute, and the WhatsApp templates job every 10 seconds
 * instead of every 5 minutes. That job makes the 8 ready templates at the stand-in Zernio (on the first start
 * and after "Reset everything"), re-checks them, and asks after templates in review; the stand-in's webhook
 * usually says first. Built from the server's own pieces, so a message goes out here the way it goes out
 * there, through the channel the settings give, which run.ts checked is the stand-in Zernio.
 */
import { env } from "../src/config/env.js";
import { logger } from "../src/config/logger.js";
import type { Db } from "../src/config/pg.js";
import { greetingsChannelFromEnv } from "../src/domains/greetings/greetings.channels.js";
import { runGreetingsTick } from "../src/domains/greetings/greetings.cron.js";
import { mediaLink } from "../src/domains/greetings/message-media.js";
import type { SenderDeps } from "../src/domains/greetings/outbox.sender.js";
import { isQuietTime } from "../src/domains/greetings/quiet-times.js";
import { runTemplateChecks, type ReadyTemplateDeps } from "../src/domains/greetings/ready-templates.js";
import { zernioFromEnv } from "../src/domains/greetings/zernio.client.js";
import { isAllowed } from "../src/domains/whatsapp/uman-welcome.service.js";
import { SAMPLE_FILES_DIR } from "./config.js";

export const TICK_MS = 5_000;
export const TEMPLATE_CHECK_MS = 10_000;

export interface SandboxSending {
  /**
   * keepQuietTimes off (the default): messages go out at any hour, so the flow can be tried whenever.
   * On: Israel's quiet times hold them, as on the server.
   */
  toggles: { keepQuietTimes: boolean };
  /** Whether it's a quiet time in Israel now. */
  quietNow(): boolean;
}

/** Runs a job, waits, and runs it again: never two at once. A failure is logged, and the next run goes ahead. */
function repeat(label: string, ms: number, job: () => Promise<unknown>): void {
  const run = async () => {
    try {
      await job();
    } catch (err) {
      logger.error({ err }, `Sandbox: ${label} failed`);
    }
    setTimeout(() => void run(), ms);
  };
  setTimeout(() => void run(), ms);
}

export function startSandboxSending(db: Db): SandboxSending {
  const zernio = zernioFromEnv();
  const channel = greetingsChannelFromEnv();
  // run.ts checked the settings; this makes sure they gave the stand-in Zernio, not a dry run or the gateway.
  if (!zernio || channel.name !== "zernio") throw new Error("the stand-in Zernio isn't the greetings channel");
  const toggles = { keepQuietTimes: false };
  const deps: SenderDeps = {
    db,
    channel,
    isAllowed,
    maxPerRun: env.GREETINGS_MAX_PER_RUN,
    pacingMs: env.GREETINGS_PACING_MS,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    quiet: (at) => toggles.keepQuietTimes && isQuietTime(at),
    dailyLimit: env.GREETINGS_DAILY_LIMIT,
    mediaLink: (token) => mediaLink(env.MEDIA_PUBLIC_URL, token),
  };
  // The server's templates job, with the sandbox's files: the samples from the repo, stored in the sandbox's
  // media folder and served at its own address, where the stand-in fetches them.
  const ready: ReadyTemplateDeps = {
    db,
    zernio,
    language: env.ZERNIO_TEMPLATE_LANGUAGE,
    senderName: env.MESSAGES_SENDER_NAME,
    mediaDir: env.MESSAGE_MEDIA_DIR,
    mediaPublicUrl: env.MEDIA_PUBLIC_URL,
    samplesDir: SAMPLE_FILES_DIR,
    now: () => new Date(),
  };
  repeat("greetings tick", TICK_MS, () => runGreetingsTick(deps));
  repeat("WhatsApp templates", TEMPLATE_CHECK_MS, () => runTemplateChecks(ready));
  return { toggles, quietNow: () => isQuietTime(new Date()) };
}
```

- [ ] **Step 7: Type-check, lint and run the sandbox's tests**

Run: `npm run typecheck`
Expected: no errors. (`refreshWaitingTemplates` is no longer imported here: `runTemplateChecks` calls it.)

Run: `npm run lint`
Expected: no errors.

Run: `npx vitest run sandbox`
Expected: PASS, 4 files (`settings`, `zernio`, `crm`, `ready-templates`).

- [ ] **Step 8: Commit** (from the worktree root)

```bash
git add Server/sandbox/config.ts Server/sandbox/sending.ts Server/sandbox/ready-templates.test.ts
git commit -m "Sandbox: make the ready templates at the stand-in Zernio every 10 seconds

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: "Reset everything" brings them back, never mid-run, and the click-through

**Files:**
- Modify: `Server/sandbox/sending.ts` (the whole file, below)
- Modify: `Server/sandbox/crm.ts` (imports, lines 1 and 7; a new `resetCrmAndZernio` after `resetSandboxCrm`, which ends at line 90)
- Modify: `Server/sandbox/run.ts` (imports, lines 2 and 10; the block at lines 67–82)
- Modify: `Server/sandbox/README.md` (the "Designs" line; everything from `## Custom messages` to the end)
- Create (test): `Server/sandbox/sending.test.ts`
- Modify (test): `Server/sandbox/ready-templates.test.ts` (one import, one test)

**Interfaces:**
- Consumes:
  - from Task 2: `ready-templates.test.ts`'s `db`, `standIn`, `media`, `readyDeps()`, `allApproved()` and `READY_NAMES`;
  - `startSandboxSending` and `SandboxSending` (`sending.ts`);
  - existing: `resetSandboxCrm(db: Db): Promise<void>` (`crm.ts`) and `ZernioStandIn.reset(): void` (`zernio.ts`);
  - from the server foundation: `runTemplateChecks`.
- Produces:
  - `export function oneAtATime(): <T>(work: () => Promise<T>) => Promise<T>` in `Server/sandbox/sending.ts`: one piece of work at a time, in the order asked; a failure goes to its own caller and doesn't stop the next.
  - `SandboxSending.betweenTemplateChecks<T>(work: () => Promise<T>): Promise<T>`: the templates job runs through the same `oneAtATime`, so this work never overlaps a run.
  - `export async function resetCrmAndZernio(db: Db, parts: { fileDirs: readonly string[]; zernio: Pick<ZernioStandIn, "reset"> }): Promise<void>` in `Server/sandbox/crm.ts`.
  - `run.ts`'s `resetCrm` becomes `sending.betweenTemplateChecks(() => resetCrmAndZernio(crm, { fileDirs: [filesDir, MESSAGE_MEDIA_DIR], zernio }))`.

- [ ] **Step 1: Write the failing tests**

(a) Create `Server/sandbox/sending.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { oneAtATime } from "./sending.js";

describe("oneAtATime", () => {
  it("starts a piece of work only once the one before it has ended, even when that one failed", async () => {
    const inTurn = oneAtATime();
    const steps: string[] = [];
    let endFirst: () => void = () => undefined;
    const first = inTurn(async () => {
      steps.push("first starts");
      await new Promise<void>((resolve) => {
        endFirst = () => resolve();
      });
      steps.push("first ends");
      throw new Error("the first failed");
    });
    const second = inTurn(async () => {
      steps.push("second");
      return 2;
    });

    await vi.waitFor(() => expect(steps).toEqual(["first starts"]));
    // The second waits while the first is still going.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(steps).toEqual(["first starts"]);

    endFirst();
    await expect(first).rejects.toThrow("the first failed");
    await expect(second).resolves.toBe(2);
    expect(steps).toEqual(["first starts", "first ends", "second"]);
  });
});
```

(b) In `Server/sandbox/ready-templates.test.ts`, add this import right after `import { SAMPLE_FILES_DIR } from "./config.js";`:

```ts
import { resetCrmAndZernio } from "./crm.js";
```

and add this test as the last one inside `describe("the ready templates at the stand-in Zernio", …)`, after the test `are adopted when the CRM lost them…`:

```ts
  it("come back by themselves after 'Reset everything', samples and all", async () => {
    await runTemplateChecks(readyDeps());
    await allApproved();

    // What run.ts's reset does, here with the message files' folder only.
    await resetCrmAndZernio(db, { fileDirs: [media], zernio: standIn });
    expect(standIn.templates()).toEqual([]);
    const { rows: left } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM whatsapp_templates");
    expect(left[0]!.n).toBe(0);
    expect(existsSync(media)).toBe(false);

    // The next run makes them all again, with no 409: the stand-in forgot them too.
    await runTemplateChecks(readyDeps());
    expect(standIn.templates().map((template) => template.name).sort()).toEqual(READY_NAMES);
    await allApproved();
    const { rows: samples } = await db.query<{ id: string }>("SELECT id FROM message_media WHERE created_by IS NULL");
    expect(samples).toHaveLength(3);
    for (const { id } of samples) expect(existsSync(path.join(media, id))).toBe(true);
    expect(standIn.alarms()).toEqual([]);
  });
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run sandbox/sending.test.ts sandbox/ready-templates.test.ts`
Expected: FAIL. `sending.test.ts` fails with `oneAtATime is not a function`. The new reset test fails with `resetCrmAndZernio is not a function`. Task 2's 4 tests still pass. (If a missing export stops a file from loading instead, that counts as the expected failure too.)

- [ ] **Step 3: Write `oneAtATime` and `betweenTemplateChecks`**

Replace `Server/sandbox/sending.ts` with:

```ts
/**
 * The sandbox's sending, in place of the server's greetings crons (src/domains/greetings/greetings.cron.ts):
 * the same tick every 5 seconds instead of every minute, and the WhatsApp templates job every 10 seconds
 * instead of every 5 minutes. That job makes the 8 ready templates at the stand-in Zernio (on the first start
 * and after "Reset everything"), re-checks them, and asks after templates in review; the stand-in's webhook
 * usually says first. Built from the server's own pieces, so a message goes out here the way it goes out
 * there, through the channel the settings give, which run.ts checked is the stand-in Zernio.
 */
import { env } from "../src/config/env.js";
import { logger } from "../src/config/logger.js";
import type { Db } from "../src/config/pg.js";
import { greetingsChannelFromEnv } from "../src/domains/greetings/greetings.channels.js";
import { runGreetingsTick } from "../src/domains/greetings/greetings.cron.js";
import { mediaLink } from "../src/domains/greetings/message-media.js";
import type { SenderDeps } from "../src/domains/greetings/outbox.sender.js";
import { isQuietTime } from "../src/domains/greetings/quiet-times.js";
import { runTemplateChecks, type ReadyTemplateDeps } from "../src/domains/greetings/ready-templates.js";
import { zernioFromEnv } from "../src/domains/greetings/zernio.client.js";
import { isAllowed } from "../src/domains/whatsapp/uman-welcome.service.js";
import { SAMPLE_FILES_DIR } from "./config.js";

export const TICK_MS = 5_000;
export const TEMPLATE_CHECK_MS = 10_000;

export interface SandboxSending {
  /**
   * keepQuietTimes off (the default): messages go out at any hour, so the flow can be tried whenever.
   * On: Israel's quiet times hold them, as on the server.
   */
  toggles: { keepQuietTimes: boolean };
  /** Whether it's a quiet time in Israel now. */
  quietNow(): boolean;
  /**
   * Runs work between two runs of the WhatsApp templates job, never during one. "Reset everything" goes
   * through it, so no run makes or adopts templates against a CRM and a stand-in that are half reset.
   */
  betweenTemplateChecks<T>(work: () => Promise<T>): Promise<T>;
}

/** Runs one piece of work at a time, in the order asked. A failure goes to its own caller and doesn't stop the next. */
export function oneAtATime(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const run = last.then(work);
    last = run.catch(() => undefined);
    return run;
  };
}

/** Runs a job, waits, and runs it again: never two at once. A failure is logged, and the next run goes ahead. */
function repeat(label: string, ms: number, job: () => Promise<unknown>): void {
  const run = async () => {
    try {
      await job();
    } catch (err) {
      logger.error({ err }, `Sandbox: ${label} failed`);
    }
    setTimeout(() => void run(), ms);
  };
  setTimeout(() => void run(), ms);
}

export function startSandboxSending(db: Db): SandboxSending {
  const zernio = zernioFromEnv();
  const channel = greetingsChannelFromEnv();
  // run.ts checked the settings; this makes sure they gave the stand-in Zernio, not a dry run or the gateway.
  if (!zernio || channel.name !== "zernio") throw new Error("the stand-in Zernio isn't the greetings channel");
  const toggles = { keepQuietTimes: false };
  const deps: SenderDeps = {
    db,
    channel,
    isAllowed,
    maxPerRun: env.GREETINGS_MAX_PER_RUN,
    pacingMs: env.GREETINGS_PACING_MS,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    quiet: (at) => toggles.keepQuietTimes && isQuietTime(at),
    dailyLimit: env.GREETINGS_DAILY_LIMIT,
    mediaLink: (token) => mediaLink(env.MEDIA_PUBLIC_URL, token),
  };
  // The server's templates job, with the sandbox's files: the samples from the repo, stored in the sandbox's
  // media folder and served at its own address, where the stand-in fetches them.
  const ready: ReadyTemplateDeps = {
    db,
    zernio,
    language: env.ZERNIO_TEMPLATE_LANGUAGE,
    senderName: env.MESSAGES_SENDER_NAME,
    mediaDir: env.MESSAGE_MEDIA_DIR,
    mediaPublicUrl: env.MEDIA_PUBLIC_URL,
    samplesDir: SAMPLE_FILES_DIR,
    now: () => new Date(),
  };
  const templateChecks = oneAtATime();
  repeat("greetings tick", TICK_MS, () => runGreetingsTick(deps));
  repeat("WhatsApp templates", TEMPLATE_CHECK_MS, () => templateChecks(() => runTemplateChecks(ready)));
  return { toggles, quietNow: () => isQuietTime(new Date()), betweenTemplateChecks: templateChecks };
}
```

- [ ] **Step 4: Write `resetCrmAndZernio`**

In `Server/sandbox/crm.ts`:

(a) Replace line 1:

```ts
import { PGlite, types } from "@electric-sql/pglite";
```

with:

```ts
import { rmSync } from "node:fs";
import { PGlite, types } from "@electric-sql/pglite";
```

(b) Replace line 7:

```ts
import { SAMPLE_CUSTOMERS, SAMPLE_LEADS, SAMPLE_TRIP, SANDBOX_STAFF_PHONE } from "./people.js";
```

with:

```ts
import { SAMPLE_CUSTOMERS, SAMPLE_LEADS, SAMPLE_TRIP, SANDBOX_STAFF_PHONE } from "./people.js";
import type { ZernioStandIn } from "./zernio.js";
```

(c) Right after the function `resetSandboxCrm` (its closing `}`), add:

```ts

/**
 * "Reset everything" for the CRM, its files and the stand-in Zernio: empties the CRM (the sample people come
 * back), removes the given folders (the passport files, the message files), and empties the stand-in's
 * templates, sends and switches. The ready templates and their samples aren't made here: the next run of the
 * WhatsApp templates job makes them again, as on a first start.
 */
export async function resetCrmAndZernio(db: Db, parts: { fileDirs: readonly string[]; zernio: Pick<ZernioStandIn, "reset"> }): Promise<void> {
  await resetSandboxCrm(db);
  for (const dir of parts.fileDirs) rmSync(dir, { recursive: true, force: true });
  parts.zernio.reset();
}
```

- [ ] **Step 5: Reset through both in `run.ts`**

In `Server/sandbox/run.ts`:

(a) Delete line 2:

```ts
import { rmSync } from "node:fs";
```

(b) Replace line 10:

```ts
import { openSandboxCrm, resetSandboxCrm, sandboxEnter } from "./crm.js";
```

with:

```ts
import { openSandboxCrm, resetCrmAndZernio, sandboxEnter } from "./crm.js";
```

(c) Replace this block:

```ts
  chat = createSandboxChat({
    dataDir: join(DATA_DIR, "chat"),
    greenapi,
    dashboardUrl: `http://localhost:${DASHBOARD_PORT}`,
    aiKey: Boolean(process.env.OPENROUTER_API_KEY),
    db: crm,
    resetCrm: async () => {
      await resetSandboxCrm(crm);
      rmSync(filesDir, { recursive: true, force: true });
      rmSync(MESSAGE_MEDIA_DIR, { recursive: true, force: true });
      zernio.reset();
    },
  });
  // In place of the server's greetings crons: the same work every few seconds, through the stand-in Zernio only.
  // Its first run comes after the server below is listening.
  const sending = startSandboxSending(crm);
```

with:

```ts
  // In place of the server's greetings crons: the same work every few seconds, through the stand-in Zernio only.
  // Its first run comes after the server below is listening.
  const sending = startSandboxSending(crm);
  chat = createSandboxChat({
    dataDir: join(DATA_DIR, "chat"),
    greenapi,
    dashboardUrl: `http://localhost:${DASHBOARD_PORT}`,
    aiKey: Boolean(process.env.OPENROUTER_API_KEY),
    db: crm,
    // Between two runs of the WhatsApp templates job, so none works on a half-reset CRM and stand-in. The next
    // run makes the ready templates and their samples again.
    resetCrm: () => sending.betweenTemplateChecks(() => resetCrmAndZernio(crm, { fileDirs: [filesDir, MESSAGE_MEDIA_DIR], zernio })),
  });
```

- [ ] **Step 6: Run the tests and see them pass**

Run: `npx vitest run sandbox/sending.test.ts sandbox/ready-templates.test.ts`
Expected: PASS, 2 files, 6 tests (1 + 5).

- [ ] **Step 7: Update the README**

In `Server/sandbox/README.md`:

(a) Replace:

```md
[custom messages, part 7](../../docs/superpowers/specs/2026-12-10-custom-messages-design.md).
```

with:

```md
[custom messages, part 7](../../docs/superpowers/specs/2026-12-10-custom-messages-design.md), [ready templates](../../docs/superpowers/specs/2026-12-17-ready-templates-design.md).
```

(b) Replace everything from the line `## Custom messages` to the end of the file with:

```md
## Custom messages

- Your test number is +972500000901, on the sandbox's own user.
- A custom message goes out on one of 8 ready templates: two wordings (advertisement and plain update), each as text only, with a picture, a video or a PDF. WhatsApp approves them once. The sandbox makes them at the stand-in by itself, about 10 seconds after it starts and again after "Reset everything", and the stand-in approves them about 5 seconds later. Zernio's page lists them under "Templates", with their sample files.
- The server's sending runs every 5 seconds here, and its WhatsApp templates job every 10 seconds. On the server: every minute and every 5 minutes, and WhatsApp's first review of the 8 templates can take a day.
- Like WhatsApp, the stand-in refuses a value that is empty or has a line break, a tab or more than 4 spaces in a row: that send shows in red, "Not sent". The server makes the office's text one paragraph first, so it shouldn't happen.
- Israel's quiet times are off unless "Keep to Israel's quiet times" is on, on Zernio's page, so messages can be tried at any hour.
- Zernio's page can have WhatsApp reject the next template, skip the webhook for verdicts (the server then checks by itself), answer the next send "too many requests" (429), or have the next send blocked (131050). Each message sent has a "Reply הסר" button.
- To see the daily limit hold messages, put `GREETINGS_DAILY_LIMIT=3` in `Server/sandbox/.env`.

### Try a message

1. On Zernio's page, wait until the 8 `ready_v1_…` templates say "Approved".
2. **Write.** "Messages in the dashboard" opens Greetings → Messages. Press "New message", write the text (`{שם פרטי}` is the first name; `{שם הקבוצה}` is the trip's name when the message goes to one trip), choose who gets it, and add a made-up picture, video or PDF if you like.
3. **Continue to approval.** Nothing goes to WhatsApp: the message moves to Approve at once. (Pressed before the templates are ready, the dashboard says WhatsApp isn't ready yet, or the message waits as "Waiting for WhatsApp" and moves on by itself.)
4. **Send me a test.** On Zernio's page, a card to +972500000901 shows the ready template with your text filled in: the greeting with the sample name שרה, your text as one paragraph, the closing line, an advertisement's footer, and your own file above it.
5. **Approve sending.** A card for each person shows the same, with their own first name ("שלום רב," when there's none), then turns "Delivered" and "Read".

Use made-up photos, documents and files only, never real passports. Everything lives in `Server/sandbox/.data`, which git ignores. "Reset everything" in the chat empties it: the CRM (the sample people come back), the passport files, the messages and their files, and Zernio's page and switches. The ready templates and their samples come back by themselves within about 15 seconds.
```

- [ ] **Step 8: Run everything**

Run: `npx vitest run sandbox`
Expected: PASS, 5 files (`settings`, `zernio`, `crm`, `ready-templates`, `sending`).

Run: `npx vitest run`
Expected: every file passes except the known `src/domains/monday/monday.client.test.ts` (11 tests). If another file times out, rerun it alone first.

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run lint`
Expected: no errors. (`run.ts` no longer imports `rmSync` or `resetSandboxCrm`.)

- [ ] **Step 9: Check that nothing else changed**

Run (from the worktree root): `git status --short`
Expected: only the six files of this task, modified (`M`) or new (`??`): `Server/sandbox/sending.ts`, `Server/sandbox/sending.test.ts`, `Server/sandbox/crm.ts`, `Server/sandbox/run.ts`, `Server/sandbox/ready-templates.test.ts` and `Server/sandbox/README.md`. There should be no `.env` file and nothing under `Server/sandbox/.data`. An untracked `.impeccable/` or `.superpowers/` may show: it stays out of every commit.

- [ ] **Step 10: Commit** (from the worktree root)

```bash
git add Server/sandbox/sending.ts Server/sandbox/sending.test.ts Server/sandbox/crm.ts Server/sandbox/run.ts Server/sandbox/ready-templates.test.ts Server/sandbox/README.md
git commit -m "Sandbox: Reset everything waits for the templates job, and the ready templates come back after it

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## The user's click-through (by hand; agents skip this)

Do this once all four plans are built. Use ports 3300 and 5180 only, and made-up files only (a picture of your own that shows no one). The button labels are the dashboard plan's.

1. **Start.** In `Server/`: `npm run sandbox`. Expected: the summary, and no `stand-in Zernio alarm` line. If `Server/sandbox/.data` is from before this feature, press "Reset everything" in the chat (http://localhost:3300) first.
2. **The ready templates.** Open http://localhost:3300/zernio.html. Expected:
   - Within about 15 seconds, 8 templates named `ready_v1_ad_…` and `ready_v1_plain_…` show "In review", then "Approved" about 5 seconds later.
   - The picture, video and PDF ones show "Sample file: image/jpeg", "video/mp4" or "application/pdf", with a size.
   - The `ready_v1_ad_…` ones start with `פרסומת` and end with the footer `רונית ברש. להסרה השיבו הסר`. The plain ones have no footer.
   - There is no red banner.
3. **Write.** "Messages in the dashboard" opens Greetings → Messages. Make a new message:
   - title `בדיקת תבנית מוכנה`;
   - text on two lines: `נשארו מקומות אחרונים ב{שם הקבוצה}, {שם פרטי}.` and `לפרטים השיבו להודעה.`;
   - recipients: the trip `טיסת בדיקה לאומן` only (3 people);
   - a made-up picture, and Advertisement on.

   Expected: the preview shows `פרסומת`, then `שלום שרה, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:`, then the text as one paragraph with its fields filled in, then `לפרטים ולהרשמה אפשר להשיב להודעה הזאת.` and the footer.
4. **Continue to approval.** Expected: no confirm dialog, and the message is on the Approve step at once, with "Send me a test". Zernio's page shows no new template.
5. **Send me a test.** Expected, on Zernio's page, a card to +972500000901:
   - template `ready_v1_ad_image (he)`;
   - values `שרה · נשארו מקומות אחרונים בטיסת בדיקה לאומן, שרה. לפרטים השיבו להודעה.`;
   - your picture (not the template's sample), the filled-in text and the footer;
   - "Not in the CRM's queue: a test send", then "Delivered" and "Read".
6. **Approve sending.** Expected:
   - Within about 15 seconds, three cards, to …101, …201 and …302.
   - Each card uses the same template, with its own first name in the greeting and in the text (ישראל, שרה, מרים), and the picture.
   - Each turns "Delivered", then "Read", and "Messages in the CRM" reads `read: 3`.
7. **Reset.** In the chat, "Reset everything". Expected: Zernio's page empties. Within about 15 seconds the 8 templates are back and "Approved", with no alarm.
8. **Stop.** Ctrl+C, then `git status --short` from the worktree root. Expected: nothing new, apart from an untracked `.impeccable/` if the design hook made one.

If a step doesn't do what it says, note the step and what you saw. Nothing here is committed.
