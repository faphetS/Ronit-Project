# Custom messages: sandbox implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A stand-in Zernio for `npm run sandbox`, so the whole custom-messages flow (write, WhatsApp review, test, approve, send, receipts, stop replies) can be clicked through on this computer, with nothing ever sent for real.

**Architecture:** The sandbox already runs the server's own app on a throwaway PGlite CRM, beside a read-only stand-in GreenAPI and a test chat. This plan adds a stand-in Zernio on Zernio's own paths (`/zernio/api/v1/…`): it fetches a template's file from the server's public `/api/media` route as Zernio does, answers WhatsApp's review a few seconds later (to the server's check and on the signed webhook), accepts sends, posts signed delivery and read receipts, and shows every message on a page of its own. Before sending is switched on, the sandbox refuses every real service's setting and checks, twice, that every sender points at this computer. The sandbox runs the server's greetings tick itself, every 5 seconds.

**Tech Stack:** Node 22, Express 5, TypeScript (ESM, `.js` import suffixes), PGlite, vitest; a plain HTML/JS page like the existing test chat.

**Spec:** `docs/superpowers/specs/2026-12-10-custom-messages-design.md`, part 7 (Testing, the sandbox), with parts 3 and 5. **Builds on** the server plan `docs/superpowers/plans/2026-12-10-custom-messages-server.md`: all 15 of its tasks are done first. Task 7 here also needs the dashboard plan's screens (`2026-12-10-custom-messages-dashboard.md`).

## Global Constraints

- **Worktree:** `D:\work\Ronit-Project-custom-messages`, branch `feat/custom-messages`. Paths are relative to the worktree. Run `npm` and `npx` from `Server/`; run `git` from the worktree root.
- **Install once if missing:** `npm ci` in `Server/` and in `dashboard/` (the sandbox starts the dashboard's Vite).
- **Nothing is sent for real.** The sandbox's only Zernio is the stand-in on this computer. Tests use the stand-in and local servers only. Never put a real key or address in `Server/sandbox/.env`.
- **No push, merge or deploy.** Commit locally only.
- **The repo is public.** No secrets: the sandbox makes its keys on every start. Made-up people only: the names in `people.ts` (Task 1) and `9725000xxxxx` numbers.
- **Commits** end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `.impeccable/` or any `.env` file: `git add` names each file.
- **Never open or print any `.env` file,** `Server/sandbox/.env` included. Safety checks set settings in the shell instead.
- **Ports:** 3300 (sandbox) and 5180 (dashboard) only. Never 9333 or 5181.
- **Tests:** vitest, in the server's style (`vi.mock` of the logger, `createTestDb()`). Run a file with `npx vitest run <path>` from `Server/`. If the default pool doesn't start on this machine, add `--no-file-parallelism --pool=threads`. Run only the files a step names, once; report a flake instead of rerunning it.
- **Type-check and lint:** `npm run typecheck` (the server and the sandbox, `tsconfig.sandbox.json`) and `npm run lint`. The pages are checked by eye.
- **Sandbox settings, exact values:**
  - `ZERNIO_API_URL` = `http://127.0.0.1:3300/zernio/api/v1`; `ZERNIO_API_KEY`, `ZERNIO_WHATSAPP_ACCOUNT_ID` and `ZERNIO_WEBHOOK_SECRET` random on every start.
  - `MESSAGE_MEDIA_DIR` = `Server/sandbox/.data/message-media`; `MEDIA_PUBLIC_URL` = `http://127.0.0.1:3300/api/media`.
  - The server's webhook, where the stand-in posts: `http://127.0.0.1:3300/api/zernio/webhook`.
  - `GREETINGS_ENABLED=true`, `GREETINGS_CHANNEL=zernio`, `GREETINGS_PACING_MS=1000`, `RONIT_WA_ALLOWED_NUMBERS` = the made-up numbers only (never `all`).
  - Off: `WA_FOLLOWUP_ENABLED=false`, `IG_OUTBOUND_DRYRUN=true`, `IG_COMMENT_HANDLER_ENABLED=false`, `LEAD_SHEET_ENABLED=false`, `MONDAY_COPY_ENABLED=false`, `SMTP_HOST=localhost`, `META_TOKEN_FILE_PATH` inside `.data` (never created).
  - Refused at start when set anywhere: `DATABASE_URL`, `RONIT_WA_SEND_URL`, `RONIT_WA_SEND_TOKEN`, `RONIT_WA_HISTORY_URL`, `RONIT_WA_HISTORY_TOKEN`, `MONDAY_API_TOKEN`, `IG_ACCESS_TOKEN`.
- **Sandbox timing:** WhatsApp's review 5 s; "delivered" 2 s and "read" 6 s after a send; the greetings tick every 5 s; template checks every 10 s.
- **Zernio's shapes** are the server plan's (its Global Constraints, checked against docs.zernio.com on 2026-12-10). Where Zernio's docs say nothing (a missing template, a sample it can't download), the stand-in's answers are its own errors; they only need to be errors the server reports.

### Every sender, and how the sandbox keeps it off

| Sender (code) | Its settings | In the sandbox |
|---|---|---|
| Zernio: templates and sends (`greetings/zernio.client.ts`); passport replies (`passports/zernio-inbox.ts`, not wired today) | `ZERNIO_API_URL`, `ZERNIO_API_KEY`, `ZERNIO_WHATSAPP_ACCOUNT_ID`, `ZERNIO_WEBHOOK_SECRET` | The URL is the stand-in, checked twice. The key, account and secret are made per run, never read from a `.env`. Any other path raises the stand-in's alarm. |
| The greetings outbox (`greetings/greetings.channels.ts`, `outbox.sender.ts`) | `GREETINGS_ENABLED`, `GREETINGS_CHANNEL` | On, channel `zernio`, never `gateway` (checked). The sandbox's own loop (Task 4) builds the channel from these settings, and refuses to start unless it's Zernio. |
| The old WhatsApp gateway on the office's phone (`whatsapp/whatsapp.gateway.ts`): the Uman welcome, the Uman follow-up, greetings' gateway channel | `RONIT_WA_SEND_URL`, `RONIT_WA_SEND_TOKEN` | Must be absent, or the sandbox refuses to start; without them the gateway stops before any call. A blank value can't be set: the server rejects one. |
| The gateway's chat history (`whatsapp/whatsapp.history.ts`) | `RONIT_WA_HISTORY_URL`, `RONIT_WA_HISTORY_TOKEN` | Must be absent. |
| The Uman follow-up (`whatsapp/uman-followup.service.ts`, `whatsapp.controller.ts`) | `WA_FOLLOWUP_ENABLED` | `false` (checked). Its cron is never started either. |
| Who may get any WhatsApp (`whatsapp/uman-welcome.service.ts` `isAllowed`) | `RONIT_WA_ALLOWED_NUMBERS` | Only the made-up numbers of `people.ts`, never `all` (checked). |
| Instagram DMs and comment replies (`meta/meta.outbound.service.ts`, `meta.comment.service.ts`) | `IG_ACCESS_TOKEN`, `META_TOKEN_FILE_PATH`, `IG_OUTBOUND_DRYRUN`, `IG_COMMENT_HANDLER_ENABLED` | The token is absent (refused), the token file is a path in `.data` that never exists, dry-run is on, comment replies are off (all checked). |
| GreenAPI (`passports/greenapi-client.ts`) | `GREENAPI_API_URL` | The existing read-only stand-in (checked). |
| Monday writes: the copy, the lead-status label, new leads (`monday/*`) | `MONDAY_API_TOKEN`, `MONDAY_COPY_ENABLED` | The token is absent (refused), so Monday's client stops before any call; the copy is off. |
| The lead sheet sync (`lead-sheet/lead-sheet.cron.ts`) | `LEAD_SHEET_ENABLED` | Off; its cron is never started. |
| The live database | `DATABASE_URL` | Absent (refused); the CRM is PGlite in `.data`. |
| Mail: sign-in codes and invites | `SMTP_HOST` | `localhost` (checked). |
| The server's other crons (`db/startup.ts` `startCrmAutomations`) | – | Never started: only the passport crons and the sandbox's own sending loop run. |
| One-off scripts (`src/scripts/*`) | – | Never run by the sandbox. |
| OpenRouter, for reading passport photos | `OPENROUTER_API_KEY` | Allowed: it reads photos and sends no message. |

## File map

| File | Status | Job | Task |
|---|---|---|---|
| `Server/sandbox/people.ts` | new | The made-up people, and the only numbers the sandbox opens | 1 |
| `Server/sandbox/settings.ts` (+ test) | new | The server's settings in the sandbox, and the checks that keep every sender on this computer | 1 |
| `Server/sandbox/config.ts` | change | The stand-ins' addresses and the files' folder | 1 |
| `Server/sandbox/start.ts` | change | Refuses real services' settings and checks again before the server loads; the summary | 1, 5 |
| `Server/vitest.config.ts` | change | Runs the sandbox's tests too | 1 |
| `Server/sandbox/zernio.ts` (+ test) | new | The stand-in Zernio | 2 |
| `Server/sandbox/crm.ts` (+ test) | change | Leads, a trip, the test number, the reset | 3 |
| `Server/sandbox/sending.ts` | new | The greetings tick every 5 s and template checks every 10 s | 4 |
| `Server/sandbox/run.ts` | change | Checks the settings as the server read them, mounts the stand-in, starts sending, resets it all | 4, 5 |
| `Server/sandbox/zernio-page.ts` | new | The Zernio page's API | 5 |
| `Server/sandbox/chat/zernio.html`, `chat/zernio.js` | new | The Zernio page | 5 |
| `Server/sandbox/chat/chat.css`, `chat/index.html`, `chat/chat.js` | change | The page's styles; the chat's link to it | 5 |
| `Server/sandbox/README.md`, `Server/sandbox/.env.example` | change | How to use it, and what it refuses | 6 |

---

### Task 1: The sample people, the settings and their checks

**Files:**
- Create: `Server/sandbox/people.ts`
- Create: `Server/sandbox/settings.ts`
- Modify: `Server/sandbox/config.ts`
- Modify: `Server/sandbox/start.ts`
- Modify: `Server/vitest.config.ts`
- Test: `Server/sandbox/settings.test.ts`

**Interfaces:**
- Consumes: nothing from `src/`. `settings.ts`, `people.ts` and `config.ts` import nothing from `src/`, so `start.ts` can use them before the server's settings are set.
- Produces:
  - `people.ts`: `interface SampleCustomer { firstName; lastName; firstNameLatin: string | null; lastNameLatin: string | null; phone: string | null; optedOut: boolean }`, `type SampleLeadStatus`, `interface SampleLead { name; phone; status: SampleLeadStatus; archived: boolean }`, `SAMPLE_CUSTOMERS`, `SAMPLE_LEADS`, `SAMPLE_TRIP: { name; startsOn; memberPhones }`, `SANDBOX_STAFF_PHONE = "972500000901"`, `SANDBOX_NUMBERS: readonly string[]`.
  - `config.ts`: `ORIGIN` (`http://127.0.0.1:3300`), `ZERNIO_API_URL`, `ZERNIO_WEBHOOK_URL`, `MESSAGE_MEDIA_DIR`, `MEDIA_PUBLIC_URL`.
  - `settings.ts`: `type Settings = Record<string, string | undefined>`, `REAL_SERVICE_SETTINGS`, `realServiceSettings(settings: Settings): string[]`, `sandboxSettings(passportFilesKey: string): Record<string, string>`, `unsafeSettings(settings: Settings): string[]`.

- [ ] **Step 1: Let vitest find the sandbox's tests**

In `Server/vitest.config.ts`, replace the `include` line with:

```ts
    include: ["src/**/*.test.ts", "sandbox/**/*.test.ts"],
```

- [ ] **Step 2: Write the failing test**

Create `Server/sandbox/settings.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { SANDBOX_NUMBERS, SANDBOX_STAFF_PHONE } from "./people.js";
import { realServiceSettings, sandboxSettings, unsafeSettings, type Settings } from "./settings.js";

const safe = () => sandboxSettings("a".repeat(44));

describe("the sandbox's settings", () => {
  it("keep every sender on this computer", () => {
    expect(unsafeSettings(safe())).toEqual([]);
  });

  it("turn sending on, toward the stand-in Zernio only", () => {
    expect(safe()).toMatchObject({
      GREETINGS_ENABLED: "true",
      GREETINGS_CHANNEL: "zernio",
      ZERNIO_API_URL: "http://127.0.0.1:3300/zernio/api/v1",
      MEDIA_PUBLIC_URL: "http://127.0.0.1:3300/api/media",
      WA_FOLLOWUP_ENABLED: "false",
      IG_OUTBOUND_DRYRUN: "true",
      DATABASE_URL: "",
    });
  });

  it("make a fresh Zernio key, account and webhook secret on every start", () => {
    const [first, second] = [safe(), safe()];
    for (const name of ["ZERNIO_API_KEY", "ZERNIO_WHATSAPP_ACCOUNT_ID", "ZERNIO_WEBHOOK_SECRET"]) {
      expect(first[name]).toMatch(/\S{8,}/);
      expect(first[name]).not.toBe(second[name]);
    }
  });

  it("open only the made-up numbers, the sandbox user's among them", () => {
    const opened = safe().RONIT_WA_ALLOWED_NUMBERS.split(",");
    expect(opened).toEqual([...SANDBOX_NUMBERS]);
    expect(opened).toContain(SANDBOX_STAFF_PHONE);
    for (const number of opened) expect(number).toMatch(/^9725000\d{5}$/);
  });
});

describe("realServiceSettings", () => {
  it("names the real services' settings that are set, and only those", () => {
    expect(
      realServiceSettings({ RONIT_WA_SEND_URL: "https://gateway.example/send", MONDAY_API_TOKEN: "x".repeat(30), DATABASE_URL: "", IG_ACCESS_TOKEN: "  " }),
    ).toEqual(["RONIT_WA_SEND_URL", "MONDAY_API_TOKEN"]);
  });
});

describe("unsafeSettings", () => {
  it.each<[string, Settings, string]>([
    ["the live database", { DATABASE_URL: "postgres://crm.example/db" }, "DATABASE_URL is set"],
    ["the old WhatsApp gateway", { RONIT_WA_SEND_URL: "https://gateway.example/send" }, "RONIT_WA_SEND_URL is set"],
    ["the gateway's chat history", { RONIT_WA_HISTORY_TOKEN: "token" }, "RONIT_WA_HISTORY_TOKEN is set"],
    ["Monday", { MONDAY_API_TOKEN: "x".repeat(30) }, "MONDAY_API_TOKEN is set"],
    ["Instagram", { IG_ACCESS_TOKEN: "token" }, "IG_ACCESS_TOKEN is set"],
    ["the live server", { NODE_ENV: "production" }, "NODE_ENV is production"],
    ["the real Zernio", { ZERNIO_API_URL: "https://zernio.com/api/v1" }, "ZERNIO_API_URL is https://zernio.com/api/v1, not the stand-in"],
    [
      "an address that only looks local",
      { ZERNIO_API_URL: "http://127.0.0.1:3300.example.com/zernio/api/v1" },
      "ZERNIO_API_URL is http://127.0.0.1:3300.example.com/zernio/api/v1, not the stand-in",
    ],
    ["the real GreenAPI", { GREENAPI_API_URL: "https://api.green-api.com" }, "GREENAPI_API_URL is https://api.green-api.com, not the stand-in"],
    ["files served from elsewhere", { MEDIA_PUBLIC_URL: "https://srv.example.com/api/media" }, "MEDIA_PUBLIC_URL is https://srv.example.com/api/media, not this sandbox"],
    ["the gateway for greetings", { GREETINGS_CHANNEL: "gateway" }, "GREETINGS_CHANNEL is gateway"],
    ["the Uman follow-up", { WA_FOLLOWUP_ENABLED: "true" }, "WA_FOLLOWUP_ENABLED is on"],
    ["Instagram comment replies", { IG_COMMENT_HANDLER_ENABLED: "true" }, "IG_COMMENT_HANDLER_ENABLED is on"],
    ["the Monday copy", { MONDAY_COPY_ENABLED: "true" }, "MONDAY_COPY_ENABLED is on"],
    ["the lead sheet", { LEAD_SHEET_ENABLED: "true" }, "LEAD_SHEET_ENABLED is on"],
    ["Instagram messages", { IG_OUTBOUND_DRYRUN: "false" }, "IG_OUTBOUND_DRYRUN is off"],
    ["the server's Instagram token file", { META_TOKEN_FILE_PATH: "/data/meta-token.json" }, "META_TOKEN_FILE_PATH is outside the sandbox's folder"],
    ["a real mail server", { SMTP_HOST: "smtp.example.com" }, "SMTP_HOST is smtp.example.com"],
    ["every number", { RONIT_WA_ALLOWED_NUMBERS: "all" }, "RONIT_WA_ALLOWED_NUMBERS opens numbers that aren't the sandbox's: all"],
    [
      "a number that isn't a sample person's",
      { RONIT_WA_ALLOWED_NUMBERS: "972500000101,972500000999" },
      "RONIT_WA_ALLOWED_NUMBERS opens numbers that aren't the sandbox's: 972500000999",
    ],
  ])("refuses %s", (_case, change, problem) => {
    expect(unsafeSettings({ ...safe(), ...change })).toEqual([problem]);
  });
});
```

- [ ] **Step 3: Run it and see it fail**

Run: `npx vitest run sandbox/settings.test.ts`
Expected: FAIL. `./people.js` and `./settings.js` don't exist.

- [ ] **Step 4: Write the people**

Create `Server/sandbox/people.ts`:

```ts
/**
 * The sandbox's made-up people: customers, leads, a trip, and the sandbox user's WhatsApp number for
 * test sends. Their numbers are the only ones the sandbox opens for WhatsApp (RONIT_WA_ALLOWED_NUMBERS),
 * and even those only ever reach the stand-in Zernio on this computer. Imports nothing, so start.ts can
 * read it before the server's settings are set.
 */

export interface SampleCustomer {
  firstName: string;
  lastName: string;
  firstNameLatin: string | null;
  lastNameLatin: string | null;
  /** Digits with the country code, or null for a card without a number. */
  phone: string | null;
  /** The card's old "no greetings" switch: no messages of any kind. */
  optedOut: boolean;
}

export type SampleLeadStatus = "new" | "no-answer" | "talking" | "details-sent" | "registered" | "not-relevant";

export interface SampleLead {
  name: string;
  phone: string;
  status: SampleLeadStatus;
  archived: boolean;
}

/**
 * ישראל ישראלי owns the Israeli sample passport; two cards share שרה לוי's name. For messages: רחל has
 * no number, and אסתר asked for no messages.
 */
export const SAMPLE_CUSTOMERS: readonly SampleCustomer[] = [
  { firstName: "ישראל", lastName: "ישראלי", firstNameLatin: "ISRAEL", lastNameLatin: "ISRAELI", phone: "972500000101", optedOut: false },
  { firstName: "שרה", lastName: "לוי", firstNameLatin: null, lastNameLatin: null, phone: "972500000201", optedOut: false },
  { firstName: "שרה", lastName: "לוי", firstNameLatin: null, lastNameLatin: null, phone: "972500000202", optedOut: false },
  { firstName: "דוד", lastName: "כהן", firstNameLatin: null, lastNameLatin: null, phone: "972500000301", optedOut: false },
  { firstName: "מרים", lastName: "אברהם", firstNameLatin: null, lastNameLatin: null, phone: "972500000302", optedOut: false },
  { firstName: "יוסף", lastName: "מזרחי", firstNameLatin: null, lastNameLatin: null, phone: "972500000303", optedOut: false },
  { firstName: "רחל", lastName: "גולן", firstNameLatin: null, lastNameLatin: null, phone: null, optedOut: false },
  { firstName: "אסתר", lastName: "פרץ", firstNameLatin: null, lastNameLatin: null, phone: "972500000304", optedOut: true },
];

/**
 * A lead in each of the board's statuses, and the cases a message must handle: a lead who is also a
 * customer (דוד כהן), a number WhatsApp can't take, and an archived lead.
 */
export const SAMPLE_LEADS: readonly SampleLead[] = [
  { name: "אורי לביא", phone: "972500000401", status: "new", archived: false },
  { name: "נועה שמש", phone: "972500000402", status: "talking", archived: false },
  { name: "אבי רון", phone: "972500000403", status: "no-answer", archived: false },
  { name: "תמר גל", phone: "972500000404", status: "registered", archived: false },
  { name: "ענבל רז", phone: "972500000406", status: "not-relevant", archived: false },
  { name: "דוד כהן", phone: "972500000301", status: "details-sent", archived: false },
  { name: "ליאור", phone: "12345", status: "new", archived: false },
  { name: "גיל ברק", phone: "972500000405", status: "new", archived: true },
];

/** A trip with three of the customers on it, found by their numbers. */
export const SAMPLE_TRIP = {
  name: "טיסת בדיקה לאומן",
  startsOn: "2027-03-15",
  memberPhones: ["972500000101", "972500000201", "972500000302"],
} as const;

/** The sandbox user's own WhatsApp, where test sends go. */
export const SANDBOX_STAFF_PHONE = "972500000901";

/** Every made-up number above that WhatsApp could take: the only numbers the sandbox opens. */
export const SANDBOX_NUMBERS: readonly string[] = [
  ...new Set(
    [...SAMPLE_CUSTOMERS.map((customer) => customer.phone), ...SAMPLE_LEADS.map((lead) => lead.phone), SANDBOX_STAFF_PHONE].filter(
      (phone): phone is string => phone !== null && /^9725\d{8}$/.test(phone),
    ),
  ),
];
```

- [ ] **Step 5: Add the addresses**

Replace `Server/sandbox/config.ts` with:

```ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The sandbox's places, ports and addresses. Imports nothing from src/, so start.ts can read it before the settings are set. */
export const SANDBOX_DIR = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(SANDBOX_DIR, ".data");
export const PORT = 3300;
export const DASHBOARD_PORT = 5180;
/** The stand-in GreenAPI's instance id; the same on every start. */
export const GREENAPI_INSTANCE_ID = "1101000001";
/** The sandbox on this computer: the stand-ins, and the server's own routes they call back. */
export const ORIGIN = `http://127.0.0.1:${PORT}`;
/** The stand-in Zernio's API (ZERNIO_API_URL). */
export const ZERNIO_API_URL = `${ORIGIN}/zernio/api/v1`;
/** The server's Zernio webhook, where the stand-in posts verdicts, receipts and replies. */
export const ZERNIO_WEBHOOK_URL = `${ORIGIN}/api/zernio/webhook`;
/** Custom messages' files: where the server keeps them (MESSAGE_MEDIA_DIR)… */
export const MESSAGE_MEDIA_DIR = join(DATA_DIR, "message-media");
/** …and the server's public route the stand-in fetches them from (MEDIA_PUBLIC_URL). */
export const MEDIA_PUBLIC_URL = `${ORIGIN}/api/media`;
```

- [ ] **Step 6: Write the settings and their checks**

Create `Server/sandbox/settings.ts`:

```ts
/**
 * The settings the sandbox runs the server with, and the checks that keep every sender on this
 * computer. start.ts refuses to start while a real service's setting is set, then checks the settings
 * it hands the server; run.ts checks them once more as the server read them. Only then is sending on,
 * and only toward the stand-ins. Imports nothing from src/: start.ts reads it before the server's
 * settings are set.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { DASHBOARD_PORT, DATA_DIR, GREENAPI_INSTANCE_ID, MEDIA_PUBLIC_URL, MESSAGE_MEDIA_DIR, ORIGIN, PORT, ZERNIO_API_URL } from "./config.js";
import { SANDBOX_NUMBERS } from "./people.js";

export type Settings = Record<string, string | undefined>;

/**
 * Settings that reach a real service and have no harmless value the server would take: the live
 * database, the old WhatsApp gateway on the office's phone (its sends and its chat history), Monday's
 * API and Instagram's. While any of them is set, in Server/sandbox/.env or the shell, the sandbox
 * doesn't start.
 */
export const REAL_SERVICE_SETTINGS = [
  "DATABASE_URL",
  "RONIT_WA_SEND_URL",
  "RONIT_WA_SEND_TOKEN",
  "RONIT_WA_HISTORY_URL",
  "RONIT_WA_HISTORY_TOKEN",
  "MONDAY_API_TOKEN",
  "IG_ACCESS_TOKEN",
] as const;

/** The real services' settings that are set. */
export function realServiceSettings(settings: Settings): string[] {
  return REAL_SERVICE_SETTINGS.filter((name) => Boolean(settings[name]?.trim()));
}

/** Every setting the server gets in the sandbox. Its secrets are made on every start, never read from a .env file. */
export function sandboxSettings(passportFilesKey: string): Record<string, string> {
  return {
    NODE_ENV: "development",
    PORT: String(PORT),
    BACKEND_URL: `http://localhost:${PORT}`,
    ALLOWED_ORIGINS: `http://localhost:${DASHBOARD_PORT},http://localhost:${PORT}`,
    // The sandbox's own CRM, never the live one.
    DATABASE_URL: "",
    DB_FILE_PATH: join(DATA_DIR, "crm.sqlite"),
    PASSPORTS_ENABLED: "true",
    PASSPORTS_WHATSAPP: "live",
    PASSPORT_FILES_DIR: join(DATA_DIR, "passports"),
    PASSPORT_FILES_KEY: passportFilesKey,
    // GreenAPI and Zernio are the stand-ins on this computer, with keys, an account and a webhook secret made for this run only.
    GREENAPI_API_URL: `${ORIGIN}/greenapi`,
    GREENAPI_INSTANCE_ID,
    GREENAPI_API_TOKEN: randomBytes(16).toString("hex"),
    ZERNIO_API_URL,
    ZERNIO_API_KEY: `sandbox_${randomBytes(16).toString("hex")}`,
    ZERNIO_WHATSAPP_ACCOUNT_ID: `sandbox_${randomBytes(6).toString("hex")}`,
    ZERNIO_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
    // Custom messages' files stay in the sandbox's folder; the stand-in fetches them from the server's own route.
    MESSAGE_MEDIA_DIR,
    MEDIA_PUBLIC_URL,
    DASHBOARD_URL: `http://localhost:${DASHBOARD_PORT}`,
    AUTH_SECRET: randomBytes(32).toString("hex"),
    // Sign-in's settings must be there for the dashboard's routes; the sandbox's own sign-in never calls them.
    GOOGLE_CLIENT_ID: "sandbox",
    GOOGLE_CLIENT_SECRET: "sandbox",
    SMTP_HOST: "localhost",
    SMTP_USER: "sandbox",
    SMTP_PASSWORD: "sandbox",
    MAIL_FROM: "sandbox@localhost",
    // Sending is on: through the stand-in Zernio only, to the sample people's made-up numbers only.
    GREETINGS_ENABLED: "true",
    GREETINGS_CHANNEL: "zernio",
    GREETINGS_PACING_MS: "1000",
    RONIT_WA_ALLOWED_NUMBERS: SANDBOX_NUMBERS.join(","),
    // Every other sender stays off.
    WA_FOLLOWUP_ENABLED: "false",
    IG_OUTBOUND_DRYRUN: "true",
    IG_COMMENT_HANDLER_ENABLED: "false",
    META_TOKEN_FILE_PATH: join(DATA_DIR, "no-meta-token.json"),
    LEAD_SHEET_ENABLED: "false",
    MONDAY_COPY_ENABLED: "false",
  };
}

const under = (value: string | undefined, prefix: string): boolean => typeof value === "string" && value.startsWith(prefix);

/**
 * What in these settings could reach a real service or a real person, one line each; empty when
 * nothing can. Switches are read as the server reads them: "true" is on, anything else off.
 */
export function unsafeSettings(settings: Settings): string[] {
  const problems = realServiceSettings(settings).map((name) => `${name} is set`);
  if (settings.NODE_ENV === "production") problems.push("NODE_ENV is production");
  // Unset, the server's Zernio is the real one.
  if (!under(settings.ZERNIO_API_URL, `${ORIGIN}/zernio/`)) problems.push(`ZERNIO_API_URL is ${settings.ZERNIO_API_URL ?? "unset"}, not the stand-in`);
  if (settings.GREENAPI_API_URL && !under(settings.GREENAPI_API_URL, `${ORIGIN}/greenapi`)) {
    problems.push(`GREENAPI_API_URL is ${settings.GREENAPI_API_URL}, not the stand-in`);
  }
  if (settings.MEDIA_PUBLIC_URL && !under(settings.MEDIA_PUBLIC_URL, `${ORIGIN}/`)) {
    problems.push(`MEDIA_PUBLIC_URL is ${settings.MEDIA_PUBLIC_URL}, not this sandbox`);
  }
  if (settings.GREETINGS_CHANNEL === "gateway") problems.push("GREETINGS_CHANNEL is gateway");
  for (const name of ["WA_FOLLOWUP_ENABLED", "IG_COMMENT_HANDLER_ENABLED", "MONDAY_COPY_ENABLED", "LEAD_SHEET_ENABLED"]) {
    if (settings[name] === "true") problems.push(`${name} is on`);
  }
  if (settings.IG_OUTBOUND_DRYRUN !== "true") problems.push("IG_OUTBOUND_DRYRUN is off");
  if (!under(settings.META_TOKEN_FILE_PATH, DATA_DIR)) problems.push("META_TOKEN_FILE_PATH is outside the sandbox's folder");
  if (settings.SMTP_HOST && settings.SMTP_HOST !== "localhost") problems.push(`SMTP_HOST is ${settings.SMTP_HOST}`);
  const strangers = (settings.RONIT_WA_ALLOWED_NUMBERS ?? "")
    .split(",")
    .map((number) => number.trim())
    .filter((number) => number && !SANDBOX_NUMBERS.includes(number));
  if (strangers.length > 0) problems.push(`RONIT_WA_ALLOWED_NUMBERS opens numbers that aren't the sandbox's: ${strangers.join(", ")}`);
  return problems;
}
```

- [ ] **Step 7: Run the test and see it pass**

Run: `npx vitest run sandbox/settings.test.ts`
Expected: PASS (25 tests).

- [ ] **Step 8: Use the settings and the checks in `start.ts`**

Replace `Server/sandbox/start.ts` with:

```ts
/**
 * The sandbox: the server's own app on a throwaway CRM, on this computer only. It runs:
 * - a stand-in for GreenAPI, read-only like the server, and a test WhatsApp chat on http://localhost:3300;
 * - a stand-in for Zernio (zernio.ts), where custom messages and greetings go out;
 * - the dashboard on http://localhost:5180.
 * settings.ts keeps every real sender off; it's checked here twice, and once more in run.ts.
 *
 *   npm run sandbox
 *
 * Never on the live server: it lives outside src/, so the build leaves it out.
 * Specs: docs/superpowers/specs/2026-11-08-passport-sandbox-design.md,
 * docs/superpowers/specs/2026-12-10-custom-messages-design.md (part 7)
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import dotenv from "dotenv";
import { DASHBOARD_PORT, DATA_DIR, PORT, SANDBOX_DIR } from "./config.js";
import { realServiceSettings, sandboxSettings, unsafeSettings } from "./settings.js";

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
  // A real service's setting can't be blanked here (the server refuses a blank one), so it mustn't be set at all.
  const real = realServiceSettings(process.env);
  if (real.length > 0) {
    fail(
      `${real.join(", ")} must not be set, in Server/sandbox/.env or this shell: the sandbox never runs with a real service's settings. Take ${real.length === 1 ? "it" : "them"} out and start again.`,
    );
  }
  for (const port of [PORT, DASHBOARD_PORT]) {
    if (!(await portFree(port))) fail(`port ${port} is busy. Stop what uses it, then run this again.`);
  }

  mkdirSync(DATA_DIR, { recursive: true });
  const keyFile = join(DATA_DIR, "passport-files.key");
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });

  Object.assign(process.env, sandboxSettings(readFileSync(keyFile, "utf8").trim()));
  // Checked again as handed to the server, before it loads: sending is on, but only toward this computer.
  const unsafe = unsafeSettings(process.env);
  if (unsafe.length > 0) fail(`a setting could reach a real service, so nothing starts: ${unsafe.join("; ")}.`);

  const { runSandbox } = await import("./run.js");
  try {
    await runSandbox();
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }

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
      "Sandbox",
      `  Test WhatsApp chat  http://localhost:${PORT}`,
      `  Dashboard           http://localhost:${DASHBOARD_PORT} (the chat's links open it signed in)`,
      `  AI key              ${process.env.OPENROUTER_API_KEY ? "found" : "missing: put OPENROUTER_API_KEY in Server/sandbox/.env and start again"}`,
      "  WhatsApp sends      only to the stand-ins on this computer, and only to the sample people's made-up numbers",
      "",
    ].join("\n"),
  );
}

void main();
```

- [ ] **Step 9: Type-check, lint, and see the refusal**

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run lint`
Expected: no errors.

Run (Git Bash, from `Server/`): `RONIT_WA_SEND_URL=https://gateway.example/send npm run sandbox`
Expected: one line, `Sandbox: RONIT_WA_SEND_URL must not be set, in Server/sandbox/.env or this shell: the sandbox never runs with a real service's settings. Take it out and start again.`, then the command ends with exit code 1. Nothing else starts.

Run: `npm run sandbox`, wait for the summary, then stop it with Ctrl+C.
Expected: the summary starts with `Sandbox` and ends with the `WhatsApp sends` line; no `Sandbox:` error. The test chat still works as before.

- [ ] **Step 10: Commit**

```bash
git add Server/sandbox/people.ts Server/sandbox/settings.ts Server/sandbox/settings.test.ts Server/sandbox/config.ts Server/sandbox/start.ts Server/vitest.config.ts
git commit -m "feat(sandbox): refuse real services' settings and keep every sender on this computer

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The stand-in Zernio

**Files:**
- Create: `Server/sandbox/zernio.ts`
- Test: `Server/sandbox/zernio.test.ts`

**Interfaces:**
- Consumes, from the server plan: migration `014_custom_messages` (its Task 1); `createMediaRouter`, `storeMedia` (its Task 5); `createZernioClient` with `header`, `footer` and `headerLink` (its Task 6); `createZernioWebhookRouter`, which puts a 131050 or a stop reply's number on the opt-out list (its Task 11); `validSignature` (existing, `zernio.webhook.ts`); `createTestDb`, `TEST_DB_TIMEOUT_MS`.
- Produces (`sandbox/zernio.ts`):
  - `DEFAULT_TIMING = { reviewMs: 5_000, deliveredMs: 2_000, readMs: 6_000 }`.
  - `signedDelivery(secret: string, event: Record<string, unknown>): { body: string; signature: string }`.
  - `placeholderCount(text: string): number`, `filledText(text: string, params: readonly string[]): string`.
  - `templateRequest(input: unknown): TemplateRequest | string` and `sendRequest(input: unknown): SendRequest | string` (a string is why the request isn't in Zernio's shape).
  - `interface StandInTemplate`, `interface StandInSend`, `interface ZernioToggles { rejectNextTemplate; verdictsByPollOnly; busyNextSend; blockNextSend }` (all `boolean`).
  - `createStandInZernio(config: ZernioStandInConfig): ZernioStandIn`, where `ZernioStandInConfig = { apiKey; accountId; webhookSecret; webhookUrl; mediaUrl; dataDir; timing?; fetch? }` and `ZernioStandIn = { api: Router; templates(): Array<StandInTemplate & { status: string }>; sends(): StandInSend[] (newest first); alarms(): string[]; toggles: ZernioToggles; reply(messageId: string, text: string): Promise<boolean>; reset(): void }`.
  - Routes, relative to its mount (`/zernio`): `POST /api/v1/whatsapp/templates`, `GET` and `DELETE /api/v1/whatsapp/templates/:name?accountId&language`, `POST /api/v1/inbox/conversations`. Anything else is an alarm.

- [ ] **Step 1: Write the failing test**

Create `Server/sandbox/zernio.test.ts`:

```ts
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
import { createMediaRouter, storeMedia } from "../src/domains/greetings/message-media.js";
import { createZernioClient, type ZernioClient } from "../src/domains/greetings/zernio.client.js";
import { createZernioWebhookRouter, validSignature } from "../src/domains/greetings/zernio.webhook.js";
import { createStandInZernio, filledText, placeholderCount, sendRequest, signedDelivery, templateRequest, type ZernioStandIn } from "./zernio.js";

const KEY = "stand-in-test-key";
const ACCOUNT = "stand-in-test-account";
const SECRET = "stand-in-test-secret";
/** Short, but long enough that a template is still in review right after it's made. */
const TIMING = { reviewMs: 300, deliveredMs: 200, readMs: 400 };
const WAIT = { timeout: 5_000 };
/** The first bytes of a JPEG, padded to 100 bytes. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(96)]);

let db: TestDb;
let server: Server;
let base: string;
let dir: string;
let standIn: ZernioStandIn;
let zernio: ZernioClient;
let fetched: string[];

function standInFor(dataDir: string): ZernioStandIn {
  return createStandInZernio({
    apiKey: KEY,
    accountId: ACCOUNT,
    webhookSecret: SECRET,
    webhookUrl: `${base}/api/zernio/webhook`,
    mediaUrl: `${base}/api/media`,
    dataDir,
    timing: TIMING,
    fetch: (input, init) => {
      fetched.push(String(input));
      return fetch(input, init);
    },
  });
}

beforeAll(async () => {
  db = await createTestDb();
  // The stand-in beside the server's own file route and webhook, as in the sandbox.
  const app = express();
  app.use("/zernio", (req, res, next) => standIn.api(req, res, next));
  app.use("/api/media", createMediaRouter({ db: async () => db, dir: () => dir }));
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
  dir = await mkdtemp(path.join(os.tmpdir(), "zernio-stand-in-"));
  fetched = [];
  standIn = standInFor(path.join(dir, "zernio"));
  zernio = createZernioClient({ apiKey: KEY, accountId: ACCOUNT, baseUrl: `${base}/zernio/api/v1` });
  return async () => {
    standIn.reset();
    await rm(dir, { recursive: true, force: true });
  };
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A picture stored as the editor stores it; returns its public link. */
async function picture(): Promise<string> {
  const media = await storeMedia(db, dir, { bytes: JPEG, type: "image/jpeg", fileName: "trip.jpg", createdBy: null, now: new Date() });
  return `${base}/api/media/${media.token}`;
}

async function templateStatusInCrm(name: string): Promise<string | undefined> {
  const { rows } = await db.query<{ status: string }>("SELECT status FROM whatsapp_templates WHERE name = $1", [name]);
  return rows[0]?.status;
}

/** A template the CRM sent for review, which the stand-in approves a moment later. */
async function approvedTemplate(name: string, header?: string): Promise<void> {
  await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ($1, 'he', 'custom', 'x', 'x')", [name]);
  await zernio.createTemplate({
    name,
    language: "he",
    body: "פרסומת\nשלום {{1}}",
    examples: ["שרה"],
    ...(header ? { header: { kind: "image" as const, sampleLink: header } } : {}),
  });
  await vi.waitFor(async () => expect(await templateStatusInCrm(name)).toBe("APPROVED"), WAIT);
}

/** The CRM's row for a send, as the sender writes it once Zernio answers. */
async function sentInCrm(messageId: string, to: string): Promise<void> {
  await db.query(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, status, provider_message_id, sent_at)
     VALUES ('custom', $1, $2, 'x', now(), 'sent', $1, now())`,
    [messageId, to],
  );
}

async function crmMessage(messageId: string): Promise<{ status: string; failure: string | null } | undefined> {
  const { rows } = await db.query<{ status: string; failure: string | null }>("SELECT status, failure FROM messages WHERE provider_message_id = $1", [
    messageId,
  ]);
  return rows[0];
}

async function optOuts(): Promise<Array<{ phone: string; reason: string }>> {
  const { rows } = await db.query<{ phone: string; reason: string }>("SELECT phone, reason FROM message_opt_outs ORDER BY phone");
  return rows;
}

describe("the stand-in's pieces", () => {
  it("signs a delivery the way the server's webhook checks it", () => {
    const { body, signature } = signedDelivery(SECRET, { id: "evt_1", event: "message.read" });
    expect(validSignature(Buffer.from(body), signature, SECRET)).toBe(true);
    expect(validSignature(Buffer.from(body), signature, "another-secret")).toBe(false);
  });

  it("counts a template's values and fills them in", () => {
    expect(placeholderCount("שלום {{1}}, נתראה ב{{2}}")).toBe(2);
    expect(placeholderCount("שלום")).toBe(0);
    expect(filledText("שלום {{1}}, נתראה ב{{2}}", ["שרה", "טיסה לאומן"])).toBe("שלום שרה, נתראה בטיסה לאומן");
  });

  it("takes the requests the server's client makes, and nothing else", () => {
    const template = {
      accountId: "acc-1",
      name: "message_1a2b3c",
      category: "MARKETING",
      language: "he",
      components: [
        { type: "header", format: "video", example: { header_handle: ["http://127.0.0.1:3300/api/media/tok"] } },
        { type: "body", text: "פרסומת\nשלום {{1}}", example: { body_text: [["שרה"]] } },
        { type: "footer", text: "משרד לדוגמה. להסרה השיבו הסר" },
      ],
    };
    expect(templateRequest(template)).toMatchObject({
      name: "message_1a2b3c",
      body: "פרסומת\nשלום {{1}}",
      examples: ["שרה"],
      footer: "משרד לדוגמה. להסרה השיבו הסר",
      header: { format: "video", link: "http://127.0.0.1:3300/api/media/tok" },
    });
    expect(templateRequest({ ...template, components: [{ type: "BODY", text: "x" }] })).toMatch(/^a component Zernio doesn't take/);
    expect(templateRequest({ ...template, components: [{ type: "body", text: "שלום {{1}}" }] })).toBe("the body's placeholders (1) and examples (0) don't match");
    expect(templateRequest({ ...template, extra: true })).toBe("fields Zernio doesn't take here: extra");

    const send = {
      accountId: "acc-1",
      participantId: "972500000401",
      templateName: "message_1a2b3c",
      templateLanguage: "he",
      templateParams: ["שרה"],
      headerMedia: { link: "http://127.0.0.1:3300/api/media/tok" },
    };
    expect(sendRequest(send)).toEqual({
      accountId: "acc-1",
      to: "972500000401",
      template: "message_1a2b3c",
      language: "he",
      params: ["שרה"],
      headerLink: "http://127.0.0.1:3300/api/media/tok",
    });
    expect(sendRequest({ ...send, participantId: "+972500000401" })).toBe("participantId must be the number's digits, no +");
    expect(sendRequest({ ...send, headerMedia: "http://127.0.0.1:3300/api/media/tok" })).toBe("headerMedia must be { link }");
  });
});

describe("templates", () => {
  it("fetches a template's picture from its link, and gives the verdict when asked and on the webhook", async () => {
    const link = await picture();
    await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x')");
    expect(
      await zernio.createTemplate({
        name: "message_aaaaaa",
        language: "he",
        body: "פרסומת\nשלום {{1}}",
        examples: ["שרה"],
        header: { kind: "image", sampleLink: link },
        footer: "משרד לדוגמה. להסרה השיבו הסר",
      }),
    ).toEqual({ status: "PENDING" });
    expect(fetched).toContain(link);
    expect(standIn.templates()).toMatchObject([
      { name: "message_aaaaaa", status: "PENDING", footer: "משרד לדוגמה. להסרה השיבו הסר", header: { format: "image", mimeType: "image/jpeg", size: 100 } },
    ]);
    expect(await zernio.templateStatus("message_aaaaaa", "he")).toBe("PENDING");

    await vi.waitFor(async () => expect(await templateStatusInCrm("message_aaaaaa")).toBe("APPROVED"), WAIT);
    expect(await zernio.templateStatus("message_aaaaaa", "he")).toBe("APPROVED");
    expect(standIn.alarms()).toEqual([]);
  });

  it("turns a template down when asked, and leaves the verdict to the server's check when the webhook is held", async () => {
    standIn.toggles.rejectNextTemplate = true;
    standIn.toggles.verdictsByPollOnly = true;
    await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ('message_bbbbbb', 'he', 'custom', 'x', 'x')");
    await zernio.createTemplate({ name: "message_bbbbbb", language: "he", body: "עדכון לטיסה", examples: [] });

    await vi.waitFor(async () => expect(await zernio.templateStatus("message_bbbbbb", "he")).toBe("REJECTED"), WAIT);
    await sleep(200);
    expect(await templateStatusInCrm("message_bbbbbb")).toBe("PENDING");
    expect(standIn.toggles.rejectNextTemplate).toBe(false);
  });

  it("refuses a sample its link doesn't serve", async () => {
    await expect(
      zernio.createTemplate({
        name: "message_cccccc",
        language: "he",
        body: "x",
        examples: [],
        header: { kind: "image", sampleLink: `${base}/api/media/${"x".repeat(43)}` },
      }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_HEADER_SAMPLE" });
    expect(standIn.templates()).toEqual([]);
  });

  it("keeps its templates when the sandbox starts again", async () => {
    await approvedTemplate("message_dddddd");
    const again = standInFor(path.join(dir, "zernio"));
    expect(again.templates().map((template) => [template.name, template.status])).toEqual([["message_dddddd", "APPROVED"]]);
  });
});

describe("sends", () => {
  it("fetches the file, answers with WhatsApp's id, and the CRM sees it delivered and then read", async () => {
    const link = await picture();
    await approvedTemplate("message_eeeeee", link);
    const { messageId } = await zernio.sendTemplate({ to: "972500000401", name: "message_eeeeee", language: "he", params: ["אורי"], headerLink: link });
    await sentInCrm(messageId, "972500000401");

    await vi.waitFor(async () => expect(await crmMessage(messageId)).toEqual({ status: "read", failure: null }), WAIT);
    expect(standIn.sends()).toMatchObject([
      {
        id: messageId,
        to: "972500000401",
        template: "message_eeeeee",
        params: ["אורי"],
        refused: null,
        text: "פרסומת\nשלום אורי",
        header: { link, mimeType: "image/jpeg", size: 100, problem: null },
        receipts: ["delivered", "read"],
      },
    ]);
    // Once for WhatsApp's review, once for the send.
    expect(fetched.filter((url) => url === link)).toHaveLength(2);
    expect(standIn.alarms()).toEqual([]);
  });

  it("fails a send with WhatsApp's block (131050) when asked, and the CRM puts the number on its opt-out list", async () => {
    await approvedTemplate("message_ffffff");
    standIn.toggles.blockNextSend = true;
    const { messageId } = await zernio.sendTemplate({ to: "972500000402", name: "message_ffffff", language: "he", params: ["נועה"] });
    await sentInCrm(messageId, "972500000402");

    await vi.waitFor(async () => expect(await optOuts()).toEqual([{ phone: "972500000402", reason: "whatsapp-block" }]), WAIT);
    expect(await crmMessage(messageId)).toEqual({ status: "failed", failure: "blocked" });
    expect(standIn.sends()[0]!.receipts).toEqual(["failed 131050"]);
  });

  it("fails a send whose file can't be fetched (131053)", async () => {
    const link = await picture();
    await approvedTemplate("message_gggggg", link);
    const gone = `${base}/api/media/${"x".repeat(43)}`;
    const { messageId } = await zernio.sendTemplate({ to: "972500000403", name: "message_gggggg", language: "he", params: ["אבי"], headerLink: gone });
    await sentInCrm(messageId, "972500000403");

    await vi.waitFor(async () => expect(await crmMessage(messageId)).toEqual({ status: "failed", failure: "meta:131053" }), WAIT);
    expect(standIn.sends()[0]!.header).toEqual({ link: gone, mimeType: null, size: null, problem: "HTTP 404" });
  });

  it("posts a reply asking to stop, and the CRM puts the number on its opt-out list", async () => {
    await approvedTemplate("message_hhhhhh");
    const { messageId } = await zernio.sendTemplate({ to: "972500000404", name: "message_hhhhhh", language: "he", params: ["תמר"] });

    expect(await standIn.reply(messageId, "הסר")).toBe(true);
    expect(await optOuts()).toEqual([{ phone: "972500000404", reason: "replied-stop" }]);
    expect(standIn.sends()[0]!.replies).toEqual(["הסר"]);
    expect(await standIn.reply("wamid.unknown", "הסר")).toBe(false);
  });

  it("answers 'too many requests' when asked, and refuses what WhatsApp would refuse", async () => {
    await approvedTemplate("message_iiiiii");
    standIn.toggles.busyNextSend = true;
    const send = { to: "972500000404", name: "message_iiiiii", language: "he" };
    await expect(zernio.sendTemplate({ ...send, params: ["תמר"] })).rejects.toMatchObject({ status: 429, code: "HTTP_429" });
    await expect(zernio.sendTemplate({ ...send, params: [] })).rejects.toMatchObject({ status: 400, code: "INVALID_TEMPLATE_PARAMS" });
    await expect(zernio.sendTemplate({ ...send, name: "message_none", params: [] })).rejects.toMatchObject({ status: 404, code: "TEMPLATE_NOT_FOUND" });

    expect(standIn.sends().map((entry) => entry.refused)).toEqual([
      "Template not found",
      "Values: the template has 1, the send 0",
      "Rate limit exceeded. Please retry after 60 seconds.",
    ]);
    expect(standIn.alarms()).toEqual([]);
  });
});

describe("the alarm", () => {
  it("goes off on a call it doesn't know, a wrong key, another account, and a file link off this computer, which it never fetches", async () => {
    const terminal = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const call = (route: string, key = KEY) =>
      fetch(`${base}/zernio/api/v1${route}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: "{}" });
    expect((await call("/whatsapp/messages")).status).toBe(404);
    expect((await call("/whatsapp/templates", "wrong-key")).status).toBe(401);
    const elsewhere = createZernioClient({ apiKey: KEY, accountId: "another-account", baseUrl: `${base}/zernio/api/v1` });
    await expect(elsewhere.templateStatus("message_x", "he")).rejects.toMatchObject({ status: 403 });
    await expect(
      zernio.createTemplate({ name: "message_jjjjjj", language: "he", body: "x", examples: [], header: { kind: "image", sampleLink: "https://example.com/trip.jpg" } }),
    ).rejects.toMatchObject({ status: 400 });

    expect(fetched.some((url) => url.includes("example.com"))).toBe(false);
    expect(standIn.alarms()).toEqual([
      "POST /zernio/api/v1/whatsapp/messages: a call the stand-in doesn't know",
      "POST /zernio/api/v1/whatsapp/templates: a missing or wrong API key",
      "GET /zernio/api/v1/whatsapp/templates/message_x: another account (another-account)",
      "POST /zernio/api/v1/whatsapp/templates: a sample link off this computer: https://example.com/trip.jpg",
    ]);
    // The terminal says it too.
    expect(terminal).toHaveBeenCalledTimes(4);
    terminal.mockRestore();
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run sandbox/zernio.test.ts`
Expected: FAIL. `./zernio.js` doesn't exist.

- [ ] **Step 3: Write the stand-in**

Create `Server/sandbox/zernio.ts`:

```ts
/**
 * The sandbox's stand-in for Zernio, on Zernio's own paths (/zernio/api/v1/…), the way the server's
 * client calls them (src/domains/greetings/zernio.client.ts):
 * - a template: its sample file is fetched from its link, as Zernio does for WhatsApp's review, and
 *   the verdict comes a few seconds later, both when the server asks and on the server's webhook;
 * - a send: kept for the Zernio page, its file fetched from its link as WhatsApp does for each send,
 *   then "delivered" and "read" posted to the server's webhook, signed as Zernio signs;
 * - an alarm: any other call, a wrong key or account, a request in another shape, or a file link off
 *   this computer is refused and recorded, and the Zernio page shows it in red.
 * It reaches nothing outside this computer: every file link must be the server's own /api/media, and
 * the webhook is the server's own. Templates and sends stay in .data/zernio between starts.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 7.
 */
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import express, { type ErrorRequestHandler, type NextFunction, type Request, type Response, type Router } from "express";

type HeaderFormat = "image" | "video" | "document";
type Verdict = "APPROVED" | "REJECTED";

/** The file types each header format takes: the ones the CRM accepts. */
const HEADER_TYPES: Record<HeaderFormat, readonly string[]> = {
  image: ["image/jpeg", "image/png"],
  video: ["video/mp4"],
  document: ["application/pdf"],
};

/** WhatsApp's codes: the person stopped the business's marketing messages; the file couldn't be fetched. */
const BLOCKED = 131050;
const MEDIA_FAILED = 131053;

/** How long WhatsApp's review takes here, and when the receipts come after a send. */
export const DEFAULT_TIMING = { reviewMs: 5_000, deliveredMs: 2_000, readMs: 6_000 };

export interface StandInTemplate {
  name: string;
  language: string;
  category: string;
  body: string;
  footer: string | null;
  /** The sample file, as fetched from its link when the template was made. */
  header: { format: HeaderFormat; link: string; mimeType: string; size: number } | null;
  createdAt: string;
  /** When WhatsApp's verdict lands. Until then the template is PENDING. */
  decidesAt: string;
  verdict: Verdict;
  deletedAt: string | null;
}

export interface StandInSend {
  /** WhatsApp's message id (wamid…), or null when the send was refused. */
  id: string | null;
  at: string;
  to: string;
  template: string;
  language: string;
  params: string[];
  /** Why it was refused, or null when it went. */
  refused: string | null;
  /** What the person reads: the template's text with the values in, and its footer. */
  text: string | null;
  footer: string | null;
  /** The file, as fetched from its link for this send. */
  header: { link: string; mimeType: string | null; size: number | null; problem: string | null } | null;
  /** What was posted to the server's webhook, oldest first: "delivered", "read", or "failed <code>". */
  receipts: string[];
  /** Replies posted for this message, oldest first. */
  replies: string[];
}

export interface ZernioToggles {
  /** WhatsApp turns down the next template. */
  rejectNextTemplate: boolean;
  /** Verdicts aren't posted to the webhook: the server's own check finds them. */
  verdictsByPollOnly: boolean;
  /** The next send is answered "too many requests" (HTTP 429). */
  busyNextSend: boolean;
  /** The next send fails with WhatsApp's 131050: the person blocked the business's marketing messages. */
  blockNextSend: boolean;
}

export interface ZernioStandInConfig {
  apiKey: string;
  accountId: string;
  webhookSecret: string;
  /** The server's webhook: http://127.0.0.1:3300/api/zernio/webhook */
  webhookUrl: string;
  /** The server's public file route (MEDIA_PUBLIC_URL). Every file link must be under it. */
  mediaUrl: string;
  /** Where templates and sends are kept between starts. */
  dataDir: string;
  timing?: { reviewMs: number; deliveredMs: number; readMs: number };
  fetch?: typeof fetch;
}

export interface ZernioStandIn {
  /** Mounted at /zernio: Zernio's API as the server's client calls it. */
  api: Router;
  /** Every template, oldest first, with WhatsApp's verdict so far. */
  templates(): Array<StandInTemplate & { status: string }>;
  /** Every send, newest first, refused ones too. */
  sends(): StandInSend[];
  /** Calls refused, and webhook deliveries the server refused, oldest first. */
  alarms(): string[];
  toggles: ZernioToggles;
  /** Posts a reply from the person a send went to, as Zernio's message.received. False when there's no such send. */
  reply(messageId: string, text: string): Promise<boolean>;
  reset(): void;
}

/** A webhook delivery as Zernio makes it: the JSON body, and its hex HMAC-SHA256 with the webhook's secret (X-Zernio-Signature). */
export function signedDelivery(secret: string, event: Record<string, unknown>): { body: string; signature: string } {
  const body = JSON.stringify(event);
  return { body, signature: createHmac("sha256", secret).update(body).digest("hex") };
}

/** The highest {{n}} in a text: how many values a send must carry. */
export function placeholderCount(text: string): number {
  return Math.max(0, ...[...text.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1])));
}

/** The text as the person reads it, with each {{n}} filled in. */
export function filledText(text: string, params: readonly string[]): string {
  return text.replace(/\{\{(\d+)\}\}/g, (_, n: string) => params[Number(n) - 1] ?? "");
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

function extraFields(input: Record<string, unknown>, known: readonly string[]): string | null {
  const extra = Object.keys(input).filter((key) => !known.includes(key));
  return extra.length > 0 ? `fields Zernio doesn't take here: ${extra.join(", ")}` : null;
}

export interface TemplateRequest {
  accountId: string;
  name: string;
  category: string;
  language: string;
  body: string;
  examples: string[];
  footer: string | null;
  header: { format: HeaderFormat; link: string } | null;
}

/** A create-template request in the shape Zernio takes (lowercase components), or why it isn't. */
export function templateRequest(input: unknown): TemplateRequest | string {
  if (!isRecord(input)) return "the body isn't an object";
  const extra = extraFields(input, ["accountId", "name", "category", "language", "components"]);
  if (extra) return extra;
  const { accountId, name, category, language, components } = input;
  if (typeof accountId !== "string" || typeof name !== "string" || typeof category !== "string" || typeof language !== "string") {
    return "accountId, name, category and language must be text";
  }
  if (!/^[a-z][a-z0-9_]{0,511}$/.test(name)) return `the name ${name} isn't lowercase letters, digits and underscores`;
  if (!Array.isArray(components)) return "components must be a list";
  let body: string | null = null;
  let examples: string[] = [];
  let footer: string | null = null;
  let header: TemplateRequest["header"] = null;
  for (const component of components) {
    if (!isRecord(component)) return "a component isn't an object";
    const { type, text, format } = component;
    const example = isRecord(component.example) ? component.example : null;
    if (type === "body" && typeof text === "string") {
      body = text;
      if (example) {
        const values = Array.isArray(example.body_text) ? example.body_text[0] : undefined;
        if (!isTexts(values)) return "the body's example must be body_text: [[…]]";
        examples = values;
      }
    } else if (type === "footer" && typeof text === "string") {
      footer = text;
    } else if (type === "header" && (format === "image" || format === "video" || format === "document")) {
      const handle = example?.header_handle;
      if (!isTexts(handle) || handle.length !== 1) return "the header's example must be header_handle: [<link>]";
      header = { format, link: handle[0] };
    } else {
      return `a component Zernio doesn't take: ${JSON.stringify(component).slice(0, 80)}`;
    }
  }
  if (body === null) return "there's no body component";
  if (body.length > 1024) return "the body is longer than WhatsApp's 1024 characters";
  if (footer !== null && footer.length > 60) return "the footer is longer than WhatsApp's 60 characters";
  if (examples.length !== placeholderCount(body)) {
    return `the body's placeholders (${placeholderCount(body)}) and examples (${examples.length}) don't match`;
  }
  return { accountId, name, category, language, body, examples, footer, header };
}

export interface SendRequest {
  accountId: string;
  to: string;
  template: string;
  language: string;
  params: string[];
  headerLink: string | null;
}

/** A send (a template that opens a conversation) in the shape Zernio takes, or why it isn't. */
export function sendRequest(input: unknown): SendRequest | string {
  if (!isRecord(input)) return "the body isn't an object";
  const extra = extraFields(input, ["accountId", "participantId", "templateName", "templateLanguage", "templateParams", "headerMedia"]);
  if (extra) return extra;
  const { accountId, participantId, templateName, templateLanguage, templateParams, headerMedia } = input;
  if (typeof accountId !== "string" || typeof templateName !== "string" || typeof templateLanguage !== "string") {
    return "accountId, templateName and templateLanguage must be text";
  }
  if (typeof participantId !== "string" || !/^\d{8,15}$/.test(participantId)) return "participantId must be the number's digits, no +";
  if (!isTexts(templateParams)) return "templateParams must be a list of text";
  let headerLink: string | null = null;
  if (headerMedia !== undefined) {
    if (!isRecord(headerMedia) || typeof headerMedia.link !== "string") return "headerMedia must be { link }";
    headerLink = headerMedia.link;
  }
  return { accountId, to: participantId, template: templateName, language: templateLanguage, params: templateParams, headerLink };
}

interface State {
  version: 1;
  templates: StandInTemplate[];
  sends: StandInSend[];
}

const freshState = (): State => ({ version: 1, templates: [], sends: [] });
const allOff = (): ZernioToggles => ({ rejectNextTemplate: false, verdictsByPollOnly: false, busyNextSend: false, blockNextSend: false });

/** The last start's templates and sends. A missing or unreadable file starts empty, so it can never stop the sandbox starting. */
function loadState(file: string): State {
  try {
    const loaded = JSON.parse(readFileSync(file, "utf8")) as Partial<State>;
    if (loaded.version === 1 && Array.isArray(loaded.templates) && Array.isArray(loaded.sends)) return loaded as State;
  } catch {
    // None yet, or cut short: start empty.
  }
  return freshState();
}

export function createStandInZernio(config: ZernioStandInConfig): ZernioStandIn {
  const timing = config.timing ?? DEFAULT_TIMING;
  const request: typeof fetch = config.fetch ?? ((input, init) => fetch(input, init));
  const mediaPrefix = `${config.mediaUrl.replace(/\/+$/, "")}/`;
  mkdirSync(config.dataDir, { recursive: true });
  const stateFile = join(config.dataDir, "state.json");
  let state = loadState(stateFile);
  const save = () => writeFileSync(stateFile, JSON.stringify(state));
  const alarms: string[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const toggles = allOff();

  function raise(line: string): void {
    alarms.push(line);
    console.error(`Sandbox: stand-in Zernio alarm: ${line}`);
  }
  const alarm = (req: Request, why: string) => raise(`${req.method} ${req.baseUrl}${req.path}: ${why}`);

  /** Runs a step later, unless the sandbox is reset first. */
  function later(ms: number, step: () => Promise<void>): void {
    const timer = setTimeout(() => {
      timers.delete(timer);
      step().catch((err: unknown) => raise(`a delayed step failed: ${err instanceof Error ? err.message : String(err)}`));
    }, ms);
    timers.add(timer);
  }

  /** Fetches a file from the server's own media route, as Zernio and WhatsApp do. Never anything off this computer. */
  async function fetchFile(link: string): Promise<{ mimeType: string; size: number } | { problem: string }> {
    if (!link.startsWith(mediaPrefix)) return { problem: "not on this computer" };
    try {
      const res = await request(link, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return { problem: `HTTP ${res.status}` };
      const size = (await res.arrayBuffer()).byteLength;
      return { mimeType: (res.headers.get("content-type") ?? "").split(";")[0].trim(), size };
    } catch (err) {
      return { problem: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Posts an event to the server's webhook, signed as Zernio signs. A refusal is an alarm: on the server, that event would be lost. */
  async function post(event: Record<string, unknown>): Promise<void> {
    const { body, signature } = signedDelivery(config.webhookSecret, { id: `evt_${randomUUID()}`, account: { accountId: config.accountId }, ...event });
    try {
      const res = await request(config.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Zernio-Signature": signature },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) raise(`the server's webhook answered ${res.status} to ${String(event.event)}`);
    } catch (err) {
      raise(`the server's webhook couldn't be reached for ${String(event.event)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const statusOf = (template: StandInTemplate): string => (Date.parse(template.decidesAt) <= Date.now() ? template.verdict : "PENDING");
  const findTemplate = (name: string, language: unknown) =>
    state.templates.find((template) => template.name === name && template.language === language && !template.deletedAt);
  const templateView = (template: StandInTemplate) => ({
    id: `tpl_${template.name}`,
    name: template.name,
    language: template.language,
    category: template.category,
    status: statusOf(template),
  });

  /** Posts a send's receipts: delivered then read, or one failure with WhatsApp's code. */
  function receipts(entry: StandInSend, failure: number | null): void {
    const message = { platform: "whatsapp", platformMessageId: entry.id, direction: "outgoing" };
    const receipt = async (event: string, label: string, extra: Record<string, unknown> = {}) => {
      entry.receipts.push(label);
      save();
      await post({ event, message, ...extra });
    };
    if (failure !== null) {
      const why = failure === BLOCKED ? "The person stopped marketing messages from this business" : "The media couldn't be downloaded";
      later(timing.deliveredMs, () => receipt("message.failed", `failed ${failure}`, { error: { code: failure, message: why } }));
      return;
    }
    later(timing.deliveredMs, () => receipt("message.delivered", "delivered"));
    later(timing.readMs, () => receipt("message.read", "read"));
  }

  // A body it can't read is refused like any call Zernio wouldn't take. Four arguments: Express's sign of an error handler.
  const unreadable: ErrorRequestHandler = (_err, req, res, _next) => {
    alarm(req, "a body it couldn't read");
    res.status(400).json({ error: "Invalid JSON" });
  };

  const api = express.Router();
  api.use(express.json({ limit: "100kb" }));
  api.use(unreadable);
  api.use((req: Request, res: Response, next: NextFunction) => {
    if (req.get("authorization") === `Bearer ${config.apiKey}`) {
      next();
      return;
    }
    alarm(req, "a missing or wrong API key");
    res.status(401).json({ error: "Invalid API key" });
  });

  /** Only this run's account: anything else is the server talking to the wrong WhatsApp number. */
  function ours(req: Request, res: Response, accountId: unknown): boolean {
    if (accountId === config.accountId) return true;
    alarm(req, `another account (${String(accountId)})`);
    res.status(403).json({ error: "This key can't use that account" });
    return false;
  }

  api.post("/api/v1/whatsapp/templates", async (req: Request, res: Response) => {
    const draft = templateRequest(req.body);
    if (typeof draft === "string") {
      alarm(req, `not in Zernio's shape: ${draft}`);
      res.status(400).json({ error: draft, code: "VALIDATION_ERROR" });
      return;
    }
    if (!ours(req, res, draft.accountId)) return;
    if (state.templates.some((template) => template.name === draft.name)) {
      // WhatsApp never reuses a name, even a deleted template's.
      res.status(409).json({ error: "A template with this name already exists", code: "TEMPLATE_EXISTS" });
      return;
    }
    let header: StandInTemplate["header"] = null;
    if (draft.header) {
      if (!draft.header.link.startsWith(mediaPrefix)) {
        alarm(req, `a sample link off this computer: ${draft.header.link}`);
        res.status(400).json({ error: "The sample must be on this computer", code: "INVALID_HEADER_SAMPLE" });
        return;
      }
      // Zernio downloads the sample and uploads it to WhatsApp for the review.
      const file = await fetchFile(draft.header.link);
      if ("problem" in file) {
        res.status(400).json({ error: `Couldn't download the header sample (${file.problem})`, code: "INVALID_HEADER_SAMPLE" });
        return;
      }
      if (!HEADER_TYPES[draft.header.format].includes(file.mimeType)) {
        res.status(400).json({ error: `A ${draft.header.format} header can't be ${file.mimeType || "a file of no type"}`, code: "INVALID_HEADER_SAMPLE" });
        return;
      }
      header = { format: draft.header.format, link: draft.header.link, mimeType: file.mimeType, size: file.size };
    }
    const now = Date.now();
    const template: StandInTemplate = {
      name: draft.name,
      language: draft.language,
      category: draft.category,
      body: draft.body,
      footer: draft.footer,
      header,
      createdAt: new Date(now).toISOString(),
      decidesAt: new Date(now + timing.reviewMs).toISOString(),
      verdict: toggles.rejectNextTemplate ? "REJECTED" : "APPROVED",
      deletedAt: null,
    };
    toggles.rejectNextTemplate = false;
    state.templates.push(template);
    save();
    later(timing.reviewMs, async () => {
      // Held, or deleted meanwhile: the server's own check finds the verdict instead.
      if (toggles.verdictsByPollOnly || template.deletedAt) return;
      await post({
        event: "whatsapp.template.status_updated",
        template: {
          name: template.name,
          language: template.language,
          status: template.verdict,
          reason: template.verdict === "REJECTED" ? "INVALID_FORMAT" : "NONE",
        },
      });
    });
    res.json({ template: { ...templateView(template), status: "PENDING" } });
  });

  api.get("/api/v1/whatsapp/templates/:name", (req: Request, res: Response) => {
    if (!ours(req, res, req.query.accountId)) return;
    const template = findTemplate(String(req.params.name), req.query.language);
    if (!template) {
      res.status(404).json({ error: "Template not found" });
      return;
    }
    res.json({ template: templateView(template) });
  });

  api.delete("/api/v1/whatsapp/templates/:name", (req: Request, res: Response) => {
    if (!ours(req, res, req.query.accountId)) return;
    const template = findTemplate(String(req.params.name), req.query.language);
    if (!template) {
      res.status(404).json({ error: "Template not found" });
      return;
    }
    template.deletedAt = new Date().toISOString();
    save();
    res.json({ success: true });
  });

  api.post("/api/v1/inbox/conversations", async (req: Request, res: Response) => {
    const draft = sendRequest(req.body);
    if (typeof draft === "string") {
      alarm(req, `not in Zernio's shape: ${draft}`);
      res.status(400).json({ error: draft, code: "VALIDATION_ERROR" });
      return;
    }
    if (!ours(req, res, draft.accountId)) return;
    const entry: StandInSend = {
      id: null,
      at: new Date().toISOString(),
      to: draft.to,
      template: draft.template,
      language: draft.language,
      params: draft.params,
      refused: null,
      text: null,
      footer: null,
      header: draft.headerLink ? { link: draft.headerLink, mimeType: null, size: null, problem: null } : null,
      receipts: [],
      replies: [],
    };
    const refuse = (status: number, why: string, code?: string) => {
      entry.refused = why;
      state.sends.push(entry);
      save();
      res.status(status).json(code ? { error: why, code } : { error: why });
    };
    if (draft.headerLink && !draft.headerLink.startsWith(mediaPrefix)) {
      alarm(req, `a file link off this computer: ${draft.headerLink}`);
      refuse(400, "The file must be on this computer", "INVALID_HEADER_MEDIA");
      return;
    }
    if (toggles.busyNextSend) {
      toggles.busyNextSend = false;
      // Zernio's rate limit: a plain 429, with no code.
      refuse(429, "Rate limit exceeded. Please retry after 60 seconds.");
      return;
    }
    const template = findTemplate(draft.template, draft.language);
    if (!template) {
      refuse(404, "Template not found", "TEMPLATE_NOT_FOUND");
      return;
    }
    const status = statusOf(template);
    if (status !== "APPROVED") {
      refuse(400, `The template is ${status}, not approved`, "TEMPLATE_NOT_APPROVED");
      return;
    }
    const needed = placeholderCount(template.body);
    if (draft.params.length !== needed) {
      refuse(400, `Values: the template has ${needed}, the send ${draft.params.length}`, "INVALID_TEMPLATE_PARAMS");
      return;
    }
    if (Boolean(template.header) !== Boolean(draft.headerLink)) {
      refuse(400, template.header ? "This template's file is missing (headerMedia)" : "This template has no file", "INVALID_TEMPLATE_PARAMS");
      return;
    }

    entry.id = `wamid.SANDBOX.${randomUUID()}`;
    entry.text = filledText(template.body, draft.params);
    entry.footer = template.footer;
    const blocked = toggles.blockNextSend;
    toggles.blockNextSend = false;
    state.sends.push(entry);
    save();
    res.status(201).json({ data: { messageId: entry.id, conversationId: `conv_SANDBOX_${entry.to}` } });

    // WhatsApp fetches the file for every send; one it can't fetch, or of the wrong type, fails the message.
    let mediaFailed = false;
    if (entry.header && template.header) {
      const file = await fetchFile(entry.header.link);
      if ("problem" in file) {
        entry.header.problem = file.problem;
        mediaFailed = true;
      } else {
        entry.header.mimeType = file.mimeType;
        entry.header.size = file.size;
        if (!HEADER_TYPES[template.header.format].includes(file.mimeType)) {
          entry.header.problem = `a ${template.header.format} header can't be ${file.mimeType || "a file of no type"}`;
          mediaFailed = true;
        }
      }
      save();
    }
    receipts(entry, blocked ? BLOCKED : mediaFailed ? MEDIA_FAILED : null);
  });

  api.use((req: Request, res: Response) => {
    alarm(req, "a call the stand-in doesn't know");
    res.status(404).json({ error: "Not found" });
  });

  async function reply(messageId: string, text: string): Promise<boolean> {
    const entry = state.sends.find((candidate) => candidate.id !== null && candidate.id === messageId);
    if (!entry) return false;
    entry.replies.push(text);
    save();
    await post({
      event: "message.received",
      message: {
        conversationId: `conv_SANDBOX_${entry.to}`,
        platform: "whatsapp",
        platformMessageId: `wamid.SANDBOX.in.${randomUUID()}`,
        direction: "incoming",
        text,
        sentAt: new Date().toISOString(),
        sender: { id: entry.to, name: null, phoneNumber: `+${entry.to}` },
        attachments: [],
      },
    });
    return true;
  }

  return {
    api,
    templates: () => state.templates.map((template) => ({ ...template, status: statusOf(template) })),
    sends: () => [...state.sends].reverse(),
    alarms: () => [...alarms],
    toggles,
    reply,
    reset() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      state = freshState();
      save();
      alarms.length = 0;
      Object.assign(toggles, allOff());
    },
  };
}
```

- [ ] **Step 4: Run the test and see it pass**

Run: `npx vitest run sandbox/zernio.test.ts`
Expected: PASS (13 tests). The alarm test prints nothing: its four alarms go to a spy.

- [ ] **Step 5: Type-check and lint**

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run lint`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add Server/sandbox/zernio.ts Server/sandbox/zernio.test.ts
git commit -m "feat(sandbox): a stand-in Zernio that reviews, sends and posts signed receipts

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The sandbox's CRM: leads, a trip, the test number and the reset

**Files:**
- Modify: `Server/sandbox/crm.ts`
- Test: `Server/sandbox/crm.test.ts`

**Interfaces:**
- Consumes: `SAMPLE_CUSTOMERS`, `SAMPLE_LEADS`, `SAMPLE_TRIP`, `SANDBOX_STAFF_PHONE` (Task 1); the server plan's migration 014 (`message_media`, `message_opt_outs`).
- Produces:
  - `openSandboxCrm(dataDir)`: as before, and a CRM without leads (an older `.data`) gets the leads and the trip on its next start.
  - `resetSandboxCrm(db)`: also empties campaigns, templates, message files, opt-outs, leads and groups, and puts back the birthday settings' row.
  - `upsertSandboxUser(db: Queryable): Promise<string>`: the sandbox's admin with `whatsapp_phone = SANDBOX_STAFF_PHONE`; `sandboxEnter` uses it.

- [ ] **Step 1: Write the failing test**

Create `Server/sandbox/crm.test.ts`:

```ts
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { TEST_DB_TIMEOUT_MS } from "../src/db/test-db.js";
import { openSandboxCrm, resetSandboxCrm, upsertSandboxUser, type SandboxCrm } from "./crm.js";
import { SANDBOX_NUMBERS, SANDBOX_STAFF_PHONE } from "./people.js";

let dir: string;
let crm: SandboxCrm;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "sandbox-crm-"));
  crm = await openSandboxCrm(path.join(dir, "crm"));
}, TEST_DB_TIMEOUT_MS);

afterAll(async () => {
  await crm.close();
  await rm(dir, { recursive: true, force: true });
});

async function count(table: string): Promise<number> {
  const { rows } = await crm.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0]!.n;
}

describe("the sandbox's CRM", () => {
  it("has made-up customers, a lead in every case, and a trip with three customers", async () => {
    expect(await count("customers")).toBe(8);
    expect(await count("leads")).toBe(8);
    expect(await count("group_members")).toBe(3);
    const { rows } = await crm.query<{ phone: string }>(
      "SELECT phone FROM customers WHERE phone IS NOT NULL UNION SELECT phone FROM leads WHERE phone ~ '^9725'",
    );
    for (const { phone } of rows) expect(SANDBOX_NUMBERS).toContain(phone);
  });

  it("puts the same people back after a reset, with messages, templates and opt-outs emptied", async () => {
    await crm.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972500000401', 'office')");
    await resetSandboxCrm(crm);
    await resetSandboxCrm(crm);
    expect(await count("message_opt_outs")).toBe(0);
    expect(await count("customers")).toBe(8);
    expect(await count("leads")).toBe(8);
    expect(await count("group_members")).toBe(3);
    expect(await count("birthday_settings")).toBe(1);
  });

  it("gives the sandbox's user a WhatsApp number the sandbox opens, for test sends", async () => {
    const id = await upsertSandboxUser(crm);
    expect(await upsertSandboxUser(crm)).toBe(id);
    const { rows } = await crm.query<{ whatsapp_phone: string }>("SELECT whatsapp_phone FROM staff_users WHERE id = $1", [id]);
    expect(rows[0]!.whatsapp_phone).toBe(SANDBOX_STAFF_PHONE);
    expect(SANDBOX_NUMBERS).toContain(SANDBOX_STAFF_PHONE);
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run sandbox/crm.test.ts`
Expected: FAIL. `upsertSandboxUser` isn't exported, and the CRM has 6 customers and no leads.

- [ ] **Step 3: Write the code**

Replace `Server/sandbox/crm.ts` with:

```ts
import { PGlite, types } from "@electric-sql/pglite";
import type { Request, Response } from "express";
import type { Db, Queryable } from "../src/config/pg.js";
import { migrate } from "../src/db/migrate.js";
import { setSessionCookie } from "../src/domains/auth/auth.cookies.js";
import { hashToken, newToken } from "../src/lib/tokens.js";
import { SAMPLE_CUSTOMERS, SAMPLE_LEADS, SAMPLE_TRIP, SANDBOX_STAFF_PHONE } from "./people.js";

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

/** The made-up customers (people.ts). */
async function seedCustomers(db: Queryable): Promise<void> {
  for (const customer of SAMPLE_CUSTOMERS) {
    await db.query(
      `INSERT INTO customers (first_name, last_name, first_name_latin, last_name_latin, phone, source, greetings_opt_out)
       VALUES ($1, $2, $3, $4, $5, 'manual', $6)`,
      [customer.firstName, customer.lastName, customer.firstNameLatin, customer.lastNameLatin, customer.phone, customer.optedOut],
    );
  }
  // No automatic sign-out while testing; the pages' links sign in again anyway.
  await db.query("UPDATE security_settings SET auto_sign_out = false");
}

/** The made-up leads and the trip, for custom messages. The trip's members are customers, found by number. */
async function seedLeadsAndTrip(db: Queryable): Promise<void> {
  for (const [index, lead] of SAMPLE_LEADS.entries()) {
    await db.query(
      `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, archived, created_at, updated_at)
       VALUES ($1, 'sandbox', 'sandbox', $2, $3, $4, 'landing-page', $5, now(), now())`,
      [`sandbox-lead-${index + 1}`, lead.name, lead.phone, lead.status, lead.archived],
    );
  }
  const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind, starts_on) VALUES ($1, 'flight', $2) RETURNING id", [
    SAMPLE_TRIP.name,
    SAMPLE_TRIP.startsOn,
  ]);
  await db.query("INSERT INTO group_members (group_id, customer_id) SELECT $1::uuid, id FROM customers WHERE phone = ANY($2::text[])", [
    rows[0]!.id,
    [...SAMPLE_TRIP.memberPhones],
  ]);
}

async function isEmpty(db: Queryable, table: "customers" | "leads"): Promise<boolean> {
  const { rows } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`);
  return (rows[0]?.count ?? 0) === 0;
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
  if (await isEmpty(db, "customers")) await seedCustomers(db);
  // A CRM from before custom messages gets its leads and trip on its next start.
  if (await isEmpty(db, "leads")) await seedLeadsAndTrip(db);
  return db;
}

/** Empties the passports, messages, customers, leads and what hangs off them, and puts the sample people back. */
export async function resetSandboxCrm(db: Db): Promise<void> {
  await db.exec(`
    TRUNCATE whatsapp_photos, passport_intakes, passports, audit_log, customer_notes, group_members, groups, messages, campaigns,
      whatsapp_templates, birthday_settings, message_media, message_opt_outs, lead_note_mentions, lead_notes, leads, customers,
      zernio_webhook_events CASCADE;
    INSERT INTO birthday_settings DEFAULT VALUES;
  `);
  await seedCustomers(db);
  await seedLeadsAndTrip(db);
}

const SANDBOX_EMAIL = "sandbox@localhost";

/** The sandbox's admin (with passport access), whose WhatsApp is a number the sandbox opens, for test sends. Returns its id. */
export async function upsertSandboxUser(db: Queryable): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO staff_users (email, name, role, passport_access, google_sub, whatsapp_phone, last_sign_in_at)
     VALUES ($1, 'Sandbox', 'admin', true, 'sandbox', $2, now())
     ON CONFLICT (email) DO UPDATE SET last_sign_in_at = now(), disabled_at = NULL, whatsapp_phone = EXCLUDED.whatsapp_phone
     RETURNING id`,
    [SANDBOX_EMAIL, SANDBOX_STAFF_PHONE],
  );
  return rows[0]!.id;
}

/**
 * GET /api/sandbox/enter?to=/customers/<id>: signs the browser in as the sandbox's admin and opens that
 * page. It's reached through the dashboard's dev server, so the session cookie belongs to the
 * dashboard. Only the sandbox has this route.
 */
export function sandboxEnter(db: Db) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = await upsertSandboxUser(db);
    const token = newToken();
    await db.query(
      `INSERT INTO staff_sessions (user_id, token_hash, remember, created_at, last_seen_at, expires_at)
       VALUES ($1, $2, true, now(), now(), now() + interval '30 days')`,
      [userId, hashToken(token)],
    );
    setSessionCookie(res, token, true);
    const to = typeof req.query.to === "string" && /^\/(?![/\\])/.test(req.query.to) ? req.query.to : "/";
    res.redirect(to);
  };
}
```

- [ ] **Step 4: Run the test and see it pass**

Run: `npx vitest run sandbox/crm.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Type-check and lint**

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run lint`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add Server/sandbox/crm.ts Server/sandbox/crm.test.ts
git commit -m "feat(sandbox): made-up leads, a trip and a test number in the sandbox's CRM

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Sending through the stand-in

**Files:**
- Create: `Server/sandbox/sending.ts`
- Modify: `Server/sandbox/run.ts`

**Interfaces:**
- Consumes:
  - From the server plan: `runGreetingsTick(deps: SenderDeps)` and `SenderDeps` with `quiet`, `dailyLimit` and `mediaLink` (its Task 9); `isQuietTime` (its Task 2); `mediaLink(baseUrl, token)` (its Task 5); `env.GREETINGS_DAILY_LIMIT`, `env.MEDIA_PUBLIC_URL` (its Task 5).
  - Existing: `greetingsChannelFromEnv`, `zernioFromEnv`, `refreshWaitingTemplates`, `isAllowed`, `env`.
  - From Tasks 1–3: `unsafeSettings`, `type Settings`, `MEDIA_PUBLIC_URL`, `MESSAGE_MEDIA_DIR`, `ZERNIO_WEBHOOK_URL`, `createStandInZernio`, `resetSandboxCrm`.
- Produces:
  - `sending.ts`: `TICK_MS = 5_000`, `TEMPLATE_CHECK_MS = 10_000`, `interface SandboxSending { toggles: { keepQuietTimes: boolean }; quietNow(): boolean }`, `startSandboxSending(db: Db): SandboxSending`.
  - `run.ts`: checks the settings as the server parsed them before anything starts; mounts the stand-in at `/zernio`; "Reset everything" also empties the message files and the stand-in.

- [ ] **Step 1: Write the sending loop**

Create `Server/sandbox/sending.ts`:

```ts
/**
 * The sandbox's sending, in place of the server's greetings crons (src/domains/greetings/greetings.cron.ts):
 * the same tick every 5 seconds instead of every minute, and WhatsApp's verdicts checked every 10 seconds
 * instead of every 5 minutes (the stand-in's webhook usually says first). Built from the server's own
 * pieces, so a message goes out here the way it goes out there, through the channel the settings give,
 * which run.ts checked is the stand-in Zernio.
 */
import { env } from "../src/config/env.js";
import { logger } from "../src/config/logger.js";
import type { Db } from "../src/config/pg.js";
import { greetingsChannelFromEnv } from "../src/domains/greetings/greetings.channels.js";
import { runGreetingsTick } from "../src/domains/greetings/greetings.cron.js";
import { mediaLink } from "../src/domains/greetings/message-media.js";
import type { SenderDeps } from "../src/domains/greetings/outbox.sender.js";
import { isQuietTime } from "../src/domains/greetings/quiet-times.js";
import { refreshWaitingTemplates } from "../src/domains/greetings/whatsapp-templates.js";
import { zernioFromEnv } from "../src/domains/greetings/zernio.client.js";
import { isAllowed } from "../src/domains/whatsapp/uman-welcome.service.js";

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
  repeat("greetings tick", TICK_MS, () => runGreetingsTick(deps));
  repeat("WhatsApp templates", TEMPLATE_CHECK_MS, () => refreshWaitingTemplates({ db, zernio, now: () => new Date() }));
  return { toggles, quietNow: () => isQuietTime(new Date()) };
}
```

- [ ] **Step 2: Check the settings as read, mount the stand-in and start sending**

Replace `Server/sandbox/run.ts` with:

```ts
/** The sandbox itself. start.ts loads it once every setting is in place, since src/ reads them as it loads. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import express from "express";
import { app as serverApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { useCrmDatabase } from "../src/db/startup.js";
import { startPassportCrons } from "../src/domains/passports/passports.cron.js";
import { DASHBOARD_PORT, DATA_DIR, GREENAPI_INSTANCE_ID, MEDIA_PUBLIC_URL, MESSAGE_MEDIA_DIR, PORT, SANDBOX_DIR, ZERNIO_WEBHOOK_URL } from "./config.js";
import { openSandboxCrm, resetSandboxCrm, sandboxEnter } from "./crm.js";
import { createSandboxChat, type SandboxChat } from "./chat-api.js";
import { createStandInGreenApi } from "./greenapi.js";
import { startSandboxSending } from "./sending.js";
import { unsafeSettings, type Settings } from "./settings.js";
import { createStandInZernio } from "./zernio.js";

/** The settings as the server read them. env.ts loads a .env file of its own, so they're checked again here. */
function parsedSettings(): Settings {
  return {
    NODE_ENV: env.NODE_ENV,
    DATABASE_URL: env.DATABASE_URL,
    RONIT_WA_SEND_URL: env.RONIT_WA_SEND_URL,
    RONIT_WA_SEND_TOKEN: env.RONIT_WA_SEND_TOKEN,
    RONIT_WA_HISTORY_URL: env.RONIT_WA_HISTORY_URL,
    RONIT_WA_HISTORY_TOKEN: env.RONIT_WA_HISTORY_TOKEN,
    MONDAY_API_TOKEN: env.MONDAY_API_TOKEN,
    IG_ACCESS_TOKEN: env.IG_ACCESS_TOKEN,
    ZERNIO_API_URL: env.ZERNIO_API_URL,
    GREENAPI_API_URL: env.GREENAPI_API_URL,
    MEDIA_PUBLIC_URL: env.MEDIA_PUBLIC_URL,
    GREETINGS_CHANNEL: env.GREETINGS_CHANNEL,
    WA_FOLLOWUP_ENABLED: String(env.WA_FOLLOWUP_ENABLED),
    IG_OUTBOUND_DRYRUN: String(env.IG_OUTBOUND_DRYRUN),
    IG_COMMENT_HANDLER_ENABLED: String(env.IG_COMMENT_HANDLER_ENABLED),
    MONDAY_COPY_ENABLED: String(env.MONDAY_COPY_ENABLED),
    LEAD_SHEET_ENABLED: String(env.LEAD_SHEET_ENABLED),
    META_TOKEN_FILE_PATH: env.META_TOKEN_FILE_PATH,
    SMTP_HOST: env.SMTP_HOST,
    RONIT_WA_ALLOWED_NUMBERS: env.RONIT_WA_ALLOWED_NUMBERS,
  };
}

export async function runSandbox(): Promise<void> {
  // Before anything starts: nothing below may reach a real service.
  const unsafe = unsafeSettings(parsedSettings());
  if (unsafe.length > 0) throw new Error(`the server read a setting that could reach a real service: ${unsafe.join("; ")}`);

  const crm = await openSandboxCrm(join(DATA_DIR, "crm"));
  useCrmDatabase(crm);
  const filesDir = join(DATA_DIR, "passports");
  let chat: SandboxChat | null = null;
  const greenapi = createStandInGreenApi({
    instanceId: GREENAPI_INSTANCE_ID,
    apiToken: process.env.GREENAPI_API_TOKEN ?? "",
    publicUrl: `http://127.0.0.1:${PORT}/greenapi`,
    media: async (id) => (chat ? chat.mediaFile(id) : null),
  });
  const zernio = createStandInZernio({
    apiKey: env.ZERNIO_API_KEY ?? "",
    accountId: env.ZERNIO_WHATSAPP_ACCOUNT_ID ?? "",
    webhookSecret: env.ZERNIO_WEBHOOK_SECRET ?? "",
    webhookUrl: ZERNIO_WEBHOOK_URL,
    mediaUrl: MEDIA_PUBLIC_URL,
    dataDir: join(DATA_DIR, "zernio"),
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
      rmSync(MESSAGE_MEDIA_DIR, { recursive: true, force: true });
      zernio.reset();
    },
  });

  const sandbox = express();
  // Only this computer's own name is accepted as the Host, so a page on another site can't reach the sandbox by DNS rebinding.
  sandbox.use((req, res, next) => {
    if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) next();
    else res.status(403).end();
  });
  // Before the server's app, whose 404 handler ends every other request.
  sandbox.use("/greenapi", greenapi.api);
  sandbox.use("/zernio", zernio.api);
  sandbox.use("/sandbox", chat.chat);
  sandbox.get("/api/sandbox/enter", sandboxEnter(crm));
  sandbox.use(express.static(join(SANDBOX_DIR, "chat")));
  sandbox.use(serverApp);
  await new Promise<void>((resolve, reject) => {
    const server = sandbox.listen(PORT, "127.0.0.1", () => resolve());
    server.once("error", reject);
  });
  startPassportCrons(crm);
  // In place of the server's greetings crons: the same work every few seconds, through the stand-in Zernio only.
  startSandboxSending(crm);
}
```

- [ ] **Step 3: Type-check, lint and run the sandbox's tests**

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run lint`
Expected: no errors.

Run: `npx vitest run sandbox`
Expected: PASS (3 files).

- [ ] **Step 4: See the stand-in and the webhook answer**

Run `npm run sandbox` and wait for the summary. In a second Git Bash:

Run: `curl -s -w " %{http_code}\n" -X POST http://127.0.0.1:3300/zernio/api/v1/whatsapp/templates`
Expected: `{"error":"Invalid API key"} 401`, and the sandbox's terminal prints `Sandbox: stand-in Zernio alarm: POST /zernio/api/v1/whatsapp/templates: a missing or wrong API key`.

Run: `curl -s -w " %{http_code}\n" -X POST -H "Content-Type: application/json" -d "{}" http://127.0.0.1:3300/api/zernio/webhook`
Expected: a `BAD_SIGNATURE` answer with `401`: the webhook is on, with this run's secret.

Stop the sandbox with Ctrl+C.

- [ ] **Step 5: Commit**

```bash
git add Server/sandbox/sending.ts Server/sandbox/run.ts
git commit -m "feat(sandbox): send through the stand-in Zernio, after checking the settings as read

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: The Zernio page

**Files:**
- Create: `Server/sandbox/zernio-page.ts`
- Create: `Server/sandbox/chat/zernio.html`
- Create: `Server/sandbox/chat/zernio.js`
- Modify: `Server/sandbox/chat/chat.css` (append)
- Modify: `Server/sandbox/chat/index.html` (one link)
- Modify: `Server/sandbox/chat/chat.js` (two strings)
- Modify: `Server/sandbox/run.ts`
- Modify: `Server/sandbox/start.ts` (the summary)

**Interfaces:**
- Consumes: `ZernioStandIn`, `ZernioToggles` (Task 2); `SandboxSending` (Task 4).
- Produces:
  - `zernio-page.ts`: `interface ZernioPageConfig { zernio; sending; db: Queryable; dashboardUrl: string }`, `createZernioPage(config): Router`, mounted at `/sandbox/zernio`:
    - `GET /state` → `{ sends (newest first, each with crm: { provider_message_id, status, failure } | null), templates, alarms, toggles, quietNow, outbox: [{ status, failure, n }], optOuts: [{ phone, reason }], dashboardUrl }`;
    - `POST /toggles` takes any of the four stand-in switches and `keepQuietTimes` (booleans);
    - `POST /reply` takes `{ messageId, text }`.
  - The page at `http://localhost:3300/zernio.html`, in Hebrew and English. It shares the chat's language choice (`passport-sandbox-lang`).

- [ ] **Step 1: Write the page's API**

Create `Server/sandbox/zernio-page.ts`:

```ts
/**
 * The Zernio page's API, at /sandbox/zernio: what the stand-in was sent, beside what the CRM made of it
 * (each message's status, the outbox, the opt-out list), and the page's switches and replies.
 */
import express, { type Request, type Response, type Router } from "express";
import type { Queryable } from "../src/config/pg.js";
import type { SandboxSending } from "./sending.js";
import type { ZernioStandIn, ZernioToggles } from "./zernio.js";

export interface ZernioPageConfig {
  zernio: ZernioStandIn;
  sending: SandboxSending;
  db: Queryable;
  /** Where the page's link opens the dashboard. */
  dashboardUrl: string;
}

const STAND_IN_TOGGLES: ReadonlyArray<keyof ZernioToggles> = ["rejectNextTemplate", "verdictsByPollOnly", "busyNextSend", "blockNextSend"];

export function createZernioPage(config: ZernioPageConfig): Router {
  const page = express.Router();
  page.use(express.json({ limit: "10kb" }));
  const toggles = () => ({ ...config.zernio.toggles, ...config.sending.toggles });

  page.get("/state", async (_req: Request, res: Response) => {
    const sends = config.zernio.sends();
    const ids = sends.flatMap((send) => (send.id ? [send.id] : []));
    const { rows: crm } = await config.db.query<{ provider_message_id: string; status: string; failure: string | null }>(
      "SELECT provider_message_id, status, failure FROM messages WHERE provider_message_id = ANY($1::text[])",
      [ids],
    );
    const { rows: outbox } = await config.db.query<{ status: string; failure: string | null; n: number }>(
      "SELECT status, failure, count(*)::int AS n FROM messages GROUP BY status, failure ORDER BY status, failure",
    );
    const { rows: optOuts } = await config.db.query<{ phone: string; reason: string }>("SELECT phone, reason FROM message_opt_outs ORDER BY at DESC");
    const byId = new Map(crm.map((row) => [row.provider_message_id, row]));
    res.json({
      sends: sends.map((send) => ({ ...send, crm: send.id ? (byId.get(send.id) ?? null) : null })),
      templates: config.zernio.templates(),
      alarms: config.zernio.alarms(),
      toggles: toggles(),
      quietNow: config.sending.quietNow(),
      outbox,
      optOuts,
      dashboardUrl: config.dashboardUrl,
    });
  });

  page.post("/toggles", (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    for (const key of STAND_IN_TOGGLES) {
      const value = body[key];
      if (typeof value === "boolean") config.zernio.toggles[key] = value;
    }
    if (typeof body.keepQuietTimes === "boolean") config.sending.toggles.keepQuietTimes = body.keepQuietTimes;
    res.json({ toggles: toggles() });
  });

  page.post("/reply", async (req: Request, res: Response) => {
    const { messageId, text } = (req.body ?? {}) as { messageId?: unknown; text?: unknown };
    if (typeof messageId !== "string" || typeof text !== "string" || !text.trim() || text.length > 200) {
      res.status(400).json({ error: "A sent message's id and a reply's text" });
      return;
    }
    if (!(await config.zernio.reply(messageId, text.trim()))) {
      res.status(404).json({ error: "No such message" });
      return;
    }
    res.json({ ok: true });
  });

  return page;
}
```

- [ ] **Step 2: Mount it**

Replace `Server/sandbox/run.ts` with the Task 4 version plus three changes, in full:

```ts
/** The sandbox itself. start.ts loads it once every setting is in place, since src/ reads them as it loads. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import express from "express";
import { app as serverApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { useCrmDatabase } from "../src/db/startup.js";
import { startPassportCrons } from "../src/domains/passports/passports.cron.js";
import { DASHBOARD_PORT, DATA_DIR, GREENAPI_INSTANCE_ID, MEDIA_PUBLIC_URL, MESSAGE_MEDIA_DIR, PORT, SANDBOX_DIR, ZERNIO_WEBHOOK_URL } from "./config.js";
import { openSandboxCrm, resetSandboxCrm, sandboxEnter } from "./crm.js";
import { createSandboxChat, type SandboxChat } from "./chat-api.js";
import { createStandInGreenApi } from "./greenapi.js";
import { startSandboxSending } from "./sending.js";
import { unsafeSettings, type Settings } from "./settings.js";
import { createStandInZernio } from "./zernio.js";
import { createZernioPage } from "./zernio-page.js";

/** The settings as the server read them. env.ts loads a .env file of its own, so they're checked again here. */
function parsedSettings(): Settings {
  return {
    NODE_ENV: env.NODE_ENV,
    DATABASE_URL: env.DATABASE_URL,
    RONIT_WA_SEND_URL: env.RONIT_WA_SEND_URL,
    RONIT_WA_SEND_TOKEN: env.RONIT_WA_SEND_TOKEN,
    RONIT_WA_HISTORY_URL: env.RONIT_WA_HISTORY_URL,
    RONIT_WA_HISTORY_TOKEN: env.RONIT_WA_HISTORY_TOKEN,
    MONDAY_API_TOKEN: env.MONDAY_API_TOKEN,
    IG_ACCESS_TOKEN: env.IG_ACCESS_TOKEN,
    ZERNIO_API_URL: env.ZERNIO_API_URL,
    GREENAPI_API_URL: env.GREENAPI_API_URL,
    MEDIA_PUBLIC_URL: env.MEDIA_PUBLIC_URL,
    GREETINGS_CHANNEL: env.GREETINGS_CHANNEL,
    WA_FOLLOWUP_ENABLED: String(env.WA_FOLLOWUP_ENABLED),
    IG_OUTBOUND_DRYRUN: String(env.IG_OUTBOUND_DRYRUN),
    IG_COMMENT_HANDLER_ENABLED: String(env.IG_COMMENT_HANDLER_ENABLED),
    MONDAY_COPY_ENABLED: String(env.MONDAY_COPY_ENABLED),
    LEAD_SHEET_ENABLED: String(env.LEAD_SHEET_ENABLED),
    META_TOKEN_FILE_PATH: env.META_TOKEN_FILE_PATH,
    SMTP_HOST: env.SMTP_HOST,
    RONIT_WA_ALLOWED_NUMBERS: env.RONIT_WA_ALLOWED_NUMBERS,
  };
}

export async function runSandbox(): Promise<void> {
  // Before anything starts: nothing below may reach a real service.
  const unsafe = unsafeSettings(parsedSettings());
  if (unsafe.length > 0) throw new Error(`the server read a setting that could reach a real service: ${unsafe.join("; ")}`);

  const crm = await openSandboxCrm(join(DATA_DIR, "crm"));
  useCrmDatabase(crm);
  const filesDir = join(DATA_DIR, "passports");
  let chat: SandboxChat | null = null;
  const greenapi = createStandInGreenApi({
    instanceId: GREENAPI_INSTANCE_ID,
    apiToken: process.env.GREENAPI_API_TOKEN ?? "",
    publicUrl: `http://127.0.0.1:${PORT}/greenapi`,
    media: async (id) => (chat ? chat.mediaFile(id) : null),
  });
  const zernio = createStandInZernio({
    apiKey: env.ZERNIO_API_KEY ?? "",
    accountId: env.ZERNIO_WHATSAPP_ACCOUNT_ID ?? "",
    webhookSecret: env.ZERNIO_WEBHOOK_SECRET ?? "",
    webhookUrl: ZERNIO_WEBHOOK_URL,
    mediaUrl: MEDIA_PUBLIC_URL,
    dataDir: join(DATA_DIR, "zernio"),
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
      rmSync(MESSAGE_MEDIA_DIR, { recursive: true, force: true });
      zernio.reset();
    },
  });
  // In place of the server's greetings crons: the same work every few seconds, through the stand-in Zernio only.
  // Its first run comes after the server below is listening.
  const sending = startSandboxSending(crm);

  const sandbox = express();
  // Only this computer's own name is accepted as the Host, so a page on another site can't reach the sandbox by DNS rebinding.
  sandbox.use((req, res, next) => {
    if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) next();
    else res.status(403).end();
  });
  // Before the server's app, whose 404 handler ends every other request.
  sandbox.use("/greenapi", greenapi.api);
  sandbox.use("/zernio", zernio.api);
  sandbox.use("/sandbox/zernio", createZernioPage({ zernio, sending, db: crm, dashboardUrl: `http://localhost:${DASHBOARD_PORT}` }));
  sandbox.use("/sandbox", chat.chat);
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

- [ ] **Step 3: Write the page**

Create `Server/sandbox/chat/zernio.html`:

```html
<!doctype html>
<html lang="he" dir="rtl">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Zernio stand-in</title>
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
          <h2 data-t="cases"></h2>
          <label class="toggle"><input type="checkbox" id="t-reject" /> <span data-t="rejectNextTemplate"></span></label>
          <label class="toggle"><input type="checkbox" id="t-poll" /> <span data-t="verdictsByPollOnly"></span></label>
          <label class="toggle"><input type="checkbox" id="t-busy" /> <span data-t="busyNextSend"></span></label>
          <label class="toggle"><input type="checkbox" id="t-block" /> <span data-t="blockNextSend"></span></label>
        </section>
        <section class="block">
          <h2 data-t="quiet"></h2>
          <label class="toggle"><input type="checkbox" id="t-quiet" /> <span data-t="keepQuietTimes"></span></label>
          <p class="note" id="quiet-now"></p>
        </section>
        <section class="block">
          <h2 data-t="outbox"></h2>
          <ul class="facts" id="outbox"></ul>
          <h2 data-t="optOuts"></h2>
          <ul class="facts" id="opt-outs"></ul>
        </section>
        <section class="block foot">
          <a class="ghost" id="dashboard" target="_blank" rel="noopener" data-t="openMessages"></a>
          <a class="ghost" href="/" data-t="openChat"></a>
        </section>
      </aside>
      <main class="feed">
        <div class="banner alarm" id="alarm" role="alert" hidden></div>
        <section>
          <h2 class="feed-title" data-t="sends"></h2>
          <div class="cards" id="sends"></div>
        </section>
        <section>
          <h2 class="feed-title" data-t="templates"></h2>
          <div class="cards" id="templates"></div>
        </section>
      </main>
    </div>
    <script type="module" src="zernio.js"></script>
  </body>
</html>
```

Create `Server/sandbox/chat/zernio.js`:

```js
const STRINGS = {
  he: {
    dir: "rtl",
    title: "Zernio לדוגמה",
    cases: "מקרים של Zernio ו-WhatsApp",
    rejectNextTemplate: "WhatsApp ידחה את התבנית הבאה",
    verdictsByPollOnly: "תשובות על תבניות בלי webhook: השרת בודק בעצמו",
    busyNextSend: "השליחה הבאה: \"יותר מדי בקשות\" (429)",
    blockNextSend: "השליחה הבאה: הנמען חסם הודעות שיווקיות (131050)",
    quiet: "זמני שקט",
    keepQuietTimes: "לשמור על זמני השקט של ישראל",
    quietNow: "עכשיו זמן שקט בישראל.",
    notQuietNow: "עכשיו לא זמן שקט בישראל.",
    quietOff: "כשזה כבוי, ההודעות יוצאות בכל שעה, כדי שאפשר לנסות מתי שרוצים.",
    outbox: "ההודעות ב-CRM",
    optOuts: "רשימת ההסרה",
    none: "אין",
    openMessages: "הודעות בדשבורד",
    openChat: "צ'אט הבדיקה (שם \"איפוס הכול\")",
    sends: "נשלחו, החדשה למעלה",
    templates: "תבניות",
    noSends: "עוד לא נשלחה הודעה.",
    noTemplates: "עוד לא נשלחה תבנית לבדיקה.",
    to: "אל",
    template: "תבנית",
    values: "ערכים",
    file: "הקובץ",
    refused: (why) => `לא נשלחה: ${why}`,
    fileProblem: (problem) => `הקובץ לא נטען: ${problem}`,
    delivered: "נמסרה",
    read: "נקראה",
    failed: (code) => `נכשלה (${code})`,
    inCrm: (status, failure) => `ב-CRM: ${status}${failure ? ` (${failure})` : ""}`,
    notInCrm: "לא בתור של ה-CRM: שליחת בדיקה",
    replyStop: "להשיב \"הסר\"",
    replied: (text) => `השיב: ${text}`,
    status: { PENDING: "בבדיקה", APPROVED: "אושרה", REJECTED: "נדחתה" },
    sample: (type, size) => `קובץ לדוגמה: ${type}, ${size} בתים`,
    deleted: "נמחקה",
    reasons: { "whatsapp-block": "חסם ב-WhatsApp", "replied-stop": "השיב הסר", office: "המשרד" },
    alarm: (lines) => `אזעקה: ${lines.join(" · ")}`,
    actionFailed: "הפעולה נכשלה. נסו שוב.",
  },
  en: {
    dir: "ltr",
    title: "Zernio stand-in",
    cases: "Zernio's and WhatsApp's cases",
    rejectNextTemplate: "WhatsApp rejects the next template",
    verdictsByPollOnly: "Template verdicts without the webhook: the server checks by itself",
    busyNextSend: "The next send: \"too many requests\" (429)",
    blockNextSend: "The next send: the person blocked marketing messages (131050)",
    quiet: "Quiet times",
    keepQuietTimes: "Keep to Israel's quiet times",
    quietNow: "It's a quiet time in Israel now.",
    notQuietNow: "It isn't a quiet time in Israel now.",
    quietOff: "While this is off, messages go out at any hour, so the flow can be tried whenever.",
    outbox: "Messages in the CRM",
    optOuts: "Opt-out list",
    none: "None",
    openMessages: "Messages in the dashboard",
    openChat: "Test chat (\"Reset everything\" is there)",
    sends: "Sent, newest first",
    templates: "Templates",
    noSends: "No message sent yet.",
    noTemplates: "No template sent for review yet.",
    to: "To",
    template: "Template",
    values: "Values",
    file: "File",
    refused: (why) => `Not sent: ${why}`,
    fileProblem: (problem) => `The file didn't load: ${problem}`,
    delivered: "Delivered",
    read: "Read",
    failed: (code) => `Failed (${code})`,
    inCrm: (status, failure) => `In the CRM: ${status}${failure ? ` (${failure})` : ""}`,
    notInCrm: "Not in the CRM's queue: a test send",
    replyStop: "Reply \"הסר\"",
    replied: (text) => `Replied: ${text}`,
    status: { PENDING: "In review", APPROVED: "Approved", REJECTED: "Rejected" },
    sample: (type, size) => `Sample file: ${type}, ${size} bytes`,
    deleted: "Deleted",
    reasons: { "whatsapp-block": "blocked on WhatsApp", "replied-stop": "replied stop", office: "the office" },
    alarm: (lines) => `Alarm: ${lines.join(" · ")}`,
    actionFailed: "That didn't work. Try again.",
  },
};

const TOGGLES = [
  ["t-reject", "rejectNextTemplate"],
  ["t-poll", "verdictsByPollOnly"],
  ["t-busy", "busyNextSend"],
  ["t-block", "blockNextSend"],
  ["t-quiet", "keepQuietTimes"],
];

const $ = (id) => document.getElementById(id);
const ui = { data: null, rendered: "", lang: "he" };
try {
  if (localStorage.getItem("passport-sandbox-lang") === "en") ui.lang = "en";
} catch {
  // Storage off: Hebrew.
}
const t = () => STRINGS[ui.lang];

async function api(path, body) {
  const init = body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = await fetch(`/sandbox/zernio${path}`, init);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function time(iso) {
  return new Date(iso).toLocaleString(ui.lang === "he" ? "he-IL" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** A file link as a path on this page's own address: the server serves its files to its own address only. */
function filePath(link) {
  try {
    return new URL(link).pathname;
  } catch {
    return null;
  }
}

function sendCard(send) {
  const s = t();
  const card = element("article", send.refused ? "card refused" : "card");
  const head = element("div", "card-head");
  const to = element("strong", "", `${s.to} `);
  to.append(element("bdi", "", `+${send.to}`));
  head.append(to, element("span", "when", time(send.at)));
  card.append(head);
  const meta = element("div", "meta-row");
  meta.append(element("span", "", `${s.template}: ${send.template} (${send.language})`));
  if (send.params.length > 0) meta.append(element("span", "", `${s.values}: ${send.params.join(" · ")}`));
  card.append(meta);
  if (send.refused) {
    card.append(element("span", "tag bad", s.refused(send.refused)));
    return card;
  }

  const bubble = element("div", "wa");
  if (send.header) {
    const path = filePath(send.header.link);
    if (path && send.header.mimeType?.startsWith("image/")) {
      const image = element("img");
      image.src = path;
      image.alt = "";
      bubble.append(image);
    }
    const link = element("a", "", `${s.file}: ${send.header.link}`);
    link.href = path ?? "#";
    link.target = "_blank";
    link.rel = "noopener";
    link.dir = "ltr";
    bubble.append(link);
    if (send.header.problem) bubble.append(element("span", "tag bad", s.fileProblem(send.header.problem)));
  }
  bubble.append(element("p", "wa-text", send.text ?? ""));
  if (send.footer) bubble.append(element("p", "wa-footer", send.footer));
  card.append(bubble);

  const status = element("div", "meta-row");
  for (const receipt of send.receipts) {
    if (receipt.startsWith("failed ")) status.append(element("span", "tag bad", s.failed(receipt.slice("failed ".length))));
    else status.append(element("span", "tag good", s[receipt] ?? receipt));
  }
  status.append(element("span", "tag", send.crm ? s.inCrm(send.crm.status, send.crm.failure) : s.notInCrm));
  for (const text of send.replies) status.append(element("span", "tag warn", s.replied(text)));
  card.append(status);

  const reply = element("button", "ghost", s.replyStop);
  reply.type = "button";
  reply.addEventListener("click", () => {
    void attempt(async () => {
      await api("/reply", { messageId: send.id, text: "הסר" });
      await refresh();
    });
  });
  card.append(reply);
  return card;
}

function templateCard(template) {
  const s = t();
  const card = element("article", "card");
  const head = element("div", "card-head");
  const tone = template.status === "APPROVED" ? "good" : template.status === "REJECTED" ? "bad" : "warn";
  head.append(element("strong", "", template.name), element("span", `tag ${tone}`, s.status[template.status] ?? template.status));
  if (template.deletedAt) head.append(element("span", "tag", s.deleted));
  head.append(element("span", "when", time(template.createdAt)));
  card.append(head);
  if (template.header) card.append(element("div", "meta-row", s.sample(template.header.mimeType, template.header.size)));
  const bubble = element("div", "wa");
  bubble.append(element("p", "wa-text", template.body));
  if (template.footer) bubble.append(element("p", "wa-footer", template.footer));
  card.append(bubble);
  return card;
}

function list(id, lines) {
  $(id).replaceChildren(...(lines.length > 0 ? lines : [t().none]).map((line) => element("li", "", line)));
}

function render(force = false) {
  const data = ui.data;
  if (!data) return;
  const snapshot = JSON.stringify(data);
  if (!force && snapshot === ui.rendered) return;
  ui.rendered = snapshot;
  const s = t();
  $("alarm").hidden = data.alarms.length === 0;
  $("alarm").textContent = data.alarms.length > 0 ? s.alarm(data.alarms) : "";
  for (const [id, key] of TOGGLES) $(id).checked = Boolean(data.toggles[key]);
  $("quiet-now").textContent = `${data.quietNow ? s.quietNow : s.notQuietNow}${data.toggles.keepQuietTimes ? "" : ` ${s.quietOff}`}`;
  $("dashboard").href = `${data.dashboardUrl}/api/sandbox/enter?to=${encodeURIComponent("/greetings/messages")}`;
  list("outbox", data.outbox.map((row) => `${row.status}${row.failure ? ` (${row.failure})` : ""}: ${row.n}`));
  list("opt-outs", data.optOuts.map((row) => `+${row.phone} · ${s.reasons[row.reason] ?? row.reason}`));
  $("sends").replaceChildren(...(data.sends.length > 0 ? data.sends.map(sendCard) : [element("p", "empty", s.noSends)]));
  $("templates").replaceChildren(...(data.templates.length > 0 ? [...data.templates].reverse().map(templateCard) : [element("p", "empty", s.noTemplates)]));
}

function applyStrings() {
  const s = t();
  document.documentElement.lang = ui.lang;
  document.documentElement.dir = s.dir;
  for (const node of document.querySelectorAll("[data-t]")) node.textContent = s[node.dataset.t];
  $("lang").textContent = ui.lang === "he" ? "English" : "עברית";
  render(true);
}

async function refresh() {
  ui.data = await api("/state");
  render(true);
}

/** Runs a request from a button; on failure, says so and shows the sandbox's real state again. */
async function attempt(action) {
  try {
    await action();
  } catch {
    alert(t().actionFailed);
    await refresh().catch(() => undefined);
  }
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

for (const [id, key] of TOGGLES) {
  $(id).addEventListener("change", (event) => {
    void attempt(async () => {
      await api("/toggles", { [key]: event.target.checked });
      await refresh();
    });
  });
}

$("lang").addEventListener("click", () => {
  ui.lang = ui.lang === "he" ? "en" : "he";
  try {
    localStorage.setItem("passport-sandbox-lang", ui.lang);
  } catch {
    // Storage off: the choice lasts until the page reloads.
  }
  applyStrings();
});

applyStrings();
void poll();
```

Append to `Server/sandbox/chat/chat.css`:

```css

/* Zernio's page (zernio.html) */
.feed { display: flex; flex-direction: column; gap: 18px; padding: 16px 4%; overflow-y: auto; height: 100vh; background: var(--wall); }
.feed-title { margin: 0 0 8px; font-size: 12px; font-weight: 600; color: var(--mute); letter-spacing: 0.04em; text-transform: uppercase; }
.cards { display: flex; flex-direction: column; gap: 10px; }
.card { background: var(--panel); border-radius: 10px; padding: 10px 12px; box-shadow: 0 1px 1px rgba(0, 0, 0, 0.08); display: flex; flex-direction: column; gap: 8px; }
.card.refused { border-inline-start: 4px solid var(--bad); }
.card-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
.when { margin-inline-start: auto; font-size: 12.5px; color: var(--mute); }
.meta-row { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 13px; color: var(--mute); }
.tag { align-self: flex-start; font-size: 12.5px; padding: 1px 8px; border-radius: 999px; background: #f0f2f5; color: var(--ink); }
.tag.good { color: var(--good); }
.tag.warn { color: var(--warn); }
.tag.bad { color: var(--bad); }
.wa { align-self: flex-start; max-width: min(420px, 100%); background: var(--out); border-radius: 10px; padding: 6px 8px; display: flex; flex-direction: column; gap: 6px; }
.wa img { width: 100%; max-height: 260px; object-fit: cover; border-radius: 8px; display: block; }
.wa a { font-size: 12.5px; color: #027eb5; word-break: break-all; }
.wa-text { margin: 0; white-space: pre-wrap; line-height: 1.45; }
.wa-footer { margin: 0; font-size: 12.5px; color: var(--mute); }
.facts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-size: 13.5px; }
.note { margin: 0; font-size: 13px; color: var(--mute); }
.empty { margin: 0; font-size: 14px; color: var(--mute); }
.card .ghost { align-self: flex-start; }

@media (max-width: 860px) {
  .feed { height: auto; min-height: 100vh; }
}
```

- [ ] **Step 4: Link it from the chat**

In `Server/sandbox/chat/index.html`, after the line

```html
          <a class="ghost" id="dashboard" target="_blank" rel="noopener" data-t="openDashboard"></a>
```

add:

```html
          <a class="ghost" href="zernio.html" target="_blank" rel="noopener" data-t="openZernio"></a>
```

In `Server/sandbox/chat/chat.js`, after `    openDashboard: "פתיחת הדשבורד",` add:

```js
    openZernio: "Zernio: הודעות שנשלחו",
```

and after `    openDashboard: "Open the dashboard",` add:

```js
    openZernio: "Zernio: messages sent",
```

- [ ] **Step 5: Name the page in the summary**

In `Server/sandbox/start.ts`, replace the `console.log([ … ].join("\n"))` call at the end of `main()` with:

```ts
  console.log(
    [
      "",
      "Sandbox",
      `  Test WhatsApp chat  http://localhost:${PORT}`,
      `  Zernio's page       http://localhost:${PORT}/zernio.html (messages "sent", receipts, replies)`,
      `  Dashboard           http://localhost:${DASHBOARD_PORT} (the pages' links open it signed in)`,
      `  AI key              ${process.env.OPENROUTER_API_KEY ? "found" : "missing: put OPENROUTER_API_KEY in Server/sandbox/.env and start again"}`,
      "  WhatsApp sends      only to the stand-ins on this computer, and only to the sample people's made-up numbers",
      "",
    ].join("\n"),
  );
```

- [ ] **Step 6: Type-check, lint, and look at it**

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run lint`
Expected: no errors.

Run `npm run sandbox`, wait for the summary, and open http://localhost:3300/zernio.html. By eye:
- the page is in Hebrew, right to left; "English" turns it to English and back;
- "No message sent yet", "No template sent for review yet", "Messages in the CRM: None", "Opt-out list: None", and no red banner;
- each switch stays as set after a few seconds of polling, and turns off again;
- "Messages in the dashboard" opens the dashboard signed in;
- the chat at http://localhost:3300 has the new "Zernio: messages sent" link, which opens this page.

Stop the sandbox with Ctrl+C.

- [ ] **Step 7: Commit**

```bash
git add Server/sandbox/zernio-page.ts Server/sandbox/chat/zernio.html Server/sandbox/chat/zernio.js Server/sandbox/chat/chat.css Server/sandbox/chat/index.html Server/sandbox/chat/chat.js Server/sandbox/run.ts Server/sandbox/start.ts
git commit -m "feat(sandbox): a page for the stand-in Zernio: messages sent, receipts, replies and switches

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The README and the full run

**Files:**
- Modify: `Server/sandbox/README.md`
- Modify: `Server/sandbox/.env.example`

**Interfaces:**
- Consumes: everything above.
- Produces: nothing new.

- [ ] **Step 1: Rewrite the README**

Replace `Server/sandbox/README.md` with:

```md
# Sandbox

Try the CRM's WhatsApp parts on this computer, with no phone and no real service: the passport bot (photos in through GreenAPI), and custom messages and greetings (out through Zernio). It runs:

- the server and the dashboard on a throwaway CRM, with made-up customers, leads and a trip;
- a stand-in for GreenAPI, read-only like the server, and a test WhatsApp chat that sends it photos;
- a stand-in for Zernio: WhatsApp's review answers in about 5 seconds, and every message the server sends lands on its page, then turns "delivered" and "read".

Either stand-in refuses any call it doesn't know and shows a red alarm. Designs: [the passport sandbox](../../docs/superpowers/specs/2026-11-08-passport-sandbox-design.md), [GreenAPI read-only](../../docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md), [custom messages, part 7](../../docs/superpowers/specs/2026-12-10-custom-messages-design.md).

1. For passport photos, put the OpenRouter key in `Server/sandbox/.env`, as in `.env.example`. Git ignores that file. Custom messages need no key.
2. Run `npm run sandbox` in `Server/`.
3. Open the chat at http://localhost:3300 and Zernio's page at http://localhost:3300/zernio.html. Their links open the dashboard on http://localhost:5180, signed in.

## Nothing leaves this computer

- The sandbox won't start while a real service's setting is set, in `Server/sandbox/.env` or the shell: `DATABASE_URL`, `RONIT_WA_SEND_URL`, `RONIT_WA_SEND_TOKEN`, `RONIT_WA_HISTORY_URL`, `RONIT_WA_HISTORY_TOKEN`, `MONDAY_API_TOKEN` or `IG_ACCESS_TOKEN`.
- It makes a new Zernio key, account and webhook secret on every start, and points Zernio, GreenAPI and the files' public address (`MEDIA_PUBLIC_URL`) at itself. The Uman follow-up, Instagram, the Monday copy and the lead sheet stay off, and mail goes to `localhost`.
- Sending is on, but only toward the stand-in Zernio, and only to the sample people's made-up numbers (`people.ts`). A number you add yourself is skipped as "not allowed".
- It checks all of that again as the server read it, before anything starts.

## Custom messages

- Your test number is +972500000901, on the sandbox's own user.
- The server's sending runs every 5 seconds here, and checks WhatsApp's verdicts every 10 seconds. On the server: every minute and every 5 minutes.
- Israel's quiet times are off unless "Keep to Israel's quiet times" is on, on Zernio's page, so messages can be tried at any hour.
- Zernio's page can reject the next template, hold the verdicts' webhook, answer the next send "too many requests" (429), or have the next send blocked (131050). Each message sent has a "Reply הסר" button.
- To see the daily limit hold messages, put `GREETINGS_DAILY_LIMIT=3` in `Server/sandbox/.env`.

Use made-up photos, documents and files only, never real passports. Everything lives in `Server/sandbox/.data`, which git ignores. "Reset everything" in the chat empties it: the CRM, the messages and their files, and Zernio's page.
```

- [ ] **Step 2: Rewrite `.env.example`**

Replace `Server/sandbox/.env.example` with:

```text
# The OpenRouter key the sandbox reads passport photos with: the live server's, copied by hand.
# Copy this file to .env (git ignores it).
OPENROUTER_API_KEY=
# Optional, as on the server:
# OPENROUTER_PASSPORT_MODEL=google/gemini-2.5-flash
# PASSPORT_MIN_CONFIDENCE=0.8
# Optional: a small daily limit, to see custom messages and greetings wait for room.
# GREETINGS_DAILY_LIMIT=3
# Nothing else. The sandbox makes its own Zernio, GreenAPI and sign-in settings on every start, and it
# won't start with a real service's setting here: DATABASE_URL, RONIT_WA_SEND_URL, RONIT_WA_SEND_TOKEN,
# RONIT_WA_HISTORY_URL, RONIT_WA_HISTORY_TOKEN, MONDAY_API_TOKEN or IG_ACCESS_TOKEN.
```

- [ ] **Step 3: Run everything**

Run: `npx vitest run sandbox`
Expected: PASS (3 files: settings, zernio, crm).

Run: `npx vitest run`
Expected: every test file passes, the server's and the sandbox's.

Run: `npm run typecheck`
Expected: no errors.

Run: `npm run lint`
Expected: no errors.

- [ ] **Step 4: Check that nothing else changed**

Run (from the worktree root): `git status --short`
Expected: only `Server/sandbox/README.md` and `Server/sandbox/.env.example` are modified. No `.env` file and nothing under `Server/sandbox/.data`. An untracked `.impeccable/` may show (the design hook's folder): it stays out of every commit.

- [ ] **Step 5: Commit**

```bash
git add Server/sandbox/README.md Server/sandbox/.env.example
git commit -m "docs(sandbox): custom messages through the stand-in Zernio, and what the sandbox refuses

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Click it through

Done by hand, with the dashboard plan's screens built (Greetings → Messages, the editor, the cards' "Don't send messages" switch). Steps 1–3 and 13–16 work without them. Use only ports 3300 and 5180, and made-up files only (a picture of your own that shows no one). The labels below are the spec's; the dashboard plan words them.

**Files:** none. Nothing to commit.

- [ ] **Step 1: The refusal.** From `Server/` in Git Bash: `RONIT_WA_SEND_URL=https://gateway.example/send npm run sandbox`
  Expected: `Sandbox: RONIT_WA_SEND_URL must not be set, …`, and nothing starts.

- [ ] **Step 2: Start.** `npm run sandbox`
  Expected: the summary lists the chat, Zernio's page and the dashboard, and ends with `WhatsApp sends  only to the stand-ins on this computer…`. No `stand-in Zernio alarm` line. If `Server/sandbox/.data` is from before this plan, press "Reset everything" in the chat first: the counts below are for this plan's sample people.

- [ ] **Step 3: Zernio's page.** Open http://localhost:3300/zernio.html.
  Expected: nothing sent, no templates, no red banner. "Messages in the dashboard" opens Greetings → Messages, signed in.

- [ ] **Step 4: Who gets it.** New message, title `בדיקה ראשונה`. Recipients: all customers, plus leads that are New or Details sent.
  Expected: 7 recipients. Left out: 2 without a valid number (רחל has none; the lead ליאור has 12345), 1 opted out (אסתר), and 1 already on the list (the lead דוד כהן is also the customer דוד כהן).

- [ ] **Step 5: The message.** Text `שלום {שם פרטי}, נשארו מקומות אחרונים לטיסה`, a made-up JPEG or PNG, Advertisement on, "as soon as it's approved".
  Expected: the preview shows the picture, `פרסומת` first, and under the text the footer: the sender's name, then `להסרה השיבו הסר`.

- [ ] **Step 6: WhatsApp's review.** Send it for review.
  Expected: within about 5 seconds, Zernio's page shows the template "In review" with "Sample file: image/jpeg" (or png) and its size: the stand-in fetched it through `MEDIA_PUBLIC_URL`. A few seconds later it says "Approved", and the dashboard moves to Approve.

- [ ] **Step 7: The test.** Send yourself a test.
  Expected: a card to +972500000901 with the picture, `פרסומת`, `שלום שרה, …` and the footer, marked "Not in the CRM's queue: a test send", then "Delivered" and "Read".

- [ ] **Step 8: Approve.** Approve it.
  Expected: within about 15 seconds, seven cards, one each for …101, …201, …202, …301, …302, …303 and …401, each with its own first name (דוד on …301) and the picture. Each turns "Delivered", then "Read". "Messages in the CRM" reads `read: 7`, and the dashboard's message shows 7 sent and 7 read.

- [ ] **Step 9: A stop reply.** On the card to +972500000101, press "Reply הסר".
  Expected: the opt-out list shows `+972500000101 · replied stop`. ישראל ישראלי's card has "Don't send messages" on. A new message to all customers counts 2 opted out.

- [ ] **Step 10: WhatsApp's block.** New message `בדיקת חסימה`, to the lead אורי לביא picked by hand, with no file. Send it for review and send the test. Only then turn on "The next send: the person blocked marketing messages (131050)" (the test would use it up), and approve.
  Expected: the card to +972500000401 shows "Failed (131050)". The dashboard shows it failed, blocked. The opt-out list shows `+972500000401 · blocked on WhatsApp`, and the lead's card has "Don't send messages" on.

- [ ] **Step 11: Zernio busy.** New message to the lead נועה שמש (Talking). After the test, turn on "The next send: too many requests (429)", then approve.
  Expected: a red "Not sent: Rate limit exceeded…" card, and "Messages in the CRM" shows `queued (zernio:rate-limited): 1`. About 10 minutes later the message goes out and turns "Read". Waiting the 10 minutes is optional.

- [ ] **Step 12: A rejection, found by the server's own check.** Turn on "WhatsApp rejects the next template" and "Template verdicts without the webhook". Send a new message for review.
  Expected: within about 15 seconds the dashboard puts it back at Write with WhatsApp's rejection, and Zernio's page shows the template "Rejected". Turn "Template verdicts without the webhook" off again; the other switch turned itself off.

- [ ] **Step 13: Quiet times.** Only if Zernio's page says it's a quiet time in Israel now: turn on "Keep to Israel's quiet times" and approve a message.
  Expected: it waits (`queued: N`). Turn the switch off, and it goes within about 5 seconds.

- [ ] **Step 14: The alarm.** `curl -s -X POST http://127.0.0.1:3300/zernio/api/v1/whatsapp/messages`
  Expected: `{"error":"Invalid API key"}`. Zernio's page shows a red alarm, `POST /zernio/api/v1/whatsapp/messages: a missing or wrong API key`, and the terminal prints it. Steps 4–13 raised no alarm.

- [ ] **Step 15: Reset.** In the chat, "Reset everything".
  Expected: Zernio's page is empty and its alarm gone. The dashboard's Messages list is empty, and the sample people are back, ישראל ישראלי's switch off again.

- [ ] **Step 16: Stop.** Ctrl+C, then `git status --short` from the worktree root.
  Expected: nothing new, apart from an untracked `.impeccable/` if the design hook made one. Everything the run made is under `Server/sandbox/.data`, which git ignores.

If a step doesn't do what it says, note the step and what you saw. Nothing here is committed.
