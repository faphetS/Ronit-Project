# Custom messages: dashboard implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dashboard side of custom bulk WhatsApp messages. A Messages tab under Greetings lists the office's messages. Its editor writes a message with an optional picture, video or PDF, picks who gets it, sends it for WhatsApp's review, tests it, approves it, follows it going out, stops it, and sends it again to the ones that failed. Lead and customer cards get a "Don't send messages" switch, a customer's history lists custom messages by title, and the Holidays screen warns when a greeting outnumbers WhatsApp's daily limit.

**Architecture:** A new `messages` service (HTTP, demo, test) sits beside `greetings`, with TanStack Query hooks in `data/queries.ts`. Rules the server also checks (audience normalising, file limits) live in `data/rules.ts`; screen logic (steps, notices, the draft and what Save sends) lives in `screens/greetings/messages-model.ts`, unit-tested. The screens are `MessagesScreen` (the list) and `MessageEditor` (title, who, text and file, when; the preview and the send card beside them), built from the existing `ui/` parts.

**Tech Stack:** React 19, Vite 8, TypeScript ~6 (strict), TanStack Query 5, react-router 8, motion, Tailwind 4, vitest + jsdom.

**Spec:** `docs/superpowers/specs/2026-12-10-custom-messages-design.md` (commit fdd05f4). **API:** the server plan `docs/superpowers/plans/2026-12-10-custom-messages-server.md`, Tasks 12–14. The sandbox plan's Task 7 (`2026-12-10-custom-messages-sandbox.md`) clicks through the screens this plan builds.

## Global Constraints

- **Worktree:** `D:\work\Ronit-Project-custom-messages`, branch `feat/custom-messages`. Paths below are relative to the worktree. Run `npm` and `npx` from `dashboard/`, and `git` from the worktree root.
- **Nothing is sent for real.** Build against the test services and the demo account's in-browser data. Never point a dev server at the live API, and never change a server's `.env`.
- **No push, merge or deploy.** Commit locally only.
- **The repo is public.** No secrets. Names and numbers in code, tests and demo data are made up (`0501112233`-style numbers, made-up Hebrew names).
- **Never open or print a `.env` file. Never commit `.impeccable/`.** `git add` names exact files.
- **Commits** end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Setup:** if `dashboard/node_modules` is missing, run `npm ci` once in `dashboard/`.
- **API:** routes under `/api/dashboard`; answers are `{ status: "ok", data }`, errors `{ code, message }`. The server's audience schema is strict and takes UUID ids: send `normalizeAudience(…)`, never an audience with its `groups` list. Where this plan and the server plan differ, the server plan wins.
- **TypeScript:** strict, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax` (type-only imports say `type`).
- **Lint (`eslint .`):** typescript-eslint recommended (write `if (x) f();`, never `x && f();` as a statement). react-hooks v7: no setState in effects, no `ref.current` read during render, no component defined inside a component. A guarded setState during render, `if (prev !== x) { setPrev(x); … }`, is the allowed way to follow a prop. react-refresh: a `.tsx` file exports components and types only.
- **Time:** `now()` from `src/lib/clock` (tests freeze it at `2026-10-28T13:30:00Z`); never a bare `new Date()` in a component. Times shown are Israel's (`Asia/Jerusalem`).
- **Copy:** Hebrew first, right to left. Plain words, impersonal or feminine toward Ronit ("אלייך"). Each `*.he.ts` ends `} as const;` and its `*.en.ts` twin is typed `Widen<typeof he>`. New copy files are registered in `src/content/copy.ts`.
- **Standalone CRM:** no Monday, Sheets or other outside tool named on a new screen.
- **Look:** the existing glass, sand and gold tokens and `ui/` components, Rubik. No new colors, fonts, shadows or radii.
- **Access:** Greetings view sees the list and each message, read-only. Greetings full does every action. People, groups and lead names show only to roles that see leads or customers. A role that can't do something sees a lock line, never an error.
- **Tests:** unit tests for the rules, the HTTP service, the demo, the security-log lines, `messages-model` and the routes (`sections.ts`). No component tests: the user checks the screens by eye. Tasks 1–7 and 12 run only their own test files; Tasks 8–11 and 13–15 run nothing; Task 16 runs `npm run typecheck`, `npm run lint` and `npm test` once each and fixes what they find.
- **Ports:** the dev server on 5180 only.

## File map

| File | Status | Job |
|---|---|---|
| `dashboard/src/data/types.ts` | change | Message types; `custom` history lines; `dailyLimit`, `filesReady`; `messagesOptOut`; new audit lines |
| `dashboard/src/data/rules.ts` (+ new `rules.test.ts`) | change | Audience normalising, file limits, first names: what the server checks too |
| `dashboard/src/data/http/client.ts`, `api.ts` | change | `upload`: a file as the raw body |
| `dashboard/src/data/http/messages.ts` (+ test) | new | The HTTP messages service |
| `dashboard/src/data/http/leads.ts`, `customers.ts` | change | `setOptOut` |
| `dashboard/src/data/services.ts` | change | `MessagesService`, `MessagePatch`, `NewMessageInput`, `setOptOut`, `Services.messages` |
| `dashboard/src/data/createServices.ts` (+ test) | change | Wires `messages`, also for the demo switch |
| `dashboard/src/data/demo/demoMessages.ts` (+ test) | new | The demo's messages, opt-outs and history lines |
| `dashboard/src/data/demo/demoServices.ts` (+ test) | change | Uses them; `setOptOut` on leads and customers |
| `dashboard/src/test/services.ts` | change | Test fakes for the new calls |
| `dashboard/src/data/queries.ts` | change | Message hooks, the live count, the opt-out mutations |
| `dashboard/src/screens/greetings/messages-model.ts` (+ test) | new | Steps, notices, the audience line, the draft, what Save sends, Israel time |
| `dashboard/src/content/messages.he.ts`, `messages.en.ts`, `copy.ts` | new / change | The Messages copy |
| `dashboard/src/ui/ChatPreview.tsx`, `icons.ts`, `Field.tsx`, `states.tsx` | change | A header and footer in the bubble; `attach` and `trash` icons; `onBlur`/`disabled`; `LockNote` |
| `dashboard/src/screens/greetings/MessagePreview.tsx`, `MediaField.tsx` | new | The WhatsApp preview; the file |
| `dashboard/src/screens/greetings/PeoplePicker.tsx`, `AudienceBuilder.tsx` | new | Who gets it, and the live count |
| `dashboard/src/screens/greetings/DeleteMessageDialog.tsx`, `MessageSendCard.tsx`, `MessageEditor.tsx` | new | The editor and its send card |
| `dashboard/src/screens/greetings/MessagesScreen.tsx`, `GreetingsSwitch.tsx` | new / change | The list; the phone switch's third tab |
| `dashboard/src/app/sections.ts` (+ test), `routes.tsx`, `prefetch.ts`, `role-locks.test.tsx`, `desktop/Rail.tsx` (a comment) | change | The rail item, routes, warm-up |
| `dashboard/src/content/nav.*.ts`, `greetings.*.ts`, `leads.*.ts`, `customers.*.ts`, `users.*.ts` | change | Small copy additions |
| `dashboard/src/screens/users/users-format.ts` (+ new test) | change | Security-log lines for messages |
| `dashboard/src/screens/leads/LeadsSelectionBar.tsx` | change | "Send a message" for the picked leads |
| `dashboard/src/screens/shared/OptOutSwitch.tsx` | new | The "Don't send messages" switch |
| `dashboard/src/screens/leads/LeadDetailParts.tsx`, `LeadSidePanel.tsx`, `LeadPhoneDetail.tsx` | change | The switch on a lead's card |
| `dashboard/src/screens/customers/ProfileCards.tsx`, `CustomerProfileScreen.tsx` | change | The switch on a customer's card; custom messages in her history |
| `dashboard/src/screens/greetings/CampaignCards.tsx` | change | The daily-limit warning before a holiday greeting's approval |

---

### Task 1: Message types and the rules the server shares

**Files:**
- Modify: `dashboard/src/data/types.ts`
- Modify: `dashboard/src/data/rules.ts`
- Create: `dashboard/src/data/rules.test.ts`
- Modify: `dashboard/src/data/demo/demoServices.ts` (two literals)
- Modify: `dashboard/src/data/demo/demoServices.test.ts` (one expectation)
- Modify: `dashboard/src/test/services.ts` (one literal)

**Interfaces:**
- Consumes: the server's `MessageSummaryDto`, `MessageDto`, `AudienceCountDto` (server Task 12) and `WhatsAppStatusDto` with `dailyLimit` and `filesReady`.
- Produces in `types.ts`: `MessageStatus`, `MessageAudience`, `MessageAudienceView`, `PickedPerson`, `MessageStats`, `MediaKind`, `MediaType`, `MessageMedia`, `LeftOut`, `AudienceCount`, `CustomMessageSummary`, `CustomMessage`. `MessageKind` gains `"custom"`; `CustomerMessage.title: string | null`; `WhatsAppStatus.dailyLimit: number` and `filesReady: boolean`; `Lead.messagesOptOut?: boolean`; `Customer.messagesOptOut?: boolean`.
- Produces in `rules.ts`: `LEAD_STATUSES: readonly LeadStatus[]`; `MESSAGE_TITLE_LIMIT = 80`; `MESSAGE_TEXT_LIMIT = 1000`; `EMPTY_AUDIENCE: MessageAudience`; `normalizeAudience(audience: MessageAudience): MessageAudience`; `sameAudience(a, b): boolean`; `isEmptyAudience(audience): boolean`; `singleGroupId(audience): string | null`; `estimateSendDays(recipients: number, dailyLimit: number): number`; `MEDIA_TYPES: Record<MediaType, { kind: MediaKind; maxBytes: number }>`; `isMediaType(type: string): type is MediaType`; `type FileProblem = "type" | "empty" | "size"`; `fileProblem(file: { type: string; size: number }): FileProblem | null`; `firstWordName(name: string): string | null`.

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/data/rules.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { EMPTY_AUDIENCE, estimateSendDays, fileProblem, firstWordName, isEmptyAudience, isMediaType, normalizeAudience, sameAudience, singleGroupId } from "./rules";
import type { MessageAudienceView } from "./types";

const MB = 1024 * 1024;

describe("custom message rules", () => {
  it("keeps an audience the way the server does: ids lowercase, each once and sorted", () => {
    expect(
      normalizeAudience({ allCustomers: true, groupIds: ["G-2", "g-1", "g-2"], leadStatuses: ["talking", "new", "talking"], customerIds: ["C-9"], leadIds: [] }),
    ).toEqual({ allCustomers: true, groupIds: ["g-1", "g-2"], leadStatuses: ["new", "talking"], customerIds: ["c-9"], leadIds: [] });
    const view: MessageAudienceView = { ...EMPTY_AUDIENCE, groupIds: ["G-1"], groups: [{ id: "G-1", name: "אומן · טיסה לדוגמה" }] };
    expect(sameAudience(view, { ...EMPTY_AUDIENCE, groupIds: ["g-1"] })).toBe(true);
    expect(sameAudience({ ...EMPTY_AUDIENCE, leadIds: ["l-1"] }, EMPTY_AUDIENCE)).toBe(false);
  });

  it("knows an empty audience, and one that is a single trip or group alone", () => {
    expect(isEmptyAudience(EMPTY_AUDIENCE)).toBe(true);
    expect(isEmptyAudience({ ...EMPTY_AUDIENCE, leadStatuses: ["new"] })).toBe(false);
    expect(singleGroupId({ ...EMPTY_AUDIENCE, groupIds: ["g-1"] })).toBe("g-1");
    expect(singleGroupId({ ...EMPTY_AUDIENCE, groupIds: ["g-1", "g-2"] })).toBeNull();
    expect(singleGroupId({ ...EMPTY_AUDIENCE, groupIds: ["g-1"], leadIds: ["l-1"] })).toBeNull();
    expect(singleGroupId({ ...EMPTY_AUDIENCE, groupIds: ["g-1"], allCustomers: true })).toBeNull();
  });

  it("estimates the days at the daily limit", () => {
    expect(estimateSendDays(0, 250)).toBe(0);
    expect(estimateSendDays(250, 250)).toBe(1);
    expect(estimateSendDays(251, 250)).toBe(2);
    expect(estimateSendDays(10, 0)).toBe(10);
  });

  it("takes JPEG and PNG up to 5MB, MP4 and PDF up to 16MB, and nothing else", () => {
    expect(isMediaType("image/png")).toBe(true);
    expect(isMediaType("image/gif")).toBe(false);
    expect(isMediaType("toString")).toBe(false);
    expect(fileProblem({ type: "application/pdf", size: 16 * MB })).toBeNull();
    expect(fileProblem({ type: "image/jpeg", size: 5 * MB + 1 })).toBe("size");
    expect(fileProblem({ type: "video/mp4", size: 0 })).toBe("empty");
    expect(fileProblem({ type: "", size: 10 })).toBe("type");
  });

  it("greets a lead by the first word of the name that has a letter", () => {
    expect(firstWordName("  נועה  מזרחי ")).toBe("נועה");
    expect(firstWordName("123 דנה")).toBe("דנה");
    expect(firstWordName("050-1234567")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run src/data/rules.test.ts`
Expected: FAIL, with `normalizeAudience is not a function` (the rules don't exist yet).

- [ ] **Step 3: Add the types**

In `dashboard/src/data/types.ts`:

1. Replace `export type MessageKind = "holiday" | "birthday";` with:

```ts
export type MessageKind = "holiday" | "birthday" | "custom";
```

2. In `CustomerMessage`, after the line `  hebrewYear: number | null;` add:

```ts
  /** Custom messages only: the title the office gave the message. */
  title: string | null;
```

3. Replace the whole `WhatsAppStatus` interface with:

```ts
/** How the WhatsApp connection (Zernio) stands. */
export interface WhatsAppStatus {
  /** Greetings can go for WhatsApp's review, and tests go out. */
  connected: boolean;
  /** Approved greetings actually go out to customers. */
  sending: boolean;
  /** How many different numbers WhatsApp lets the sending number reach in 24 hours. */
  dailyLimit: number;
  /** Files can be attached to custom messages: the server has a public address for them. */
  filesReady: boolean;
}
```

4. In `Lead`, after the line `  groups?: Array<{ id: string; name: string; type: GroupType }>;` add:

```ts
  /** The number asked not to get messages. Only on the lead's own card (GET /leads/:id); lists leave it out. */
  messagesOptOut?: boolean;
```

5. In `Customer`, replace:

```ts
  /** The Monday board of her newest row there, e.g. "טיסה טו באב 26". */
  mondayBoard: string | null;
}
```

with:

```ts
  /** The Monday board of her newest row there, e.g. "טיסה טו באב 26". */
  mondayBoard: string | null;
  /** The number asked not to get messages. Only on the customer's own card (GET /customers/:id); lists leave it out. */
  messagesOptOut?: boolean;
}
```

6. Add right before the line `// ---- Birthdays ----`:

```ts
// ---- Custom messages ----

/** Where a custom message stands: written, with WhatsApp, waiting for approval, approved, going out, sent, or stopped. */
export type MessageStatus = "draft" | "in-review" | "awaiting-approval" | "scheduled" | "sending" | "completed" | "stopped";

/** Who a custom message goes to: any mix of these. The server keeps ids lowercase, each once and sorted (normalizeAudience). */
export interface MessageAudience {
  allCustomers: boolean;
  /** Everyone registered to these trips and groups. */
  groupIds: string[];
  /** Leads at these stages; archived leads are left out. */
  leadStatuses: LeadStatus[];
  /** People picked by hand. */
  customerIds: string[];
  leadIds: string[];
}

/** The audience as the API sends it: with the chosen groups' names, for roles that can't list groups. */
export interface MessageAudienceView extends MessageAudience {
  groups: Array<{ id: string; name: string }>;
}

/** Someone picked by hand, as the editor names them. */
export interface PickedPerson {
  id: string;
  name: string;
  phone: string;
}

/**
 * How a message's sends stand. `sent` counts every one that went out (delivered and read ones too), `delivered` counts
 * the read ones too; `skipped` never went (stopped, or too late).
 */
export interface MessageStats {
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
}

export type MediaKind = "image" | "video" | "document";
export type MediaType = "image/jpeg" | "image/png" | "video/mp4" | "application/pdf";

/** A message's one file. */
export interface MessageMedia {
  id: string;
  kind: MediaKind;
  type: MediaType;
  fileName: string;
  sizeBytes: number;
}

/** Why some of the chosen people won't get the message. */
export interface LeftOut {
  /** No number WhatsApp can take. */
  noPhone: number;
  /** The number asked not to get messages. */
  optedOut: number;
  /** The text greets by first name and there is none. */
  noFirstName: number;
  /** The number is on the list already, through someone else. */
  duplicates: number;
}

export interface AudienceCount {
  recipients: number;
  leftOut: LeftOut;
}

/** A custom message in the list. */
export interface CustomMessageSummary {
  id: string;
  title: string;
  status: MessageStatus;
  stage: CampaignStage;
  audience: MessageAudienceView;
  /** When it goes or went out; null: as soon as it's approved. */
  sendAt: string | null;
  savedAt: string;
  template: TemplateReview | null;
  /** Once it starts going out, or was stopped. */
  stats: MessageStats | null;
}

/** A custom message, as its editor opens it. */
export interface CustomMessage extends CustomMessageSummary {
  message: string;
  /** "פרסומת" above the text, and the sender and how to stop below it. */
  isAd: boolean;
  /** The advertisement's two lines; the editor shows them and never edits them. */
  ad: { firstLine: string; footer: string };
  media: MessageMedia | null;
  /** The people picked by hand, for roles that see them; null for a role that doesn't. */
  picked: { customers: PickedPerson[] | null; leads: PickedPerson[] | null };
  /** {שם הקבוצה} can be used: the saved audience is one trip or group and nobody else. */
  groupNameAllowed: boolean;
  /** The saved time (or now) falls in a quiet time: when sending really starts. */
  quietUntil: string | null;
  /** Who it would go to now; null once sending starts. */
  count: AudienceCount | null;
  rate: SendRate;
  /** How many different numbers WhatsApp lets the sending number reach in 24 hours. */
  dailyLimit: number;
  /** About how many days sending takes; null without a count. */
  estimatedDays: number | null;
  /** "" before anyone saved it. */
  savedByUserId: string;
  approvedAt: string | null;
  approvedByUserId: string | null;
  lastTest: { at: string; toUserId: string } | null;
  /** The signed-in person had a test of this text, file and advertisement switch, as approving asks. */
  testedByYou: boolean;
  stoppedAt: string | null;
  stoppedByUserId: string | null;
  /** Files can be attached: the server has a public address for them. */
  filesReady: boolean;
}

```

- [ ] **Step 4: Add the rules**

In `dashboard/src/data/rules.ts`, replace the import line

```ts
import type { AccessLevel, Audience, Customer, Lead, PermissionMatrix, SendRate, StaffAccess, StaffUser } from "./types";
```

with:

```ts
import type {
  AccessLevel,
  Audience,
  Customer,
  Lead,
  LeadStatus,
  MediaKind,
  MediaType,
  MessageAudience,
  PermissionMatrix,
  SendRate,
  StaffAccess,
  StaffUser,
} from "./types";
```

and add at the end of the file:

```ts
// ---- Custom messages: what the server checks too ----

/** The lead stages a message can go to, in the board's order. */
export const LEAD_STATUSES: readonly LeadStatus[] = ["new", "no-answer", "talking", "details-sent", "registered", "not-relevant"];

/** A message's title, as the server takes it. */
export const MESSAGE_TITLE_LIMIT = 80;

/** A message's text: WhatsApp takes 1,024 characters with the advertisement's first line. */
export const MESSAGE_TEXT_LIMIT = 1000;

export const EMPTY_AUDIENCE: MessageAudience = { allCustomers: false, groupIds: [], leadStatuses: [], customerIds: [], leadIds: [] };

const idsOf = (ids: readonly string[]) => [...new Set(ids.map((id) => id.toLowerCase()))].sort();

/** The audience as the server keeps it: ids lowercase, each once and sorted, and the same for the lead stages. Drops `groups`. */
export function normalizeAudience(audience: MessageAudience): MessageAudience {
  return {
    allCustomers: audience.allCustomers,
    groupIds: idsOf(audience.groupIds),
    leadStatuses: [...new Set(audience.leadStatuses)].sort(),
    customerIds: idsOf(audience.customerIds),
    leadIds: idsOf(audience.leadIds),
  };
}

/** Whether two audiences pick the same people. */
export function sameAudience(a: MessageAudience, b: MessageAudience): boolean {
  return JSON.stringify(normalizeAudience(a)) === JSON.stringify(normalizeAudience(b));
}

/** Nobody chosen yet. */
export function isEmptyAudience(audience: MessageAudience): boolean {
  return (
    !audience.allCustomers &&
    audience.groupIds.length === 0 &&
    audience.leadStatuses.length === 0 &&
    audience.customerIds.length === 0 &&
    audience.leadIds.length === 0
  );
}

/** The one trip or group the audience is, with nobody else; null otherwise. {שם הקבוצה} needs it. */
export function singleGroupId(audience: MessageAudience): string | null {
  const groupsOnly = !audience.allCustomers && audience.leadStatuses.length === 0 && audience.customerIds.length === 0 && audience.leadIds.length === 0;
  return groupsOnly && audience.groupIds.length === 1 ? audience.groupIds[0] : null;
}

/** About how many days sending to `recipients` takes at `dailyLimit` different numbers a day: 251 at 250 takes 2. */
export function estimateSendDays(recipients: number, dailyLimit: number): number {
  return Math.ceil(recipients / Math.max(1, dailyLimit));
}

const MB = 1024 * 1024;

/** The files a message can carry, and how big each may be (WhatsApp's limits). */
export const MEDIA_TYPES: Record<MediaType, { kind: MediaKind; maxBytes: number }> = {
  "image/jpeg": { kind: "image", maxBytes: 5 * MB },
  "image/png": { kind: "image", maxBytes: 5 * MB },
  "video/mp4": { kind: "video", maxBytes: 16 * MB },
  "application/pdf": { kind: "document", maxBytes: 16 * MB },
};

export function isMediaType(type: string): type is MediaType {
  return Object.hasOwn(MEDIA_TYPES, type);
}

/** Why a file can't be attached: its type, it's empty, or it's too big. */
export type FileProblem = "type" | "empty" | "size";

/** What's wrong with a file before it goes up; null when nothing is. The server checks its first bytes too. */
export function fileProblem(file: { type: string; size: number }): FileProblem | null {
  const type = file.type;
  if (!isMediaType(type)) return "type";
  if (file.size === 0) return "empty";
  return file.size > MEDIA_TYPES[type].maxBytes ? "size" : null;
}

/** The first word with a letter in a lead's name: how a message greets a lead without a customer card. */
export function firstWordName(name: string): string | null {
  return name.trim().split(/\s+/).find((word) => /\p{L}/u.test(word)) ?? null;
}
```

- [ ] **Step 5: Fill the new fields where they're built**

In `dashboard/src/data/demo/demoServices.ts`:

1. Replace `      whatsapp: async () => ({ connected: true, sending: true }),` with:

```ts
      whatsapp: async () => ({ connected: true, sending: true, dailyLimit: 250, filesReady: true }),
```

2. In the customers' `messages`, after the line `          hebrewYear: campaign.hebrewYear,` add:

```ts
          title: null,
```

In `dashboard/src/data/demo/demoServices.test.ts`, replace

```ts
    expect(await demo.greetings.whatsapp()).toEqual({ connected: true, sending: true });
```

with:

```ts
    expect(await demo.greetings.whatsapp()).toEqual({ connected: true, sending: true, dailyLimit: 250, filesReady: true });
```

In `dashboard/src/test/services.ts`, replace `      whatsapp: async () => ({ connected: false, sending: false }),` with:

```ts
      whatsapp: async () => ({ connected: false, sending: false, dailyLimit: 250, filesReady: false }),
```

- [ ] **Step 6: Run the tests to see them pass**

Run: `npx vitest run src/data/rules.test.ts src/data/demo/demoServices.test.ts`
Expected: PASS, both files.

- [ ] **Step 7: Commit**

```bash
git add dashboard/src/data/types.ts dashboard/src/data/rules.ts dashboard/src/data/rules.test.ts dashboard/src/data/demo/demoServices.ts dashboard/src/data/demo/demoServices.test.ts dashboard/src/test/services.ts
git commit -m "feat(messages): add the custom message types and the audience and file rules

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Uploads and the HTTP messages service

**Files:**
- Modify: `dashboard/src/data/http/client.ts`
- Modify: `dashboard/src/data/http/api.ts`
- Modify: `dashboard/src/data/services.ts`
- Create: `dashboard/src/data/http/messages.ts`
- Create: `dashboard/src/data/http/messages.test.ts`

**Interfaces:**
- Consumes: Task 1's types and `EMPTY_AUDIENCE`; the server routes in server Tasks 12–13 (`GET /messages`, `POST /messages/audience-count`, `POST /messages`, `GET /messages/:id`, `GET /messages/:id/media?v=`, `POST /messages/:id`, `POST /messages/:id/media` with the raw file, `Content-Type` and URI-encoded `X-File-Name`, `POST /messages/:id/delete` answering `{ deleted: true }`, and `POST /messages/:id/submit|test|approve|stop|resend-failed`).
- Produces:
  - `ApiClient.upload<T>(path: string, file: Blob, fileName: string): Promise<T>` and `DashboardApi.upload<T>(path, file, fileName, what?, id?): Promise<T>`.
  - In `services.ts`: `interface NewMessageInput { title: string; customerIds?: string[]; leadIds?: string[] }`; `interface MessagePatch { title?: string; message?: string; isAd?: boolean; audience?: MessageAudience; sendAt?: string | null; removeMedia?: true }`; `interface MessagesService` with `list(): Promise<CustomMessageSummary[]>`, `get(id): Promise<CustomMessage>`, `create(input: NewMessageInput): Promise<CustomMessage>`, `update(id, patch: MessagePatch): Promise<CustomMessage>`, `attach(id, file: File): Promise<CustomMessage>`, `mediaUrl(id, version: string): string`, `remove(id): Promise<void>`, `count(audience: MessageAudience, message: string): Promise<AudienceCount>`, and `submit`, `sendTest`, `approve`, `stop`, `resendFailed`, each `(id: string) => Promise<CustomMessage>`.
  - `createHttpMessagesService(api: ApiClient): MessagesService`.

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/data/http/messages.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { EMPTY_AUDIENCE } from "../rules";
import { NotFoundError } from "../services";
import { createApiClient } from "./client";
import { createHttpMessagesService } from "./messages";

const ORIGIN = "https://api.example.com";

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(status < 400 ? { status: "ok", data } : { status: "error", code: "NOT_FOUND", message: "Not found" }), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** The messages service on a fetch that answers every call with `status`, and records what was asked. */
function setup(status = 200, data: unknown = {}) {
  const send = vi.fn<typeof fetch>(async () => json(status, data));
  return { send, messages: createHttpMessagesService(createApiClient({ baseUrl: ORIGIN, fetch: send })) };
}

describe("the HTTP messages service", () => {
  it("reads and changes messages at their own paths", async () => {
    const { send, messages } = setup();
    await messages.list();
    await messages.get("m-1");
    await messages.create({ title: "עדכון לנוסעים", leadIds: ["l-1"] });
    await messages.update("m-1", { message: "שלום {שם פרטי}", sendAt: null });
    await messages.count(EMPTY_AUDIENCE, "שלום");
    await messages.remove("m-1");
    for (const step of ["submit", "sendTest", "approve", "stop", "resendFailed"] as const) await messages[step]("m-1");
    expect(send.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
      [`${ORIGIN}/api/dashboard/messages`, "GET", undefined],
      [`${ORIGIN}/api/dashboard/messages/m-1`, "GET", undefined],
      [`${ORIGIN}/api/dashboard/messages`, "POST", JSON.stringify({ title: "עדכון לנוסעים", leadIds: ["l-1"] })],
      [`${ORIGIN}/api/dashboard/messages/m-1`, "POST", JSON.stringify({ message: "שלום {שם פרטי}", sendAt: null })],
      [`${ORIGIN}/api/dashboard/messages/audience-count`, "POST", JSON.stringify({ audience: EMPTY_AUDIENCE, message: "שלום" })],
      [`${ORIGIN}/api/dashboard/messages/m-1/delete`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/submit`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/test`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/approve`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/stop`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/resend-failed`, "POST", "{}"],
    ]);
  });

  it("sends a file as it is, with its type and name in the headers, and reads it back by version", async () => {
    const { send, messages } = setup();
    const file = new File([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)], "טיסה לאומן.jpg", { type: "image/jpeg" });
    await messages.attach("m-1", file);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe(`${ORIGIN}/api/dashboard/messages/m-1/media`);
    expect(init).toMatchObject({
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "image/jpeg", "X-File-Name": encodeURIComponent("טיסה לאומן.jpg") },
    });
    expect(init?.body).toBe(file);
    expect(messages.mediaUrl("m-1", "f-9")).toBe(`${ORIGIN}/api/dashboard/messages/m-1/media?v=f-9`);
  });

  it("turns a 404 into the NotFoundError the screens recognise", async () => {
    const { messages } = setup(404);
    await expect(messages.get("m-404")).rejects.toBeInstanceOf(NotFoundError);
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run src/data/http/messages.test.ts`
Expected: FAIL, `Failed to resolve import "./messages"`.

- [ ] **Step 3: Let the client send a file**

In `dashboard/src/data/http/client.ts`:

1. Replace the `ApiClient` interface with:

```ts
export interface ApiClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  /** Sends a file as the raw body: its type as Content-Type and its name, URI-encoded, in X-File-Name. */
  upload<T>(path: string, file: Blob, fileName: string): Promise<T>;
  /** The full address of an API path, for a browser navigation (like "Continue with Google"). */
  url(path: string): string;
}
```

2. Replace the whole `call` function and the `return { … }` block after it (to the end of `createApiClient`) with:

```ts
  async function call<T>(method: "GET" | "POST", path: string, headers: Record<string, string>, body?: BodyInit): Promise<T> {
    let response: Response;
    try {
      response = await send(`${origin}${path}`, { method, credentials: "include", headers, body });
    } catch {
      throw new ApiError(0, "NETWORK_ERROR", "The server can't be reached");
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (data ?? {}) as { code?: string; message?: string };
      throw new ApiError(response.status, error.code ?? "HTTP_ERROR", error.message ?? response.statusText);
    }
    return data as T;
  }

  return {
    get: (path) => call("GET", path, { Accept: "application/json" }),
    // Always a JSON body, so the server's JSON parser and the Origin check see a normal request.
    post: (path, body = {}) => call("POST", path, { Accept: "application/json", "Content-Type": "application/json" }, JSON.stringify(body)),
    upload: (path, file, fileName) =>
      call(
        "POST",
        path,
        { Accept: "application/json", "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(fileName) },
        file,
      ),
    url: (path) => `${origin}${path}`,
  };
```

In `dashboard/src/data/http/api.ts`:

1. In `DashboardApi`, after the `post` line add:

```ts
  /** Sends a file as the raw body (ApiClient.upload). */
  upload<T>(path: string, file: Blob, fileName: string, what?: string, id?: string): Promise<T>;
```

2. In the object `dashboardApi` returns, after the `post:` line add:

```ts
    upload: (path, file, fileName, what = "Item", id = "") => unwrap(api.upload(`${BASE}${path}`, file, fileName), what, id),
```

- [ ] **Step 4: Describe the service**

In `dashboard/src/data/services.ts`:

1. Replace the `import type { … } from "./types";` block at the top with:

```ts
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
```

2. Between the `CampaignPatch` interface and `export type BirthdaySettingsPatch` add:

```ts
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
```

3. Right before `export interface BirthdaysService {` (after the `GreetingsService` interface) add:

```ts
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
  /** Sends the text to WhatsApp for review. */
  submit(id: string): Promise<CustomMessage>;
  /** Sends the message to the signed-in person's WhatsApp. */
  sendTest(id: string): Promise<CustomMessage>;
  approve(id: string): Promise<CustomMessage>;
  /** Stops sending: the ones still waiting don't get it. */
  stop(id: string): Promise<CustomMessage>;
  /** Puts the ones that failed, and can be tried again, back in the queue. */
  resendFailed(id: string): Promise<CustomMessage>;
}
```

- [ ] **Step 5: Write the service**

Create `dashboard/src/data/http/messages.ts`:

```ts
import type { MessagesService } from "../services";
import type { AudienceCount, CustomMessage, CustomMessageSummary } from "../types";
import { dashboardApi, segment } from "./api";
import type { ApiClient } from "./client";

/**
 * Custom messages: written, sent for WhatsApp's review, tested and approved here; the server sends them through Zernio
 * within quiet times and WhatsApp's daily limit.
 */
export function createHttpMessagesService(api: ApiClient): MessagesService {
  const http = dashboardApi(api);
  const one = (id: string) => `/messages/${segment(id)}`;
  return {
    list: () => http.get<CustomMessageSummary[]>("/messages"),
    get: (id) => http.get<CustomMessage>(one(id), "Message", id),
    create: (input) => http.post<CustomMessage>("/messages", input),
    update: (id, patch) => http.post<CustomMessage>(one(id), patch, "Message", id),
    attach: (id, file) => http.upload<CustomMessage>(`${one(id)}/media`, file, file.name, "Message", id),
    mediaUrl: (id, version) => api.url(`/api/dashboard${one(id)}/media?v=${encodeURIComponent(version)}`),
    remove: async (id) => {
      await http.post<{ deleted: true }>(`${one(id)}/delete`, {}, "Message", id);
    },
    count: (audience, message) => http.post<AudienceCount>("/messages/audience-count", { audience, message }),
    submit: (id) => http.post<CustomMessage>(`${one(id)}/submit`, {}, "Message", id),
    sendTest: (id) => http.post<CustomMessage>(`${one(id)}/test`, {}, "Message", id),
    approve: (id) => http.post<CustomMessage>(`${one(id)}/approve`, {}, "Message", id),
    stop: (id) => http.post<CustomMessage>(`${one(id)}/stop`, {}, "Message", id),
    resendFailed: (id) => http.post<CustomMessage>(`${one(id)}/resend-failed`, {}, "Message", id),
  };
}
```

- [ ] **Step 6: Run the tests to see them pass**

Run: `npx vitest run src/data/http`
Expected: PASS: `messages.test.ts`, and the existing HTTP tests (the session's JSON posts) unchanged.

- [ ] **Step 7: Commit**

```bash
git add dashboard/src/data/http/client.ts dashboard/src/data/http/api.ts dashboard/src/data/services.ts dashboard/src/data/http/messages.ts dashboard/src/data/http/messages.test.ts
git commit -m "feat(messages): add file uploads and the HTTP messages service

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Security-log lines for messages

**Files:**
- Modify: `dashboard/src/data/types.ts` (`AuditEntry`)
- Modify: `dashboard/src/screens/users/users-format.ts`
- Modify: `dashboard/src/content/users.he.ts`, `dashboard/src/content/users.en.ts`
- Create: `dashboard/src/screens/users/users-format.test.ts`

**Interfaces:**
- Consumes: the server's new `AuditEntryDto` lines (server Task 14).
- Produces: `AuditEntry` members `{ action: "message-edit" | "message-approve" | "message-stop" | "message-resend" | "message-delete"; campaignId: string | null; title: string }`, `{ action: "message-test"; campaignId: string | null; title: string; to: string }` and `{ action: "message-opt-out"; name: string; optedOut: boolean; customerId: string | null; leadId: string | null }`. `usersCopy.audit` gains `messageEdit(title)`, `messageApprove(title)`, `messageTest(title, to)`, `messageStop(title)`, `messageResend(title)`, `messageDelete(title)` and `messageOptOut(name, optedOut)`. `PassportAccessEntry` (`Extract<AuditEntry, { customerId: string }>`) is unchanged: the opt-out line's `customerId` can be null.

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/screens/users/users-format.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { COPY } from "../../content/copy";
import type { AuditEntry } from "../../data/types";
import { auditTitle } from "./users-format";

const { usersCopy, holidayNames } = COPY.he;
const BASE = { id: "a-1", at: "2026-10-28T12:00:00.000Z", byUserId: "u-ronit" };
const line = (entry: AuditEntry) => auditTitle(entry, usersCopy, holidayNames);

describe("security-log lines for custom messages", () => {
  it("names the message and what was done to it", () => {
    expect(line({ ...BASE, action: "message-edit", campaignId: "m-1", title: "עדכון טיסה" })).toBe("עריכת הודעה · עדכון טיסה");
    expect(line({ ...BASE, action: "message-approve", campaignId: "m-1", title: "עדכון טיסה" })).toBe("אישור הודעה לשליחה · עדכון טיסה");
    expect(line({ ...BASE, action: "message-test", campaignId: "m-1", title: "עדכון טיסה", to: "050-111-2233" })).toBe(
      "בדיקת הודעה בוואטסאפ · עדכון טיסה · 050-111-2233",
    );
    expect(line({ ...BASE, action: "message-stop", campaignId: "m-1", title: "עדכון טיסה" })).toBe("עצירת שליחה · עדכון טיסה");
    expect(line({ ...BASE, action: "message-resend", campaignId: "m-1", title: "עדכון טיסה" })).toBe("שליחה חוזרת למי שלא קיבלו · עדכון טיסה");
    expect(line({ ...BASE, action: "message-delete", campaignId: null, title: "טיוטה" })).toBe("מחיקת הודעה · טיוטה");
  });

  it("says when a number stopped, or started again, getting messages", () => {
    expect(line({ ...BASE, action: "message-opt-out", name: "שרה כהן", optedOut: true, customerId: "c-1", leadId: null })).toBe("לא לשלוח הודעות · שרה כהן");
    expect(line({ ...BASE, action: "message-opt-out", name: "שרה כהן", optedOut: false, customerId: null, leadId: "l-1" })).toBe("חזרה לקבלת הודעות · שרה כהן");
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run src/screens/users/users-format.test.ts`
Expected: FAIL, `expected undefined to be 'עריכת הודעה · עדכון טיסה'` (no line for these actions yet).

- [ ] **Step 3: Add the audit lines**

In `dashboard/src/data/types.ts`, replace

```ts
    /** A test greeting, and the number it went to ("050…"). */
    | { action: "greeting-test"; campaignId: string; holiday: HolidayKey; to: string }
```

with:

```ts
    /** A test greeting, and the number it went to ("050…"). */
    | { action: "greeting-test"; campaignId: string; holiday: HolidayKey; to: string }
    /** A custom message changed, approved, stopped, sent again to the ones that failed, or deleted (campaignId null then). */
    | { action: "message-edit" | "message-approve" | "message-stop" | "message-resend" | "message-delete"; campaignId: string | null; title: string }
    /** A test of a custom message, and the number it went to. */
    | { action: "message-test"; campaignId: string | null; title: string; to: string }
    /** A number stopped (`optedOut`) or started again getting messages, from a customer's or a lead's card. (A הסר reply isn't logged.) */
    | { action: "message-opt-out"; name: string; optedOut: boolean; customerId: string | null; leadId: string | null }
```

In `dashboard/src/screens/users/users-format.ts`, replace

```ts
    case "greeting-test":
      return copy.greetingTest(holidayNames[entry.holiday], entry.to);
```

with:

```ts
    case "greeting-test":
      return copy.greetingTest(holidayNames[entry.holiday], entry.to);
    case "message-edit":
      return copy.messageEdit(entry.title);
    case "message-approve":
      return copy.messageApprove(entry.title);
    case "message-test":
      return copy.messageTest(entry.title, entry.to);
    case "message-stop":
      return copy.messageStop(entry.title);
    case "message-resend":
      return copy.messageResend(entry.title);
    case "message-delete":
      return copy.messageDelete(entry.title);
    case "message-opt-out":
      return copy.messageOptOut(entry.name, entry.optedOut);
```

In `dashboard/src/content/users.he.ts`, replace

```ts
    greetingTest: (holiday: string, to: string) => `בדיקת ברכת ${holiday} בוואטסאפ · ${to}`,
```

with:

```ts
    greetingTest: (holiday: string, to: string) => `בדיקת ברכת ${holiday} בוואטסאפ · ${to}`,
    messageEdit: (title: string) => `עריכת הודעה · ${title}`,
    messageApprove: (title: string) => `אישור הודעה לשליחה · ${title}`,
    messageTest: (title: string, to: string) => `בדיקת הודעה בוואטסאפ · ${title} · ${to}`,
    messageStop: (title: string) => `עצירת שליחה · ${title}`,
    messageResend: (title: string) => `שליחה חוזרת למי שלא קיבלו · ${title}`,
    messageDelete: (title: string) => `מחיקת הודעה · ${title}`,
    messageOptOut: (name: string, optedOut: boolean) => (optedOut ? `לא לשלוח הודעות · ${name}` : `חזרה לקבלת הודעות · ${name}`),
```

In `dashboard/src/content/users.en.ts`, replace

```ts
    greetingTest: (holiday, to) => `${holiday} greeting test on WhatsApp · ${to}`,
```

with:

```ts
    greetingTest: (holiday, to) => `${holiday} greeting test on WhatsApp · ${to}`,
    messageEdit: (title) => `Message edited · ${title}`,
    messageApprove: (title) => `Message approved to send · ${title}`,
    messageTest: (title, to) => `Message test on WhatsApp · ${title} · ${to}`,
    messageStop: (title) => `Sending stopped · ${title}`,
    messageResend: (title) => `Failed ones sent again · ${title}`,
    messageDelete: (title) => `Message deleted · ${title}`,
    messageOptOut: (name, optedOut) => (optedOut ? `Don't send messages · ${name}` : `Messages back on · ${name}`),
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run src/screens/users/users-format.test.ts`
Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/data/types.ts dashboard/src/screens/users/users-format.ts dashboard/src/screens/users/users-format.test.ts dashboard/src/content/users.he.ts dashboard/src/content/users.en.ts
git commit -m "feat(messages): name custom messages and opt-outs in the security log

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The demo's messages

The demo account runs on sample data in the browser (`data/demo`). This task gives it custom messages that behave like the server's: four samples at different steps, the live count, review that approves at once, tests, approval, stop, send-again, delete, files kept in the tab's memory, opt-outs and history lines.

**Files:**
- Create: `dashboard/src/data/demo/demoMessages.ts`
- Create: `dashboard/src/data/demo/demoMessages.test.ts`

**Interfaces:**
- Consumes: Task 1's rules and types; Task 2's `MessagesService`; Task 3's audit lines; `MESSAGE_TOKENS` (`data/messages.ts`); `ApiError(status, code, message)`; `NotFoundError(what, id)`; `addDays`, `now`.
- Produces:
  - `phoneKey(phone: string): string`: digits only, a leading `972` as `0`.
  - `interface DemoOptOuts { has(phone: string): boolean; set(phone: string, optedOut: boolean): void }` and `createOptOuts(): DemoOptOuts`.
  - `interface DemoPeople { me: StaffUser; customers: ReadonlyArray<Pick<Customer, "id" | "firstName" | "lastName" | "phone" | "groupIds" | "whatsappConnected">>; leads: ReadonlyArray<Pick<Lead, "id" | "name" | "phone" | "status" | "archived">>; groups: () => ReadonlyArray<Pick<GroupSummary, "id" | "name">>; optOuts: DemoOptOuts; log: (entry: AuditEntry) => void; testPhone: () => string }`.
  - `interface DemoMessages { service: MessagesService; historyFor(customer: Pick<Customer, "id" | "groupIds" | "whatsappConnected">): CustomerMessage[] }` and `createDemoMessages(people: DemoPeople): DemoMessages`.
  - Refusals as `ApiError` with the server's codes: `MESSAGE_SENT`, `SEND_TIME_PASSED`, `PLACEHOLDER_NOT_ALLOWED`, `WRONG_STAGE`, `EMPTY_MESSAGE`, `EMPTY_AUDIENCE`, `NOT_REVIEWED`, `NEEDS_TEST`, `NOT_SENDING`, `NOTHING_TO_RESEND`, `CANT_DELETE`, `UNSUPPORTED_FILE`, `EMPTY_FILE`, `FILE_TOO_LARGE`.

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/data/demo/demoMessages.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { ApiError } from "../http/client";
import { MESSAGE_TOKENS } from "../messages";
import { EMPTY_AUDIENCE } from "../rules";
import { NotFoundError, type MessagesService } from "../services";
import type { AuditEntry, MessageAudience } from "../types";
import { createDemoMessages, createOptOuts, phoneKey, type DemoPeople } from "./demoMessages";

const ME = { id: "u-me", name: "חשבון הדגמה", initial: "ח", role: "admin" as const, passportAccess: true, demo: true };
const { firstName, groupName } = MESSAGE_TOKENS;

/** The demo's messages over three made-up customers, four leads and two groups; `log` is the security log, newest first. */
function setup() {
  const log: AuditEntry[] = [];
  const people: DemoPeople = {
    me: ME,
    customers: [
      { id: "c-1", firstName: "דנה", lastName: "לוי", phone: "0501112233", groupIds: ["g-trip"], whatsappConnected: true },
      { id: "c-2", firstName: "מאיה", lastName: "כהן", phone: "0501112244", groupIds: ["g-trip"], whatsappConnected: false },
      { id: "c-3", firstName: "רות", lastName: "אברהם", phone: "", groupIds: [], whatsappConnected: true },
    ],
    leads: [
      { id: "l-1", name: "שירה בן דוד", phone: "0501112255", status: "new", archived: false },
      { id: "l-2", name: "123", phone: "0501112266", status: "new", archived: false },
      { id: "l-3", name: "נועה מזרחי", phone: "+972501112233", status: "talking", archived: false },
      { id: "l-4", name: "אור שלום", phone: "0501112277", status: "new", archived: true },
    ],
    groups: () => [
      { id: "g-trip", name: "אומן · טיסה לדוגמה" },
      { id: "g-event", name: "ערב הפרשת חלה" },
    ],
    optOuts: createOptOuts(),
    log: (entry) => {
      log.unshift(entry);
    },
    testPhone: () => "0501112299",
  };
  return { ...createDemoMessages(people), people, log };
}

/** The API code a call was refused with; null when it went through. */
async function code(call: Promise<unknown>): Promise<string | null> {
  try {
    await call;
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.code : String(error);
  }
}

/** A message to the trip, through review, a test and approval. */
async function approvedMessage(service: MessagesService): Promise<string> {
  const { id } = await service.create({ title: "עדכון לנוסעים" });
  await service.update(id, { message: `שלום ${firstName}, יש עדכון`, audience: { ...EMPTY_AUDIENCE, groupIds: ["g-trip"] } });
  await service.submit(id);
  await service.sendTest(id);
  await service.approve(id);
  return id;
}

describe("the demo's custom messages", () => {
  it("starts with a message at each step", async () => {
    const { service } = setup();
    const list = await service.list();
    expect(list.map((message) => message.status)).toEqual(["draft", "awaiting-approval", "sending", "completed"]);
    expect(await service.get(list[2].id)).toMatchObject({
      groupNameAllowed: true,
      count: null,
      stats: { waiting: 3, failed: 1 },
      audience: { groups: [{ id: "g-trip", name: "אומן · טיסה לדוגמה" }] },
    });
    expect((await service.get(list[0].id)).audience.leadIds).toEqual(["l-3"]);
    expect((await service.get(list[3].id)).media).toMatchObject({ kind: "document", fileName: "תוכנית הטיסה.pdf" });
  });

  it("counts each number once, and says why the others are left out", async () => {
    const { service, people } = setup();
    const everyone: MessageAudience = { ...EMPTY_AUDIENCE, allCustomers: true, leadStatuses: ["new", "talking"] };
    expect(await service.count(everyone, `שלום ${firstName}`)).toEqual({
      recipients: 3,
      leftOut: { noPhone: 1, optedOut: 0, noFirstName: 1, duplicates: 1 },
    });
    expect(await service.count(everyone, "שלום")).toEqual({ recipients: 4, leftOut: { noPhone: 1, optedOut: 0, noFirstName: 0, duplicates: 1 } });
    people.optOuts.set("972501112255", true);
    expect(await service.count(everyone, "שלום")).toEqual({ recipients: 3, leftOut: { noPhone: 1, optedOut: 1, noFirstName: 0, duplicates: 1 } });
    expect(phoneKey("+972-50-111-2255")).toBe("0501112255");
  });

  it("goes from writing through review and a test to approval", async () => {
    const { service, log } = setup();
    const created = await service.create({ title: "  עדכון לנוסעים  " });
    expect(created).toMatchObject({ title: "עדכון לנוסעים", status: "draft", count: { recipients: 0 } });
    expect(await code(service.submit(created.id))).toBe("EMPTY_MESSAGE");
    expect(await service.update(created.id, { message: `שלום ${firstName}, יש עדכון`, audience: { ...EMPTY_AUDIENCE, groupIds: ["g-trip"] } })).toMatchObject({
      count: { recipients: 2 },
      estimatedDays: 1,
      groupNameAllowed: true,
    });
    expect(await service.submit(created.id)).toMatchObject({ status: "awaiting-approval", stage: "approve", template: { status: "APPROVED" }, testedByYou: false });
    expect(await code(service.approve(created.id))).toBe("NEEDS_TEST");
    expect((await service.sendTest(created.id)).testedByYou).toBe(true);
    expect(await service.approve(created.id)).toMatchObject({ status: "scheduled", stage: "track", sendAt: "2026-10-28T13:30:00.000Z", approvedByUserId: "u-me" });
    expect(log[0]).toMatchObject({ action: "message-approve", campaignId: created.id, title: "עדכון לנוסעים" });
    expect(log[1]).toMatchObject({ action: "message-test", to: "0501112299" });
  });

  it("sends an approved message back to approval for a new time, and back to writing for a new text", async () => {
    const { service } = setup();
    const id = await approvedMessage(service);
    expect(await service.update(id, { sendAt: "2026-11-02T08:00:00.000Z" })).toMatchObject({ status: "awaiting-approval", testedByYou: true, approvedAt: null });
    expect(await service.update(id, { isAd: false })).toMatchObject({ status: "draft", template: null, testedByYou: false });
    expect(await code(service.update(id, { sendAt: "2026-10-28T13:00:00.000Z" }))).toBe("SEND_TIME_PASSED");
  });

  it("keeps the group's name to a message for one trip or group alone", async () => {
    const { service } = setup();
    const { id } = await service.create({ title: "לנוסעים" });
    await service.update(id, { message: `שלום ${firstName}, עדכון ל${groupName} בהמשך.`, audience: { ...EMPTY_AUDIENCE, groupIds: ["g-trip"] } });
    await service.submit(id);
    const both: MessageAudience = { ...EMPTY_AUDIENCE, groupIds: ["g-trip", "g-event"] };
    expect(await code(service.update(id, { audience: both }))).toBe("PLACEHOLDER_NOT_ALLOWED");
    expect(await service.update(id, { message: `שלום ${firstName}, יש עדכון`, audience: both })).toMatchObject({ status: "draft", groupNameAllowed: false });
  });

  it("takes one file of the right type and size, and sends the message back to writing", async () => {
    const { service } = setup();
    const id = await approvedMessage(service);
    expect(await service.attach(id, new File(["%PDF-1.7"], "תוכנית.pdf", { type: "application/pdf" }))).toMatchObject({
      status: "draft",
      media: { kind: "document", type: "application/pdf", fileName: "תוכנית.pdf", sizeBytes: 8 },
    });
    // jsdom has no URL.createObjectURL: no address, and the preview shows the file's tile.
    expect(service.mediaUrl(id, "any")).toBe("");
    expect(await code(service.attach(id, new File(["GIF89a"], "תמונה.gif", { type: "image/gif" })))).toBe("UNSUPPORTED_FILE");
    expect(await code(service.attach(id, new File([], "ריק.png", { type: "image/png" })))).toBe("EMPTY_FILE");
    expect(await code(service.attach(id, new File([new Uint8Array(5 * 1024 * 1024 + 1)], "גדול.jpg", { type: "image/jpeg" })))).toBe("FILE_TOO_LARGE");
    expect((await service.attach(id, new File(["video"], "סרטון.mp4", { type: "video/mp4" }))).media).toMatchObject({ kind: "video" });
    expect((await service.update(id, { removeMedia: true })).media).toBeNull();
  });

  it("stops, sends again to the ones that failed, and deletes only what isn't approved", async () => {
    const { service, log } = setup();
    const [draft, awaiting, sending, completed] = await service.list();
    expect(await service.stop(sending.id)).toMatchObject({ status: "stopped", stats: { waiting: 0, skipped: 3 } });
    expect(await code(service.stop(completed.id))).toBe("NOT_SENDING");
    expect(await service.resendFailed(completed.id)).toMatchObject({ status: "sending", stats: { waiting: 2, failed: 0 } });
    expect(await code(service.resendFailed(completed.id))).toBe("NOTHING_TO_RESEND");
    expect(await code(service.remove(completed.id))).toBe("CANT_DELETE");
    await service.remove(draft.id);
    await expect(service.get(draft.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(log[0]).toMatchObject({ action: "message-delete", campaignId: null, title: "שיעור הפרשת חלה" });
    expect(await code(service.remove(awaiting.id))).toBeNull();
  });

  it("lists the messages that went to a customer in her history", () => {
    const { historyFor } = setup();
    expect(
      historyFor({ id: "c-2", groupIds: ["g-trip"], whatsappConnected: false }).map((message) => [message.kind, message.title, message.status, message.failure]),
    ).toEqual([
      ["custom", "עדכון שעת טיסה לנוסעים", "sent", null],
      ["custom", "מקומות אחרונים לאומן בחנוכה", "failed", "blocked"],
    ]);
    expect(historyFor({ id: "c-3", groupIds: [], whatsappConnected: true }).map((message) => message.title)).toEqual(["מקומות אחרונים לאומן בחנוכה"]);
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run src/data/demo/demoMessages.test.ts`
Expected: FAIL, `Failed to resolve import "./demoMessages"`.

- [ ] **Step 3: Write the demo's messages**

Create `dashboard/src/data/demo/demoMessages.ts`:

```ts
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
  normalizeAudience,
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
/** The demo signs its advertisements with the brand; the server signs with its MESSAGES_SENDER_NAME. */
const AD = { firstLine: "פרסומת", footer: "אור הצדיק. להסרה השיבו הסר" };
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
  /** When WhatsApp last approved the text: a test from before it doesn't count. */
  reviewedAt: string | null;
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
    reviewedAt: null,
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

  const { firstName, groupName } = MESSAGE_TOKENS;
  const trip = people.groups()[0];
  const talking = people.leads.find((lead) => !lead.archived && lead.status === "talking");
  const stored: Stored[] = [
    sample({
      title: "שיעור הפרשת חלה",
      message: `שלום ${firstName}, ביום חמישי בערב נפריש חלה יחד. מוזמנות להשיב להודעה ולהירשם.`,
      audience: { ...EMPTY_AUDIENCE, leadIds: talking ? [talking.id] : [] },
      status: "draft",
      createdAt: daysAgo(1),
    }),
    sample({
      title: "פתיחת הרשמה לראש השנה",
      message: `שלום ${firstName}, ההרשמה לטיסה לאומן לראש השנה נפתחה. לפרטים אפשר להשיב להודעה הזאת.`,
      audience: { ...EMPTY_AUDIENCE, leadStatuses: ["new", "no-answer"] },
      status: "awaiting-approval",
      template: APPROVED,
      reviewedAt: daysAgo(2),
      createdAt: daysAgo(2),
    }),
    sample({
      title: "עדכון שעת טיסה לנוסעים",
      message: `שלום ${firstName}, שעת ההמראה של ${groupName} עודכנה. הפרטים המלאים נשלחו במייל.`,
      isAd: false,
      audience: { ...EMPTY_AUDIENCE, groupIds: trip ? [trip.id] : [] },
      status: "sending",
      template: APPROVED,
      reviewedAt: daysAgo(3),
      stats: { waiting: 3, sent: 4, delivered: 3, read: 2, failed: 1, skipped: 0 },
      sendAt: daysAgo(0),
      approvedAt: daysAgo(0),
      approvedByUserId: me.id,
      lastTest: { at: daysAgo(0), toUserId: me.id },
      createdAt: daysAgo(3),
    }),
    sample({
      title: "מקומות אחרונים לאומן בחנוכה",
      message: `שלום ${firstName}, נשארו מקומות אחרונים לטיסה לאומן בחנוכה. לפרטים ולהרשמה אפשר להשיב להודעה הזאת.`,
      audience: { ...EMPTY_AUDIENCE, allCustomers: true, leadStatuses: ["talking", "details-sent"] },
      status: "completed",
      template: APPROVED,
      reviewedAt: daysAgo(9),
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
        .map((lead) => ({ phone: lead.phone, firstName: firstWordName(lead.name) })),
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

  /** The signed-in person had a test of the text WhatsApp approved last, as approving asks. */
  const tested = (m: Stored) => m.lastTest !== null && m.lastTest.toUserId === me.id && m.reviewedAt !== null && m.lastTest.at >= m.reviewedAt;

  const pickedOf = (m: Stored) => {
    const customerIds = new Set(m.audience.customerIds);
    const leadIds = new Set(m.audience.leadIds);
    return {
      customers: people.customers
        .filter((customer) => customerIds.has(customer.id.toLowerCase()))
        .map((customer): PickedPerson => ({ id: customer.id, name: `${customer.firstName} ${customer.lastName}`.trim(), phone: customer.phone })),
      leads: people.leads
        .filter((lead) => leadIds.has(lead.id.toLowerCase()))
        .map((lead): PickedPerson => ({ id: lead.id, name: lead.name, phone: lead.phone })),
    };
  };

  const full = (m: Stored): CustomMessage => {
    const count = OPEN.has(m.status) ? countFor(m.audience, m.message) : null;
    return {
      ...summary(m),
      message: m.message,
      isAd: m.isAd,
      ad: { ...AD },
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

  /** A new text, advertisement switch or file: WhatsApp reviews it again, and any approval and test are gone. */
  const backToWriting = (m: Stored) => {
    m.status = "draft";
    m.template = null;
    m.reviewedAt = null;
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
      // A reviewed text keeps {שם הקבוצה} only while the audience is one trip or group alone.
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
      if (!m.message.trim()) throw refuse(400, "EMPTY_MESSAGE");
      if (isEmptyAudience(m.audience)) throw refuse(400, "EMPTY_AUDIENCE");
      if (m.message.includes(MESSAGE_TOKENS.groupName) && singleGroupId(m.audience) === null) throw refuse(400, "PLACEHOLDER_NOT_ALLOWED");
      // The demo's WhatsApp approves at once.
      m.status = "awaiting-approval";
      m.template = { ...APPROVED };
      m.reviewedAt = iso(now());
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
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run src/data/demo/demoMessages.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/data/demo/demoMessages.ts dashboard/src/data/demo/demoMessages.test.ts
git commit -m "feat(messages): give the demo account custom messages that behave like the server's

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Wire the messages service and the opt-out switches

**Files:**
- Modify: `dashboard/src/data/services.ts`
- Modify: `dashboard/src/data/http/leads.ts`, `dashboard/src/data/http/customers.ts`
- Modify: `dashboard/src/data/createServices.ts`, `dashboard/src/data/createServices.test.ts`
- Modify: `dashboard/src/data/demo/demoServices.ts`, `dashboard/src/data/demo/demoServices.test.ts`
- Modify: `dashboard/src/test/services.ts`

**Interfaces:**
- Consumes: Task 2's `MessagesService` and `createHttpMessagesService`; Task 4's `createDemoMessages`, `createOptOuts`, `DemoOptOuts`; the server's `POST /leads/:id/opt-out` and `POST /customers/:id/opt-out`, each `{ optedOut: boolean }`, answering the lead or customer with `messagesOptOut` (server Task 14).
- Produces: `LeadsService.setOptOut(id: string, optedOut: boolean): Promise<Lead>`; `CustomersService.setOptOut(id: string, optedOut: boolean): Promise<Customer>`; `Services.messages: MessagesService`, in the live, demo and test services. The demo's lead and customer cards carry `messagesOptOut`, and a customer's history lists the custom messages she got.

- [ ] **Step 1: Write the failing tests**

In `dashboard/src/data/createServices.test.ts`, right before the line `  it("runs on sample data while a demo account is signed in, and on the API again after it signs out", async () => {` add:

```ts
  it("sends the opt-out switches and reads the custom messages", async () => {
    const fetch = stubFetch({ status: "ok", data: {} });
    const services = createServices({ apiUrl: "", fetch });
    await services.leads.setOptOut("l-1", true);
    await services.customers.setOptOut("c-1", false);
    await services.messages.list();
    expect(fetch.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
      ["/api/dashboard/leads/l-1/opt-out", "POST", JSON.stringify({ optedOut: true })],
      ["/api/dashboard/customers/c-1/opt-out", "POST", JSON.stringify({ optedOut: false })],
      ["/api/dashboard/messages", "GET", undefined],
    ]);
  });

```

In `dashboard/src/data/demo/demoServices.test.ts`, replace the first two lines

```ts
import { describe, expect, it } from "vitest";
import { createDemoServices } from "./demoServices";
```

with:

```ts
import { describe, expect, it } from "vitest";
import { EMPTY_AUDIENCE } from "../rules";
import type { MessageAudience } from "../types";
import { createDemoServices } from "./demoServices";
```

and right before the line `  it("runs a copy from Monday", async () => {` add:

```ts
  it("keeps a number's opt-out on its cards, leaves it out of messages, and logs each change", async () => {
    const demo = createDemoServices(ME);
    const [lead] = await demo.leads.list();
    const toLead: MessageAudience = { ...EMPTY_AUDIENCE, leadIds: [lead.id] };
    expect((await demo.messages.count(toLead, "שלום")).recipients).toBe(1);
    expect(await demo.leads.setOptOut(lead.id, true)).toMatchObject({ id: lead.id, messagesOptOut: true });
    expect(await demo.messages.count(toLead, "שלום")).toMatchObject({ recipients: 0, leftOut: { optedOut: 1 } });
    expect((await demo.leads.get(lead.id)).messagesOptOut).toBe(true);

    const [customer] = (await demo.customers.list()).items;
    expect(await demo.customers.setOptOut(customer.id, true)).toMatchObject({ id: customer.id, messagesOptOut: true });
    expect((await demo.customers.get(customer.id)).messagesOptOut).toBe(true);
    expect((await demo.customers.setOptOut(customer.id, false)).messagesOptOut).toBe(false);
    const changes = (await demo.users.audit()).flatMap((entry) => (entry.action === "message-opt-out" ? [entry.optedOut] : []));
    expect(changes).toEqual([false, true, true]);
  });

  it("gives the Messages tab its samples, and lists a sent one in a customer's history", async () => {
    const demo = createDemoServices(ME);
    expect((await demo.messages.list()).map((message) => message.status)).toEqual(["draft", "awaiting-approval", "sending", "completed"]);
    const [customer] = (await demo.customers.list()).items;
    const custom = (await demo.customers.messages(customer.id)).filter((message) => message.kind === "custom");
    expect(custom.map((message) => message.title)).toContain("מקומות אחרונים לאומן בחנוכה");
  });

```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run src/data/createServices.test.ts src/data/demo/demoServices.test.ts`
Expected: FAIL in the three new tests: the services have no `setOptOut` and no `messages` yet (`… is not a function`, `Cannot read properties of undefined`). The other tests pass.

- [ ] **Step 3: Describe the new calls**

In `dashboard/src/data/services.ts`:

1. In `LeadsService`, replace

```ts
  setStatus(id: string, status: SettableLeadStatus): Promise<Lead>;
```

with:

```ts
  setStatus(id: string, status: SettableLeadStatus): Promise<Lead>;
  /** Stops (`optedOut`) or restarts messages to the lead's number; resolves with the lead as saved. Refused with NO_NUMBER when it has no number messages can go to. */
  setOptOut(id: string, optedOut: boolean): Promise<Lead>;
```

2. In `CustomersService`, replace

```ts
  addNote(id: string, text: string): Promise<Customer>;
```

with:

```ts
  addNote(id: string, text: string): Promise<Customer>;
  /** Stops (`optedOut`) or restarts messages to the customer's number: custom messages, holiday and birthday greetings. */
  setOptOut(id: string, optedOut: boolean): Promise<Customer>;
```

3. In `Services`, replace

```ts
  greetings: GreetingsService;
  birthdays: BirthdaysService;
```

with:

```ts
  greetings: GreetingsService;
  messages: MessagesService;
  birthdays: BirthdaysService;
```

- [ ] **Step 4: Send them to the API**

In `dashboard/src/data/http/leads.ts`, replace

```ts
    setStatus: async (id, status) => withTags(await http.post<ApiLead>(`/leads/${segment(id)}/status`, { status }, "Lead", id)),
```

with:

```ts
    setStatus: async (id, status) => withTags(await http.post<ApiLead>(`/leads/${segment(id)}/status`, { status }, "Lead", id)),
    setOptOut: async (id, optedOut) => withTags(await http.post<ApiLead>(`/leads/${segment(id)}/opt-out`, { optedOut }, "Lead", id)),
```

In `dashboard/src/data/http/customers.ts`, replace

```ts
    addNote: (id, text) => http.post<Customer>(`/customers/${segment(id)}/notes`, { text }, "Customer", id),
```

with:

```ts
    addNote: (id, text) => http.post<Customer>(`/customers/${segment(id)}/notes`, { text }, "Customer", id),
    setOptOut: (id, optedOut) => http.post<Customer>(`/customers/${segment(id)}/opt-out`, { optedOut }, "Customer", id),
```

In `dashboard/src/data/createServices.ts`:

1. Replace `import { createHttpLeadsService } from "./http/leads";` with:

```ts
import { createHttpLeadsService } from "./http/leads";
import { createHttpMessagesService } from "./http/messages";
```

2. Replace the `DATA_SERVICES` line with (`messages` must be listed, or the demo switch never reaches it):

```ts
const DATA_SERVICES = ["leads", "customers", "groups", "overview", "greetings", "messages", "birthdays", "users", "imports"] as const satisfies readonly (keyof DataServices)[];
```

3. Replace `    greetings: createHttpGreetingsService(api),` with:

```ts
    greetings: createHttpGreetingsService(api),
    messages: createHttpMessagesService(api),
```

- [ ] **Step 5: Give the demo its messages and opt-outs**

In `dashboard/src/data/demo/demoServices.ts`:

1. Replace `} from "../types";` (the end of the type import block) with:

```ts
} from "../types";
import { createDemoMessages, createOptOuts, type DemoOptOuts } from "./demoMessages";
```

2. Replace `function createLeads(leads: Lead[], me: StaffUser): DataServices["leads"] {` with:

```ts
function createLeads(leads: Lead[], me: StaffUser, optOuts: DemoOptOuts, log: (entry: AuditEntry) => void): DataServices["leads"] {
```

3. In its `get`, replace

```ts
    return { ...lead, tagged: taggedOf(id), history: [...notesOf(id).map(copyNote), ...fromMonday] };
```

with:

```ts
    return { ...lead, tagged: taggedOf(id), messagesOptOut: optOuts.has(lead.phone), history: [...notesOf(id).map(copyNote), ...fromMonday] };
```

4. Replace the end of its `setStatus`

```ts
      leads[index] = { ...leads[index], status, mondayPending: false };
      return get(id);
    },
```

with:

```ts
      leads[index] = { ...leads[index], status, mondayPending: false };
      return get(id);
    },
    setOptOut: async (id, optedOut) => {
      const lead = findLead(id);
      optOuts.set(lead.phone, optedOut);
      log({ id: nextId("a"), at: iso(now()), byUserId: me.id, action: "message-opt-out", name: lead.name, optedOut, customerId: null, leadId: lead.id });
      return get(id);
    },
```

5. Replace

```ts
  const meAccount = () => directory.users.find((user) => user.id === me.id) as UserAccount;
```

with:

```ts
  const meAccount = () => directory.users.find((user) => user.id === me.id) as UserAccount;
  // Opt-outs are by number, shared by the lead and customer cards and the messages.
  const optOuts = createOptOuts();
  const demoMessages = createDemoMessages({
    me,
    customers,
    leads,
    groups: () => trips.groups,
    optOuts,
    log,
    testPhone: () => meAccount().whatsappPhone || DEMO_PHONE,
  });
```

6. Replace `    leads: createLeads(leads, me),` with:

```ts
    leads: createLeads(leads, me, optOuts, log),
```

7. In `customers`, replace `      get: async (id) => ({ ...findCustomer(id) }),` with:

```ts
      get: async (id) => {
        const customer = findCustomer(id);
        return { ...customer, messagesOptOut: optOuts.has(customer.phone) };
      },
```

8. At the end of the customers' `messages`, replace

```ts
        return lines.sort((a, b) => b.at.localeCompare(a.at));
```

with:

```ts
        return [...lines, ...demoMessages.historyFor(customer)].sort((a, b) => b.at.localeCompare(a.at));
```

9. Replace `      logPassportView: async (id, part) => {` with:

```ts
      setOptOut: async (id, optedOut) => {
        const customer = findCustomer(id);
        optOuts.set(customer.phone, optedOut);
        log({ id: nextId("a"), at: iso(now()), byUserId: me.id, action: "message-opt-out", name: customerName(customer), optedOut, customerId: customer.id, leadId: null });
        return { ...customer, messagesOptOut: optOuts.has(customer.phone) };
      },
      logPassportView: async (id, part) => {
```

10. Replace `    imports: {` with:

```ts
    messages: demoMessages.service,

    imports: {
```

- [ ] **Step 6: Give the test services the new calls**

In `dashboard/src/test/services.ts`:

1. Replace `      setStatus: missing("Lead"),` with:

```ts
      setStatus: missing("Lead"),
      setOptOut: missing("Lead"),
```

2. Replace `      addNote: async (id) => customer(id),` with:

```ts
      addNote: async (id) => customer(id),
      setOptOut: async (id, optedOut) => ({ ...customer(id), messagesOptOut: optedOut }),
```

3. Replace

```ts
      sendTest: missing("Campaign"),
    },
    birthdays: {
```

with:

```ts
      sendTest: missing("Campaign"),
    },
    messages: {
      list: async () => [],
      get: missing("Message"),
      create: ({ title }) => Promise.reject(new Error(`test services do not make messages (${title})`)),
      update: missing("Message"),
      attach: missing("Message"),
      mediaUrl: () => "",
      remove: missing("Message"),
      count: async () => ({ recipients: 0, leftOut: { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 } }),
      submit: missing("Message"),
      sendTest: missing("Message"),
      approve: missing("Message"),
      stop: missing("Message"),
      resendFailed: missing("Message"),
    },
    birthdays: {
```

- [ ] **Step 7: Run the tests to see them pass**

Run: `npx vitest run src/data/createServices.test.ts src/data/demo/demoServices.test.ts`
Expected: PASS, both files, the three new tests included.

- [ ] **Step 8: Commit**

```bash
git add dashboard/src/data/services.ts dashboard/src/data/http/leads.ts dashboard/src/data/http/customers.ts dashboard/src/data/createServices.ts dashboard/src/data/createServices.test.ts dashboard/src/data/demo/demoServices.ts dashboard/src/data/demo/demoServices.test.ts dashboard/src/test/services.ts
git commit -m "feat(messages): wire the messages service and the opt-out switches into the API, the demo and the tests

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The message hooks

**Files:**
- Modify: `dashboard/src/data/queries.ts`

**Interfaces:**
- Consumes: Task 5's services; Task 1's `normalizeAudience`; `MESSAGE_TOKENS`.
- Produces:
  - `queryKeys.messages` (`["messages", "list"]`), `queryKeys.message(id)` (`["messages", "detail", id]`), `queryKeys.audienceCount(audience, needsFirstName)` (`["messages", "count", audience, needsFirstName]`).
  - `useGroups({ enabled }: { enabled?: boolean } = {})`: as before, and off for a role that can't list groups.
  - `useMessages()`, `useMessage(id)`, `useAudienceCount(audience: MessageAudience, needsFirstName: boolean, enabled: boolean)`.
  - Mutations: `useCreateMessage()` (`NewMessageInput`), `useUpdateMessage()` (`{ id, patch: MessagePatch }`), `useAttachMessageFile()` (`{ id, file: File }`), `useDeleteMessage()` (`id`), `useMessageAction(action: MessageAction)` (`id`) with `type MessageAction = "submit" | "sendTest" | "approve" | "stop" | "resendFailed"`, `useSetLeadOptOut()` and `useSetCustomerOptOut()` (`{ id, optedOut }`).

- [ ] **Step 1: Import what the hooks use**

In `dashboard/src/data/queries.ts`, replace the block from `import { accessFor, atLeast, estimateSendMinutes } from "./rules";` down to the `} from "./types";` that ends the type imports with:

```ts
import { MESSAGE_TOKENS } from "./messages";
import { accessFor, atLeast, estimateSendMinutes, normalizeAudience } from "./rules";
import type {
  AccessInput,
  BirthdaySettingsPatch,
  CampaignPatch,
  CustomerQuery,
  GroupInput,
  InviteInput,
  LeadFilters,
  MessagePatch,
  NewMessageInput,
  PassportPart,
  PermissionChange,
  ProfilePatch,
  SignedIn,
  SignInChange,
} from "./services";
import { useServices } from "./services-context";
import type {
  AudienceOption,
  BirthdaySettings,
  CustomMessageSummary,
  Customer,
  HolidayCampaign,
  Lead,
  LeadStatus,
  MentionFeed,
  MessageAudience,
  MessageStatus,
  MondayCopy,
  NoteCategory,
  PermissionArea,
  PermissionMatrix,
  SecuritySettings,
  SecuritySwitch,
  SettableLeadStatus,
  StaffAccess,
} from "./types";
```

- [ ] **Step 2: Add the keys**

In `queryKeys`, replace `  audiences: ["greetings", "audiences"] as const,` with:

```ts
  audiences: ["greetings", "audiences"] as const,
  messages: ["messages", "list"] as const,
  message: (id: string) => ["messages", "detail", id] as const,
  /** Who a message would go to: by the audience as the server keeps it, and whether the text greets by first name. */
  audienceCount: (audience: MessageAudience, needsFirstName: boolean) => ["messages", "count", audience, needsFirstName] as const,
```

- [ ] **Step 3: Let the groups list stay off for a role that can't list groups**

Replace

```ts
export function useGroups() {
  const { groups } = useServices();
  return useQuery({ queryKey: queryKeys.groups, queryFn: () => groups.list() });
}
```

with:

```ts
/** The trips and groups. `enabled: false` for a role that can't list them: the API would refuse it. */
export function useGroups({ enabled = true }: { enabled?: boolean } = {}) {
  const { groups } = useServices();
  return useQuery({ queryKey: queryKeys.groups, queryFn: () => groups.list(), enabled });
}
```

- [ ] **Step 4: Add the message hooks**

Right before the line `// ---- Birthdays ----` add:

```ts
// ---- Custom messages ----

/** While a message is in review, scheduled or going out, it changes on the server: ask again every 10 seconds. */
const MESSAGE_POLL_MS = 10_000;
const MOVING: ReadonlySet<MessageStatus> = new Set<MessageStatus>(["in-review", "scheduled", "sending"]);

/** Every custom message, newest first. Only for people who may see greetings; followed while any of them moves. */
export function useMessages() {
  const { messages } = useServices();
  const enabled = useCan("greetings", "view");
  return useQuery({
    queryKey: queryKeys.messages,
    queryFn: () => messages.list(),
    enabled,
    refetchInterval: (query) => (query.state.data?.some((message) => MOVING.has(message.status)) ? MESSAGE_POLL_MS : false),
  });
}

/** One message, as its editor opens it; followed while it moves. Its route already needs Greetings access. */
export function useMessage(id: string) {
  const { messages } = useServices();
  return useQuery({
    queryKey: queryKeys.message(id),
    queryFn: () => messages.get(id),
    refetchInterval: (query) => (query.state.data && MOVING.has(query.state.data.status) ? MESSAGE_POLL_MS : false),
  });
}

/**
 * Who a message with this audience would go to now, and why the others won't. Of the text, only whether it greets by
 * first name changes the count, so that is all the key holds. The last count stays on screen while the next loads.
 */
export function useAudienceCount(audience: MessageAudience, needsFirstName: boolean, enabled: boolean) {
  const { messages } = useServices();
  const allowed = useCan("greetings", "view");
  const normalized = normalizeAudience(audience);
  return useQuery({
    queryKey: queryKeys.audienceCount(normalized, needsFirstName),
    queryFn: () => messages.count(normalized, needsFirstName ? MESSAGE_TOKENS.firstName : ""),
    enabled: enabled && allowed,
    placeholderData: keepPreviousData,
  });
}

/** After a message changed: the list, the customers' histories and the security log follow. */
const messageQueries = async (client: QueryClient) => {
  await client.invalidateQueries({ queryKey: queryKeys.messages });
  await client.invalidateQueries({ queryKey: ["customers", "messages"] });
  await client.invalidateQueries({ queryKey: queryKeys.audit });
};

/** Opens a new draft; the screen then goes to its editor, which finds it in the cache. */
export function useCreateMessage() {
  const { messages } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: NewMessageInput) => messages.create(input),
    onSuccess: (message) => client.setQueryData(queryKeys.message(message.id), message),
    onSettled: () => messageQueries(client),
  });
}

/** Saves the editor's changes; the editor shows the message as the server saved it. */
export function useUpdateMessage() {
  const { messages } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: MessagePatch }) => messages.update(id, patch),
    onSuccess: (message) => client.setQueryData(queryKeys.message(message.id), message),
    onSettled: () => messageQueries(client),
  });
}

/** Attaches the message's one file, in place of any before it. */
export function useAttachMessageFile() {
  const { messages } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => messages.attach(id, file),
    onSuccess: (message) => client.setQueryData(queryKeys.message(message.id), message),
    onSettled: () => messageQueries(client),
  });
}

/**
 * Deletes a message that isn't approved: it leaves the list at once and comes back if the call fails. Its own query
 * stays: the editor that deleted it moves to the list on success, and a refetch before that would only find it gone.
 */
export function useDeleteMessage() {
  const { messages } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => messages.remove(id),
    onMutate: (id) => changeCached<CustomMessageSummary[]>(client, queryKeys.messages, (list) => list.filter((message) => message.id !== id)),
    onError: (_error, _id, snapshot) => rollBack(client, snapshot),
    onSettled: () => messageQueries(client),
  });
}

/** The send card's steps, named as the service names them. */
export type MessageAction = "submit" | "sendTest" | "approve" | "stop" | "resendFailed";

/** One of the send card's steps; the editor shows the message as it came back. */
export function useMessageAction(action: MessageAction) {
  const { messages } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => messages[action](id),
    onSuccess: (message) => client.setQueryData(queryKeys.message(message.id), message),
    onSettled: () => messageQueries(client),
  });
}

/** Turns messages to a lead's number off or on. The switch moves at once and moves back if the call fails. */
export function useSetLeadOptOut() {
  const { leads } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, optedOut }: { id: string; optedOut: boolean }) => leads.setOptOut(id, optedOut),
    onMutate: ({ id, optedOut }) => changeCached<Lead>(client, queryKeys.lead(id), (lead) => ({ ...lead, messagesOptOut: optedOut })),
    onError: (_error, _variables, snapshot) => rollBack(client, snapshot),
    onSuccess: (lead) => client.setQueryData(queryKeys.lead(lead.id), lead),
    onSettled: async () => {
      // The opt-out belongs to the number: a customer card with the same number, and every count, follow.
      await client.invalidateQueries({ queryKey: queryKeys.audit });
      await client.invalidateQueries({ queryKey: ["messages", "count"] });
      await client.invalidateQueries({ queryKey: ["customers", "detail"] });
    },
  });
}

/** Turns messages to a customer's number off or on, the same way. Her greetings due follow it in her history. */
export function useSetCustomerOptOut() {
  const { customers } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, optedOut }: { id: string; optedOut: boolean }) => customers.setOptOut(id, optedOut),
    onMutate: ({ id, optedOut }) => changeCached<Customer>(client, queryKeys.customer(id), (customer) => ({ ...customer, messagesOptOut: optedOut })),
    onError: (_error, _variables, snapshot) => rollBack(client, snapshot),
    onSuccess: (customer) => client.setQueryData(queryKeys.customer(customer.id), customer),
    onSettled: async (_data, _error, { id }) => {
      await client.invalidateQueries({ queryKey: queryKeys.customerMessages(id) });
      await client.invalidateQueries({ queryKey: queryKeys.audit });
      await client.invalidateQueries({ queryKey: ["messages", "count"] });
      await client.invalidateQueries({ queryKey: ["leads", "detail"] });
    },
  });
}

```

- [ ] **Step 5: No check here**

These hooks have no test of their own (Global Constraints): Task 16 type-checks them with the screens that use them.

- [ ] **Step 6: Commit**

```bash
git add dashboard/src/data/queries.ts
git commit -m "feat(messages): add the hooks for messages, the live count and the opt-out switches

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: The editor's model

Everything the screens decide that isn't layout: the steps, which buttons apply, what the send card warns about, the one-line audience, the draft and what Save sends, and Israel's clock for the date and time fields.

**Files:**
- Create: `dashboard/src/screens/greetings/messages-model.ts`
- Create: `dashboard/src/screens/greetings/messages-model.test.ts`

**Interfaces:**
- Consumes: Task 1's types and rules (`LEAD_STATUSES`, `normalizeAudience`, `sameAudience`, `singleGroupId`); `MessagePatch`; `errorCode` (`greetings-model.ts`); `TIME_ZONE`, `isoDay`, `addDays` (`lib/clock`).
- Produces:
  - `MESSAGE_STEPS` (`["write", "review", "approve", "sending", "sent"]`), `type MessageStepName`, `messageStepIndex(status): number`, `messageSteps(status, labels: Record<MessageStepName, string>, stoppedLabel: string): StepItem[]`.
  - `MESSAGE_TONE: Record<MessageStatus, StatusTone>`, `isOpen(status)`, `canDelete(status)`, `canStop(status)`, `canResend({ status, stats })`.
  - `type SendNotice = "rejected" | "paused" | "disabled" | "not-connected" | "not-sending" | "nobody"`, `sendNotice(message, whatsapp): SendNotice | null`.
  - `interface AudienceWords { allCustomers: string; leads(statuses: string): string; people(count: number): string; nobody: string }`, `audienceLine(audience, groups, words, statusNames): string`.
  - `interface Draft { title; message; isAd; audience; when: "approved" | "at"; day; time }`, `SUGGESTED_TIME`, `draftFrom(message, reference)`, `sendAtOf(draft)`, `patchFrom(draft, saved): MessagePatch`, `rebaseDraft(draft, before, after, reference)`, `type SaveOutcome`, `afterSave(before, after)`.
  - `usesFirstName(text)`, `groupNameMisplaced(text, audience)`, `israelParts(iso)`, `israelMoment(day, time)`, `fileSize(bytes)`, `errorText(errors, error, fallback)`.

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/screens/greetings/messages-model.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { COPY } from "../../content/copy";
import { ApiError } from "../../data/http/client";
import { EMPTY_AUDIENCE } from "../../data/rules";
import type { CustomMessage, MessageAudience, MessageStatus, WhatsAppStatus } from "../../data/types";
import {
  afterSave,
  audienceLine,
  canDelete,
  canResend,
  canStop,
  draftFrom,
  errorText,
  fileSize,
  groupNameMisplaced,
  isOpen,
  israelMoment,
  israelParts,
  messageSteps,
  patchFrom,
  rebaseDraft,
  sendNotice,
  usesFirstName,
  type AudienceWords,
} from "./messages-model";

const NOW = new Date("2026-10-28T13:30:00Z");
const CONNECTED: WhatsAppStatus = { connected: true, sending: true, dailyLimit: 250, filesReady: true };
const STATUSES: MessageStatus[] = ["draft", "in-review", "awaiting-approval", "scheduled", "sending", "completed", "stopped"];
const STATUS_NAMES = COPY.he.leadsCopy.status;
const LABELS = { write: "כתיבה", review: "בדיקת WhatsApp", approve: "אישור", sending: "שליחה", sent: "נשלחה" };
// Inline, so this test doesn't wait for Task 8's copy.
const WORDS: AudienceWords = {
  allCustomers: "כל הלקוחות",
  leads: (statuses) => `לידים: ${statuses}`,
  people: (count) => (count === 1 ? "אדם אחד" : `${count} אנשים`),
  nobody: "עוד לא נבחרו נמענים",
};

/** A saved message: a draft that greets by first name, to nobody yet, unless `fields` say otherwise. */
function saved(fields: Partial<CustomMessage> = {}): CustomMessage {
  return {
    id: "m-1",
    title: "עדכון לנוסעים",
    status: "draft",
    stage: "write",
    audience: { ...EMPTY_AUDIENCE, groups: [] },
    sendAt: null,
    savedAt: "2026-10-28T12:00:00.000Z",
    template: null,
    stats: null,
    message: "שלום {שם פרטי}",
    isAd: true,
    ad: { firstLine: "פרסומת", footer: "אור הצדיק. להסרה השיבו הסר" },
    media: null,
    picked: { customers: [], leads: [] },
    groupNameAllowed: false,
    quietUntil: null,
    count: { recipients: 0, leftOut: { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 } },
    rate: { messages: 50, everyMinutes: 10 },
    dailyLimit: 250,
    estimatedDays: 0,
    savedByUserId: "u-me",
    approvedAt: null,
    approvedByUserId: null,
    lastTest: null,
    testedByYou: false,
    stoppedAt: null,
    stoppedByUserId: null,
    filesReady: true,
    ...fields,
  };
}

describe("the messages editor's model", () => {
  it("reads and writes Israel's clock, in winter and in summer", () => {
    expect(israelMoment("2026-12-24", "09:30").toISOString()).toBe("2026-12-24T07:30:00.000Z");
    expect(israelMoment("2026-07-01", "09:30").toISOString()).toBe("2026-07-01T06:30:00.000Z");
    expect(israelParts("2026-12-24T22:15:00.000Z")).toEqual({ day: "2026-12-25", time: "00:15" });
  });

  it("shows the steps done up to the message's own, and a stopped one at sending", () => {
    expect(messageSteps("awaiting-approval", LABELS, "נעצרה").map((step) => step.state)).toEqual(["done", "done", "current", "upcoming", "upcoming"]);
    expect(messageSteps("completed", LABELS, "נעצרה").every((step) => step.state === "done")).toBe(true);
    expect(messageSteps("stopped", LABELS, "נעצרה")[3]).toEqual({ key: "sending", label: "נעצרה", state: "current" });
  });

  it("knows which messages can change, be deleted, be stopped or go again to the ones that failed", () => {
    expect(STATUSES.filter((status) => isOpen(status))).toEqual(["draft", "in-review", "awaiting-approval", "scheduled"]);
    expect(STATUSES.filter((status) => canDelete(status))).toEqual(["draft", "in-review", "awaiting-approval"]);
    expect(STATUSES.filter((status) => canStop(status))).toEqual(["scheduled", "sending"]);
    const stats = { waiting: 0, sent: 10, delivered: 9, read: 5, failed: 1, skipped: 0 };
    expect(canResend({ status: "completed", stats })).toBe(true);
    expect(canResend({ status: "completed", stats: { ...stats, failed: 0 } })).toBe(false);
    expect(canResend({ status: "stopped", stats })).toBe(false);
  });

  it("says what stands in the way of sending", () => {
    const approved = { status: "APPROVED" as const, reason: null };
    expect(sendNotice(saved({ template: { status: "REJECTED", reason: "Spam" } }), CONNECTED)).toBe("rejected");
    expect(sendNotice(saved({ status: "sending", template: { status: "PAUSED", reason: null } }), CONNECTED)).toBe("paused");
    expect(sendNotice(saved({ status: "scheduled", template: { status: "DISABLED", reason: null } }), CONNECTED)).toBe("disabled");
    expect(sendNotice(saved(), { ...CONNECTED, connected: false, sending: false })).toBe("not-connected");
    expect(sendNotice(saved({ status: "scheduled", template: approved }), { ...CONNECTED, sending: false })).toBe("not-sending");
    expect(sendNotice(saved({ status: "awaiting-approval", template: approved }), CONNECTED)).toBe("nobody");
    expect(sendNotice(saved(), CONNECTED)).toBeNull();
  });

  it("names who gets it in one line", () => {
    const audience: MessageAudience = { ...EMPTY_AUDIENCE, groupIds: ["g-1", "g-gone"], leadStatuses: ["new"], customerIds: ["c-1", "c-2"], leadIds: ["l-1"] };
    expect(audienceLine(audience, [{ id: "G-1", name: "אומן · ראש השנה" }], WORDS, STATUS_NAMES)).toBe("אומן · ראש השנה + לידים: חדש + 3 אנשים");
    expect(audienceLine({ ...EMPTY_AUDIENCE, allCustomers: true }, [], WORDS, STATUS_NAMES)).toBe("כל הלקוחות");
    expect(audienceLine(EMPTY_AUDIENCE, [], WORDS, STATUS_NAMES)).toBe("עוד לא נבחרו נמענים");
  });

  it("opens the draft from the saved message, with tomorrow at 10:00 to start a date from", () => {
    expect(draftFrom(saved(), NOW)).toMatchObject({ when: "approved", day: "2026-10-29", time: "10:00" });
    expect(draftFrom(saved({ sendAt: "2026-12-24T07:30:00.000Z" }), NOW)).toMatchObject({ when: "at", day: "2026-12-24", time: "09:30" });
  });

  it("saves only what changed, the text trimmed, and never the title", () => {
    const message = saved();
    const draft = { ...draftFrom(message, NOW), title: "כותרת אחרת", message: " שלום {שם פרטי}, יש עדכון ", when: "at" as const, day: "2026-12-24", time: "09:30" };
    expect(patchFrom(draft, message)).toEqual({ message: "שלום {שם פרטי}, יש עדכון", sendAt: "2026-12-24T07:30:00.000Z" });
    expect(patchFrom(draftFrom(message, NOW), message)).toEqual({});
    const toGroup = { ...draftFrom(message, NOW), audience: { ...EMPTY_AUDIENCE, groupIds: ["G-1"] } };
    expect(patchFrom(toGroup, message)).toEqual({ audience: { ...EMPTY_AUDIENCE, groupIds: ["g-1"] } });
  });

  it("keeps what the person typed when the saved message changes under it, and takes the rest", () => {
    const before = saved();
    const after = saved({ audience: { ...EMPTY_AUDIENCE, groupIds: ["g-1"], groups: [] }, sendAt: "2026-12-24T07:30:00.000Z" });
    const typing = { ...draftFrom(before, NOW), message: "שלום {שם פרטי}, עוד רגע" };
    expect(rebaseDraft(typing, before, after, NOW)).toMatchObject({
      message: "שלום {שם פרטי}, עוד רגע",
      audience: { groupIds: ["g-1"] },
      when: "at",
      day: "2026-12-24",
      time: "09:30",
    });
  });

  it("tells a save that sent the message back a step from one that didn't", () => {
    expect(afterSave({ status: "awaiting-approval" }, { status: "draft" })).toBe("back-to-writing");
    expect(afterSave({ status: "scheduled" }, { status: "awaiting-approval" })).toBe("back-to-approval");
    expect(afterSave({ status: "draft" }, { status: "draft" })).toBe("saved");
  });

  it("knows a text that greets by first name, and a group's name out of place", () => {
    expect(usesFirstName("שלום {שם פרטי}")).toBe(true);
    expect(usesFirstName("שלום לכולם")).toBe(false);
    const text = "עדכון ל{שם הקבוצה}: ההמראה בשמונה.";
    expect(groupNameMisplaced(text, { ...EMPTY_AUDIENCE, groupIds: ["g-1"] })).toBe(false);
    expect(groupNameMisplaced(text, { ...EMPTY_AUDIENCE, groupIds: ["g-1"], leadStatuses: ["new"] })).toBe(true);
  });

  it("writes file sizes the way the limits do, and words a refusal by its code", () => {
    expect(fileSize(412_000)).toBe("402KB");
    expect(fileSize(5 * 1024 * 1024)).toBe("5.0MB");
    expect(fileSize(8)).toBe("1KB");
    const errors = { "empty-file": "הקובץ ריק." };
    expect(errorText(errors, new ApiError(400, "EMPTY_FILE", "EMPTY_FILE"), "לא הצליח")).toBe("הקובץ ריק.");
    expect(errorText(errors, new Error("constructor"), "לא הצליח")).toBe("לא הצליח");
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run src/screens/greetings/messages-model.test.ts`
Expected: FAIL, `Failed to resolve import "./messages-model"`.

- [ ] **Step 3: Write the model**

Create `dashboard/src/screens/greetings/messages-model.ts`:

```ts
import { MESSAGE_TOKENS } from "../../data/messages";
import { LEAD_STATUSES, normalizeAudience, sameAudience, singleGroupId } from "../../data/rules";
import type { MessagePatch } from "../../data/services";
import type { CustomMessage, LeadStatus, MessageAudience, MessageStats, MessageStatus, WhatsAppStatus } from "../../data/types";
import { addDays, isoDay, TIME_ZONE } from "../../lib/clock";
import type { StatusTone } from "../../ui/StatusTag";
import type { StepItem } from "../../ui/Steps";
import { errorCode } from "./greetings-model";

// ---- Steps and statuses ----

/** The steps a message shows, as the spec names them: Write, WhatsApp review, Approve, Sending, Sent. */
export const MESSAGE_STEPS = ["write", "review", "approve", "sending", "sent"] as const;
export type MessageStepName = (typeof MESSAGE_STEPS)[number];

const STEP_AT: Record<MessageStatus, number> = {
  draft: 0,
  "in-review": 1,
  "awaiting-approval": 2,
  scheduled: 3,
  sending: 3,
  stopped: 3,
  completed: 4,
};

/** The message's own step, from 0: what the phone's StageBar marks. */
export function messageStepIndex(status: MessageStatus): number {
  return STEP_AT[status];
}

/** The steps for the pill: earlier ones done, the message's own current, all done once it's sent; a stopped one says so at Sending. */
export function messageSteps(status: MessageStatus, labels: Record<MessageStepName, string>, stoppedLabel: string): StepItem[] {
  const at = messageStepIndex(status);
  return MESSAGE_STEPS.map(
    (key, index): StepItem => ({
      key,
      label: status === "stopped" && index === at ? stoppedLabel : labels[key],
      state: status === "completed" || index < at ? "done" : index === at ? "current" : "upcoming",
    }),
  );
}

/** The holiday greetings' tones: waiting gold, moving taupe, done green, stopped grey. */
export const MESSAGE_TONE: Record<MessageStatus, StatusTone> = {
  draft: "neutral",
  "in-review": "talking",
  "awaiting-approval": "new",
  scheduled: "registered",
  sending: "talking",
  completed: "registered",
  stopped: "irrelevant",
};

/** Before sending starts: the text, file, audience and time can change, and the audience is counted live. */
export function isOpen(status: MessageStatus): boolean {
  return status === "draft" || status === "in-review" || status === "awaiting-approval" || status === "scheduled";
}

/** Not approved yet: it can be deleted. */
export function canDelete(status: MessageStatus): boolean {
  return status === "draft" || status === "in-review" || status === "awaiting-approval";
}

/** Approved and not done: it can be stopped. */
export function canStop(status: MessageStatus): boolean {
  return status === "scheduled" || status === "sending";
}

/** Some sends failed: they can go again (the server leaves out the ones whose failure can't change). */
export function canResend(message: { status: MessageStatus; stats: MessageStats | null }): boolean {
  return (message.status === "sending" || message.status === "completed") && (message.stats?.failed ?? 0) > 0;
}

/** What the send card says when something stands in the way of sending. */
export type SendNotice = "rejected" | "paused" | "disabled" | "not-connected" | "not-sending" | "nobody";

export function sendNotice(message: Pick<CustomMessage, "status" | "template" | "count">, whatsapp: WhatsAppStatus | undefined): SendNotice | null {
  const template = message.template?.status;
  const waiting = message.status === "awaiting-approval" || message.status === "scheduled" || message.status === "sending";
  // Refused; or paused or disabled by Meta before it was approved here, which sends it back to writing.
  if (message.status === "draft" && (template === "REJECTED" || template === "PAUSED" || template === "DISABLED")) return "rejected";
  if (waiting && template === "PAUSED") return "paused";
  if (waiting && template === "DISABLED") return "disabled";
  if (whatsapp && !whatsapp.connected && isOpen(message.status)) return "not-connected";
  if (whatsapp?.connected && !whatsapp.sending && (message.status === "scheduled" || message.status === "sending")) return "not-sending";
  if (message.status === "awaiting-approval" && message.count?.recipients === 0) return "nobody";
  return null;
}

// ---- Who gets it, in one line ----

/** The words audienceLine uses: messagesCopy.audience.words. */
export interface AudienceWords {
  allCustomers: string;
  leads: (statuses: string) => string;
  people: (count: number) => string;
  nobody: string;
}

/**
 * Who a message goes to, in one line: "אומן · ראש השנה + לידים: חדש + 3 אנשים". Groups by name (one deleted since drops
 * out), lead stages by the board's names in the board's order, and the people picked by hand as a count.
 */
export function audienceLine(
  audience: MessageAudience,
  groups: ReadonlyArray<{ id: string; name: string }>,
  words: AudienceWords,
  statusNames: Record<LeadStatus, string>,
): string {
  const names = new Map(groups.map((group) => [group.id.toLowerCase(), group.name]));
  const parts: string[] = [];
  if (audience.allCustomers) parts.push(words.allCustomers);
  for (const id of audience.groupIds) {
    const name = names.get(id.toLowerCase());
    if (name) parts.push(name);
  }
  const statuses = LEAD_STATUSES.filter((status) => audience.leadStatuses.includes(status));
  if (statuses.length > 0) parts.push(words.leads(statuses.map((status) => statusNames[status]).join(", ")));
  const people = audience.customerIds.length + audience.leadIds.length;
  if (people > 0) parts.push(words.people(people));
  return parts.length > 0 ? parts.join(" + ") : words.nobody;
}

// ---- The editor's draft ----

/** What the editor holds. Save sends the text, the advertisement switch, the audience and the time; the title saves on its own. */
export interface Draft {
  title: string;
  message: string;
  isAd: boolean;
  /** As normalizeAudience keeps it. */
  audience: MessageAudience;
  /** "approved": as soon as it's approved; "at": on `day` at `time`, Israel time. */
  when: "approved" | "at";
  /** YYYY-MM-DD, Israel's calendar. */
  day: string;
  /** HH:MM, Israel's clock. */
  time: string;
}

/** A new date starts from tomorrow at this time. */
export const SUGGESTED_TIME = "10:00";

export function draftFrom(message: CustomMessage, reference: Date): Draft {
  const at = message.sendAt ? israelParts(message.sendAt) : { day: isoDay(addDays(reference, 1)), time: SUGGESTED_TIME };
  return {
    title: message.title,
    message: message.message,
    isAd: message.isAd,
    audience: normalizeAudience(message.audience),
    when: message.sendAt ? "at" : "approved",
    day: at.day,
    time: at.time,
  };
}

/** The draft's time as the API takes it; null is "as soon as it's approved". */
export function sendAtOf(draft: Draft): string | null {
  return draft.when === "at" ? israelMoment(draft.day, draft.time).toISOString() : null;
}

const sameTime = (a: string | null, b: string | null) => (a === null || b === null ? a === b : new Date(a).getTime() === new Date(b).getTime());

/** What Save sends: only what changed from the saved message, the text trimmed. Never the title: it saves on its own. */
export function patchFrom(draft: Draft, saved: CustomMessage): MessagePatch {
  const patch: MessagePatch = {};
  const message = draft.message.trim();
  if (message !== saved.message.trim()) patch.message = message;
  if (draft.isAd !== saved.isAd) patch.isAd = draft.isAd;
  if (!sameAudience(draft.audience, saved.audience)) patch.audience = normalizeAudience(draft.audience);
  const sendAt = sendAtOf(draft);
  if (!sameTime(sendAt, saved.sendAt)) patch.sendAt = sendAt;
  return patch;
}

/**
 * The draft after the saved message changed under it (a save, a poll, a step on the send card): what the person hadn't
 * touched follows the new saved message, and what they had stays as they typed it.
 */
export function rebaseDraft(draft: Draft, before: CustomMessage, after: CustomMessage, reference: Date): Draft {
  const was = draftFrom(before, reference);
  const next = draftFrom(after, reference);
  const timeUntouched = draft.when === was.when && (draft.when === "approved" || (draft.day === was.day && draft.time === was.time));
  const clock = timeUntouched ? next : draft;
  return {
    title: draft.title === was.title ? next.title : draft.title,
    message: draft.message === was.message ? next.message : draft.message,
    isAd: draft.isAd === was.isAd ? next.isAd : draft.isAd,
    audience: sameAudience(draft.audience, was.audience) ? next.audience : draft.audience,
    when: clock.when,
    day: clock.day,
    time: clock.time,
  };
}

/** What a save did to the message's step: nothing, back to writing (WhatsApp reviews it again), or back to approval. */
export type SaveOutcome = "saved" | "back-to-writing" | "back-to-approval";

export function afterSave(before: Pick<CustomMessage, "status">, after: Pick<CustomMessage, "status">): SaveOutcome {
  if (before.status !== "draft" && after.status === "draft") return "back-to-writing";
  if (before.status === "scheduled" && after.status === "awaiting-approval") return "back-to-approval";
  return "saved";
}

/** The text greets by first name: people without one are left out. */
export function usesFirstName(text: string): boolean {
  return text.includes(MESSAGE_TOKENS.firstName);
}

/** {שם הקבוצה} in a message that isn't for one trip or group alone: the server refuses it. */
export function groupNameMisplaced(text: string, audience: MessageAudience): boolean {
  return text.includes(MESSAGE_TOKENS.groupName) && singleGroupId(audience) === null;
}

// ---- Israel's clock ----

const PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function partsOf(date: Date): Record<string, string> {
  return Object.fromEntries(PARTS.formatToParts(date).map((part) => [part.type, part.value]));
}

/** A moment as Israel's calendar day and clock: "2026-12-24T22:15:00Z" is { day: "2026-12-25", time: "00:15" }. */
export function israelParts(iso: string): { day: string; time: string } {
  const parts = partsOf(new Date(iso));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** Israel's offset from UTC at `date`, in minutes: 120 in winter, 180 in summer. */
function israelOffset(date: Date): number {
  const parts = partsOf(date);
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return Math.round((wall - Math.floor(date.getTime() / 60_000) * 60_000) / 60_000);
}

/** The moment Israel's clock shows `time` on `day`. Two passes find the offset on either side of a clock change. */
export function israelMoment(day: string, time: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, date, hour, minute);
  let guess = wall - 120 * 60_000;
  for (let pass = 0; pass < 2; pass += 1) guess = wall - israelOffset(new Date(guess)) * 60_000;
  return new Date(guess);
}

// ---- Small words ----

const MB = 1024 * 1024;

/** A file's size the way the limits are written: "402KB", "5.0MB". */
export function fileSize(bytes: number): string {
  return bytes < MB ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / MB).toFixed(1)}MB`;
}

/** The words for a refusal: the API's code ("EMPTY_FILE" is "empty-file") looked up in `errors`, or the fallback. */
export function errorText(errors: Record<string, string>, error: unknown, fallback: string): string {
  const code = errorCode(error);
  return code !== null && Object.hasOwn(errors, code) ? errors[code] : fallback;
}
```

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run src/screens/greetings/messages-model.test.ts`
Expected: PASS, 11 tests.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/screens/greetings/messages-model.ts dashboard/src/screens/greetings/messages-model.test.ts
git commit -m "feat(messages): add the editor's model: steps, notices, the audience line, the draft and Israel's clock

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---


### Task 8: The Messages copy

Every word the new screens show, in Hebrew and English, as `useCopy().messagesCopy`. The small additions to existing copy files (the tab, the rail, the leads bar, the history line, the holiday warning) come with the tasks that use them.

**Files:**
- Create: `dashboard/src/content/messages.he.ts`
- Create: `dashboard/src/content/messages.en.ts`
- Modify: `dashboard/src/content/copy.ts`

**Interfaces:**
- Consumes: `FileProblem` (Task 1, `data/rules.ts`); `LeftOut`, `MediaKind`, `MessageStats`, `MessageStatus` (Task 1, `data/types.ts`); `Widen` (`content/types.ts`).
- Produces: `messagesCopy` in both languages, registered as `Copy["messagesCopy"]`. Its parts: the top-level words (`title`, `soft`, `newMessage`, `defaultTitle(date)`, `leadsTitle(count)`, `createFailed`, `status`, `steps`, `stoppedStep`, `stepsLabel`), `list`, `editor`, `when`, `audience` (with `words`, `count` and `picker`), `media`, `preview`, `send`, `remove`, `errors` (`Record<string, string>`, keyed by `errorCode`'s form of the API's codes) and `optOut`.

- [ ] **Step 1: Write the Hebrew copy**

Create `dashboard/src/content/messages.he.ts`:

```ts
import type { FileProblem } from "../data/rules";
import type { LeftOut, MediaKind, MessageStats, MessageStatus } from "../data/types";

/** Copy for custom messages: the list, the editor and its send card, and the "don't send messages" switch on cards. */
export const messagesCopy = {
  title: "הודעות",
  soft: "הודעות WhatsApp לכמה אנשים בבת אחת",
  newMessage: "הודעה חדשה",
  /** A new message's title until it gets its own, with today's date: "הודעה חדשה · 11.12.2026". */
  defaultTitle: (date: string) => `הודעה חדשה · ${date}`,
  /** The title of a message opened from the leads board for the leads picked there. */
  leadsTitle: (count: number) => (count === 1 ? "הודעה לליד אחד" : `הודעה ל-${count} לידים`),
  createFailed: "לא הצלחנו לפתוח הודעה חדשה. אפשר לנסות שוב.",

  /** A message's step, as a tag. */
  status: {
    draft: "טיוטה",
    "in-review": "בבדיקת WhatsApp",
    "awaiting-approval": "ממתינה לאישור",
    scheduled: "מתוזמנת",
    sending: "בשליחה",
    completed: "נשלחה",
    stopped: "נעצרה",
  } satisfies Record<MessageStatus, string>,

  /** The steps above the editor (MESSAGE_STEPS). */
  steps: {
    write: "כתיבה",
    review: "בדיקת WhatsApp",
    approve: "אישור",
    sending: "שליחה",
    sent: "נשלחה",
  },
  /** The Sending step of a message that was stopped. */
  stoppedStep: "נעצרה",
  stepsLabel: "שלבי ההודעה",

  list: {
    label: "ההודעות",
    columns: {
      title: "כותרת",
      audience: "למי",
      status: "שלב",
      results: "תוצאות",
      actions: "פעולות",
    },
    /** Once it goes out: "נשלחו 120 · נקראו 80 · לא נשלחו 3". */
    results: (sent: string, read: string, failed: string) => `נשלחו ${sent} · נקראו ${read} · לא נשלחו ${failed}`,
    goesAt: (date: string, time: string) => `תצא ב-${date} · ${time}`,
    notYet: "עוד לא יצאה",
    empty: "עוד אין הודעות. הודעה חדשה נפתחת כטיוטה.",
    delete: (title: string) => `מחיקת ${title}`,
  },

  editor: {
    title: "הודעה",
    /** The breadcrumb's label for screen readers. */
    breadcrumb: "מיקום",
    back: "חזרה להודעות",
    backToList: "לכל ההודעות",
    notFound: "ההודעה לא נמצאה. אולי היא נמחקה.",
    titlePart: "כותרת",
    whoPart: "מי מקבל",
    textPart: "ההודעה",
    whenPart: "מתי",
    titleLabel: "כותרת ההודעה",
    titleNote: "רק המשרד רואה את הכותרת.",
    titleSaved: "הכותרת נשמרה",
    titleEmpty: "צריך כותרת, עד 80 תווים.",
    titleFailed: "הכותרת לא נשמרה. אפשר לנסות שוב.",
    textLabel: "נוסח ההודעה",
    textPlaceholder: "כאן כותבים את ההודעה",
    tokens: { firstName: "שם פרטי", groupName: "שם הקבוצה" },
    length: (count: string, limit: string) => `${count} מתוך ${limit} תווים`,
    groupNameMisplaced: "את שם הקבוצה אפשר לשים רק בהודעה לטיסה או לקבוצה אחת, בלי נמענים נוספים.",
    /** The advertisement switch. */
    ad: {
      label: "פרסומת",
      note: "בראש ההודעה תופיע השורה פרסומת, ובסופה השולח ואיך מסירים את עצמם מהרשימה. מכבים רק בעדכון ענייני, כמו שעת טיסה לנוסעים בה.",
    },
    save: "שמירה",
    saved: "השינויים נשמרו",
    savedBackToWriting: "השינויים נשמרו. ההודעה חזרה לכתיבה, ו-WhatsApp יבדוק אותה שוב.",
    savedBackToApproval: "השינויים נשמרו. ההודעה חזרה לאישור.",
    saveFailed: "השינויים לא נשמרו. אפשר לנסות שוב.",
    unsaved: "יש שינויים שלא נשמרו",
    allSaved: (relative: string) => `נשמר ${relative}`,
    locked: "רק משתמשים עם הרשאה מלאה לברכות כותבים ושולחים הודעות.",
    closed: "ההודעה כבר יצאה לדרך, ולכן אי אפשר לשנות אותה.",
  },

  when: {
    label: "מתי שולחים",
    approved: "ברגע שתאושר",
    at: "בתאריך ושעה",
    day: "תאריך",
    time: "שעה",
    quietNote:
      "לא שולחים בין 22:00 ל-08:00, משישי ב-13:00 עד שבת ב-21:00, ומ-13:00 בערב חג עד 21:00 ביומו האחרון. מועד שנופל בזמן כזה מחכה עד שהוא נגמר.",
    quietUntil: (date: string, time: string) => `השליחה תתחיל ב-${date} · ${time}, כשייגמר הזמן שבו לא שולחים.`,
  },

  audience: {
    allCustomers: "כל הלקוחות",
    groups: "טיסות וקבוצות",
    noGroups: "אין טיסות או קבוצות פעילות.",
    groupsFailed: "לא הצלחנו לטעון את הטיסות והקבוצות.",
    groupsLocked: "טיסות וקבוצות פתוחות רק למשתמשים עם הרשאה ללקוחות.",
    leads: "לידים לפי שלב",
    picked: "נבחרו ידנית",
    remove: (name: string) => `הסרת ${name}`,
    /** Someone picked by hand whose name didn't come with the message. */
    someone: "נמען",
    hiddenPeople: (count: number) => (count === 1 ? "ועוד אדם אחד שהתפקיד שלך לא מציג." : `ועוד ${count} אנשים שהתפקיד שלך לא מציג.`),
    /** Who it goes to, in one line (audienceLine). */
    words: {
      allCustomers: "כל הלקוחות",
      leads: (statuses: string) => `לידים: ${statuses}`,
      people: (count: number) => (count === 1 ? "אדם אחד" : `${count} אנשים`),
      nobody: "עוד לא נבחרו נמענים",
    },
    /** The live count under the audience. */
    count: {
      label: "יקבלו את ההודעה",
      none: "אחרי שבוחרים נמענים, כאן יופיע כמה יקבלו את ההודעה.",
      failed: "לא הצלחנו לספור את הנמענים. אפשר לנסות שוב.",
      leftOutLabel: "לא יקבלו:",
      leftOut: {
        noPhone: (count: string) => `${count} בלי מספר תקין`,
        optedOut: (count: string) => `${count} ביקשו לא לקבל הודעות`,
        noFirstName: (count: string) => `${count} בלי שם פרטי`,
        duplicates: (count: string) => `${count} כבר ברשימה`,
      } satisfies Record<keyof LeftOut, (count: string) => string>,
      days: (days: number) => (days <= 1 ? "השליחה תסתיים ביום אחד." : `השליחה תימשך כ-${days} ימים.`),
      dailyLimit: (limit: string) => `WhatsApp מאפשר לפנות ל-${limit} מספרים ביום.`,
    },
    /** Adding people by hand. */
    picker: {
      label: "חיפוש לקוחות ולידים",
      placeholder: "שם או טלפון",
      keepTyping: "אפשר לחפש לפי שם או טלפון.",
      searching: "מחפשים…",
      failed: "החיפוש לא הצליח. אפשר לנסות שוב.",
      none: (term: string) => `לא נמצאו תוצאות ל״${term}״`,
      customers: "לקוחות",
      leads: "לידים",
      add: (name: string) => `הוספת ${name}`,
      added: (name: string) => `${name} כבר ברשימה`,
    },
  },

  media: {
    attach: "צירוף תמונה, סרטון או PDF",
    replace: "החלפת הקובץ",
    remove: "הסרת הקובץ",
    uploading: "מעלים…",
    limits: "תמונה JPEG או PNG עד 5MB, סרטון MP4 עד 16MB, או PDF עד 16MB. קובץ אחד להודעה.",
    off: "צירוף קבצים עוד לא הופעל. אפשר לשלוח הודעה בלי קובץ.",
    attached: "הקובץ צורף",
    attachedBackToWriting: "הקובץ צורף. ההודעה חזרה לכתיבה, ו-WhatsApp יבדוק אותה שוב.",
    removed: "הקובץ הוסר",
    removedBackToWriting: "הקובץ הוסר. ההודעה חזרה לכתיבה, ו-WhatsApp יבדוק אותה שוב.",
    attachFailed: "הקובץ לא צורף. אפשר לנסות שוב.",
    removeFailed: "הקובץ לא הוסר. אפשר לנסות שוב.",
    problems: {
      type: "אפשר לצרף רק תמונת JPEG או PNG, סרטון MP4 או PDF.",
      empty: "הקובץ ריק.",
      size: "הקובץ גדול מדי: תמונה עד 5MB, סרטון או PDF עד 16MB.",
    } satisfies Record<FileProblem, string>,
    kinds: {
      image: "תמונה",
      video: "סרטון",
      document: "PDF",
    } satisfies Record<MediaKind, string>,
  },

  preview: {
    title: "תצוגה מקדימה",
    /** The first name the preview fills in: made up, the same in both languages because the messages are Hebrew. */
    sampleName: "שרה",
    empty: "הנוסח יופיע כאן",
  },

  /** The send card: review, test, approve, follow it going out, stop, send again. */
  send: {
    title: "שליחה",
    recipients: "נמענים",
    when: "מועד",
    whenApproved: "ברגע שתאושר",
    whenAt: (date: string, time: string) => `${date} · ${time}`,
    rate: "קצב",
    rateValue: (messages: string, minutes: string) => `${messages} הודעות כל ${minutes} דקות`,
    days: "משך משוער",
    daysValue: (days: number) => (days <= 1 ? "יום אחד" : `כ-${days} ימים`),

    submit: "שליחה לבדיקת WhatsApp",
    submitTitle: "לשלוח את ההודעה לבדיקה של WhatsApp?",
    submitBody: "WhatsApp בודק כל הודעה לפני שהיא יוצאת. בדרך כלל התשובה מגיעה תוך דקות, לכל היותר תוך יום.",
    submitConfirm: "שליחה לבדיקה",
    savesFirst: "השינויים שעוד לא נשמרו יישמרו קודם.",
    submitted: "ההודעה נשלחה לבדיקה של WhatsApp",
    reviewedAtOnce: "WhatsApp כבר אישר את ההודעה. אפשר לשלוח בדיקה אלייך.",
    rejectedAtOnce: "WhatsApp לא אישר את ההודעה. הסיבה מופיעה בכרטיס השליחה.",
    submitFailed: "ההודעה לא נשלחה לבדיקה. אפשר לנסות שוב.",
    waiting: "WhatsApp בודק את ההודעה. כשיאשר, אפשר לשלוח בדיקה אלייך ולאשר.",

    test: "שליחת בדיקה אליי",
    testTitle: "לשלוח לך הודעת בדיקה?",
    testBody: "ההודעה תגיע לוואטסאפ שלך עם הקובץ ושורות הפרסומת, בדיוק כמו שהנמענים יראו אותה.",
    testConfirm: "שליחת בדיקה",
    testSent: "הבדיקה נשלחה לוואטסאפ שלך",
    testFailed: "הבדיקה לא נשלחה. אפשר לנסות שוב.",
    needsTest: "לפני האישור צריך לשלוח בדיקה אלייך ולראות שהכול נראה טוב.",
    tested: "הבדיקה יצאה אלייך. אם הכול נראה טוב, אפשר לאשר.",
    saveFirst: "יש שינויים שלא נשמרו. כדאי לשמור אותם קודם.",

    approve: "אישור שליחה",
    approveTitle: (title: string, count: number, formatted: string) =>
      count === 1 ? `לשלוח את ״${title}״ לאדם אחד?` : `לשלוח את ״${title}״ ל-${formatted} אנשים?`,
    approveNow: (rate: string) => `השליחה תתחיל עכשיו, ${rate}.`,
    approveAt: (date: string, time: string, rate: string) => `השליחה תתחיל ב-${date} · ${time}, ${rate}.`,
    approveConfirm: "אישור ושליחה",
    approved: "ההודעה אושרה לשליחה",
    approveFailed: "האישור לא נשמר. אפשר לנסות שוב.",
    approvedNote: (date: string, time: string) => `אושרה. השליחה תתחיל ב-${date} · ${time}.`,

    stop: "עצירת השליחה",
    stopTitle: "לעצור את השליחה?",
    stopBody: "מי שעוד לא קיבלו את ההודעה לא יקבלו אותה. מה שכבר יצא נשאר.",
    stopConfirm: "עצירה",
    stopped: "השליחה נעצרה",
    stopFailed: "השליחה לא נעצרה. אפשר לנסות שוב.",
    stoppedNote: (date: string, time: string, who: string | null) =>
      who ? `השליחה נעצרה ב-${date} · ${time}, על ידי ${who}.` : `השליחה נעצרה ב-${date} · ${time}.`,

    resend: "שליחה חוזרת למי שלא קיבלו",
    resendTitle: "לשלוח שוב למי שלא קיבלו?",
    resendBody: "ההודעה תצא שוב רק למי שאפשר לנסות שוב. מספרים שאינם בוואטסאפ, שחסמו או שביקשו להסיר לא יקבלו אותה.",
    resendConfirm: "שליחה חוזרת",
    resent: "ההודעה חזרה לתור למי שלא קיבלו",
    resendFailed: "השליחה החוזרת לא הצליחה. אפשר לנסות שוב.",

    stats: {
      waiting: "ממתינות",
      sent: "נשלחו",
      delivered: "נמסרו",
      read: "נקראו",
      failed: "לא נשלחו",
      skipped: "לא יצאו",
    } satisfies Record<keyof MessageStats, string>,

    /** What stands in the way of sending (sendNotice). */
    notConnected: "WhatsApp עוד לא מחובר למערכת. אפשר לכתוב ולשמור הודעות, ולשלוח אותן לבדיקה כשהחיבור יופעל.",
    notSending: "WhatsApp מחובר, אבל השליחה עדיין כבויה. הודעה שאושרה תצא כשהשליחה תופעל.",
    rejected: (reason: string | null) =>
      reason ? `WhatsApp לא אישר את ההודעה (${reason}). אפשר לתקן ולשלוח שוב.` : "WhatsApp לא אישר את ההודעה. אפשר לתקן ולשלוח שוב.",
    paused: "WhatsApp השהה את ההודעה, ובינתיים היא לא יוצאת. אם WhatsApp יאשר אותה שוב, השליחה תמשיך.",
    disabled: "WhatsApp השבית את ההודעה, והיא לא תצא. אפשר לעצור את השליחה ולכתוב הודעה חדשה.",
    nobody: "אף אחד לא יקבל את ההודעה כרגע. כדאי לבדוק את הנמענים.",
    locked: "רק משתמשים עם הרשאה מלאה לברכות שולחים, מאשרים ועוצרים הודעות.",
  },

  remove: {
    button: "מחיקה",
    title: (title: string) => `למחוק את ״${title}״?`,
    body: "ההודעה והקובץ שלה יימחקו, ואי אפשר לבטל את זה.",
    confirm: "מחיקה",
    done: (title: string) => `״${title}״ נמחקה`,
    failed: "ההודעה לא נמחקה. אפשר לנסות שוב.",
  },

  /** The API's refusals, by code as errorCode words them ("MESSAGE_SENT" is "message-sent"). */
  errors: {
    "message-sent": "ההודעה כבר יצאה לדרך, ולכן אי אפשר לשנות אותה.",
    "send-time-passed": "המועד שנבחר כבר עבר. כדאי לבחור מועד מאוחר יותר.",
    "placeholder-not-allowed": "את שם הקבוצה אפשר לשים רק בהודעה לטיסה או לקבוצה אחת, בלי נמענים נוספים.",
    "whatsapp-not-connected": "WhatsApp עוד לא מחובר למערכת.",
    "wrong-stage": "ההודעה כבר בשלב אחר. כדאי לרענן את העמוד.",
    "empty-message": "אי אפשר לשלוח לבדיקה הודעה ריקה.",
    "empty-audience": "אף אחד לא יקבל את ההודעה. כדאי לבחור נמענים.",
    "too-long": "WhatsApp מקבל עד 1,024 תווים בהודעה כזאת, יחד עם שורת הפרסומת.",
    "starts-with-placeholder": "WhatsApp לא מאשר הודעה שמתחילה בשדה כמו {שם פרטי}. כדאי לפתוח במילה, למשל \"שלום {שם פרטי}\".",
    "ends-with-placeholder": "WhatsApp לא מאשר הודעה שמסתיימת בשדה. כדאי לסיים במילה או בסימן, למשל \"!\".",
    "changed-meanwhile": "ההודעה השתנתה בינתיים. כדאי להסתכל עליה שוב.",
    "whatsapp-error": "WhatsApp לא ענה. אפשר לנסות שוב בעוד כמה דקות.",
    "not-reviewed": "WhatsApp עוד לא אישר את ההודעה.",
    "needs-test": "לפני האישור צריך לשלוח בדיקה אלייך.",
    "missing-value": "חסר ערך לאחד השדות בהודעת הבדיקה.",
    "no-test-number": "כדי לקבל בדיקה, צריך להוסיף את מספר הוואטסאפ שלך בפרטים האישיים.",
    "number-not-allowed": "המספר שלך עוד לא פתוח לשליחות בוואטסאפ במערכת.",
    "test-too-soon": "בדיקה יצאה הרגע. אפשר לשלוח עוד אחת בעוד חצי דקה.",
    "test-limit": "היום כבר יצאו 10 בדיקות. אפשר לשלוח עוד מחר.",
    "not-sending": "ההודעה כבר לא בשליחה.",
    "nothing-to-resend": "אין למי לשלוח שוב: מי שלא קיבלו אינם בוואטסאפ, חסמו או ביקשו להסיר.",
    "files-off": "צירוף קבצים עוד לא הופעל.",
    "unsupported-file": "אפשר לצרף רק תמונת JPEG או PNG, סרטון MP4 או PDF.",
    "empty-file": "הקובץ ריק.",
    "file-too-large": "הקובץ גדול מדי: תמונה עד 5MB, סרטון או PDF עד 16MB.",
    "file-not-what-it-says": "הקובץ לא נראה כמו הסוג שלו. כדאי לשמור אותו מחדש ולנסות שוב.",
    "bad-upload": "הקובץ לא הגיע בשלמותו. אפשר לנסות שוב.",
    "cant-delete": "הודעה שאושרה לשליחה כבר אי אפשר למחוק. אפשר לעצור אותה.",
    "no-access": "התפקיד שלך לא מאפשר לשנות את האנשים שנבחרו ידנית.",
    "rate-limited": "יותר מדי פעולות בזמן קצר. אפשר לנסות שוב בעוד דקה.",
  } as Record<string, string>,

  /** The switch on a lead's or a customer's card. */
  optOut: {
    label: "לא לשלוח הודעות",
    on: "המספר לא יקבל הודעות, ברכות לחגים וברכות יום הולדת.",
    off: "המספר מקבל הודעות וברכות.",
    turnedOn: (name: string) => `${name}: לא שולחים הודעות`,
    turnedOff: (name: string) => `${name}: ההודעות חזרו`,
    noNumber: "לליד הזה אין מספר שאפשר לשלוח אליו הודעות.",
    failed: "השינוי לא נשמר. אפשר לנסות שוב.",
    lockedLeads: "רק משתמשים עם הרשאה מלאה ללידים משנים את זה.",
    lockedCustomers: "רק משתמשים עם הרשאה מלאה ללקוחות משנים את זה.",
  },
} as const;
```

- [ ] **Step 2: Write the English copy**

Create `dashboard/src/content/messages.en.ts`:

```ts
import type { messagesCopy as he } from "./messages.he";
import type { Widen } from "./types";

/** "A minute ago" reads "a minute ago" inside a sentence. */
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export const messagesCopy: Widen<typeof he> = {
  title: "Messages",
  soft: "WhatsApp messages to many people at once",
  newMessage: "New message",
  defaultTitle: (date) => `New message · ${date}`,
  leadsTitle: (count) => (count === 1 ? "Message to one lead" : `Message to ${count} leads`),
  createFailed: "The new message didn't open. Please try again.",

  status: {
    draft: "Draft",
    "in-review": "In WhatsApp review",
    "awaiting-approval": "Awaiting approval",
    scheduled: "Scheduled",
    sending: "Sending",
    completed: "Sent",
    stopped: "Stopped",
  },

  steps: {
    write: "Write",
    review: "WhatsApp review",
    approve: "Approve",
    sending: "Sending",
    sent: "Sent",
  },
  stoppedStep: "Stopped",
  stepsLabel: "Message steps",

  list: {
    label: "The messages",
    columns: {
      title: "Title",
      audience: "To",
      status: "Step",
      results: "Results",
      actions: "Actions",
    },
    results: (sent, read, failed) => `${sent} sent · ${read} read · ${failed} not sent`,
    goesAt: (date, time) => `Goes out ${date} · ${time}`,
    notYet: "Not out yet",
    empty: "No messages yet. A new message opens as a draft.",
    delete: (title) => `Delete ${title}`,
  },

  editor: {
    title: "Message",
    breadcrumb: "Location",
    back: "Back to messages",
    backToList: "All messages",
    notFound: "The message wasn't found. Maybe it was deleted.",
    titlePart: "Title",
    whoPart: "Who gets it",
    textPart: "The message",
    whenPart: "When",
    titleLabel: "Message title",
    titleNote: "Only the office sees the title.",
    titleSaved: "Title saved",
    titleEmpty: "It needs a title, up to 80 characters.",
    titleFailed: "The title wasn't saved. Please try again.",
    textLabel: "Message text",
    textPlaceholder: "Write the message here",
    tokens: { firstName: "First name", groupName: "Group name" },
    length: (count, limit) => `${count} of ${limit} characters`,
    groupNameMisplaced: "The group's name only goes in a message to one trip or group, with nobody else.",
    ad: {
      label: "Advertisement",
      note: "The line פרסומת opens the message, and the sender and how to opt out close it. Turn it off only for a plain update, like a flight time for its passengers.",
    },
    save: "Save",
    saved: "Changes saved",
    savedBackToWriting: "Changes saved. The message went back to writing, and WhatsApp will review it again.",
    savedBackToApproval: "Changes saved. The message went back to approval.",
    saveFailed: "The changes weren't saved. Please try again.",
    unsaved: "Unsaved changes",
    allSaved: (relative) => `Saved ${lowerFirst(relative)}`,
    locked: "Only users with full Greetings access write and send messages.",
    closed: "The message is already on its way, so it can't change.",
  },

  when: {
    label: "When to send",
    approved: "As soon as it's approved",
    at: "On a date and time",
    day: "Date",
    time: "Time",
    quietNote:
      "Nothing goes out between 22:00 and 08:00, from Friday 13:00 to Saturday 21:00, or from 13:00 on a holiday eve to 21:00 on its last day. A time that falls in one waits until it ends.",
    quietUntil: (date, time) => `Sending starts ${date} · ${time}, when the quiet time ends.`,
  },

  audience: {
    allCustomers: "All customers",
    groups: "Trips and groups",
    noGroups: "No active trips or groups.",
    groupsFailed: "The trips and groups didn't load.",
    groupsLocked: "Trips and groups are open only to users with Customers access.",
    leads: "Leads by stage",
    picked: "Picked by hand",
    remove: (name) => `Remove ${name}`,
    someone: "Recipient",
    hiddenPeople: (count) => (count === 1 ? "And one more person your role doesn't show." : `And ${count} more people your role doesn't show.`),
    words: {
      allCustomers: "All customers",
      leads: (statuses) => `Leads: ${statuses}`,
      people: (count) => (count === 1 ? "1 person" : `${count} people`),
      nobody: "No recipients picked yet",
    },
    count: {
      label: "Will get the message",
      none: "Once you pick recipients, the number who'll get it shows here.",
      failed: "The recipients weren't counted. Please try again.",
      leftOutLabel: "Won't get it:",
      leftOut: {
        noPhone: (count) => `${count} without a valid number`,
        optedOut: (count) => `${count} asked not to get messages`,
        noFirstName: (count) => `${count} without a first name`,
        duplicates: (count) => `${count} already on the list`,
      },
      days: (days) => (days <= 1 ? "Sending finishes in one day." : `Sending takes about ${days} days.`),
      dailyLimit: (limit) => `WhatsApp lets this number reach ${limit} numbers a day.`,
    },
    picker: {
      label: "Search customers and leads",
      placeholder: "Name or phone",
      keepTyping: "Search by name or phone.",
      searching: "Searching…",
      failed: "The search didn't work. Please try again.",
      none: (term) => `Nothing found for "${term}"`,
      customers: "Customers",
      leads: "Leads",
      add: (name) => `Add ${name}`,
      added: (name) => `${name} is on the list`,
    },
  },

  media: {
    attach: "Attach a picture, video or PDF",
    replace: "Replace the file",
    remove: "Remove the file",
    uploading: "Uploading…",
    limits: "A JPEG or PNG picture up to 5MB, an MP4 video up to 16MB, or a PDF up to 16MB. One file per message.",
    off: "Attaching files isn't on yet. You can send a message without a file.",
    attached: "File attached",
    attachedBackToWriting: "File attached. The message went back to writing, and WhatsApp will review it again.",
    removed: "File removed",
    removedBackToWriting: "File removed. The message went back to writing, and WhatsApp will review it again.",
    attachFailed: "The file wasn't attached. Please try again.",
    removeFailed: "The file wasn't removed. Please try again.",
    problems: {
      type: "Only a JPEG or PNG picture, an MP4 video or a PDF can be attached.",
      empty: "The file is empty.",
      size: "The file is too big: a picture up to 5MB, a video or PDF up to 16MB.",
    },
    kinds: {
      image: "Picture",
      video: "Video",
      document: "PDF",
    },
  },

  preview: {
    title: "Preview",
    sampleName: "שרה",
    empty: "The text shows here",
  },

  send: {
    title: "Sending",
    recipients: "Recipients",
    when: "When",
    whenApproved: "As soon as it's approved",
    whenAt: (date, time) => `${date} · ${time}`,
    rate: "Pace",
    rateValue: (messages, minutes) => `${messages} messages every ${minutes} minutes`,
    days: "About how long",
    daysValue: (days) => (days <= 1 ? "One day" : `About ${days} days`),

    submit: "Send for WhatsApp review",
    submitTitle: "Send the message for WhatsApp's review?",
    submitBody: "WhatsApp reviews every message before it goes out. The answer usually comes within minutes, at most a day.",
    submitConfirm: "Send for review",
    savesFirst: "Unsaved changes are saved first.",
    submitted: "The message went to WhatsApp for review",
    reviewedAtOnce: "WhatsApp already approved the message. You can send yourself a test.",
    rejectedAtOnce: "WhatsApp didn't approve the message. The reason is on the sending card.",
    submitFailed: "The message didn't go for review. Please try again.",
    waiting: "WhatsApp is reviewing the message. Once it approves, you can send yourself a test and approve.",

    test: "Send me a test",
    testTitle: "Send yourself a test?",
    testBody: "The message arrives on your WhatsApp with its file and advertisement lines, exactly as recipients will see it.",
    testConfirm: "Send test",
    testSent: "Test sent to your WhatsApp",
    testFailed: "The test wasn't sent. Please try again.",
    needsTest: "Before approving, send yourself a test and check that it all looks right.",
    tested: "Your test went out. If it all looks right, you can approve.",
    saveFirst: "There are unsaved changes. Save them first.",

    approve: "Approve sending",
    approveTitle: (title, count, formatted) => (count === 1 ? `Send "${title}" to one person?` : `Send "${title}" to ${formatted} people?`),
    approveNow: (rate) => `Sending starts now, ${rate}.`,
    approveAt: (date, time, rate) => `Sending starts ${date} · ${time}, ${rate}.`,
    approveConfirm: "Approve and send",
    approved: "The message is approved for sending",
    approveFailed: "The approval wasn't saved. Please try again.",
    approvedNote: (date, time) => `Approved. Sending starts ${date} · ${time}.`,

    stop: "Stop sending",
    stopTitle: "Stop sending?",
    stopBody: "Anyone who hasn't got the message yet won't get it. What already went out stays.",
    stopConfirm: "Stop",
    stopped: "Sending stopped",
    stopFailed: "Sending didn't stop. Please try again.",
    stoppedNote: (date, time, who) => (who ? `Sending stopped ${date} · ${time}, by ${who}.` : `Sending stopped ${date} · ${time}.`),

    resend: "Send again to those who didn't get it",
    resendTitle: "Send again to those who didn't get it?",
    resendBody:
      "It goes again only to those worth another try. Numbers that aren't on WhatsApp, that blocked it or that asked to opt out won't get it.",
    resendConfirm: "Send again",
    resent: "The message is queued again for those who didn't get it",
    resendFailed: "Sending again didn't work. Please try again.",

    stats: {
      waiting: "Waiting",
      sent: "Sent",
      delivered: "Delivered",
      read: "Read",
      failed: "Not sent",
      skipped: "Didn't go",
    },

    notConnected: "WhatsApp isn't connected yet. You can write and save messages, and send them for review once it's connected.",
    notSending: "WhatsApp is connected, but sending is still off. An approved message goes out once it's on.",
    rejected: (reason) =>
      reason ? `WhatsApp didn't approve the message (${reason}). Fix it and send it again.` : "WhatsApp didn't approve the message. Fix it and send it again.",
    paused: "WhatsApp paused the message, so it isn't going out for now. If WhatsApp approves it again, sending carries on.",
    disabled: "WhatsApp disabled the message, and it won't go out. You can stop sending and write a new message.",
    nobody: "Nobody would get the message right now. Check the recipients.",
    locked: "Only users with full Greetings access send, approve and stop messages.",
  },

  remove: {
    button: "Delete",
    title: (title) => `Delete "${title}"?`,
    body: "The message and its file are deleted, and this can't be undone.",
    confirm: "Delete",
    done: (title) => `"${title}" deleted`,
    failed: "The message wasn't deleted. Please try again.",
  },

  errors: {
    "message-sent": "The message is already on its way, so it can't change.",
    "send-time-passed": "The chosen time has passed. Pick a later one.",
    "placeholder-not-allowed": "The group's name only goes in a message to one trip or group, with nobody else.",
    "whatsapp-not-connected": "WhatsApp isn't connected yet.",
    "wrong-stage": "The message is at another step by now. Refresh the page.",
    "empty-message": "An empty message can't go for review.",
    "empty-audience": "Nobody would get the message. Pick recipients.",
    "too-long": "WhatsApp takes up to 1,024 characters in a message like this, with the advertisement lines.",
    "starts-with-placeholder": "WhatsApp doesn't approve a message that starts with a field like {שם פרטי}. Start with a word, like \"שלום {שם פרטי}\".",
    "ends-with-placeholder": "WhatsApp doesn't approve a message that ends with a field. End with a word or a sign, like \"!\".",
    "changed-meanwhile": "The message changed meanwhile. Take another look at it.",
    "whatsapp-error": "WhatsApp didn't answer. Please try again in a few minutes.",
    "not-reviewed": "WhatsApp hasn't approved the message yet.",
    "needs-test": "Before approving, send yourself a test.",
    "missing-value": "A field in the test message has no value.",
    "no-test-number": "To get a test, add your WhatsApp number in your personal details.",
    "number-not-allowed": "Your number isn't open for WhatsApp sends on the system yet.",
    "test-too-soon": "A test just went out. You can send another in half a minute.",
    "test-limit": "Ten tests went out today. You can send more tomorrow.",
    "not-sending": "The message isn't sending anymore.",
    "nothing-to-resend": "Nobody to send to again: those who didn't get it aren't on WhatsApp, blocked it or asked to opt out.",
    "files-off": "Attaching files isn't on yet.",
    "unsupported-file": "Only a JPEG or PNG picture, an MP4 video or a PDF can be attached.",
    "empty-file": "The file is empty.",
    "file-too-large": "The file is too big: a picture up to 5MB, a video or PDF up to 16MB.",
    "file-not-what-it-says": "The file doesn't look like its type. Save it again and retry.",
    "bad-upload": "The file didn't arrive whole. Please try again.",
    "cant-delete": "A message approved for sending can't be deleted. You can stop it.",
    "no-access": "Your role can't change the people picked by hand.",
    "rate-limited": "Too many actions in a short time. Please try again in a minute.",
  },

  optOut: {
    label: "Don't send messages",
    on: "This number gets no messages, holiday greetings or birthday greetings.",
    off: "This number gets messages and greetings.",
    turnedOn: (name) => `${name}: no messages`,
    turnedOff: (name) => `${name}: messages back on`,
    noNumber: "This lead has no number that can get messages.",
    failed: "The change wasn't saved. Please try again.",
    lockedLeads: "Only users with full Leads access change this.",
    lockedCustomers: "Only users with full Customers access change this.",
  },
};
```

- [ ] **Step 3: Register both in `copy.ts`**

In `dashboard/src/content/copy.ts`:

1. Replace the line `import type { Widen } from "./types";` with:

```ts
import { messagesCopy as messagesEn } from "./messages.en";
import { messagesCopy as messagesHe } from "./messages.he";
import type { Widen } from "./types";
```

2. In the `he` object, replace `  uiCopy: uiHe,` with:

```ts
  uiCopy: uiHe,
  messagesCopy: messagesHe,
```

3. In the `en` object, replace `  uiCopy: uiEn,` with:

```ts
  uiCopy: uiEn,
  messagesCopy: messagesEn,
```

The `en` object is typed `Copy`, so a key missing from `messages.en.ts`, or a function with other parameters, fails the type-check in Task 16.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/content/messages.he.ts dashboard/src/content/messages.en.ts dashboard/src/content/copy.ts
git commit -m "feat(messages): add the Messages copy in Hebrew and English

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: The WhatsApp preview and the file

The preview shows the message as a recipient sees it: the file on top of the bubble, "פרסומת" and the text, and the advertisement's footer. The file field attaches, replaces and removes the message's one file.

**Files:**
- Modify: `dashboard/src/ui/ChatPreview.tsx`
- Modify: `dashboard/src/ui/icons.ts`
- Create: `dashboard/src/screens/greetings/MessagePreview.tsx`
- Create: `dashboard/src/screens/greetings/MediaField.tsx`

**Interfaces:**
- Consumes: `MESSAGE_TOKENS`; `MEDIA_TYPES`, `fileProblem` (Task 1); `useAttachMessageFile`, `useUpdateMessage` (Task 6); `fileSize`, `errorText` (Task 7); `messagesCopy.preview`, `.media`, `.errors` (Task 8).
- Produces:
  - `ChatPreview` takes `header?: ReactNode` (inside the bubble, above the text) and `footer?: string` (small and muted under the text).
  - Icons `attach` and `trash`.
  - `MessagePreview({ text, isAd, ad, media, mediaUrl, groupName, time?, showSender?, className? })`.
  - `MediaField({ message, editable })`.

- [ ] **Step 1: Let the chat bubble hold a file and a footer**

In `dashboard/src/ui/ChatPreview.tsx`:

1. Replace

```tsx
  /** The business name and logo above the bubble. Off on phones. */
  showSender?: boolean;
  className?: string;
}
```

with:

```tsx
  /** The business name and logo above the bubble. Off on phones. */
  showSender?: boolean;
  /** Inside the bubble, above the text: a message's picture, video or file. */
  header?: ReactNode;
  /** Small and muted under the text: an advertisement's sender and how to opt out. */
  footer?: string;
  className?: string;
}
```

2. Replace

```tsx
export function ChatPreview({ text, values = {}, highlightValues = false, time, showSender = true, className }: ChatPreviewProps) {
```

with:

```tsx
export function ChatPreview({ text, values = {}, highlightValues = false, time, showSender = true, header, footer, className }: ChatPreviewProps) {
```

3. Replace

```tsx
      <p className="max-w-[92%] self-start rounded-[18px] rounded-ss-[6px] bg-paper px-3.5 pt-3 pb-2 text-[14.5px] leading-[1.6] whitespace-pre-line text-ink shadow-button">
        {fillTokens(text, values, highlightValues)}
        {time ? <span className="mt-0.5 block text-end text-[11.5px] text-mute">{time}</span> : null}
      </p>
```

with:

```tsx
      <div
        className={cx(
          "max-w-[92%] self-start overflow-hidden rounded-[18px] rounded-ss-[6px] bg-paper text-ink shadow-button",
          // A bubble with a file is as wide as WhatsApp draws it.
          header ? "w-[92%]" : undefined,
        )}
      >
        {header ? <div className="p-1 pb-0">{header}</div> : null}
        <p className="px-3.5 pt-3 pb-2 text-[14.5px] leading-[1.6] whitespace-pre-line">
          {fillTokens(text, values, highlightValues)}
          {footer ? <span className="mt-1 block text-[12.5px] text-mute">{footer}</span> : null}
          {time ? <span className="mt-0.5 block text-end text-[11.5px] text-mute">{time}</span> : null}
        </p>
      </div>
```

The holiday and birthday previews pass neither prop, so they look as before.

- [ ] **Step 2: Add the paperclip and the bin**

In `dashboard/src/ui/icons.ts`, replace the line

```ts
} as const satisfies Record<string, readonly IconShape[]>;
```

with:

```ts
  attach: ["M20.5 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"],
  trash: ["M4 7h16", "M9.5 7V4.5h5V7", "M6 7l1 13h10l1-13", "M10 11v6M14 11v6"],
} as const satisfies Record<string, readonly IconShape[]>;
```

- [ ] **Step 3: Write the preview**

Create `dashboard/src/screens/greetings/MessagePreview.tsx`:

```tsx
import { useCopy } from "../../content/locale";
import { MESSAGE_TOKENS } from "../../data/messages";
import type { MessageMedia } from "../../data/types";
import { ChatPreview } from "../../ui/ChatPreview";
import { Icon } from "../../ui/Icon";
import { Ltr } from "../../ui/Ltr";
import { fileSize } from "./messages-model";

interface MessagePreviewProps {
  text: string;
  isAd: boolean;
  /** The advertisement's two lines, as the server adds them. */
  ad: { firstLine: string; footer: string };
  media: MessageMedia | null;
  /** The file's signed-in address (GET /messages/:id/media); "" shows the file as a tile. */
  mediaUrl: string;
  /** The trip's name for {שם הקבוצה}, when the message goes to one trip or group alone. */
  groupName: string | null;
  /** When it goes out, under the bubble. */
  time?: string;
  /** The business name and logo above the bubble. Off on phones. */
  showSender?: boolean;
  className?: string;
}

/**
 * The message as WhatsApp shows it: the file on top, "פרסומת" and the text with a made-up first name, then the sender
 * and how to opt out. Right to left in English too, because the message is Hebrew.
 */
export function MessagePreview({ text, isAd, ad, media, mediaUrl, groupName, time, showSender = true, className }: MessagePreviewProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.preview;
  const body = text.trim() || copy.empty;
  const values: Record<string, string> = {
    [MESSAGE_TOKENS.firstName]: copy.sampleName,
    ...(groupName ? { [MESSAGE_TOKENS.groupName]: groupName } : {}),
  };
  return (
    <div dir="rtl" className={className}>
      <ChatPreview
        text={isAd ? `${ad.firstLine}\n${body}` : body}
        values={values}
        time={time}
        showSender={showSender}
        header={media ? <MediaTile media={media} url={mediaUrl} /> : undefined}
        footer={isAd ? ad.footer : undefined}
        className="h-full"
      />
    </div>
  );
}

/** The file in the bubble: the picture or the video itself when it can load, otherwise a tile with its name and size. */
function MediaTile({ media, url }: { media: MessageMedia; url: string }) {
  const { messagesCopy } = useCopy();
  if (url && media.kind === "image") {
    return <img src={url} alt={media.fileName} className="max-h-[220px] w-full rounded-[14px] object-cover" />;
  }
  if (url && media.kind === "video") {
    return <video src={url} controls preload="metadata" aria-label={media.fileName} className="max-h-[220px] w-full rounded-[14px] bg-ink" />;
  }
  return (
    <div className="flex items-center gap-2.5 rounded-[14px] bg-sand-light px-3 py-2.5">
      <Icon name="attach" size={18} className="shrink-0 text-gold" />
      <div className="min-w-0">
        <p className="truncate text-small font-medium text-ink">{media.fileName}</p>
        <p className="text-caption text-mute">
          {messagesCopy.media.kinds[media.kind]} · <Ltr>{fileSize(media.sizeBytes)}</Ltr>
        </p>
      </div>
    </div>
  );
}
```

The picture and the video load from the signed-in route `GET /api/dashboard/messages/:id/media?v=<media.id>` (`messages.mediaUrl`), never from the public `/api/media/:token`, whose header stops other sites from loading it. A new file has a new `media.id`, so the address changes and the browser doesn't show the old one.

- [ ] **Step 4: Write the file field**

Create `dashboard/src/screens/greetings/MediaField.tsx`:

```tsx
import { useRef, type ChangeEvent } from "react";
import { useCopy } from "../../content/locale";
import { useAttachMessageFile, useUpdateMessage } from "../../data/queries";
import { fileProblem, MEDIA_TYPES } from "../../data/rules";
import type { CustomMessage } from "../../data/types";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { Ltr } from "../../ui/Ltr";
import { useToast } from "../../ui/toast-context";
import { errorText, fileSize } from "./messages-model";

/** What the file picker offers: the types the server takes. */
const ACCEPT = Object.keys(MEDIA_TYPES).join(",");

interface MediaFieldProps {
  message: CustomMessage;
  /** The message is open and the person may change it. */
  editable: boolean;
}

/**
 * The message's one file: a picture, a video or a PDF. It attaches, or comes off, at once rather than with Save, and a
 * message past writing goes back to it, because WhatsApp reviews the file with the text.
 */
export function MediaField({ message, editable }: MediaFieldProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.media;
  const toast = useToast();
  const attach = useAttachMessageFile();
  const update = useUpdateMessage();
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = attach.isPending || update.isPending;
  const backToWriting = message.status !== "draft";
  const media = message.media;

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Emptied, so choosing the same file again still counts.
    event.target.value = "";
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) {
      toast.show({ message: copy.problems[problem], tone: "warning" });
      return;
    }
    attach.mutate(
      { id: message.id, file },
      {
        onSuccess: () => toast.show({ message: backToWriting ? copy.attachedBackToWriting : copy.attached }),
        onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, copy.attachFailed), tone: "warning" }),
      },
    );
  };

  const remove = () =>
    update.mutate(
      { id: message.id, patch: { removeMedia: true } },
      {
        onSuccess: () => toast.show({ message: backToWriting ? copy.removedBackToWriting : copy.removed }),
        onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, copy.removeFailed), tone: "warning" }),
      },
    );

  if (!media && !editable) return null;
  return (
    <div className="flex flex-col gap-2">
      {media ? (
        <div className="flex items-center gap-3 rounded-inner bg-sand-light px-4 py-3">
          <Icon name="attach" size={18} className="shrink-0 text-gold" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-small font-medium text-ink">{media.fileName}</p>
            <p className="text-caption text-mute">
              {copy.kinds[media.kind]} · <Ltr>{fileSize(media.sizeBytes)}</Ltr>
            </p>
          </div>
          {editable ? (
            <Button variant="outline" size="sm" icon="trash" onClick={remove} disabled={busy}>
              {copy.remove}
            </Button>
          ) : null}
        </div>
      ) : null}
      {editable ? (
        <>
          <input ref={inputRef} type="file" accept={ACCEPT} onChange={pick} tabIndex={-1} aria-hidden="true" className="sr-only" />
          <div>
            <Button variant="outline" size="sm" icon="attach" onClick={() => inputRef.current?.click()} disabled={busy || !message.filesReady}>
              {attach.isPending ? copy.uploading : media ? copy.replace : copy.attach}
            </Button>
          </div>
          <p className="text-caption text-mute">{message.filesReady ? copy.limits : copy.off}</p>
        </>
      ) : null}
    </div>
  );
}
```

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/ui/ChatPreview.tsx dashboard/src/ui/icons.ts dashboard/src/screens/greetings/MessagePreview.tsx dashboard/src/screens/greetings/MediaField.tsx
git commit -m "feat(messages): preview a message with its file and advertisement lines, and attach the file

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Who gets it

The audience part of the editor: all customers, trips and groups, leads by stage, and people found by name or phone, in any mix; then the live count of who gets it and why the others won't.

**Files:**
- Modify: `dashboard/src/ui/Field.tsx`
- Modify: `dashboard/src/ui/states.tsx`
- Create: `dashboard/src/screens/greetings/PeoplePicker.tsx`
- Create: `dashboard/src/screens/greetings/AudienceBuilder.tsx`

**Interfaces:**
- Consumes: `useQuickSearch`, `QUICK_SEARCH_MIN`, `useMaySee`, `useCan` (existing); `useGroups({ enabled })`, `useAudienceCount` (Task 6); `LEAD_STATUSES`, `normalizeAudience`, `isEmptyAudience`, `estimateSendDays` (Task 1); `isOpen` (Task 7); `isCurrentGroup` (`screens/groups/groups.ts`); `useDebouncedValue` (`screens/customers`); `messagesCopy.audience` (Task 8).
- Produces:
  - `Field` takes `onBlur?: () => void` and `disabled?: boolean`.
  - `LockNote({ children, className? })` in `ui/states.tsx`: a small line with a lock, for what a role can't do.
  - `type PickedKind = "customer" | "lead"` and `PeoplePicker({ customerIds, leadIds, onAdd })`.
  - `AudienceBuilder({ audience, onChange, message, needsFirstName, editable })`: `onChange` gets the audience as `normalizeAudience` keeps it.

- [ ] **Step 1: Let a field save when it's left, and show a value it can't change**

In `dashboard/src/ui/Field.tsx`:

1. Replace

```tsx
  spellCheck?: boolean;
  className?: string;
}
```

with:

```tsx
  spellCheck?: boolean;
  /** Runs when the field loses focus, like saving a title. */
  onBlur?: () => void;
  /** Shows the value without letting it change. */
  disabled?: boolean;
  className?: string;
}
```

2. Replace

```tsx
  spellCheck,
  className,
}: FieldProps) {
```

with:

```tsx
  spellCheck,
  onBlur,
  disabled,
  className,
}: FieldProps) {
```

3. Replace

```tsx
        onPaper ? "bg-sand-light" : "bg-white/45 ring-1 ring-inset ring-white/80",
        className,
```

with:

```tsx
        onPaper ? "bg-sand-light" : "bg-white/45 ring-1 ring-inset ring-white/80",
        disabled && "opacity-60",
        className,
```

4. Replace

```tsx
        spellCheck={spellCheck}
```

with:

```tsx
        spellCheck={spellCheck}
        onBlur={onBlur}
        disabled={disabled}
```

- [ ] **Step 2: Add the lock line**

In `dashboard/src/ui/states.tsx`:

1. Replace

```tsx
import { Button } from "./Button";
```

with:

```tsx
import { Button } from "./Button";
import { Icon } from "./Icon";
```

2. Right before the line `/** Soft placeholder block, shaped like the content that is loading. No pulse under Reduce Motion. */` add:

```tsx
/** One short line with a lock, in place of a control the person's role doesn't give them. */
export function LockNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cx("flex items-center gap-1.5 text-caption text-mute", className)}>
      <Icon name="lock" size={14} className="shrink-0" />
      {children}
    </p>
  );
}

```

- [ ] **Step 3: Write the people picker**

Create `dashboard/src/screens/greetings/PeoplePicker.tsx`:

```tsx
import { useId, useState } from "react";
import { useCopy } from "../../content/locale";
import { QUICK_SEARCH_MIN, useQuickSearch } from "../../data/queries";
import type { PickedPerson } from "../../data/types";
import { cx } from "../../lib/cx";
import { formatPhone } from "../../lib/format";
import { Field } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Ltr } from "../../ui/Ltr";
import { useDebouncedValue } from "../customers/useDebouncedValue";

/** Who can be picked by hand. */
export type PickedKind = "customer" | "lead";

/** Results shown of each kind. */
const SHOWN = 5;

interface PeoplePickerProps {
  /** On the message already, lowercase as normalizeAudience keeps them. */
  customerIds: ReadonlySet<string>;
  leadIds: ReadonlySet<string>;
  onAdd: (kind: PickedKind, person: PickedPerson) => void;
}

/** Finds customers and leads by name or phone (the top bar's search, in the areas the role opens) to add one by one. */
export function PeoplePicker({ customerIds, leadIds, onAdd }: PeoplePickerProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.audience.picker;
  const [term, setTerm] = useState("");
  const settled = useDebouncedValue(term, 250);
  const search = useQuickSearch(settled);
  const typed = term.trim();
  const shown = typed.length >= QUICK_SEARCH_MIN;

  const customers: PickedPerson[] = (search.customers?.items ?? []).slice(0, SHOWN).map((customer) => ({
    id: customer.id,
    name: `${customer.firstName} ${customer.lastName}`.trim(),
    phone: customer.phone,
  }));
  const leads: PickedPerson[] = (search.leads ?? [])
    .filter((lead) => !lead.archived)
    .slice(0, SHOWN)
    .map((lead) => ({ id: lead.id, name: lead.name, phone: lead.phone }));
  const found = customers.length + leads.length > 0;
  const waiting = settled.trim() !== typed || search.loading;
  const status = !shown ? copy.keepTyping : search.failed ? copy.failed : found ? "" : waiting ? copy.searching : copy.none(typed);

  return (
    <div className="flex flex-col gap-2">
      <Field
        label={copy.label}
        icon="search"
        name="message-people"
        type="search"
        placeholder={copy.placeholder}
        autoComplete="off"
        size="sm"
        onPaper
        value={term}
        onChange={setTerm}
      />
      <p aria-live="polite" className="min-h-5 text-caption text-mute">
        {status}
      </p>
      {shown ? (
        <>
          <ResultGroup title={copy.customers} kind="customer" people={customers} picked={customerIds} onAdd={onAdd} />
          <ResultGroup title={copy.leads} kind="lead" people={leads} picked={leadIds} onAdd={onAdd} />
        </>
      ) : null}
    </div>
  );
}

interface ResultGroupProps {
  title: string;
  kind: PickedKind;
  people: PickedPerson[];
  picked: ReadonlySet<string>;
  onAdd: (kind: PickedKind, person: PickedPerson) => void;
}

/** One kind of result: its heading, and a row per person that adds them, or says they're on the list. */
function ResultGroup({ title, kind, people, picked, onAdd }: ResultGroupProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.audience.picker;
  const titleId = useId();
  if (people.length === 0) return null;
  return (
    <div role="group" aria-labelledby={titleId} className="flex flex-col gap-0.5">
      <p id={titleId} className="px-2 text-caption font-medium text-mute">
        {title}
      </p>
      <ul className="flex flex-col">
        {people.map((person) => {
          const added = picked.has(person.id.toLowerCase());
          return (
            <li key={person.id}>
              <button
                type="button"
                disabled={added}
                aria-label={added ? copy.added(person.name) : copy.add(person.name)}
                onClick={() => onAdd(kind, person)}
                className="flex w-full items-center gap-3 rounded-inner px-2 py-2 text-start transition-colors enabled:hover:bg-sand-light"
              >
                <span aria-hidden="true" className={cx("grid size-7 shrink-0 place-items-center rounded-full", added ? "bg-ink text-cream" : "bg-sand-light text-ink")}>
                  <Icon name={added ? "check" : "plus"} size={14} />
                </span>
                <span className="min-w-0 flex-1 truncate text-small text-ink">{person.name}</span>
                {person.phone ? (
                  <span className="shrink-0 text-caption text-mute">
                    <Ltr>{formatPhone(person.phone)}</Ltr>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
```

- [ ] **Step 4: Write the audience part**

Create `dashboard/src/screens/greetings/AudienceBuilder.tsx`:

```tsx
import { motion } from "motion/react";
import { useId, useState, type ReactNode } from "react";
import { useCopy } from "../../content/locale";
import { useAudienceCount, useCan, useGroups, useMaySee } from "../../data/queries";
import { estimateSendDays, isEmptyAudience, LEAD_STATUSES, normalizeAudience } from "../../data/rules";
import type { CustomMessage, LeftOut, MessageAudience, PickedPerson } from "../../data/types";
import { cx } from "../../lib/cx";
import { formatNumber } from "../../lib/format";
import { PRESS_SCALE, springs } from "../../motion/springs";
import { BigNumber } from "../../ui/BigNumber";
import { Icon } from "../../ui/Icon";
import { LockNote, Skeleton } from "../../ui/states";
import { TextLink } from "../../ui/TextLink";
import { useDebouncedValue } from "../customers/useDebouncedValue";
import { isCurrentGroup } from "../groups/groups";
import { isOpen } from "./messages-model";
import { PeoplePicker, type PickedKind } from "./PeoplePicker";

/** Why people are left out, in the order the count names them. */
const REASONS: ReadonlyArray<keyof LeftOut> = ["noPhone", "optedOut", "noFirstName", "duplicates"];

/** `list` with `item` added, or without it if it was there. */
function toggled<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item];
}

/** A choice that is on or off: all customers, a trip, a lead stage. On is dark with a check, as in ChipGroup. */
function ToggleChip({ on, disabled, onClick, children }: { on: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      whileTap={disabled ? undefined : { scale: PRESS_SCALE }}
      transition={springs.ui}
      className={cx(
        "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-[14px] font-medium whitespace-nowrap transition-colors lg:h-10",
        on ? "bg-ink text-cream" : cx("bg-sand-light text-copy", !disabled && "hover:bg-sand"),
        disabled && "cursor-default",
      )}
    >
      {on ? <Icon name="check" size={14} /> : null}
      {children}
    </motion.button>
  );
}

/** One kind of recipient: its name, then its choices. */
function Choices({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-caption font-medium text-mute">
        {title}
      </p>
      {children}
    </div>
  );
}

/** Someone picked by hand, with a way to take them off. */
function PickedChip({ name, removeLabel, onRemove }: { name: string; removeLabel: string; onRemove?: () => void }) {
  return (
    <span
      className={cx("inline-flex h-10 max-w-full items-center gap-1 rounded-full bg-sand-light text-[14px] font-medium text-copy", onRemove ? "ps-4 pe-1.5" : "px-4")}
    >
      <span className="truncate">{name}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="grid size-7 shrink-0 place-items-center rounded-full text-mute transition-colors hover:bg-sand hover:text-ink"
        >
          <Icon name="close" size={14} />
        </button>
      ) : null}
    </span>
  );
}

interface AudienceBuilderProps {
  /** The draft's audience. */
  audience: MessageAudience;
  /** Gets the new audience as normalizeAudience keeps it. */
  onChange: (audience: MessageAudience) => void;
  /** The saved message: its groups' names, the people picked by hand, its step and the daily limit. */
  message: CustomMessage;
  /** The text greets by first name, so the count leaves out people without one. */
  needsFirstName: boolean;
  editable: boolean;
}

/**
 * Who gets the message: all customers, trips and groups, leads by stage and people picked by hand, in any mix. While
 * the message is open, a count follows the choices: how many get it, once per number, and why the others won't.
 * Groups and people show by name only to roles that see them; the rest is a lock line or a number.
 */
export function AudienceBuilder({ audience, onChange, message, needsFirstName, editable }: AudienceBuilderProps) {
  const { messagesCopy, leadsCopy, states } = useCopy();
  const copy = messagesCopy.audience;
  const seesCustomers = useMaySee("customers");
  const canPickCustomers = useCan("customers", "view");
  const canPickLeads = useCan("leads", "view");
  const groups = useGroups({ enabled: canPickCustomers });
  // People added in this visit, named until the message is saved with them.
  const [added, setAdded] = useState<ReadonlyMap<string, PickedPerson>>(() => new Map());
  // Counted once the choices rest for a moment, not at every click.
  const settled = useDebouncedValue(audience, 400);
  const counting = isOpen(message.status);
  const count = useAudienceCount(settled, needsFirstName, counting && !isEmptyAudience(settled));

  const change = (next: MessageAudience) => onChange(normalizeAudience(next));

  // The current trips and groups and any chosen past one; then the saved message's groups the list doesn't have
  // (all of them, for a role that can't list groups).
  const chosen = new Set(audience.groupIds);
  const listed = (groups.data ?? [])
    .filter((group) => isCurrentGroup(group) || chosen.has(group.id.toLowerCase()))
    .map((group) => ({ id: group.id.toLowerCase(), name: group.shortName || group.name }));
  const listedIds = new Set(listed.map((group) => group.id));
  const groupOptions = [
    ...listed,
    ...message.audience.groups.map((group) => ({ id: group.id.toLowerCase(), name: group.name })).filter((group) => !listedIds.has(group.id)),
  ];

  // People picked by hand: by name where the role sees them, otherwise only as a number.
  const names = new Map<string, PickedPerson>();
  for (const person of message.picked.customers ?? []) names.set(`customer:${person.id.toLowerCase()}`, person);
  for (const person of message.picked.leads ?? []) names.set(`lead:${person.id.toLowerCase()}`, person);
  for (const [key, person] of added) names.set(key, person);
  const picked = [
    ...(message.picked.customers === null ? [] : audience.customerIds.map((id) => ({ kind: "customer" as const, id }))),
    ...(message.picked.leads === null ? [] : audience.leadIds.map((id) => ({ kind: "lead" as const, id }))),
  ];
  const hidden = (message.picked.customers === null ? audience.customerIds.length : 0) + (message.picked.leads === null ? audience.leadIds.length : 0);
  const canAddPeople = editable && (canPickCustomers || canPickLeads);

  const add = (kind: PickedKind, person: PickedPerson) => {
    const id = person.id.toLowerCase();
    setAdded((before) => new Map(before).set(`${kind}:${id}`, person));
    if (kind === "customer") change({ ...audience, customerIds: [...audience.customerIds, id] });
    else change({ ...audience, leadIds: [...audience.leadIds, id] });
  };
  const remove = (kind: PickedKind, id: string) => {
    if (kind === "customer") change({ ...audience, customerIds: audience.customerIds.filter((entry) => entry !== id) });
    else change({ ...audience, leadIds: audience.leadIds.filter((entry) => entry !== id) });
  };

  const counted = count.data;
  // Dimmed while the number on screen is for earlier choices.
  const stale = count.isPlaceholderData || settled !== audience;
  const leftOut = counted
    ? REASONS.filter((reason) => counted.leftOut[reason] > 0).map((reason) => copy.count.leftOut[reason](formatNumber(counted.leftOut[reason])))
    : [];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <ToggleChip on={audience.allCustomers} disabled={!editable} onClick={() => change({ ...audience, allCustomers: !audience.allCustomers })}>
          {copy.allCustomers}
        </ToggleChip>
      </div>

      <Choices title={copy.groups}>
        {groupOptions.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {groupOptions.map((group) => (
              <ToggleChip
                key={group.id}
                on={chosen.has(group.id)}
                disabled={!editable}
                onClick={() => change({ ...audience, groupIds: toggled(audience.groupIds, group.id) })}
              >
                {group.name}
              </ToggleChip>
            ))}
          </div>
        ) : !canPickCustomers ? null : groups.isError ? (
          <p className="text-small text-mute">
            {copy.groupsFailed} <TextLink onClick={() => void groups.refetch()}>{states.retry}</TextLink>
          </p>
        ) : groups.isPending ? (
          <Skeleton className="h-10 w-full max-w-[320px]" />
        ) : (
          <p className="text-small text-mute">{copy.noGroups}</p>
        )}
        {seesCustomers ? null : <LockNote>{copy.groupsLocked}</LockNote>}
      </Choices>

      <Choices title={copy.leads}>
        <div className="flex flex-wrap gap-2">
          {LEAD_STATUSES.map((status) => (
            <ToggleChip
              key={status}
              on={audience.leadStatuses.includes(status)}
              disabled={!editable}
              onClick={() => change({ ...audience, leadStatuses: toggled(audience.leadStatuses, status) })}
            >
              {leadsCopy.status[status]}
            </ToggleChip>
          ))}
        </div>
      </Choices>

      {picked.length > 0 || hidden > 0 || canAddPeople ? (
        <Choices title={copy.picked}>
          {picked.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {picked.map(({ kind, id }) => {
                const name = names.get(`${kind}:${id}`)?.name || copy.someone;
                const removable = editable && (kind === "customer" ? canPickCustomers : canPickLeads);
                return <PickedChip key={`${kind}:${id}`} name={name} removeLabel={copy.remove(name)} onRemove={removable ? () => remove(kind, id) : undefined} />;
              })}
            </div>
          ) : null}
          {hidden > 0 ? <LockNote>{copy.hiddenPeople(hidden)}</LockNote> : null}
          {canAddPeople ? <PeoplePicker customerIds={new Set(audience.customerIds)} leadIds={new Set(audience.leadIds)} onAdd={add} /> : null}
        </Choices>
      ) : null}

      {counting ? (
        <div aria-live="polite" className="rounded-inner bg-sand-light px-4 py-3.5">
          {isEmptyAudience(audience) ? (
            <p className="text-small text-mute">{copy.count.none}</p>
          ) : counted ? (
            <div className={cx("flex flex-col gap-1.5 transition-opacity", stale && "opacity-60")}>
              <div className="flex items-end gap-3">
                <BigNumber value={counted.recipients} size={44} />
                <p className="pb-1 text-small text-mute">{copy.count.label}</p>
              </div>
              {leftOut.length > 0 ? (
                <p className="text-caption text-mute">
                  {copy.count.leftOutLabel} {leftOut.join(" · ")}
                </p>
              ) : null}
              {counted.recipients > 0 ? (
                <p className="text-caption text-mute">
                  {copy.count.days(estimateSendDays(counted.recipients, message.dailyLimit))} {copy.count.dailyLimit(formatNumber(message.dailyLimit))}
                </p>
              ) : null}
            </div>
          ) : count.isError ? (
            <p className="text-small text-mute">
              {copy.count.failed} <TextLink onClick={() => void count.refetch()}>{states.retry}</TextLink>
            </p>
          ) : (
            <Skeleton className="h-12 w-40" />
          )}
        </div>
      ) : null}
    </div>
  );
}
```

Notes for the implementer:
- `onChange` always gets a normalized audience, so the editor's draft compares cleanly with the saved one (`sameAudience`) and `useDebouncedValue` sees a new object only when a choice really changed.
- The groups list is asked for only by roles with Customers access (`GET /groups` refuses the rest). Such a role still sees, and can take off, the groups the saved message names, from `message.audience.groups`.
- Lead stages are not names, so every role that edits messages can pick them.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/ui/Field.tsx dashboard/src/ui/states.tsx dashboard/src/screens/greetings/PeoplePicker.tsx dashboard/src/screens/greetings/AudienceBuilder.tsx
git commit -m "feat(messages): pick who gets a message, with a live count of who will

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: The editor and its send card

The page at `/greetings/messages/:messageId`: the title, who gets it, the text and file, when; the preview and the send card beside them on desktop, under them on phones; deleting a message that isn't approved.

**Files:**
- Create: `dashboard/src/screens/greetings/DeleteMessageDialog.tsx`
- Create: `dashboard/src/screens/greetings/MessageSendCard.tsx`
- Create: `dashboard/src/screens/greetings/MessageEditor.tsx`

**Interfaces:**
- Consumes: Tasks 6–10: `useMessage`, `useUpdateMessage`, `useDeleteMessage`, `useMessageAction`, `useGroups`, `useWhatsAppStatus`, `useCan`, `useMaySee`; the model (`draftFrom`, `rebaseDraft`, `patchFrom`, `afterSave`, `messageSteps`, `messageStepIndex`, `audienceLine`, `sendNotice`, `MESSAGE_TONE`, `isOpen`, `canDelete`, `canStop`, `canResend`, `usesFirstName`, `groupNameMisplaced`, `errorText`); `MessagePreview`, `MediaField`, `AudienceBuilder`, `LockNote`; `useServices().messages.mediaUrl`; `useStaffLookup` (`screens/customers`); `useTextDirection` (`screens/greetings/hooks.ts`); `NotFoundError`.
- Produces:
  - `DeleteMessageDialog({ message: { id, title } | null, onClose, onDeleted? })`, also used by the list in Task 12.
  - `MessageSendCard({ message, dirty, saveChanges: () => Promise<boolean>, phone, className? })`.
  - `MessageEditorScreen()`: the route's element (Task 12).

- [ ] **Step 1: Write the delete dialog**

Create `dashboard/src/screens/greetings/DeleteMessageDialog.tsx`:

```tsx
import { useState } from "react";
import { useCopy } from "../../content/locale";
import { useDeleteMessage } from "../../data/queries";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { useToast } from "../../ui/toast-context";
import { errorText } from "./messages-model";

interface DeleteMessageDialogProps {
  /** The message to delete; null keeps the dialog closed. */
  message: { id: string; title: string } | null;
  onClose: () => void;
  /** After it's gone, like moving from its editor to the list. */
  onDeleted?: () => void;
}

/** Asks before deleting a message that isn't approved yet, then deletes it. */
export function DeleteMessageDialog({ message, onClose, onDeleted }: DeleteMessageDialogProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.remove;
  const toast = useToast();
  const remove = useDeleteMessage();
  // The last message asked about, so its title stays while the dialog closes.
  const [shown, setShown] = useState(message);
  if (message && message !== shown) setShown(message);

  const confirm = () => {
    if (!message) return;
    const { id, title } = message;
    remove.mutate(id, {
      onSuccess: () => {
        toast.show({ message: copy.done(title) });
        onDeleted?.();
      },
      onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, copy.failed), tone: "warning" }),
      onSettled: () => onClose(),
    });
  };

  return (
    <ConfirmDialog
      open={message !== null}
      title={copy.title(shown?.title ?? "")}
      description={copy.body}
      confirmLabel={copy.confirm}
      pending={remove.isPending}
      onCancel={onClose}
      onConfirm={confirm}
    />
  );
}
```

- [ ] **Step 2: Write the send card**

Create `dashboard/src/screens/greetings/MessageSendCard.tsx`:

```tsx
import { useState } from "react";
import { useCopy, useLocale } from "../../content/locale";
import { useCan, useMaySee, useMessage, useMessageAction, useWhatsAppStatus } from "../../data/queries";
import type { CustomMessage } from "../../data/types";
import { cx } from "../../lib/cx";
import { formatDayMonth, formatNumber, formatTime } from "../../lib/format";
import { BigNumber } from "../../ui/BigNumber";
import { Button } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { GooButton } from "../../ui/GooButton";
import { KeyValue, type KeyValueItem } from "../../ui/KeyValue";
import { SectionHeader } from "../../ui/SectionHeader";
import { LockNote } from "../../ui/states";
import { StatusTag } from "../../ui/StatusTag";
import { Surface } from "../../ui/Surface";
import { useToast } from "../../ui/toast-context";
import { useStaffLookup } from "../customers/useStaffLookup";
import { canResend, canStop, errorText, isOpen, MESSAGE_TONE, sendNotice, type SendNotice } from "./messages-model";

type Confirming = "submit" | "test" | "approve" | "stop" | "resend" | null;
type MessageMutation = ReturnType<typeof useMessageAction>;

interface MessageSendCardProps {
  message: CustomMessage;
  /** The editor holds changes that aren't saved. */
  dirty: boolean;
  /** Saves them; false when the save failed (the editor already said why). */
  saveChanges: () => Promise<boolean>;
  phone: boolean;
  className?: string;
}

/**
 * Sending, step by step: WhatsApp's review, a test to yourself, the approval, then the message going out, with a way
 * to stop it or to send it again to the ones it didn't reach. Says what stands in the way, and who stopped it.
 */
export function MessageSendCard({ message, dirty, saveChanges, phone, className }: MessageSendCardProps) {
  const { messagesCopy } = useCopy();
  const { locale } = useLocale();
  const copy = messagesCopy.send;
  const toast = useToast();
  const staff = useStaffLookup();
  const whatsapp = useWhatsAppStatus();
  // The query the editor reads: asked again as the approval opens, so the number it names is fresh.
  const current = useMessage(message.id);
  const canAct = useCan("greetings", "full");
  const maySee = useMaySee("greetings", "full");
  const submit = useMessageAction("submit");
  const sendTest = useMessageAction("sendTest");
  const approve = useMessageAction("approve");
  const stop = useMessageAction("stop");
  const resend = useMessageAction("resendFailed");
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [saving, setSaving] = useState(false);

  const at = (iso: string) => {
    const date = new Date(iso);
    return { date: formatDayMonth(date, locale), time: formatTime(date) };
  };
  const rate = copy.rateValue(formatNumber(message.rate.messages), formatNumber(message.rate.everyMinutes));
  const recipients = message.count?.recipients ?? 0;
  const pending = saving || submit.isPending || sendTest.isPending || approve.isPending || stop.isPending || resend.isPending;
  // When sending really starts: once the quiet time the saved time falls in ends, or at the saved time.
  const startsAt = message.quietUntil ?? message.sendAt;
  const starts = startsAt ? at(startsAt) : null;

  /** Runs one step and says how it went; the dialog closes either way. */
  const run = (mutation: MessageMutation, done: (after: CustomMessage) => string, failed: string) =>
    mutation.mutate(message.id, {
      onSuccess: (after) => toast.show({ message: done(after) }),
      onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, failed), tone: "warning" }),
      onSettled: () => setConfirming(null),
    });

  const ask = (next: Exclude<Confirming, null>) => {
    // The test and the approval go by the saved message, so unsaved changes come first.
    if (dirty && (next === "test" || next === "approve")) {
      toast.show({ message: copy.saveFirst, tone: "warning" });
      return;
    }
    if (next === "approve") void current.refetch();
    setConfirming(next);
  };

  // Unsaved changes are saved first, so WhatsApp reviews what's on screen.
  const confirmSubmit = async () => {
    setSaving(true);
    const ready = !dirty || (await saveChanges());
    setSaving(false);
    if (!ready) {
      setConfirming(null);
      return;
    }
    run(
      submit,
      (after) => (after.status === "awaiting-approval" ? copy.reviewedAtOnce : after.status === "draft" ? copy.rejectedAtOnce : copy.submitted),
      copy.submitFailed,
    );
  };

  const notice = sendNotice(message, whatsapp.data);
  const notices: Record<SendNotice, string> = {
    rejected: copy.rejected(message.template?.reason || null),
    paused: copy.paused,
    disabled: copy.disabled,
    "not-connected": copy.notConnected,
    "not-sending": copy.notSending,
    nobody: copy.nobody,
  };
  const warning = notice !== null && notice !== "not-connected" && notice !== "not-sending";

  const stoppedAt = message.stoppedAt ? at(message.stoppedAt) : null;
  const statusLine =
    message.status === "in-review"
      ? copy.waiting
      : message.status === "scheduled" && starts
        ? copy.approvedNote(starts.date, starts.time)
        : message.status === "stopped" && stoppedAt
          ? copy.stoppedNote(stoppedAt.date, stoppedAt.time, staff(message.stoppedByUserId)?.name ?? null)
          : message.status === "awaiting-approval" && canAct
            ? message.testedByYou
              ? copy.tested
              : copy.needsTest
            : null;

  // Before it goes out: when, how fast and for how long. Once it goes: how the sends stand.
  const stats = message.stats;
  const going = message.status === "sending" || message.status === "completed" || message.status === "stopped";
  const sendAt = message.sendAt ? at(message.sendAt) : null;
  const facts: KeyValueItem[] =
    stats && going
      ? [
          { key: "delivered", label: copy.stats.delivered, value: formatNumber(stats.delivered) },
          { key: "read", label: copy.stats.read, value: formatNumber(stats.read) },
          { key: "failed", label: copy.stats.failed, value: formatNumber(stats.failed) },
          ...(stats.waiting > 0 ? [{ key: "waiting", label: copy.stats.waiting, value: formatNumber(stats.waiting) }] : []),
          ...(stats.skipped > 0 ? [{ key: "skipped", label: copy.stats.skipped, value: formatNumber(stats.skipped) }] : []),
        ]
      : [
          { key: "when", label: copy.when, value: sendAt ? copy.whenAt(sendAt.date, sendAt.time) : copy.whenApproved },
          { key: "rate", label: copy.rate, value: rate },
          ...(message.estimatedDays !== null && recipients > 0 ? [{ key: "days", label: copy.days, value: copy.daysValue(message.estimatedDays) }] : []),
        ];

  const testable = message.status === "awaiting-approval" || message.status === "scheduled";
  const hasActions = canAct && (message.status === "draft" || testable || canStop(message.status) || canResend(message));
  const locked = !maySee && (isOpen(message.status) || canStop(message.status) || canResend(message));
  const size = phone ? "sm" : "md";

  return (
    <>
      <Surface variant="card" compact={phone} aria-label={copy.title} className={cx("flex flex-col gap-4", className)}>
        <SectionHeader
          title={copy.title}
          trailing={<StatusTag tone={MESSAGE_TONE[message.status]}>{messagesCopy.status[message.status]}</StatusTag>}
          flush
        />
        <div className="flex flex-wrap items-start gap-6">
          <div className="min-w-[120px]">
            <BigNumber value={stats && going ? stats.sent : recipients} size={phone ? 56 : 72} countUp />
            <p className="mt-1.5 text-small text-mute">{stats && going ? copy.stats.sent : copy.recipients}</p>
          </div>
          <KeyValue items={facts} className="min-w-0 flex-1" />
        </div>
        {notice ? <p className={cx("text-small", warning ? "text-status-warning" : "text-mute")}>{notices[notice]}</p> : null}
        {statusLine ? <p className="text-small text-mute">{statusLine}</p> : null}
        {hasActions ? (
          <div className="flex flex-wrap items-center gap-2.5">
            {message.status === "draft" ? (
              <GooButton size={size} onClick={() => ask("submit")} disabled={!(whatsapp.data?.connected ?? false) || pending}>
                {copy.submit}
              </GooButton>
            ) : null}
            {message.status === "awaiting-approval" ? (
              <GooButton size={size} icon="check" onClick={() => ask("approve")} disabled={!message.testedByYou || recipients === 0 || pending}>
                {copy.approve}
              </GooButton>
            ) : null}
            {testable ? (
              <Button variant="outline" size={size} icon="chat" onClick={() => ask("test")} disabled={pending}>
                {copy.test}
              </Button>
            ) : null}
            {canStop(message.status) ? (
              <Button variant="outline" size={size} onClick={() => ask("stop")} disabled={pending}>
                {copy.stop}
              </Button>
            ) : null}
            {canResend(message) ? (
              <Button variant="outline" size={size} onClick={() => ask("resend")} disabled={pending}>
                {copy.resend}
              </Button>
            ) : null}
          </div>
        ) : null}
        {locked ? <LockNote>{copy.locked}</LockNote> : null}
      </Surface>

      <ConfirmDialog
        open={confirming === "submit"}
        title={copy.submitTitle}
        description={
          <>
            <p>{copy.submitBody}</p>
            {dirty ? <p className="mt-2">{copy.savesFirst}</p> : null}
          </>
        }
        confirmLabel={copy.submitConfirm}
        pending={saving || submit.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => void confirmSubmit()}
      />
      <ConfirmDialog
        open={confirming === "test"}
        title={copy.testTitle}
        description={copy.testBody}
        confirmLabel={copy.testConfirm}
        pending={sendTest.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run(sendTest, () => copy.testSent, copy.testFailed)}
      />
      <ConfirmDialog
        open={confirming === "approve"}
        title={copy.approveTitle(message.title, recipients, formatNumber(recipients))}
        description={starts ? copy.approveAt(starts.date, starts.time, rate) : copy.approveNow(rate)}
        confirmLabel={copy.approveConfirm}
        pending={approve.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run(approve, () => copy.approved, copy.approveFailed)}
      />
      <ConfirmDialog
        open={confirming === "stop"}
        title={copy.stopTitle}
        description={copy.stopBody}
        confirmLabel={copy.stopConfirm}
        pending={stop.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run(stop, () => copy.stopped, copy.stopFailed)}
      />
      <ConfirmDialog
        open={confirming === "resend"}
        title={copy.resendTitle}
        description={copy.resendBody}
        confirmLabel={copy.resendConfirm}
        pending={resend.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run(resend, () => copy.resent, copy.resendFailed)}
      />
    </>
  );
}
```

How the steps behave:
- **Submit** (draft only) saves unsaved changes first, then asks for WhatsApp's review. The toast says what came back: the demo and a fast review answer at once (`awaiting-approval`), a refusal lands back in `draft` with the reason in the card.
- **Test** and **Approve** refuse while there are unsaved changes: what goes out is the saved message.
- **Approve** needs this person's own test of the current text, file and advertisement switch (`testedByYou`) and at least one recipient. Opening it asks for the message again, so the dialog's number is fresh.
- **Stop** (scheduled or sending) and **Send again** (some sends failed) confirm first.

- [ ] **Step 3: Write the editor**

Create `dashboard/src/screens/greetings/MessageEditor.tsx`:

```tsx
import { motion } from "motion/react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { PhoneTopBar } from "../../app/phone/PhoneTopBar";
import { useShell } from "../../app/useShell";
import { useCopy, useLocale } from "../../content/locale";
import { MESSAGE_TOKENS } from "../../data/messages";
import { useCan, useGroups, useMaySee, useMessage, useUpdateMessage } from "../../data/queries";
import { MESSAGE_TEXT_LIMIT, MESSAGE_TITLE_LIMIT, singleGroupId } from "../../data/rules";
import { NotFoundError } from "../../data/services";
import { useServices } from "../../data/services-context";
import type { CustomMessage } from "../../data/types";
import { isoDay, now } from "../../lib/clock";
import { cx } from "../../lib/cx";
import { formatDayMonth, formatNumber, formatRelative, formatTime } from "../../lib/format";
import { cardVariants } from "../../motion/variants";
import { Button } from "../../ui/Button";
import { ChipGroup, type ChipOption } from "../../ui/ChipGroup";
import { Field } from "../../ui/Field";
import { Headline } from "../../ui/Headline";
import { IconButton } from "../../ui/IconButton";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { SectionHeader } from "../../ui/SectionHeader";
import { StageBar } from "../../ui/StageBar";
import { EmptyState, ErrorState, LoadingBlock, LockNote } from "../../ui/states";
import { Steps } from "../../ui/Steps";
import { Surface } from "../../ui/Surface";
import { Switch } from "../../ui/Switch";
import { TextArea } from "../../ui/TextArea";
import { TextLink } from "../../ui/TextLink";
import { useToast } from "../../ui/toast-context";
import { AudienceBuilder } from "./AudienceBuilder";
import { DeleteMessageDialog } from "./DeleteMessageDialog";
import { useTextDirection } from "./hooks";
import { MediaField } from "./MediaField";
import { MessagePreview } from "./MessagePreview";
import { MessageSendCard } from "./MessageSendCard";
import {
  afterSave,
  audienceLine,
  canDelete,
  draftFrom,
  errorText,
  groupNameMisplaced,
  isOpen,
  messageStepIndex,
  messageSteps,
  patchFrom,
  rebaseDraft,
  usesFirstName,
  type Draft,
} from "./messages-model";

/** The date and time fields, in the look of the editor's other fields. */
const DATE_INPUT = "h-12 rounded-full bg-sand-light px-4 text-[15px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-60";

/** Desktop: Messages / the message's title, with a way back. Phones have the top bar's back arrow. */
function Breadcrumb({ title }: { title: string | null }) {
  const { messagesCopy: copy } = useCopy();
  return (
    <motion.nav variants={cardVariants} aria-label={copy.editor.breadcrumb} className="flex items-center gap-2.5 text-small">
      <IconButton icon="back" label={copy.editor.back} to="/greetings/messages" size="sm" />
      <TextLink to="/greetings/messages">{copy.title}</TextLink>
      <span aria-hidden="true" className="text-mute">
        /
      </span>
      {title ? (
        <span aria-current="page" className="text-mute">
          {title}
        </span>
      ) : null}
    </motion.nav>
  );
}

/** One part of the editor: its heading, then what it holds. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <SectionHeader id={id} title={title} level={3} flush />
      {children}
    </section>
  );
}

/** A custom message's page, /greetings/messages/:messageId. A page on desktop, a pushed screen on phones. */
export function MessageEditorScreen() {
  const { messageId = "" } = useParams();
  const phone = useShell() === "phone";
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.editor;
  const query = useMessage(messageId);
  const message = query.data;

  return (
    <ScreenFrame>
      {phone ? <PhoneTopBar title={copy.title} /> : <Breadcrumb title={message?.title ?? null} />}
      {query.error instanceof NotFoundError ? (
        <Surface variant="card" compact={phone}>
          <EmptyState
            message={copy.notFound}
            action={
              <Button variant="outline" size="sm" to="/greetings/messages">
                {copy.backToList}
              </Button>
            }
          />
        </Surface>
      ) : message ? (
        <MessageEditor key={message.id} message={message} phone={phone} />
      ) : query.isError ? (
        <Surface variant="card" compact={phone}>
          <ErrorState onRetry={() => void query.refetch()} />
        </Surface>
      ) : (
        <Surface variant="card" compact={phone}>
          <LoadingBlock lines={6} />
        </Surface>
      )}
    </ScreenFrame>
  );
}

interface MessageEditorProps {
  message: CustomMessage;
  phone: boolean;
}

/**
 * The editor. It keeps a draft of what Save sends (the title saves on its own), marks unsaved changes, and carries
 * them over when the saved message changes under it: a save, a step on the send card, a poll.
 */
function MessageEditor({ message, phone }: MessageEditorProps) {
  const { messagesCopy: copy, leadsCopy } = useCopy();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const toast = useToast();
  const { messages } = useServices();
  const canChange = useCan("greetings", "full");
  const maySeeFull = useMaySee("greetings", "full");
  const listsGroups = useCan("customers", "view");
  const groups = useGroups({ enabled: listsGroups });
  const update = useUpdateMessage();
  const rename = useUpdateMessage();
  const fieldRef = useRef<HTMLDivElement>(null);
  useTextDirection(fieldRef, locale);
  const lengthId = useId();
  const [saved, setSaved] = useState(message);
  const [draft, setDraft] = useState(() => draftFrom(message, now()));
  const [deleting, setDeleting] = useState(false);
  // The saved message changed: what wasn't touched follows it, what was stays as typed.
  if (saved !== message) {
    setSaved(message);
    setDraft(rebaseDraft(draft, saved, message, now()));
  }

  const editable = canChange && isOpen(message.status);
  const changes = patchFrom(draft, message);
  const dirty = Object.keys(changes).length > 0;
  const change = (fields: Partial<Draft>) => setDraft((before) => ({ ...before, ...fields }));

  /** Saves the draft's changes and says what that did to the message's step. False when it didn't save. */
  const persist = async (): Promise<boolean> => {
    try {
      const after = await update.mutateAsync({ id: message.id, patch: changes });
      const outcome = afterSave(message, after);
      toast.show({
        message:
          outcome === "back-to-writing" ? copy.editor.savedBackToWriting : outcome === "back-to-approval" ? copy.editor.savedBackToApproval : copy.editor.saved,
      });
      return true;
    } catch (error) {
      toast.show({ message: errorText(copy.errors, error, copy.editor.saveFailed), tone: "warning" });
      return false;
    }
  };

  // The title saves on its own, when the field is left or Enter is pressed.
  const saveTitle = () => {
    const title = draft.title.trim();
    if (!editable || rename.isPending || title === message.title) return;
    if (!title) {
      toast.show({ message: copy.editor.titleEmpty, tone: "warning" });
      change({ title: message.title });
      return;
    }
    rename.mutate(
      { id: message.id, patch: { title } },
      {
        onSuccess: () => toast.show({ message: copy.editor.titleSaved }),
        onError: (error) => toast.show({ message: errorText(copy.errors, error, copy.editor.titleFailed), tone: "warning" }),
      },
    );
  };

  // {שם הקבוצה} in the preview: the one trip's name, from the saved message or the groups list.
  const groupId = singleGroupId(draft.audience);
  const groupName = groupId
    ? ([...message.audience.groups, ...(groups.data ?? [])].find((group) => group.id.toLowerCase() === groupId)?.name ?? null)
    : null;
  const mediaUrl = message.media ? messages.mediaUrl(message.id, message.media.id) : "";
  const soft = audienceLine(message.audience, message.audience.groups, copy.audience.words, leadsCopy.status);
  const steps = messageSteps(message.status, copy.steps, copy.stoppedStep);
  const misplaced = groupNameMisplaced(draft.message, draft.audience);
  const length = draft.message.trim().length;
  // The saved time (or now, for "as soon as it's approved") falls in a quiet time: shown while the time on screen is the saved one.
  const quietAt = changes.sendAt === undefined && message.quietUntil ? new Date(message.quietUntil) : null;
  const lockLine = !isOpen(message.status) ? copy.editor.closed : maySeeFull ? null : copy.editor.locked;
  const tokens = [
    { label: copy.editor.tokens.firstName, token: MESSAGE_TOKENS.firstName },
    ...(groupId ? [{ label: copy.editor.tokens.groupName, token: MESSAGE_TOKENS.groupName }] : []),
  ];
  const whenOptions: ChipOption<Draft["when"]>[] = [
    { value: "approved", label: copy.when.approved },
    { value: "at", label: copy.when.at },
  ];

  const titlePart = (
    <Part title={copy.editor.titlePart}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          saveTitle();
        }}
      >
        <Field
          label={copy.editor.titleLabel}
          icon="edit"
          name="message-title"
          value={draft.title}
          onChange={(title) => change({ title })}
          onBlur={saveTitle}
          maxLength={MESSAGE_TITLE_LIMIT}
          size="sm"
          onPaper
          disabled={!editable}
        />
      </form>
      <p className="text-caption text-mute">{copy.editor.titleNote}</p>
    </Part>
  );

  const whoPart = (
    <Part title={copy.editor.whoPart}>
      <AudienceBuilder
        audience={draft.audience}
        onChange={(audience) => change({ audience })}
        message={message}
        needsFirstName={usesFirstName(draft.message)}
        editable={editable}
      />
    </Part>
  );

  const textPart = (
    <Part title={copy.editor.textPart}>
      <div ref={fieldRef}>
        <TextArea
          label={copy.editor.textLabel}
          name="message-text"
          value={draft.message}
          onChange={(text) => change({ message: text })}
          placeholder={copy.editor.textPlaceholder}
          rows={phone ? 6 : 8}
          onPaper
          tokens={tokens}
          describedBy={lengthId}
          maxLength={MESSAGE_TEXT_LIMIT}
          disabled={!editable}
        />
      </div>
      <p id={lengthId} className={cx("text-caption", length > MESSAGE_TEXT_LIMIT ? "text-status-warning" : "text-mute")}>
        {copy.editor.length(formatNumber(length), formatNumber(MESSAGE_TEXT_LIMIT))}
      </p>
      {misplaced ? <p className="text-small text-status-warning">{copy.editor.groupNameMisplaced}</p> : null}
      <div className="flex items-start justify-between gap-4 rounded-inner bg-sand-light px-4 py-3">
        <div className="min-w-0">
          <p className="text-small font-medium text-ink">{copy.editor.ad.label}</p>
          <p className="text-caption text-mute">{copy.editor.ad.note}</p>
        </div>
        <Switch checked={draft.isAd} onChange={(isAd) => change({ isAd })} label={copy.editor.ad.label} disabled={!editable} />
      </div>
      <MediaField message={message} editable={editable} />
    </Part>
  );

  const whenPart = (
    <Part title={copy.editor.whenPart}>
      <ChipGroup
        id="message-when"
        label={copy.when.label}
        options={whenOptions}
        value={draft.when}
        onChange={(when) => {
          if (editable) change({ when });
        }}
        onPaper
      />
      {draft.when === "at" ? (
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-mute">{copy.when.day}</span>
            <input
              type="date"
              dir="ltr"
              value={draft.day}
              min={isoDay(now())}
              disabled={!editable}
              onChange={(event) => {
                if (event.target.value) change({ day: event.target.value });
              }}
              className={DATE_INPUT}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-mute">{copy.when.time}</span>
            <input
              type="time"
              dir="ltr"
              value={draft.time}
              step={300}
              disabled={!editable}
              onChange={(event) => {
                if (event.target.value) change({ time: event.target.value });
              }}
              className={DATE_INPUT}
            />
          </label>
        </div>
      ) : null}
      {quietAt ? <p className="text-small text-status-warning">{copy.when.quietUntil(formatDayMonth(quietAt, locale), formatTime(quietAt))}</p> : null}
      <p className="text-caption text-mute">{copy.when.quietNote}</p>
    </Part>
  );

  const saveRow = editable ? (
    <motion.div
      variants={cardVariants}
      className={cx("surface-glass flex flex-wrap items-center justify-between gap-3 rounded-inner px-4 py-3", !phone && "sticky bottom-4 z-10")}
    >
      <p className={cx("text-small", dirty ? "font-medium text-ink" : "text-mute")}>
        {dirty ? copy.editor.unsaved : copy.editor.allSaved(formatRelative(new Date(message.savedAt), now(), locale))}
      </p>
      <Button size="sm" onClick={() => void persist()} disabled={!dirty || update.isPending}>
        {copy.editor.save}
      </Button>
    </motion.div>
  ) : lockLine ? (
    <LockNote className="px-1">{lockLine}</LockNote>
  ) : null;

  const preview = (
    <Surface variant="glass" compact={phone} aria-label={copy.preview.title} className="flex flex-col gap-3">
      <SectionHeader title={copy.preview.title} surface="glass" flush />
      <MessagePreview
        text={draft.message}
        isAd={draft.isAd}
        ad={message.ad}
        media={message.media}
        mediaUrl={mediaUrl}
        groupName={groupName}
        time={draft.when === "at" ? draft.time : undefined}
        showSender={!phone}
      />
    </Surface>
  );

  const sendCard = <MessageSendCard message={message} dirty={dirty} saveChanges={persist} phone={phone} />;

  const deleteButton =
    canChange && canDelete(message.status) ? (
      <Button variant="outline" size="sm" icon="trash" onClick={() => setDeleting(true)}>
        {copy.remove.button}
      </Button>
    ) : null;
  const deleteDialog = (
    <DeleteMessageDialog
      message={deleting ? message : null}
      onClose={() => setDeleting(false)}
      onDeleted={() => void navigate("/greetings/messages", { replace: true })}
    />
  );

  if (phone) {
    return (
      <>
        <motion.div variants={cardVariants} className="surface-glass flex flex-col gap-3 rounded-inner px-[18px] py-3.5">
          <Headline title={message.title} soft={soft} size="display-3" />
          <StageBar stages={steps.map((step) => step.label)} current={messageStepIndex(message.status)} surface="glass" />
        </motion.div>
        <Surface variant="card" compact aria-label={copy.editor.title} className="flex flex-col gap-6">
          {titlePart}
          {whoPart}
          {textPart}
        </Surface>
        {preview}
        <Surface variant="card" compact aria-label={copy.editor.whenPart}>
          {whenPart}
        </Surface>
        {saveRow}
        {sendCard}
        {deleteButton ? <div className="flex justify-center">{deleteButton}</div> : null}
        {deleteDialog}
      </>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <Headline title={message.title} soft={soft} size="display-2" />
        <motion.div variants={cardVariants} className="flex flex-wrap items-center justify-end gap-3 pb-1.5">
          {/* A block around the pill, so the pill keeps its own width. */}
          <div>
            <Steps steps={steps} label={copy.stepsLabel} pill />
          </div>
          {deleteButton}
        </motion.div>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-5 lg:col-span-7">
          <Surface variant="card" aria-label={copy.editor.title} className="flex flex-col gap-7">
            {titlePart}
            {whoPart}
            {textPart}
            {whenPart}
          </Surface>
          {saveRow}
        </div>
        <div className="flex flex-col gap-5 lg:sticky lg:top-4 lg:col-span-5">
          {preview}
          {sendCard}
        </div>
      </div>
      {deleteDialog}
    </>
  );
}
```

How the editor behaves:
- **Save** sends what changed of the text (trimmed), the advertisement switch, the audience and the time, in one call. The toast says if that sent the message back to writing (text, switch: WhatsApp reviews it again) or back to approval (audience, time of an approved message).
- **The title** saves on its own when the field is left or Enter is pressed; an emptied title goes back to the saved one.
- **The file** attaches and comes off at once (Task 9), apart from Save.
- **Unsaved changes** survive the 10-second polls and the send card's steps: `rebaseDraft` keeps what was typed and takes the rest from the server.
- **A date** can't be before today (Israel's calendar); the server refuses a time already past (`send-time-passed`). The quiet-time line shows the saved time's real start until the time is changed and saved.
- **Roles:** with Greetings view only, every field is shown and disabled, with one lock line; a message already going out says it can't change.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/screens/greetings/DeleteMessageDialog.tsx dashboard/src/screens/greetings/MessageSendCard.tsx dashboard/src/screens/greetings/MessageEditor.tsx
git commit -m "feat(messages): add the message editor with its preview and send card

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: The Messages list, the tab and the routes

**Files:**
- Modify: `dashboard/src/app/sections.test.ts`
- Modify: `dashboard/src/app/sections.ts`
- Modify: `dashboard/src/content/nav.he.ts`, `dashboard/src/content/nav.en.ts`
- Modify: `dashboard/src/content/greetings.he.ts`, `dashboard/src/content/greetings.en.ts` (the tab)
- Modify: `dashboard/src/screens/greetings/GreetingsSwitch.tsx`
- Create: `dashboard/src/screens/greetings/MessagesScreen.tsx`
- Modify: `dashboard/src/app/routes.tsx`
- Modify: `dashboard/src/app/prefetch.ts`
- Modify: `dashboard/src/app/role-locks.test.tsx`
- Modify: `dashboard/src/app/desktop/Rail.tsx` (one comment)

**Interfaces:**
- Consumes: `useMessages`, `useCreateMessage` (Task 6); `audienceLine`, `canDelete`, `errorText`, `MESSAGE_TONE` (Task 7); `messagesCopy` (Task 8); `DeleteMessageDialog`, `MessageEditorScreen` (Task 11).
- Produces:
  - `DesktopNavKey` and `RailKey` gain `"messages"`; the rail item `{ key: "messages", to: "/greetings/messages", icon: "chat" }` after Birthdays.
  - `isPushedRoute("/greetings/messages/:id")` is true; `parentOf` of it is `/greetings/messages`.
  - Routes `/greetings/messages` (`MessagesScreen`) and `/greetings/messages/:messageId` (`MessageEditorScreen`), both behind `RequireAccess area="greetings"`.
  - `GreetingsSwitch` takes `current: "holidays" | "birthdays" | "messages"`.
  - The rail's warm-up loads the list (`queryKeys.messages`) and the WhatsApp status for roles with Greetings access.

- [ ] **Step 1: Write the failing test**

In `dashboard/src/app/sections.test.ts`:

1. Replace

```ts
import { desktopPageKey, isPushedRoute, parentOf, phoneTabFor } from "./sections";
```

with:

```ts
import { desktopPageKey, isPushedRoute, parentOf, phoneTabFor, railKeyFor } from "./sections";
```

2. Replace

```ts
    expect(isPushedRoute("/groups/g1")).toBe(false);
```

with:

```ts
    expect(isPushedRoute("/groups/g1")).toBe(false);
    expect(isPushedRoute("/greetings/messages/m1")).toBe(true);
    expect(isPushedRoute("/greetings/messages")).toBe(false);
```

3. Replace

```ts
    expect(parentOf("/users")).toBe("/");
```

with:

```ts
    expect(parentOf("/users")).toBe("/");
    expect(parentOf("/greetings/messages/m1")).toBe("/greetings/messages");
```

4. Replace

```ts
    expect(phoneTabFor("/greetings/birthdays")).toBe("greetings");
```

with:

```ts
    expect(phoneTabFor("/greetings/birthdays")).toBe("greetings");
    expect(phoneTabFor("/greetings/messages/m1")).toBe("greetings");
```

5. Replace the file's last lines

```ts
    expect(desktopPageKey("/customers/c1")).toBe("/customers/c1");
  });
});
```

with:

```ts
    expect(desktopPageKey("/customers/c1")).toBe("/customers/c1");
  });

  it("marks Messages on the rail for the list and for one message, which is a page of its own", () => {
    expect(railKeyFor("/greetings/messages")).toBe("messages");
    expect(railKeyFor("/greetings/messages/m1")).toBe("messages");
    expect(railKeyFor("/greetings/birthdays")).toBe("birthdays");
    expect(desktopPageKey("/greetings/messages/m1")).toBe("/greetings/messages/m1");
  });
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `npx vitest run src/app/sections.test.ts`
Expected: FAIL, 3 failed and 2 passed: `isPushedRoute("/greetings/messages/m1")` is false, `parentOf` gives `/`, and `railKeyFor("/greetings/messages")` is null.

- [ ] **Step 3: Add Messages to the sections**

In `dashboard/src/app/sections.ts`:

1. Replace

```ts
export type DesktopNavKey = "overview" | "leads" | "customers" | "groups" | "holidays" | "birthdays";
```

with:

```ts
export type DesktopNavKey = "overview" | "leads" | "customers" | "groups" | "holidays" | "birthdays" | "messages";
```

2. Replace

```ts
  { key: "birthdays", to: "/greetings/birthdays", icon: "cake" },
];
```

with:

```ts
  { key: "birthdays", to: "/greetings/birthdays", icon: "cake" },
  { key: "messages", to: "/greetings/messages", icon: "chat" },
];
```

3. Replace

```ts
/** Phone screens that slide over the one below: details, the account screen and the import. */
export function isPushedRoute(pathname: string): boolean {
  return /^\/(leads|customers)\/[^/]+$/.test(pathname) || pathname === "/users" || pathname === "/import";
}
```

with:

```ts
/** Phone screens that slide over the one below: details (a message's editor too), the account screen and the import. */
export function isPushedRoute(pathname: string): boolean {
  return /^\/(leads|customers)\/[^/]+$/.test(pathname) || /^\/greetings\/messages\/[^/]+$/.test(pathname) || pathname === "/users" || pathname === "/import";
}
```

4. Replace

```ts
  if (pathname.startsWith("/customers/")) return "/customers";
```

with:

```ts
  if (pathname.startsWith("/customers/")) return "/customers";
  if (pathname.startsWith("/greetings/messages/")) return "/greetings/messages";
```

`railKeyFor` already matches `/greetings/messages/…` to the item whose `to` it starts with, `phoneTabFor` already gives `greetings`, and `desktopPageKey` already keeps a message's editor as its own page.

- [ ] **Step 4: Run the test to see it pass**

Run: `npx vitest run src/app/sections.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Name the rail item and the phone switch's third option**

1. In `dashboard/src/content/nav.he.ts`, replace

```ts
    birthdays: "ימי הולדת",
  } satisfies Record<DesktopNavKey, string>,
```

with:

```ts
    birthdays: "ימי הולדת",
    messages: "הודעות",
  } satisfies Record<DesktopNavKey, string>,
```

2. In `dashboard/src/content/nav.en.ts`, replace

```ts
    birthdays: "Birthdays",
  },
  tabs: {
```

with:

```ts
    birthdays: "Birthdays",
    messages: "Messages",
  },
  tabs: {
```

3. In `dashboard/src/content/greetings.he.ts`, replace

```ts
    label: "סוג ברכה",
    holidays: "חגים",
    birthdays: "ימי הולדת",
```

with:

```ts
    label: "סוג ברכה",
    holidays: "חגים",
    birthdays: "ימי הולדת",
    messages: "הודעות",
```

4. In `dashboard/src/content/greetings.en.ts`, replace

```ts
    label: "Greeting type",
    holidays: "Holidays",
    birthdays: "Birthdays",
```

with:

```ts
    label: "Greeting type",
    holidays: "Holidays",
    birthdays: "Birthdays",
    messages: "Messages",
```

5. In `dashboard/src/app/desktop/Rail.tsx`, replace

```tsx
 * The rail on the dark frame at the screen's start edge, as in the reference: the logo, the six sections,
```

with:

```tsx
 * The rail on the dark frame at the screen's start edge, as in the reference: the logo, the seven sections,
```

- [ ] **Step 6: Give the phone switch a third option**

In `dashboard/src/screens/greetings/GreetingsSwitch.tsx`:

1. Replace

```tsx
type GreetingKind = "holidays" | "birthdays";

/** Phones: the ברכות tab's title, and the switch between holidays and birthdays. */
```

with:

```tsx
type GreetingKind = "holidays" | "birthdays" | "messages";

/** Phones: the ברכות tab's title, and the switch between holidays, birthdays and messages. */
```

2. Replace

```tsx
            { value: "birthdays", label: copy.birthdays, to: "/greetings/birthdays" },
```

with:

```tsx
            { value: "birthdays", label: copy.birthdays, to: "/greetings/birthdays" },
            { value: "messages", label: copy.messages, to: "/greetings/messages" },
```

- [ ] **Step 7: Write the list**

Create `dashboard/src/screens/greetings/MessagesScreen.tsx`:

```tsx
import { motion } from "motion/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { PhoneTopBar } from "../../app/phone/PhoneTopBar";
import { useShell } from "../../app/useShell";
import { useCopy, useLocale } from "../../content/locale";
import { useCan, useCreateMessage, useMessages } from "../../data/queries";
import type { CustomMessageSummary } from "../../data/types";
import { now } from "../../lib/clock";
import { formatDate, formatDayMonth, formatNumber, formatTime } from "../../lib/format";
import { cardVariants } from "../../motion/variants";
import { Button } from "../../ui/Button";
import { CARD_PAGE_SIZE, DataTable, type DataColumn } from "../../ui/DataTable";
import { Headline } from "../../ui/Headline";
import { IconButton } from "../../ui/IconButton";
import { ListRow } from "../../ui/ListRow";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { SectionHeader } from "../../ui/SectionHeader";
import { EmptyState, ErrorState, LoadingBlock } from "../../ui/states";
import { StatusTag } from "../../ui/StatusTag";
import { Surface } from "../../ui/Surface";
import { useToast } from "../../ui/toast-context";
import { DeleteMessageDialog } from "./DeleteMessageDialog";
import { GreetingsSwitch } from "./GreetingsSwitch";
import { audienceLine, canDelete, errorText, MESSAGE_TONE } from "./messages-model";

const editorPath = (id: string) => `/greetings/messages/${encodeURIComponent(id)}`;

/** The office's custom messages, newest first: a table on desktop, a list on phones. A new one opens as a draft. */
export function MessagesScreen() {
  const phone = useShell() === "phone";
  const { messagesCopy: copy, leadsCopy } = useCopy();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const toast = useToast();
  const list = useMessages();
  const create = useCreateMessage();
  const canChange = useCan("greetings", "full");
  const [deleting, setDeleting] = useState<CustomMessageSummary | null>(null);
  const messages = list.data;

  const startNew = () =>
    create.mutate(
      { title: copy.defaultTitle(formatDate(now(), locale)) },
      {
        onSuccess: (made) => void navigate(editorPath(made.id)),
        onError: (error) => toast.show({ message: errorText(copy.errors, error, copy.createFailed), tone: "warning" }),
      },
    );

  const audience = (message: CustomMessageSummary) => audienceLine(message.audience, message.audience.groups, copy.audience.words, leadsCopy.status);
  const status = (message: CustomMessageSummary) => <StatusTag tone={MESSAGE_TONE[message.status]}>{copy.status[message.status]}</StatusTag>;
  // Once it goes out, how it went; before, when it goes.
  const results = (message: CustomMessageSummary) => {
    if (message.stats) return copy.list.results(formatNumber(message.stats.sent), formatNumber(message.stats.read), formatNumber(message.stats.failed));
    if (message.sendAt) {
      const at = new Date(message.sendAt);
      return copy.list.goesAt(formatDayMonth(at, locale), formatTime(at));
    }
    return copy.list.notYet;
  };

  const columns: DataColumn<CustomMessageSummary>[] = [
    {
      key: "title",
      header: copy.list.columns.title,
      isRowHeader: true,
      cell: (row) => (
        <Link to={editorPath(row.id)} className="font-medium text-ink underline-offset-3 hover:underline">
          {row.title}
        </Link>
      ),
    },
    { key: "audience", header: copy.list.columns.audience, wrap: true, cell: audience },
    { key: "status", header: copy.list.columns.status, cell: status },
    { key: "results", header: copy.list.columns.results, cell: results },
    {
      key: "actions",
      header: copy.list.columns.actions,
      srOnlyHeader: true,
      align: "end",
      cell: (row) =>
        canChange && canDelete(row.status) ? (
          <IconButton icon="trash" label={copy.list.delete(row.title)} tone="paper" size="sm" onClick={() => setDeleting(row)} />
        ) : null,
    },
  ];

  const newButton = canChange ? (
    <Button variant="outline" size="sm" icon="plus" onClick={startNew} disabled={create.isPending}>
      {copy.newMessage}
    </Button>
  ) : null;

  return (
    <ScreenFrame>
      {phone ? <PhoneTopBar /> : null}
      {phone ? (
        <GreetingsSwitch current="messages" />
      ) : (
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <Headline title={copy.title} soft={copy.soft} size="display" />
          {newButton ? (
            <motion.div variants={cardVariants} className="pb-1.5">
              {newButton}
            </motion.div>
          ) : null}
        </div>
      )}

      <Surface variant="card" compact={phone} aria-label={copy.list.label}>
        <SectionHeader title={copy.list.label} trailing={phone ? newButton : undefined} />
        {list.isPending ? <LoadingBlock lines={5} /> : null}
        {list.isError && messages === undefined ? <ErrorState onRetry={() => void list.refetch()} /> : null}
        {messages && messages.length === 0 ? <EmptyState message={copy.list.empty} /> : null}
        {messages && messages.length > 0 ? (
          phone ? (
            <ul>
              {messages.map((message) => (
                <ListRow
                  key={message.id}
                  as="li"
                  to={editorPath(message.id)}
                  title={message.title}
                  titleEnd={status(message)}
                  description={audience(message)}
                  note={results(message)}
                  chevron
                />
              ))}
            </ul>
          ) : (
            <DataTable
              label={copy.list.label}
              columns={columns}
              rows={messages}
              rowKey={(message) => message.id}
              rowHref={(message) => editorPath(message.id)}
              pageSize={CARD_PAGE_SIZE}
            />
          )
        ) : null}
      </Surface>

      <DeleteMessageDialog message={deleting} onClose={() => setDeleting(null)} />
    </ScreenFrame>
  );
}
```

On phones a message is deleted from its editor; on desktop also from the list. The table's title is a real link for the keyboard, and a click anywhere else on the row opens the editor too; the bin is a button, which the row's click leaves alone.

- [ ] **Step 8: Add the routes**

In `dashboard/src/app/routes.tsx`:

1. Replace

```tsx
import { HolidaysScreen } from "../screens/greetings/HolidaysScreen";
```

with:

```tsx
import { HolidaysScreen } from "../screens/greetings/HolidaysScreen";
import { MessageEditorScreen } from "../screens/greetings/MessageEditor";
import { MessagesScreen } from "../screens/greetings/MessagesScreen";
```

2. Replace

```tsx
const birthdays = <RequireAccess area="greetings"><BirthdaysScreen /></RequireAccess>;
```

with:

```tsx
const birthdays = <RequireAccess area="greetings"><BirthdaysScreen /></RequireAccess>;
const messages = <RequireAccess area="greetings"><MessagesScreen /></RequireAccess>;
```

3. Replace

```tsx
  { path: "/greetings/birthdays", element: birthdays },
  { path: "/users", element: users },
```

with:

```tsx
  { path: "/greetings/birthdays", element: birthdays },
  { path: "/greetings/messages", element: messages },
  { path: "/users", element: users },
```

4. Replace

```tsx
      { path: "greetings/birthdays", element: birthdays },
```

with:

```tsx
      { path: "greetings/birthdays", element: birthdays },
      { path: "greetings/messages", element: messages },
      { path: "greetings/messages/:messageId", element: <RequireAccess area="greetings"><MessageEditorScreen /></RequireAccess> },
```

- [ ] **Step 9: Warm the list with the rail, and spy on it in the role test**

1. In `dashboard/src/app/prefetch.ts`, replace

```ts
function sectionQueries({ overview, leads, customers, groups, greetings, birthdays, users, imports }: Services): Record<RailKey, Prefetch[]> {
```

with:

```ts
function sectionQueries({ overview, leads, customers, groups, greetings, birthdays, messages, users, imports }: Services): Record<RailKey, Prefetch[]> {
```

and replace

```ts
    birthdays: [birthdayOverview, { queryKey: queryKeys.birthdaySettings, queryFn: () => birthdays.settings(), needs: GREETINGS }, whatsapp],
```

with:

```ts
    birthdays: [birthdayOverview, { queryKey: queryKeys.birthdaySettings, queryFn: () => birthdays.settings(), needs: GREETINGS }, whatsapp],
    messages: [{ queryKey: queryKeys.messages, queryFn: () => messages.list(), needs: GREETINGS }, whatsapp],
```

2. In `dashboard/src/app/role-locks.test.tsx`, replace

```tsx
const RAIL: RailKey[] = ["overview", "leads", "customers", "groups", "holidays", "birthdays", "settings"];

/** The calls only some roles get (passports, greetings, birthdays, the access log), as spies over the test services. */
```

with:

```tsx
const RAIL: RailKey[] = ["overview", "leads", "customers", "groups", "holidays", "birthdays", "messages", "settings"];

/** The calls only some roles get (passports, greetings, birthdays, messages, the access log), as spies over the test services. */
```

then replace

```tsx
    birthdaySettings: vi.fn(base.birthdays.settings),
  };
```

with:

```tsx
    birthdaySettings: vi.fn(base.birthdays.settings),
    messages: vi.fn(base.messages.list),
  };
```

and replace

```tsx
    birthdays: { ...base.birthdays, overview: spies.birthdays, settings: spies.birthdaySettings },
  };
```

with:

```tsx
    birthdays: { ...base.birthdays, overview: spies.birthdays, settings: spies.birthdaySettings },
    messages: { ...base.messages, list: spies.messages },
  };
```

The warm-up test then checks that sales (no Greetings) never asks for the list and that an admin does.

- [ ] **Step 10: Run the route tests**

Run: `npx vitest run src/app/sections.test.ts src/app/role-locks.test.tsx`
Expected: PASS, both files.

- [ ] **Step 11: Commit**

```bash
git add dashboard/src/app/sections.ts dashboard/src/app/sections.test.ts dashboard/src/content/nav.he.ts dashboard/src/content/nav.en.ts dashboard/src/content/greetings.he.ts dashboard/src/content/greetings.en.ts dashboard/src/screens/greetings/GreetingsSwitch.tsx dashboard/src/screens/greetings/MessagesScreen.tsx dashboard/src/app/routes.tsx dashboard/src/app/prefetch.ts dashboard/src/app/role-locks.test.tsx dashboard/src/app/desktop/Rail.tsx
git commit -m "feat(messages): add the Messages list, its rail item and phone tab, and the editor's route

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: A message to the leads picked on the board

**Files:**
- Modify: `dashboard/src/screens/leads/LeadsSelectionBar.tsx`
- Modify: `dashboard/src/content/leads.he.ts`, `dashboard/src/content/leads.en.ts`

**Interfaces:**
- Consumes: `useCreateMessage` (Task 6) with `{ title, leadIds }`; `messagesCopy.leadsTitle`, `.createFailed`, `.errors` (Task 8); `errorText` (Task 7).
- Produces: a "שליחת הודעה" button on the picking bar, for roles with full Greetings access. It opens a new message to the picked leads in the editor, and picking stops.

- [ ] **Step 1: Name the button**

1. In `dashboard/src/content/leads.he.ts`, replace

```ts
    tag: "תיוג איש צוות",
```

with:

```ts
    tag: "תיוג איש צוות",
    message: "שליחת הודעה",
```

2. In `dashboard/src/content/leads.en.ts`, replace

```ts
    tag: "Tag a teammate",
```

with:

```ts
    tag: "Tag a teammate",
    message: "Send a message",
```

- [ ] **Step 2: Add the button**

In `dashboard/src/screens/leads/LeadsSelectionBar.tsx`:

1. Replace

```tsx
import { createPortal } from "react-dom";
import { useCopy } from "../../content/locale";
import { useAddNoteToLeads, useUsers } from "../../data/queries";
```

with:

```tsx
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { useCopy } from "../../content/locale";
import { useAddNoteToLeads, useCan, useCreateMessage, useUsers } from "../../data/queries";
```

2. Replace

```tsx
import { useToast } from "../../ui/toast-context";
import { NoteKindPicker } from "./LeadNotes";
```

with:

```tsx
import { useToast } from "../../ui/toast-context";
import { errorText } from "../greetings/messages-model";
import { NoteKindPicker } from "./LeadNotes";
```

3. Replace

```tsx
 * to one column, a button that writes one note tagging someone on all of them, and "סיום". It's drawn on the page's
```

with:

```tsx
 * to one column, a button that writes one note tagging someone on all of them, one that opens a message to them all,
 * and "סיום". It's drawn on the page's
```

4. Replace

```tsx
  const { leadsCopy: copy } = useCopy();
  const moveLeads = useMoveLeads();
```

with:

```tsx
  const { leadsCopy: copy, messagesCopy } = useCopy();
  const moveLeads = useMoveLeads();
  const navigate = useNavigate();
  const toast = useToast();
  const canMessage = useCan("greetings", "full");
  const create = useCreateMessage();
```

5. Replace

```tsx
    } finally {
      setMoving(false);
    }
  };
```

with:

```tsx
    } finally {
      setMoving(false);
    }
  };
  // A new message to the picked leads: picking stops and the editor opens on it.
  const startMessage = () =>
    create.mutate(
      { title: messagesCopy.leadsTitle(count), leadIds: leads.map((lead) => lead.id) },
      {
        onSuccess: (made) => {
          onDone();
          void navigate(`/greetings/messages/${encodeURIComponent(made.id)}`);
        },
        onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, messagesCopy.createFailed), tone: "warning" }),
      },
    );
```

6. Replace

```tsx
      <BarButton onClick={onDone} quiet>
        {copy.select.done}
      </BarButton>
```

with:

```tsx
      {canMessage ? (
        <BarButton icon="chat" disabled={count === 0 || create.isPending} onClick={startMessage}>
          {copy.select.message}
        </BarButton>
      ) : null}
      <BarButton onClick={onDone} quiet>
        {copy.select.done}
      </BarButton>
```

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/screens/leads/LeadsSelectionBar.tsx dashboard/src/content/leads.he.ts dashboard/src/content/leads.en.ts
git commit -m "feat(messages): send a message to the leads picked on the board

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: "Don't send messages" on the cards, and custom messages in a customer's history

**Files:**
- Create: `dashboard/src/screens/shared/OptOutSwitch.tsx`
- Modify: `dashboard/src/screens/leads/LeadDetailParts.tsx`
- Modify: `dashboard/src/screens/leads/LeadSidePanel.tsx`
- Modify: `dashboard/src/screens/leads/LeadPhoneDetail.tsx`
- Modify: `dashboard/src/screens/customers/ProfileCards.tsx`
- Modify: `dashboard/src/screens/customers/CustomerProfileScreen.tsx`
- Modify: `dashboard/src/content/customers.he.ts`, `dashboard/src/content/customers.en.ts`

**Interfaces:**
- Consumes: `useSetLeadOptOut`, `useSetCustomerOptOut` (Task 6); `Lead.messagesOptOut`, `Customer.messagesOptOut`, `CustomerMessage.title` (Task 1); `messagesCopy.optOut` (Task 8); `LockNote` (Task 10); `errorText` (Task 7).
- Produces:
  - `OptOutSwitch({ optedOut: boolean | undefined, onChange, disabled, lockLine: string | null, surface?, className? })`: nothing until the card's own data has the value.
  - `LeadOptOut({ lead, surface })`, exported from `LeadDetailParts.tsx`, under the lead's facts in the side panel and on the phone.
  - `MessagesCard({ customer, compact?, className? })` (was `customerId`): the switch under its title, and custom messages by their title.

- [ ] **Step 1: Write the switch**

Create `dashboard/src/screens/shared/OptOutSwitch.tsx`:

```tsx
import { useCopy } from "../../content/locale";
import { cx } from "../../lib/cx";
import { LockNote } from "../../ui/states";
import type { SurfaceVariant } from "../../ui/Surface";
import { MUTE_TEXT, STRONG_TEXT } from "../../ui/surface-tones";
import { Switch } from "../../ui/Switch";

interface OptOutSwitchProps {
  /** Undefined until the card's own data has it (GET /leads/:id, /customers/:id): nothing shows till then. */
  optedOut: boolean | undefined;
  onChange: (optedOut: boolean) => void;
  disabled: boolean;
  /** Who may change it, for a role that may not; null otherwise. */
  lockLine: string | null;
  surface?: SurfaceVariant;
  className?: string;
}

/** "Don't send messages" for one number: custom messages, holiday greetings and birthday greetings all skip it. */
export function OptOutSwitch({ optedOut, onChange, disabled, lockLine, surface = "card", className }: OptOutSwitchProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.optOut;
  if (optedOut === undefined) return null;
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className={cx("text-small font-medium", STRONG_TEXT[surface])}>{copy.label}</p>
          <p className={cx("text-caption", MUTE_TEXT[surface])}>{optedOut ? copy.on : copy.off}</p>
        </div>
        <Switch checked={optedOut} onChange={onChange} label={copy.label} onDark={surface === "ink"} disabled={disabled} />
      </div>
      {lockLine ? <LockNote>{lockLine}</LockNote> : null}
    </div>
  );
}
```

- [ ] **Step 2: Put it on a lead's card**

1. In `dashboard/src/screens/leads/LeadDetailParts.tsx`, replace

```tsx
import { useCan } from "../../data/queries";
```

with:

```tsx
import { useCan, useMaySee, useSetLeadOptOut } from "../../data/queries";
import { useToast } from "../../ui/toast-context";
import { errorText } from "../greetings/messages-model";
import { OptOutSwitch } from "../shared/OptOutSwitch";
```

2. In the same file, right before the line `/** The lead's next step and last Instagram message, when there are any. The CRM is the one place to work: no outside links. */` add:

```tsx
/** "Don't send messages" for the lead's number, once the lead's own card has it. Full Leads access changes it. */
export function LeadOptOut({ lead, surface }: { lead: Lead; surface: SurfaceVariant }) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.optOut;
  const toast = useToast();
  const setOptOut = useSetLeadOptOut();
  const canChange = useCan("leads", "full");
  const maySee = useMaySee("leads", "full");
  const change = (optedOut: boolean) =>
    setOptOut.mutate(
      { id: lead.id, optedOut },
      {
        onSuccess: () => toast.show({ message: optedOut ? copy.turnedOn(lead.name) : copy.turnedOff(lead.name) }),
        // NO_NUMBER: a number WhatsApp can't take gets no messages anyway.
        onError: (error) => toast.show({ message: errorText({ "no-number": copy.noNumber }, error, copy.failed), tone: "warning" }),
      },
    );
  return (
    <OptOutSwitch
      optedOut={lead.messagesOptOut}
      onChange={change}
      disabled={!canChange || setOptOut.isPending}
      lockLine={maySee ? null : copy.lockedLeads}
      surface={surface}
    />
  );
}

```

3. In `dashboard/src/screens/leads/LeadSidePanel.tsx`, replace

```tsx
import { LeadBodySkeleton, LeadContactLinks, LeadExtras, LeadFacts, LeadHeader, LeadHeaderSkeleton, LeadGroups, LeadHistory } from "./LeadDetailParts";
```

with:

```tsx
import { LeadBodySkeleton, LeadContactLinks, LeadExtras, LeadFacts, LeadHeader, LeadHeaderSkeleton, LeadGroups, LeadHistory, LeadOptOut } from "./LeadDetailParts";
```

and replace

```tsx
        <LeadFacts lead={lead} surface={surface} />
```

with:

```tsx
        <LeadFacts lead={lead} surface={surface} />
        <LeadOptOut lead={lead} surface={surface} />
```

4. In `dashboard/src/screens/leads/LeadPhoneDetail.tsx`, make the same import change, and replace

```tsx
          <LeadFacts lead={lead} surface="glass" />
```

with:

```tsx
          <LeadFacts lead={lead} surface="glass" />
          <LeadOptOut lead={lead} surface="glass" />
```

The panel shows the list's copy of a lead until its own card loads; the list leaves `messagesOptOut` out, so the switch appears with the card.

- [ ] **Step 3: Name a custom message in a customer's history**

1. In `dashboard/src/content/customers.he.ts`, replace

```ts
    birthday: "ברכת יום הולדת",
```

with:

```ts
    birthday: "ברכת יום הולדת",
    /** A custom message without a title. */
    custom: "הודעה",
```

2. In `dashboard/src/content/customers.en.ts`, replace

```ts
    birthday: "Birthday greeting",
```

with:

```ts
    birthday: "Birthday greeting",
    custom: "Message",
```

- [ ] **Step 4: Put the switch on a customer's card, and list her custom messages**

In `dashboard/src/screens/customers/ProfileCards.tsx`:

1. Replace

```tsx
import { useAddCustomerNote, useCustomerMessages, usePassportAccessLog } from "../../data/queries";
```

with:

```tsx
import { useAddCustomerNote, useCan, useCustomerMessages, useMaySee, usePassportAccessLog, useSetCustomerOptOut } from "../../data/queries";
```

2. Replace

```tsx
import { useToast } from "../../ui/toast-context";
import { RowsSkeleton } from "./Skeletons";
```

with:

```tsx
import { useToast } from "../../ui/toast-context";
import { OptOutSwitch } from "../shared/OptOutSwitch";
import { fullName } from "./customer-helpers";
import { RowsSkeleton } from "./Skeletons";
```

3. Replace

```tsx
export function MessagesCard({ customerId, compact = false, className }: { customerId: string; compact?: boolean; className?: string }) {
```

with:

```tsx
export function MessagesCard({ customer, compact = false, className }: { customer: Customer; compact?: boolean; className?: string }) {
```

4. Replace

```tsx
  const messages = useCustomerMessages(customerId);
```

with:

```tsx
  const messages = useCustomerMessages(customer.id);
```

5. Replace

```tsx
  const name = (message: CustomerMessage) =>
    message.kind === "holiday" && message.holiday ? copy.messages.holiday(holidayNames[message.holiday]) : copy.messages.birthday;
```

with:

```tsx
  const name = (message: CustomerMessage) =>
    message.kind === "custom"
      ? message.title || copy.messages.custom
      : message.kind === "holiday" && message.holiday
        ? copy.messages.holiday(holidayNames[message.holiday])
        : copy.messages.birthday;
```

6. Replace

```tsx
      {messages.isPending ? <RowsSkeleton avatar={false} /> : null}
```

with:

```tsx
      <CustomerOptOut customer={customer} className={compact ? "pb-3" : "mb-4"} />
      {messages.isPending ? <RowsSkeleton avatar={false} /> : null}
```

7. Right before the line `/** Desktop: group, source, the lead, and the phone. */` add:

```tsx
/** "Don't send messages" for her number, once her own card has it. Full Customers access changes it. */
function CustomerOptOut({ customer, className }: { customer: Customer; className?: string }) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.optOut;
  const toast = useToast();
  const setOptOut = useSetCustomerOptOut();
  const canChange = useCan("customers", "full");
  const maySee = useMaySee("customers", "full");
  const name = fullName(customer).trim();
  const change = (optedOut: boolean) =>
    setOptOut.mutate(
      { id: customer.id, optedOut },
      {
        onSuccess: () => toast.show({ message: optedOut ? copy.turnedOn(name) : copy.turnedOff(name) }),
        onError: () => toast.show({ message: copy.failed, tone: "warning" }),
      },
    );
  return (
    <OptOutSwitch
      optedOut={customer.messagesOptOut}
      onChange={change}
      disabled={!canChange || setOptOut.isPending}
      lockLine={maySee ? null : copy.lockedCustomers}
      surface="glass"
      className={className}
    />
  );
}

```

8. In `dashboard/src/screens/customers/CustomerProfileScreen.tsx`, replace

```tsx
            <MessagesCard compact customerId={data.id} />
```

with:

```tsx
            <MessagesCard compact customer={data} />
```

and replace

```tsx
            <MessagesCard customerId={data.id} className="lg:col-span-6 xl:col-span-4" />
```

with:

```tsx
            <MessagesCard customer={data} className="lg:col-span-6 xl:col-span-4" />
```

The switch belongs to the number: turning it on for a customer also stops messages to a lead with the same number, and the counts follow (the hooks refresh both kinds of card and every count).

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/screens/shared/OptOutSwitch.tsx dashboard/src/screens/leads/LeadDetailParts.tsx dashboard/src/screens/leads/LeadSidePanel.tsx dashboard/src/screens/leads/LeadPhoneDetail.tsx dashboard/src/screens/customers/ProfileCards.tsx dashboard/src/screens/customers/CustomerProfileScreen.tsx dashboard/src/content/customers.he.ts dashboard/src/content/customers.en.ts
git commit -m "feat(messages): a \"don't send messages\" switch on lead and customer cards, and custom messages in her history

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Warn before a holiday greeting outnumbers WhatsApp's daily limit

The holiday greeting goes to everyone at once, but WhatsApp lets the sending number reach only so many numbers a day, and the server drops greetings still queued when their day ends. The send card and the approval dialog say so before approval.

**Files:**
- Modify: `dashboard/src/screens/greetings/CampaignCards.tsx`
- Modify: `dashboard/src/content/greetings.he.ts`, `dashboard/src/content/greetings.en.ts`

**Interfaces:**
- Consumes: `WhatsAppStatus.dailyLimit` (Task 1).
- Produces: `greetingsCopy.holidays.send.overDailyLimit(limit: string)`.

- [ ] **Step 1: The warning's words**

1. In `dashboard/src/content/greetings.he.ts`, replace

```ts
      testLimit: "היום כבר יצאו 10 בדיקות. אפשר לשלוח עוד מחר.",
```

with:

```ts
      testLimit: "היום כבר יצאו 10 בדיקות. אפשר לשלוח עוד מחר.",
      /** The greeting goes to more numbers than WhatsApp lets this number reach in a day. */
      overDailyLimit: (limit: string) =>
        `WhatsApp מאפשר לפנות ל-${limit} מספרים ביום, והברכה הולכת ליותר אנשים. מי שלא יקבלו אותה עד סוף היום שבו היא יוצאת לא יקבלו אותה.`,
```

2. In `dashboard/src/content/greetings.en.ts`, replace

```ts
      testLimit: "Ten tests went out today. You can send more tomorrow.",
```

with:

```ts
      testLimit: "Ten tests went out today. You can send more tomorrow.",
      overDailyLimit: (limit) =>
        `WhatsApp lets this number reach ${limit} numbers a day, and this greeting goes to more people. Anyone it hasn't reached by the end of its day won't get it.`,
```

- [ ] **Step 2: Show it**

In `dashboard/src/screens/greetings/CampaignCards.tsx`:

1. Replace

```tsx
  const noticeLine = notice ? <p className={cx("text-small", rejected ? "text-status-warning" : "text-mute")}>{notice}</p> : null;
```

with:

```tsx
  const noticeLine = notice ? <p className={cx("text-small", rejected ? "text-status-warning" : "text-mute")}>{notice}</p> : null;
  // Before approval: more recipients than WhatsApp lets the number reach in a day leaves the rest out once the day ends.
  const dailyLimit = whatsapp.data?.dailyLimit ?? 0;
  const overLimit = awaiting && dailyLimit > 0 && campaign.recipients > dailyLimit;
  const limitLine = overLimit ? <p className="text-small text-status-warning">{copy.send.overDailyLimit(formatNumber(dailyLimit))}</p> : null;
```

2. Replace (phones)

```tsx
            {noticeLine}
            <div className="flex flex-wrap items-center gap-2">
```

with:

```tsx
            {noticeLine}
            {limitLine}
            <div className="flex flex-wrap items-center gap-2">
```

3. Replace (desktop)

```tsx
            {noticeLine ? <div className="mt-4">{noticeLine}</div> : null}
```

with:

```tsx
            {noticeLine ? <div className="mt-4">{noticeLine}</div> : null}
            {limitLine ? <div className="mt-3">{limitLine}</div> : null}
```

4. Replace (the approval dialog)

```tsx
            <p>{copy.send.confirmBody(sendDate, time, rate)}</p>
```

with:

```tsx
            <p>{copy.send.confirmBody(sendDate, time, rate)}</p>
            {overLimit ? <p className="mt-2">{copy.send.overDailyLimit(formatNumber(dailyLimit))}</p> : null}
```

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/screens/greetings/CampaignCards.tsx dashboard/src/content/greetings.he.ts dashboard/src/content/greetings.en.ts
git commit -m "feat(greetings): warn before a holiday greeting goes to more numbers than WhatsApp allows a day

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 16: The checks, once

**Files:** only what the checks point at.

- [ ] **Step 1: Type-check**

From `dashboard/` (after `npm ci`, if `node_modules` is missing): `npm run typecheck`
Expected: `tsc -p .` ends with no errors.

- [ ] **Step 2: Lint**

Run: `npm run lint`
Expected: no problems reported.

- [ ] **Step 3: The tests**

Run: `npm test`
Expected: every file passes, among them the new `src/data/rules.test.ts`, `src/data/http/messages.test.ts`, `src/data/demo/demoMessages.test.ts`, `src/screens/users/users-format.test.ts` and `src/screens/greetings/messages-model.test.ts`, and the changed `createServices`, `demoServices`, `sections` and `role-locks` tests.

- [ ] **Step 4: Fix what they found**

Fix each problem in the file it names, then re-run only the command that failed, once. No loops of re-runs or screenshots. The usual slips in a plan this size: an import left unused after a hand edit; a key in a `.he.ts` file and not in its `.en.ts` twin (the `en` object is typed `Copy`); a map typed `Record<DesktopNavKey, …>` or `Record<RailKey, …>` without `messages`.

- [ ] **Step 5: Hand over for the eye check**

The user checks the screens by eye; don't go round taking screenshots. In the hand-off, point at what to look at:
- **Desktop:** "הודעות" on the rail after "ימי הולדת"; the list (empty, then a table with the bin on messages not approved yet); "הודעה חדשה" opens the editor: breadcrumb, the title with the steps pill and the delete button, the four parts on the start side, the preview and the send card beside them, the save row stuck to the bottom while scrolling.
- **Phones (under 1024px):** the Greetings tab's switch has a third option; the editor slides in with a back arrow; the order is the title and stage bar, the parts, the preview, when, the save row, the send card, then delete.
- **The preview:** follows the typing, fills {שם פרטי} with "שרה" (the name the test message uses), shows the picture or the video (or a tile for a PDF), "פרסומת" on top and the footer under the text, right to left in English too.
- **English:** every new line reads in English (settings → language).
- **Roles:** with Greetings view only, every field shows but can't change, with one lock line; a role without Customers access sees the groups' lock line and picked customers only as "ועוד N אנשים…".
- **Leads board:** pick two leads → "שליחת הודעה" → the editor opens "הודעה ל-2 לידים" with both picked.
- **Cards:** "לא לשלוח הודעות" under a lead's facts and under a customer's "הודעות שנשלחו"; her history lists a custom message by its title.
- **Holidays:** with more recipients than the daily limit, the warning on the send card and in the approval dialog.

The whole flow against the stand-in Zernio is the sandbox plan's Task 7 (`npm run sandbox` from `Server/`, the dashboard on :5180). Nothing in this plan sends for real.

- [ ] **Step 6: Commit the fixes, if there were any**

Add only the files the fixes touched, by name (never `git add -A`, never `.impeccable/`), then:

```bash
git commit -m "fix(messages): what the type-check, lint and tests found

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## API notes

Where the dashboard meets the server plan (Tasks 12–14), and what a reviewer of either should know.

1. **The list has no names for people picked by hand.** `MessageSummaryDto.audience` carries ids and group names only, so the list's "למי" counts them ("3 אנשים").
2. **No count for the approval on its own.** The approval dialog names `message.count?.recipients`; opening it fetches the message again so the number is fresh.
3. **Saved, not live.** `groupNameAllowed`, `estimatedDays` and `quietUntil` describe the saved message. The editor works out `{שם הקבוצה}`'s place and the count live, and shows the quiet-time line only while the time on screen is the saved one. With no time chosen, the server works `quietUntil` out from the moment it answers, so "as soon as it's approved" during a quiet time shows when sending really starts.
4. **Groups and roles.** `GET /groups` needs Customers view, but the server lets a Greetings-full role change a message's groups. Such a role sees the saved message's groups (from `audience.groups`) and can take them off, but can't add new ones.
5. **No preview person.** The server's DTO has no sample recipient, so the preview fills {שם פרטי} with "שרה", the sample name the server puts in the test message (`TEMPLATE_EXAMPLES`).
6. **Upload route.** The spec's `POST /messages/media` is `POST /messages/:id/media` (one file per message, the raw body, `X-File-Name`).
7. **`savedByUserId` can be `""`** before anyone saves; the dashboard doesn't show it.
8. **The log.** Creating and submitting a message aren't security-log lines; each title save is a `message-edit`.
9. **The file preview needs the session.** The picture and the video load from the signed-in `GET /api/dashboard/messages/:id/media?v=<media.id>`, never from the public `/api/media/:token`, whose header stops other sites from loading it. This works because the dashboard reaches the API on its own origin (Vercel's rewrites, the dev proxy). A `VITE_API_URL` on another origin would need cross-site cookies, and CORS that allows `X-File-Name`.
10. **An audience change in review keeps the step** (the server changes the step only for the text, the advertisement switch, the file, or an approved message's audience or time).
11. **Counts only.** `MessageStats` has no reasons, so the sandbox plan's Task 7 Step 10 ("failed, blocked") shows as one failed send in the dashboard; a customer's history still names the reason.
12. **`filesReady` comes twice** (on `WhatsAppStatus` and on the message); the editor uses the message's.
13. **The demo's count** follows the server's rules closely but counts Israeli mobile numbers only.
14. **Uploads aren't chunked:** one request of up to 16MB.
15. **History:** a send that never went (stopped, too late, a dry run) shows in a customer's history as failed: the server's history maps `skipped` to `failed` (`customers.service.ts`). Its failure reason still says why.
16. **The security log** names the message (and the test's number, the opt-out's name), but the server's `AuditEntryDto` leaves out the other details it records: an approval's `recipients`, a stop's `cancelled`, a send-again's `count`, and which parts an edit changed. The dashboard can't show those.
17. **A picked person who no longer exists** answers 404, which `unwrap` turns into `NotFoundError("Message")`; the editor shows its general "not saved" line.
18. **A lead with no usable number** can't be opted out (400 `NO_NUMBER`); the switch says so.

## Decisions the spec left open

- **Where it lives:** a rail item "הודעות" after Birthdays (the chat icon), a third option in the phone's Greetings switch, and the editor as its own page (desktop, with a breadcrumb) or a pushed screen (phones).
- **Code layout:** a separate `messages` service; the opt-out calls on the leads and customers services; shared rules in `data/rules.ts`, screen logic in `messages-model.ts`.
- **Saving:** Save sends the text, the advertisement switch, the audience and the time together; the title saves on its own (on leaving the field or Enter); files attach and come off at once. Unsaved changes survive polls and steps.
- **The steps:** Submit saves first; Test and Approve refuse while there are unsaved changes; Approve needs your own test and at least one recipient; Stop and Send again confirm first. A stopped message shows "נעצרה" in the Sending step.
- **Showing it:** the steps as a pill on desktop and a stage bar on phones; the count after the choices rest for 400ms, only while the message is open; new titles "הודעה חדשה · <date>" and, from the leads board, "הודעה ל-N לידים"; delete in the editor and in the desktop list; polling every 10 seconds while a message is in review, scheduled or sending.
- **Roles:** Greetings view reads everything with one lock line; names of groups and people follow Customers and Leads view; the opt-out switch needs full Leads or Customers access, and waits for the card's own data.
- **The holiday warning** sits on the send card and in the approval dialog, before approval only.
- **The demo** approves a review at once and keeps files in the tab's memory.
- **New shared UI:** `LockNote`; `Field`'s `onBlur` and `disabled`; `ChatPreview`'s `header` and `footer`; the `attach` and `trash` icons.
- **Checks:** unit tests in Tasks 1–7 and 12; the type-check, lint and full test run once, in Task 16.
