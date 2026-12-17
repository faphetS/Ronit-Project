# Ready templates: dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dashboard follows the ready-templates flow: a message's steps become Write → Approve → Sending → Sent, "Continue to approval" saves and moves the message on with no confirm dialog, the preview shows the text inside the ready template's lines, the text is capped at 800 characters, and the demo account mirrors all of it.

**Architecture:** Pure logic lives in `dashboard/src/data/rules.ts` (what the server checks too) and `dashboard/src/screens/greetings/messages-model.ts` (steps, toasts, the preview's text), both test-first. The message DTO's `frame` (sent by the server in the same release) replaces `ad`; the preview renders `frame.before`, the flattened text and `frame.after`, with `frame.footer` under it. The demo's in-memory messages service mirrors the server's new submit, tested rule and frame.

**Tech Stack:** React 19, Vite, TanStack Query, Tailwind 4, vitest (jsdom), TypeScript strict. Hebrew RTL first: copy in `dashboard/src/content/messages.he.ts`, English in `messages.en.ts` typed `Widen<typeof he>` (both files always change together).

**Sources:** spec `docs/superpowers/specs/2026-12-17-ready-templates-design.md` (section "Dashboard"); contract `docs/superpowers/plans/2026-12-17-ready-templates-contract.md` (binding names, shapes and strings).

## Global Constraints

- Work only in `D:\work\Ronit-Project-ready-templates`, branch `feat/ready-templates`, and only under `dashboard/`. No server code, nothing in `Server/` or `Server/sandbox/`.
- **Nothing is sent for real.** Dashboard tests use pure functions and the in-memory demo services, with no network. Never point the dashboard at the live server; never push or deploy.
- **The repo is public:** made-up data only, and no real phone numbers.
- **Never commit** `.impeccable/`, `.superpowers/` or any `.env`. Stage only the exact paths each task's commit step lists; never `git add -A` or `git add .`.
- **Every commit message ends with** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Commands** (from `dashboard/`): `npx vitest run <file>`, `npm run typecheck`, `npm run lint`.
- **Known failures already on main**, to ignore: dashboard, 5 tests in `src/app/routes.test.tsx` and `src/app/desktop/DesktopShell.test.tsx`. (Server: `src/domains/monday/monday.client.test.ts`, 11 tests; this plan never runs it.)
- **Running the full suite** next to other heavy work can push a test past its timeout. Rerun that file alone before treating it as broken.
- **The user checks UI by eye.** UI and copy steps are verified with `npm run typecheck` and `npm run lint` only: no screenshot loops, no new component tests.
- **Copy voice:** short, plain, active, like the existing lines. Hebrew is written first; the English mirrors it.
- **Contract values, exact:**
  - `CustomMessage.frame: { before: string; after: string; footer: string | null }` replaces `ad` (this plan names that shape `MessageFrame`).
  - `MESSAGE_TEXT_LIMIT = 800`.
  - `MESSAGE_STEPS = ["write", "approve", "sending", "sent"]`; step index by status: `draft` 0, `in-review` 1, `awaiting-approval` 1, `scheduled` 2, `sending` 2, `stopped` 2, `completed` 3.
  - New error keys, he and en: `"ready-templates-missing"`, `"ready-template-unusable"` (the API codes `READY_TEMPLATES_MISSING` 503, `READY_TEMPLATE_UNUSABLE` 409; text over 800 is 400 `TOO_LONG`).
  - Strings:

    | Where | he | en |
    |---|---|---|
    | `status["in-review"]` | ממתינה ל-WhatsApp | Waiting for WhatsApp |
    | the submit button | המשך לאישור | Continue to approval |
    | editor note under the text | WhatsApp שולח את הטקסט כפסקה אחת: ירידות שורה הופכות לרווחים. | WhatsApp sends the text as one paragraph: line breaks become spaces. |
    | in-review note on the send card | WhatsApp מאשר את תבניות ההודעות בפעם הראשונה. זה קורה פעם אחת ויכול לקחת עד יום. ההודעה תתקדם לבד. | WhatsApp is approving the message templates for the first time. This happens once and can take up to a day. The message moves on by itself. |

  - Demo frames (sender `רונית ברש`):
    - Advertisement: before `פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:`, after `לפרטים ולהרשמה אפשר להשיב להודעה הזאת.`, footer `רונית ברש. להסרה השיבו הסר`.
    - Plain update: before `שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:`, after `לשאלות אפשר להשיב להודעה הזאת.`, footer `null`.
- **The server ships in the same release** (the DTO's `frame`, the new error codes, the 800 limit, the instant submit). Going live, the server is rebuilt before the Vercel deploy (spec, "Going live"). This plan deploys nothing.

---

## Before you start

- [ ] **Install the dashboard's packages** (this worktree has no `dashboard/node_modules` yet):

```bash
cd /d/work/Ronit-Project-ready-templates/dashboard && npm ci
```

Expected: `added … packages`, no errors.

## File structure

| File | What changes | Task |
|---|---|---|
| `dashboard/src/data/rules.ts` | `MESSAGE_TEXT_LIMIT` 800; `readyText`, the server's flattening | 1 |
| `dashboard/src/data/rules.test.ts` | `readyText` and the limit | 1 |
| `dashboard/src/data/types.ts` | `MessageFrame` (1); `CustomMessage.frame` replaces `ad` (2) | 1, 2 |
| `dashboard/src/screens/greetings/messages-model.ts` | the 4 steps, `afterSubmit`, `previewText` | 1 |
| `dashboard/src/screens/greetings/messages-model.test.ts` | steps, submit outcome, preview text (1); fixture's `frame` (2) | 1, 2 |
| `dashboard/src/screens/greetings/MessagePreview.tsx` | renders the frame around the flattened text | 2 |
| `dashboard/src/screens/greetings/MessageEditor.tsx` | preview wiring, the one-paragraph note | 2 |
| `dashboard/src/content/messages.he.ts`, `messages.en.ts` | editor and preview lines (2); status, steps, send card, back-to-writing lines, notices, errors (3) | 2, 3 |
| `dashboard/src/data/demo/demoMessages.ts` | frame (2); submit, `contentAt`, samples (4) | 2, 4 |
| `dashboard/src/data/demo/demoMessages.test.ts` | frame (2); the new flow (4) | 2, 4 |
| `dashboard/src/screens/greetings/MessageSendCard.tsx` | Continue to approval: save first, no dialog | 3 |
| `dashboard/src/screens/greetings/MediaField.tsx`, `dashboard/src/data/services.ts`, `dashboard/src/data/http/messages.ts` | doc comments that still speak of WhatsApp's review | 3 |

No change, checked: `MessagesScreen.tsx` (its status tag reads `messagesCopy.status`, which Task 3 changes), `queries.ts` (it already polls an `in-review` message every 10 s, so it moves on by itself on screen), `data/http/messages.ts`'s calls (they hand the server's JSON on as `CustomMessage`; there is no DTO mapping, so `frame` arrives as sent).

---

### Task 1: The model: four steps, the submit outcome, the flat text and the preview's text

**Files:**
- Modify: `dashboard/src/data/rules.ts:64-65`
- Modify: `dashboard/src/data/types.ts:475-482` (add `MessageFrame` after `MessageMedia`)
- Modify: `dashboard/src/screens/greetings/messages-model.ts:1-4, 12-24, 80-81, 196-213`
- Test: `dashboard/src/data/rules.test.ts`
- Test: `dashboard/src/screens/greetings/messages-model.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `rules.ts`: `export const MESSAGE_TEXT_LIMIT = 800;` and `export function readyText(text: string): string` (line breaks and tabs → one space, runs of 4+ spaces → 3, trimmed; the server's `readyText`/`templateValue`).
  - `types.ts`: `export interface MessageFrame { before: string; after: string; footer: string | null }`.
  - `messages-model.ts`:
    - `export const MESSAGE_STEPS = ["write", "approve", "sending", "sent"] as const;` and `export type MessageStepName`.
    - `messageStepIndex(status: MessageStatus): number` follows the contract's table; `messageSteps(status, labels: Record<MessageStepName, string>, stoppedLabel: string): StepItem[]` keeps its signature.
    - `export type SubmitOutcome = "ready" | "waiting";` and `export function afterSubmit(after: Pick<CustomMessage, "status">): SubmitOutcome` (`in-review` → `"waiting"`, anything else → `"ready"`).
    - `export function previewText(frame: Pick<MessageFrame, "before" | "after"> | null, text: string, empty: string): string` (`before\n<flat text or empty>\nafter`; the flat text alone without a frame).

- [ ] **Step 1: Write the failing tests**

In `dashboard/src/data/rules.test.ts`, replace the import line:

```ts
import { EMPTY_AUDIENCE, estimateSendDays, fileProblem, firstWordName, isEmptyAudience, isMediaType, normalizeAudience, sameAudience, singleGroupId } from "./rules";
```

with:

```ts
import {
  EMPTY_AUDIENCE,
  estimateSendDays,
  fileProblem,
  firstWordName,
  isEmptyAudience,
  isMediaType,
  MESSAGE_TEXT_LIMIT,
  normalizeAudience,
  readyText,
  sameAudience,
  singleGroupId,
} from "./rules";
```

and replace the file's last test and the `describe`'s closing line:

```ts
  it("greets a lead by the first word of the name that has a letter", () => {
    expect(firstWordName("  נועה  מזרחי ")).toBe("נועה");
    expect(firstWordName("123 דנה")).toBe("דנה");
    expect(firstWordName("050-1234567")).toBeNull();
  });
});
```

with:

```ts
  it("greets a lead by the first word of the name that has a letter", () => {
    expect(firstWordName("  נועה  מזרחי ")).toBe("נועה");
    expect(firstWordName("123 דנה")).toBe("דנה");
    expect(firstWordName("050-1234567")).toBeNull();
  });

  it("puts a text into the ready template as the server does: one paragraph, at most three spaces in a row", () => {
    expect(readyText(" שורה ראשונה\r\nשורה שנייה\n\n\tשלישית ")).toBe("שורה ראשונה שורה שנייה שלישית");
    expect(readyText("רווח      ארוך")).toBe("רווח   ארוך");
    expect(readyText("\n \t ")).toBe("");
    expect(MESSAGE_TEXT_LIMIT).toBe(800);
  });
});
```

In `dashboard/src/screens/greetings/messages-model.test.ts`, replace the model import:

```ts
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
```

with:

```ts
import {
  afterSave,
  afterSubmit,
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
  MESSAGE_STEPS,
  messageStepIndex,
  messageSteps,
  patchFrom,
  previewText,
  rebaseDraft,
  sendNotice,
  usesFirstName,
  type AudienceWords,
} from "./messages-model";
```

Replace the labels line:

```ts
const LABELS = { write: "כתיבה", review: "בדיקת WhatsApp", approve: "אישור", sending: "שליחה", sent: "נשלחה" };
```

with:

```ts
const LABELS = { write: "כתיבה", approve: "אישור", sending: "שליחה", sent: "נשלחה" };
```

Replace the steps test:

```ts
  it("shows the steps done up to the message's own, and a stopped one at sending", () => {
    expect(messageSteps("awaiting-approval", LABELS, "נעצרה").map((step) => step.state)).toEqual(["done", "done", "current", "upcoming", "upcoming"]);
    expect(messageSteps("completed", LABELS, "נעצרה").every((step) => step.state === "done")).toBe(true);
    expect(messageSteps("stopped", LABELS, "נעצרה")[3]).toEqual({ key: "sending", label: "נעצרה", state: "current" });
  });
```

with:

```ts
  it("shows Write, Approve, Sending and Sent, with a message waiting for WhatsApp already on Approve", () => {
    expect(MESSAGE_STEPS).toEqual(["write", "approve", "sending", "sent"]);
    // draft, in-review, awaiting-approval, scheduled, sending, completed, stopped
    expect(STATUSES.map((status) => messageStepIndex(status))).toEqual([0, 1, 1, 2, 2, 3, 2]);
    expect(messageSteps("in-review", LABELS, "נעצרה").map((step) => step.state)).toEqual(["done", "current", "upcoming", "upcoming"]);
    expect(messageSteps("awaiting-approval", LABELS, "נעצרה").map((step) => step.state)).toEqual(["done", "current", "upcoming", "upcoming"]);
    expect(messageSteps("completed", LABELS, "נעצרה").every((step) => step.state === "done")).toBe(true);
    expect(messageSteps("stopped", LABELS, "נעצרה")[2]).toEqual({ key: "sending", label: "נעצרה", state: "current" });
  });
```

Replace the save-outcome test:

```ts
  it("tells a save that sent the message back a step from one that didn't", () => {
    expect(afterSave({ status: "awaiting-approval" }, { status: "draft" })).toBe("back-to-writing");
    expect(afterSave({ status: "scheduled" }, { status: "awaiting-approval" })).toBe("back-to-approval");
    expect(afterSave({ status: "draft" }, { status: "draft" })).toBe("saved");
  });
```

with:

```ts
  it("tells a save that sent the message back a step from one that didn't", () => {
    expect(afterSave({ status: "awaiting-approval" }, { status: "draft" })).toBe("back-to-writing");
    expect(afterSave({ status: "scheduled" }, { status: "awaiting-approval" })).toBe("back-to-approval");
    expect(afterSave({ status: "draft" }, { status: "draft" })).toBe("saved");
  });

  it("tells a message that went on to approval from one that waits for WhatsApp", () => {
    expect(afterSubmit({ status: "awaiting-approval" })).toBe("ready");
    expect(afterSubmit({ status: "in-review" })).toBe("waiting");
  });

  it("shows the text as one paragraph between the ready template's lines", () => {
    const frame = { before: "שלום {שם פרטי}, עדכון לגבי הנסיעה:", after: "לשאלות אפשר להשיב להודעה הזאת." };
    expect(previewText(frame, " ההמראה בשמונה.\nנא להגיע מוקדם. ", "הנוסח יופיע כאן")).toBe(
      "שלום {שם פרטי}, עדכון לגבי הנסיעה:\nההמראה בשמונה. נא להגיע מוקדם.\nלשאלות אפשר להשיב להודעה הזאת.",
    );
    expect(previewText(frame, " \n ", "הנוסח יופיע כאן")).toBe("שלום {שם פרטי}, עדכון לגבי הנסיעה:\nהנוסח יופיע כאן\nלשאלות אפשר להשיב להודעה הזאת.");
    expect(previewText(null, "שורה\nושורה", "הנוסח יופיע כאן")).toBe("שורה ושורה");
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd /d/work/Ronit-Project-ready-templates/dashboard && npx vitest run src/data/rules.test.ts src/screens/greetings/messages-model.test.ts`

Expected: FAIL. `readyText is not a function`, `afterSubmit is not a function`, `previewText is not a function`, `MESSAGE_STEPS` still has `"review"`, and `MESSAGE_TEXT_LIMIT` is 1000. The other tests pass.

- [ ] **Step 3: Add the limit and the flat text to the rules**

In `dashboard/src/data/rules.ts`, replace:

```ts
/** A message's text: WhatsApp takes 1,024 characters with the advertisement's first line. */
export const MESSAGE_TEXT_LIMIT = 1000;
```

with:

```ts
/** A message's text, as the server's READY_TEXT_LIMIT: it goes into a ready template, whose whole body WhatsApp caps at 1,024 characters. */
export const MESSAGE_TEXT_LIMIT = 800;

/**
 * The text as it goes into the ready template's slot, the way the server's readyText makes it: WhatsApp takes no line
 * breaks there, so line breaks and tabs become one space, runs of four or more spaces become three, and the ends go.
 */
export function readyText(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
}
```

- [ ] **Step 4: Add the frame's type**

In `dashboard/src/data/types.ts`, replace:

```ts
/** A message's one file. */
export interface MessageMedia {
  id: string;
  kind: MediaKind;
  type: MediaType;
  fileName: string;
  sizeBytes: number;
}
```

with:

```ts
/** A message's one file. */
export interface MessageMedia {
  id: string;
  kind: MediaKind;
  type: MediaType;
  fileName: string;
  sizeBytes: number;
}

/**
 * A ready template's lines around the office's text, in one wording, as the server sends them: `before` greets with
 * {שם פרטי} where WhatsApp puts the first name, `after` closes, and `footer` is the advertisement's sender and how to
 * opt out (null for a plain update).
 */
export interface MessageFrame {
  before: string;
  after: string;
  footer: string | null;
}
```

- [ ] **Step 5: Change the model**

In `dashboard/src/screens/greetings/messages-model.ts`, replace the imports:

```ts
import { LEAD_STATUSES, normalizeAudience, sameAudience, singleGroupId } from "../../data/rules";
import type { MessagePatch } from "../../data/services";
import type { CustomMessage, LeadStatus, MessageAudience, MessageStats, MessageStatus, WhatsAppStatus } from "../../data/types";
```

with:

```ts
import { LEAD_STATUSES, normalizeAudience, readyText, sameAudience, singleGroupId } from "../../data/rules";
import type { MessagePatch } from "../../data/services";
import type { CustomMessage, LeadStatus, MessageAudience, MessageFrame, MessageStats, MessageStatus, WhatsAppStatus } from "../../data/types";
```

Replace the steps:

```ts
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
```

with:

```ts
/**
 * The steps a message shows: Write, Approve, Sending, Sent. A message waiting for WhatsApp's first approval of the
 * ready templates ("in-review") is on Approve already, and moves on by itself.
 */
export const MESSAGE_STEPS = ["write", "approve", "sending", "sent"] as const;
export type MessageStepName = (typeof MESSAGE_STEPS)[number];

const STEP_AT: Record<MessageStatus, number> = {
  draft: 0,
  "in-review": 1,
  "awaiting-approval": 1,
  scheduled: 2,
  sending: 2,
  stopped: 2,
  completed: 3,
};
```

Replace the comment in `sendNotice` (the logic stays):

```ts
  // Refused; or paused or disabled by Meta before it was approved here, which sends it back to writing.
```

with:

```ts
  // Back in writing because its ready template isn't approved now: refused by Meta, or paused or disabled before the
  // message went out (queueing sends it back then). The words speak of the template that messages like it share.
```

Replace the save outcome:

```ts
/** What a save did to the message's step: nothing, back to writing (WhatsApp reviews it again), or back to approval. */
export type SaveOutcome = "saved" | "back-to-writing" | "back-to-approval";

export function afterSave(before: Pick<CustomMessage, "status">, after: Pick<CustomMessage, "status">): SaveOutcome {
  if (before.status !== "draft" && after.status === "draft") return "back-to-writing";
  if (before.status === "scheduled" && after.status === "awaiting-approval") return "back-to-approval";
  return "saved";
}
```

with:

```ts
/** What a save did to the message's step: nothing, back to writing (Continue to approval again), or back to approval. */
export type SaveOutcome = "saved" | "back-to-writing" | "back-to-approval";

export function afterSave(before: Pick<CustomMessage, "status">, after: Pick<CustomMessage, "status">): SaveOutcome {
  if (before.status !== "draft" && after.status === "draft") return "back-to-writing";
  if (before.status === "scheduled" && after.status === "awaiting-approval") return "back-to-approval";
  return "saved";
}

/** Where Continue to approval took the message: on to the approval, or waiting for WhatsApp's first approval of the ready templates. */
export type SubmitOutcome = "ready" | "waiting";

export function afterSubmit(after: Pick<CustomMessage, "status">): SubmitOutcome {
  return after.status === "in-review" ? "waiting" : "ready";
}
```

Replace:

```ts
/** {שם הקבוצה} in a message that isn't for one trip or group alone: the server refuses it. */
export function groupNameMisplaced(text: string, audience: MessageAudience): boolean {
  return text.includes(MESSAGE_TOKENS.groupName) && singleGroupId(audience) === null;
}
```

with:

```ts
/** {שם הקבוצה} in a message that isn't for one trip or group alone: the server refuses it. */
export function groupNameMisplaced(text: string, audience: MessageAudience): boolean {
  return text.includes(MESSAGE_TOKENS.groupName) && singleGroupId(audience) === null;
}

/**
 * The whole message as the preview shows it: the ready template's opening, the text as one paragraph the way WhatsApp
 * takes it (or `empty` while there's none), and the closing line. Without a frame, the text alone. The footer goes
 * under it, apart.
 */
export function previewText(frame: Pick<MessageFrame, "before" | "after"> | null, text: string, empty: string): string {
  const body = readyText(text) || empty;
  return frame ? `${frame.before}\n${body}\n${frame.after}` : body;
}
```

- [ ] **Step 6: Run the tests to verify they pass, then typecheck and lint**

Run: `cd /d/work/Ronit-Project-ready-templates/dashboard && npx vitest run src/data/rules.test.ts src/screens/greetings/messages-model.test.ts`
Expected: PASS, both files.

Run: `npm run typecheck && npm run lint`
Expected: no errors. (`messagesCopy.steps` still holds `review` until Task 3; an object with an extra key still fits `Record<MessageStepName, string>`.)

- [ ] **Step 7: Commit**

```bash
cd /d/work/Ronit-Project-ready-templates
git add dashboard/src/data/rules.ts dashboard/src/data/rules.test.ts dashboard/src/data/types.ts dashboard/src/screens/greetings/messages-model.ts dashboard/src/screens/greetings/messages-model.test.ts
git commit -m "$(cat <<'EOF'
Show a message's steps as Write, Approve, Sending, Sent, and flatten its text as the ready template does

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: The message's frame: the type, the demo's DTO, the preview and the editor

**Files:**
- Modify: `dashboard/src/data/types.ts:516-523` (`CustomMessage`)
- Modify: `dashboard/src/data/demo/demoMessages.ts:18-36, 98-99, 312`
- Modify: `dashboard/src/screens/greetings/MessagePreview.tsx` (whole file)
- Modify: `dashboard/src/screens/greetings/MessageEditor.tsx:148, 275, 280-282, 361-375`
- Modify: `dashboard/src/content/messages.he.ts:74-80, 178-183`, `dashboard/src/content/messages.en.ts:69-74, 168-172`
- Test: `dashboard/src/data/demo/demoMessages.test.ts`
- Test: `dashboard/src/screens/greetings/messages-model.test.ts:54` (fixture)

**Interfaces:**
- Consumes: `MessageFrame` (types.ts), `previewText(frame, text, empty)` (messages-model.ts), both from Task 1.
- Produces:
  - `CustomMessage.frame: MessageFrame`. `CustomMessage.ad` no longer exists.
  - `MessagePreview` props: `{ text: string; frame: MessageFrame | null; media: MessageMedia | null; mediaUrl: string; groupName: string | null; time?: string; showSender?: boolean; className?: string }` (no `isAd`, no `ad`).
  - Copy keys `messagesCopy.editor.paragraphNote: string` and `messagesCopy.preview.frameOnSave: string`.
  - The demo's `full()` returns `frame`, from a private `FRAMES: Record<"ad" | "plain", MessageFrame>` in `demoMessages.ts` (Task 4 keeps it).

- [ ] **Step 1: Write the failing demo test**

In `dashboard/src/data/demo/demoMessages.test.ts`, replace:

```ts
const { firstName, groupName } = MESSAGE_TOKENS;
```

with:

```ts
const { firstName, groupName } = MESSAGE_TOKENS;
/** The ready templates' lines as the server sends them for the sender רונית ברש (the contract's demo strings). */
const AD_FRAME = {
  before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
  after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
  footer: "רונית ברש. להסרה השיבו הסר",
};
const PLAIN_FRAME = { before: "שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:", after: "לשאלות אפשר להשיב להודעה הזאת.", footer: null };
```

Then add this test right after the test `"starts with a message at each step"` (after its closing `});`):

```ts
  it("frames a message in its wording's ready template lines, and follows the saved switch", async () => {
    const { service } = setup();
    const list = await service.list();
    expect((await service.get(list[1].id)).frame).toEqual(AD_FRAME);
    expect((await service.get(list[2].id)).frame).toEqual(PLAIN_FRAME);
    const { id } = await service.create({ title: "עדכון לנוסעים" });
    expect((await service.update(id, { isAd: false })).frame).toEqual(PLAIN_FRAME);
    expect((await service.update(id, { isAd: true })).frame).toEqual(AD_FRAME);
  });
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd /d/work/Ronit-Project-ready-templates/dashboard && npx vitest run src/data/demo/demoMessages.test.ts`
Expected: FAIL on the new test only: `expected undefined to deeply equal { before: …`.

- [ ] **Step 3: Put `frame` in place of `ad` in the type**

In `dashboard/src/data/types.ts`, replace:

```ts
  message: string;
  /** "פרסומת" above the text, and the sender and how to stop below it. */
  isAd: boolean;
  /** The advertisement's two lines; the editor shows them and never edits them. */
  ad: { firstLine: string; footer: string };
  media: MessageMedia | null;
```

with:

```ts
  message: string;
  /** Which ready template's wording it goes out in: the advertisement (פרסומת, how to sign up, how to opt out) or a plain update. */
  isAd: boolean;
  /** The saved wording's lines around the text, as the server sends them; the editor shows them and never edits them. */
  frame: MessageFrame;
  media: MessageMedia | null;
```

- [ ] **Step 4: Give the demo's messages their frame**

In `dashboard/src/data/demo/demoMessages.ts`, in the `../types` import list, replace:

```ts
  MessageAudience,
  MessageMedia,
```

with:

```ts
  MessageAudience,
  MessageFrame,
  MessageMedia,
```

Replace:

```ts
/** The demo signs its advertisements with the brand; the server signs with its MESSAGES_SENDER_NAME. */
const AD = { firstLine: "פרסומת", footer: "אור הצדיק. להסרה השיבו הסר" };
```

with:

```ts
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
```

In `full`, replace:

```ts
      ad: { ...AD },
```

with:

```ts
      frame: { ...FRAMES[m.isAd ? "ad" : "plain"] },
```

- [ ] **Step 5: Give the model test's fixture a frame**

In `dashboard/src/screens/greetings/messages-model.test.ts`, replace:

```ts
    ad: { firstLine: "פרסומת", footer: "אור הצדיק. להסרה השיבו הסר" },
```

with:

```ts
    frame: {
      before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
      after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
      footer: "רונית ברש. להסרה השיבו הסר",
    },
```

- [ ] **Step 6: Render the frame in the preview**

Replace the whole of `dashboard/src/screens/greetings/MessagePreview.tsx` with:

```tsx
import { useCopy } from "../../content/locale";
import { MESSAGE_TOKENS } from "../../data/messages";
import type { MessageFrame, MessageMedia } from "../../data/types";
import { ChatPreview } from "../../ui/ChatPreview";
import { Icon } from "../../ui/Icon";
import { Ltr } from "../../ui/Ltr";
import { fileSize, previewText } from "./messages-model";

interface MessagePreviewProps {
  text: string;
  /** The ready template's lines around the text, as the server sends them; null shows the text alone. */
  frame: MessageFrame | null;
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
 * The message as WhatsApp shows it: the file on top, the ready template's opening with a made-up first name, the text
 * as one paragraph, the closing line, then the footer. Right to left in English too, because the message is Hebrew.
 */
export function MessagePreview({ text, frame, media, mediaUrl, groupName, time, showSender = true, className }: MessagePreviewProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.preview;
  const values: Record<string, string> = {
    [MESSAGE_TOKENS.firstName]: copy.sampleName,
    ...(groupName ? { [MESSAGE_TOKENS.groupName]: groupName } : {}),
  };
  return (
    <div dir="rtl" className={className}>
      <ChatPreview
        text={previewText(frame, text, copy.empty)}
        values={values}
        time={time}
        showSender={showSender}
        header={media ? <MediaTile media={media} url={mediaUrl} /> : undefined}
        footer={frame?.footer ?? undefined}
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

- [ ] **Step 7: Wire the editor: the note under the text, and the preview's frame**

In `dashboard/src/screens/greetings/MessageEditor.tsx`, replace:

```tsx
  const lengthId = useId();
```

with:

```tsx
  const lengthId = useId();
  const noteId = useId();
```

Replace:

```tsx
          describedBy={lengthId}
```

with:

```tsx
          describedBy={`${lengthId} ${noteId}`}
```

Replace:

```tsx
      <p id={lengthId} className={cx("text-caption", length > MESSAGE_TEXT_LIMIT ? "text-status-warning" : "text-mute")}>
        {copy.editor.length(formatNumber(length), formatNumber(MESSAGE_TEXT_LIMIT))}
      </p>
```

with:

```tsx
      <p id={lengthId} className={cx("text-caption", length > MESSAGE_TEXT_LIMIT ? "text-status-warning" : "text-mute")}>
        {copy.editor.length(formatNumber(length), formatNumber(MESSAGE_TEXT_LIMIT))}
      </p>
      <p id={noteId} className="text-caption text-mute">
        {copy.editor.paragraphNote}
      </p>
```

Replace:

```tsx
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
```

with:

```tsx
  // The server sends the lines of the saved switch's wording: while the switch has an unsaved change, the text shows alone.
  const framed = draft.isAd === message.isAd;
  const preview = (
    <Surface variant="glass" compact={phone} aria-label={copy.preview.title} className="flex flex-col gap-3">
      <SectionHeader title={copy.preview.title} surface="glass" flush />
      <MessagePreview
        text={draft.message}
        frame={framed ? message.frame : null}
        media={message.media}
        mediaUrl={mediaUrl}
        groupName={groupName}
        time={draft.when === "at" ? draft.time : undefined}
        showSender={!phone}
      />
      {framed ? null : <p className="text-caption text-mute">{copy.preview.frameOnSave}</p>}
    </Surface>
  );
```

The 800 limit needs nothing more here: the text box's `maxLength`, the counter and the save's `overLimit` check all read `MESSAGE_TEXT_LIMIT` (Task 1).

- [ ] **Step 8: Add the editor's and the preview's lines**

In `dashboard/src/content/messages.he.ts`, replace:

```ts
    length: (count: string, limit: string) => `${count} מתוך ${limit} תווים`,
    groupNameMisplaced: "את שם הקבוצה אפשר לשים רק בהודעה לטיסה או לקבוצה אחת, בלי נמענים נוספים.",
    /** The advertisement switch. */
    ad: {
      label: "פרסומת",
      note: "בראש ההודעה תופיע השורה פרסומת, ובסופה השולח ואיך מסירים את עצמם מהרשימה. מכבים רק בעדכון ענייני, כמו שעת טיסה לנוסעים בה.",
    },
```

with:

```ts
    length: (count: string, limit: string) => `${count} מתוך ${limit} תווים`,
    /** Under the text: the ready template takes it as one paragraph (readyText). */
    paragraphNote: "WhatsApp שולח את הטקסט כפסקה אחת: ירידות שורה הופכות לרווחים.",
    groupNameMisplaced: "את שם הקבוצה אפשר לשים רק בהודעה לטיסה או לקבוצה אחת, בלי נמענים נוספים.",
    /** The advertisement switch: which of the ready templates' two wordings the message goes out in. */
    ad: {
      label: "פרסומת",
      note: "כשהמתג דולק, ההודעה נפתחת בשורה פרסומת ומזמינה להירשם, ובסופה השולח ואיך מסירים את עצמם מהרשימה. כשהוא כבוי, זה עדכון ענייני שמזמין לשאול שאלות. מכבים רק בעדכון כזה, כמו שעת טיסה לנוסעים בה.",
    },
```

and replace:

```ts
    empty: "הנוסח יופיע כאן",
  },
```

with:

```ts
    empty: "הנוסח יופיע כאן",
    /** Under the preview while the advertisement switch has an unsaved change: the server sends the saved wording's lines. */
    frameOnSave: "שורות הפתיחה והסיום יתעדכנו אחרי השמירה.",
  },
```

In `dashboard/src/content/messages.en.ts`, replace:

```ts
    length: (count, limit) => `${count} of ${limit} characters`,
    groupNameMisplaced: "The group's name only goes in a message to one trip or group, with nobody else.",
    ad: {
      label: "Advertisement",
      note: "The line פרסומת opens the message, and the sender and how to opt out close it. Turn it off only for a plain update, like a flight time for its passengers.",
    },
```

with:

```ts
    length: (count, limit) => `${count} of ${limit} characters`,
    paragraphNote: "WhatsApp sends the text as one paragraph: line breaks become spaces.",
    groupNameMisplaced: "The group's name only goes in a message to one trip or group, with nobody else.",
    ad: {
      label: "Advertisement",
      note: "When it's on, the message opens with the line פרסומת and invites people to sign up, and the sender and how to opt out close it. When it's off, it's a plain update that invites questions. Turn it off only for an update like that, such as a flight time for its passengers.",
    },
```

and replace:

```ts
    empty: "The text shows here",
  },
```

with:

```ts
    empty: "The text shows here",
    frameOnSave: "The opening and closing lines update once you save.",
  },
```

- [ ] **Step 9: Run the tests, typecheck and lint**

Run: `cd /d/work/Ronit-Project-ready-templates/dashboard && npx vitest run src/data/demo/demoMessages.test.ts src/screens/greetings/messages-model.test.ts`
Expected: PASS, both files.

Run: `npm run typecheck && npm run lint`
Expected: no errors. `grep -rn "firstLine\|message\.ad\b" src` prints nothing.

- [ ] **Step 10: Commit**

```bash
cd /d/work/Ronit-Project-ready-templates
git add dashboard/src/data/types.ts dashboard/src/data/demo/demoMessages.ts dashboard/src/data/demo/demoMessages.test.ts dashboard/src/screens/greetings/messages-model.test.ts dashboard/src/screens/greetings/MessagePreview.tsx dashboard/src/screens/greetings/MessageEditor.tsx dashboard/src/content/messages.he.ts dashboard/src/content/messages.en.ts
git commit -m "$(cat <<'EOF'
Preview a message inside its ready template's lines, and say that line breaks become spaces

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Continue to approval: the send card and the messages' words

**Files:**
- Modify: `dashboard/src/screens/greetings/MessageSendCard.tsx:19, 21, 34-37, 78-106, 177, 206-219`
- Modify: `dashboard/src/content/messages.he.ts` (status, steps, `editor.savedBackToWriting`, media lines, `send`, `errors`)
- Modify: `dashboard/src/content/messages.en.ts` (the same keys)
- Modify: `dashboard/src/screens/greetings/MediaField.tsx:21-24` (doc comment)
- Modify: `dashboard/src/data/services.ts:295` (doc comment)
- Modify: `dashboard/src/data/http/messages.ts:6-9` (doc comment)

**Interfaces:**
- Consumes: `afterSubmit(after: Pick<CustomMessage, "status">): SubmitOutcome` from Task 1; `useMessageAction("submit")` from `data/queries.ts` (unchanged); `saveChanges: () => Promise<boolean>` prop (the editor's `persist`, unchanged).
- Produces:
  - Copy keys `send.submit`, `send.submitted`, `send.submittedWaiting`, `send.submitFailed`, `send.waiting`, `errors["ready-templates-missing"]` and `errors["ready-template-unusable"]`.
  - Removed keys: `steps.review`, `send.submitTitle`, `send.submitBody`, `send.submitConfirm`, `send.savesFirst`, `send.reviewedAtOnce`, `send.rejectedAtOnce`, `errors["starts-with-placeholder"]`, `errors["ends-with-placeholder"]`. Nothing else uses them; the holiday greetings' own `starts-/ends-with-placeholder` lines in `greetings.*.ts` stay.
  - `MessageSendCard`'s props are unchanged.

- [ ] **Step 1: Change the Hebrew copy**

In `dashboard/src/content/messages.he.ts`, make these replacements.

Status:

```ts
    "in-review": "בבדיקת WhatsApp",
```

→

```ts
    "in-review": "ממתינה ל-WhatsApp",
```

Steps:

```ts
  steps: {
    write: "כתיבה",
    review: "בדיקת WhatsApp",
    approve: "אישור",
    sending: "שליחה",
    sent: "נשלחה",
  },
```

→

```ts
  steps: {
    write: "כתיבה",
    approve: "אישור",
    sending: "שליחה",
    sent: "נשלחה",
  },
```

Back to writing after a save:

```ts
    savedBackToWriting: "השינויים נשמרו. ההודעה חזרה לכתיבה, ו-WhatsApp יבדוק אותה שוב.",
```

→

```ts
    savedBackToWriting: "השינויים נשמרו. ההודעה חזרה לכתיבה, וצריך ללחוץ שוב על המשך לאישור.",
```

Back to writing after a file change:

```ts
    attachedBackToWriting: "הקובץ צורף. ההודעה חזרה לכתיבה, ו-WhatsApp יבדוק אותה שוב.",
    removed: "הקובץ הוסר",
    removedBackToWriting: "הקובץ הוסר. ההודעה חזרה לכתיבה, ו-WhatsApp יבדוק אותה שוב.",
```

→

```ts
    attachedBackToWriting: "הקובץ צורף. ההודעה חזרה לכתיבה, וצריך ללחוץ שוב על המשך לאישור.",
    removed: "הקובץ הוסר",
    removedBackToWriting: "הקובץ הוסר. ההודעה חזרה לכתיבה, וצריך ללחוץ שוב על המשך לאישור.",
```

The send card's comment:

```ts
  /** The send card: review, test, approve, follow it going out, stop, send again. */
```

→

```ts
  /** The send card: on to approval, test, approve, follow it going out, stop, send again. */
```

The draft's button, the review dialog's lines (removed) and the toasts:

```ts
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
```

→

```ts
    /** The draft's button: nothing goes to WhatsApp, so nothing asks first. */
    submit: "המשך לאישור",
    /** After it, by where it took the message (afterSubmit). */
    submitted: "ההודעה מוכנה לאישור. אפשר לשלוח בדיקה אלייך.",
    submittedWaiting: "ההודעה ממתינה ל-WhatsApp ותתקדם לבד.",
    submitFailed: "ההודעה לא המשיכה לאישור. אפשר לנסות שוב.",
    /** A message waiting for WhatsApp's first approval of the ready templates. */
    waiting: "WhatsApp מאשר את תבניות ההודעות בפעם הראשונה. זה קורה פעם אחת ויכול לקחת עד יום. ההודעה תתקדם לבד.",
```

The test's dialog (both wordings now have an opening and a closing line):

```ts
    testBody: "ההודעה תגיע לוואטסאפ שלך עם הקובץ ושורות הפרסומת, בדיוק כמו שהנמענים יראו אותה.",
```

→

```ts
    testBody: "ההודעה תגיע לוואטסאפ שלך עם הקובץ ושורות הפתיחה והסיום, בדיוק כמו שהנמענים יראו אותה.",
```

The notices:

```ts
    notConnected: "WhatsApp עוד לא מחובר למערכת. אפשר לכתוב ולשמור הודעות, ולשלוח אותן לבדיקה כשהחיבור יופעל.",
    notSending: "WhatsApp מחובר, אבל השליחה עדיין כבויה. הודעה שאושרה תצא כשהשליחה תופעל.",
    rejected: (reason: string | null) =>
      reason ? `WhatsApp לא אישר את ההודעה (${reason}). אפשר לתקן ולשלוח שוב.` : "WhatsApp לא אישר את ההודעה. אפשר לתקן ולשלוח שוב.",
    paused: "WhatsApp השהה את ההודעה, ובינתיים היא לא יוצאת. אם WhatsApp יאשר אותה שוב, השליחה תמשיך.",
    disabled: "WhatsApp השבית את ההודעה, והיא לא תצא. אפשר לעצור את השליחה ולכתוב הודעה חדשה.",
```

→

```ts
    notConnected: "WhatsApp עוד לא מחובר למערכת. אפשר לכתוב ולשמור הודעות, ולהמשיך איתן לאישור כשהחיבור יופעל.",
    notSending: "WhatsApp מחובר, אבל השליחה עדיין כבויה. הודעה שאושרה תצא כשהשליחה תופעל.",
    /** The ready template that messages like this one share isn't approved now: refused, paused or disabled. */
    rejected: (reason: string | null) =>
      reason
        ? `התבנית של WhatsApp להודעות כמו זו לא מאושרת כרגע (${reason}), ולכן אי אפשר להמשיך איתה לאישור.`
        : "התבנית של WhatsApp להודעות כמו זו לא מאושרת כרגע, ולכן אי אפשר להמשיך איתה לאישור.",
    paused: "WhatsApp השהה את התבנית של הודעות כמו זו, ולכן ההודעה לא יוצאת בינתיים. כשההשהיה תוסר, השליחה תמשיך.",
    disabled: "WhatsApp השבית את התבנית של הודעות כמו זו, ולכן ההודעה לא תצא.",
```

The errors (two removed, two added, three reworded):

```ts
    "empty-message": "אי אפשר לשלוח לבדיקה הודעה ריקה.",
    "empty-audience": "אף אחד לא יקבל את ההודעה. כדאי לבחור נמענים.",
    "too-long": "WhatsApp מקבל עד 1,024 תווים בהודעה כזאת, יחד עם שורת הפרסומת.",
    "starts-with-placeholder": "WhatsApp לא מאשר הודעה שמתחילה בשדה כמו {שם פרטי}. כדאי לפתוח במילה, למשל \"שלום {שם פרטי}\".",
    "ends-with-placeholder": "WhatsApp לא מאשר הודעה שמסתיימת בשדה. כדאי לסיים במילה או בסימן, למשל \"!\".",
    "changed-meanwhile": "ההודעה השתנתה בינתיים. כדאי להסתכל עליה שוב.",
    "whatsapp-error": "WhatsApp לא ענה. אפשר לנסות שוב בעוד כמה דקות.",
    "not-reviewed": "WhatsApp עוד לא אישר את ההודעה.",
```

→

```ts
    "empty-message": "אי אפשר להמשיך לאישור עם הודעה ריקה.",
    "empty-audience": "אף אחד לא יקבל את ההודעה. כדאי לבחור נמענים.",
    "too-long": "הנוסח ארוך מדי. אפשר עד 800 תווים.",
    "changed-meanwhile": "ההודעה השתנתה בינתיים. כדאי להסתכל עליה שוב.",
    "whatsapp-error": "WhatsApp לא ענה. אפשר לנסות שוב בעוד כמה דקות.",
    "ready-templates-missing": "WhatsApp עוד לא מוכן להודעות. אפשר לנסות שוב בעוד כמה דקות.",
    "ready-template-unusable": "התבנית של WhatsApp להודעות כמו זו לא מאושרת כרגע, ולכן אי אפשר להמשיך איתה לאישור.",
    "not-reviewed": "WhatsApp עוד לא אישר את תבניות ההודעות.",
```

- [ ] **Step 2: Change the English copy the same way**

In `dashboard/src/content/messages.en.ts`, make these replacements.

```ts
    "in-review": "In WhatsApp review",
```

→

```ts
    "in-review": "Waiting for WhatsApp",
```

```ts
  steps: {
    write: "Write",
    review: "WhatsApp review",
    approve: "Approve",
    sending: "Sending",
    sent: "Sent",
  },
```

→

```ts
  steps: {
    write: "Write",
    approve: "Approve",
    sending: "Sending",
    sent: "Sent",
  },
```

```ts
    savedBackToWriting: "Changes saved. The message went back to writing, and WhatsApp will review it again.",
```

→

```ts
    savedBackToWriting: "Changes saved. The message went back to writing. Press Continue to approval again.",
```

```ts
    attachedBackToWriting: "File attached. The message went back to writing, and WhatsApp will review it again.",
    removed: "File removed",
    removedBackToWriting: "File removed. The message went back to writing, and WhatsApp will review it again.",
```

→

```ts
    attachedBackToWriting: "File attached. The message went back to writing. Press Continue to approval again.",
    removed: "File removed",
    removedBackToWriting: "File removed. The message went back to writing. Press Continue to approval again.",
```

```ts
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
```

→

```ts
    submit: "Continue to approval",
    submitted: "The message is ready for approval. You can send yourself a test.",
    submittedWaiting: "The message is waiting for WhatsApp and moves on by itself.",
    submitFailed: "The message didn't continue to approval. Please try again.",
    waiting: "WhatsApp is approving the message templates for the first time. This happens once and can take up to a day. The message moves on by itself.",
```

```ts
    testBody: "The message arrives on your WhatsApp with its file and advertisement lines, exactly as recipients will see it.",
```

→

```ts
    testBody: "The message arrives on your WhatsApp with its file and its opening and closing lines, exactly as recipients will see it.",
```

```ts
    notConnected: "WhatsApp isn't connected yet. You can write and save messages, and send them for review once it's connected.",
    notSending: "WhatsApp is connected, but sending is still off. An approved message goes out once it's on.",
    rejected: (reason) =>
      reason ? `WhatsApp didn't approve the message (${reason}). Fix it and send it again.` : "WhatsApp didn't approve the message. Fix it and send it again.",
    paused: "WhatsApp paused the message, so it isn't going out for now. If WhatsApp approves it again, sending carries on.",
    disabled: "WhatsApp disabled the message, and it won't go out. You can stop sending and write a new message.",
```

→

```ts
    notConnected: "WhatsApp isn't connected yet. You can write and save messages, and continue to approval once it's connected.",
    notSending: "WhatsApp is connected, but sending is still off. An approved message goes out once it's on.",
    rejected: (reason) =>
      reason
        ? `WhatsApp's template for messages like this one isn't approved right now (${reason}), so it can't continue to approval.`
        : "WhatsApp's template for messages like this one isn't approved right now, so it can't continue to approval.",
    paused: "WhatsApp paused the template for messages like this one, so the message isn't going out for now. Once the pause is lifted, sending carries on.",
    disabled: "WhatsApp disabled the template for messages like this one, so the message won't go out.",
```

```ts
    "empty-message": "An empty message can't go for review.",
    "empty-audience": "Nobody would get the message. Pick recipients.",
    "too-long": "WhatsApp takes up to 1,024 characters in a message like this, with the advertisement lines.",
    "starts-with-placeholder": "WhatsApp doesn't approve a message that starts with a field like {שם פרטי}. Start with a word, like \"שלום {שם פרטי}\".",
    "ends-with-placeholder": "WhatsApp doesn't approve a message that ends with a field. End with a word or a sign, like \"!\".",
    "changed-meanwhile": "The message changed meanwhile. Take another look at it.",
    "whatsapp-error": "WhatsApp didn't answer. Please try again in a few minutes.",
    "not-reviewed": "WhatsApp hasn't approved the message yet.",
```

→

```ts
    "empty-message": "An empty message can't continue to approval.",
    "empty-audience": "Nobody would get the message. Pick recipients.",
    "too-long": "The text is too long. It can be up to 800 characters.",
    "changed-meanwhile": "The message changed meanwhile. Take another look at it.",
    "whatsapp-error": "WhatsApp didn't answer. Please try again in a few minutes.",
    "ready-templates-missing": "WhatsApp isn't ready for messages yet. Please try again in a few minutes.",
    "ready-template-unusable": "WhatsApp's template for messages like this one isn't approved right now, so it can't continue to approval.",
    "not-reviewed": "WhatsApp hasn't approved the message templates yet.",
```

- [ ] **Step 3: Make the draft's button save first and move on, with no dialog**

In `dashboard/src/screens/greetings/MessageSendCard.tsx`, replace:

```tsx
import { canResend, canStop, errorText, isOpen, MESSAGE_TONE, sendNotice, type SendNotice } from "./messages-model";

type Confirming = "submit" | "test" | "approve" | "stop" | "resend" | null;
```

with:

```tsx
import { afterSubmit, canResend, canStop, errorText, isOpen, MESSAGE_TONE, sendNotice, type SendNotice } from "./messages-model";

type Confirming = "test" | "approve" | "stop" | "resend" | null;
```

Replace:

```tsx
/**
 * Sending, step by step: WhatsApp's review, a test to yourself, the approval, then the message going out, with a way
 * to stop it or to send it again to the ones it didn't reach. Says what stands in the way, and who stopped it.
 */
```

with:

```tsx
/**
 * Sending, step by step: on to approval, a test to yourself, the approval, then the message going out, with a way to
 * stop it or to send it again to the ones it didn't reach. Says what stands in the way, and who stopped it.
 */
```

Replace:

```tsx
  const ask = (next: Exclude<Confirming, null>) => {
    if (changing && (next === "submit" || next === "test" || next === "approve")) {
      toast.show({ message: copy.stillSaving, tone: "warning" });
      return;
    }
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
```

with:

```tsx
  const ask = (next: Exclude<Confirming, null>) => {
    if (changing && (next === "test" || next === "approve")) {
      toast.show({ message: copy.stillSaving, tone: "warning" });
      return;
    }
    // The test and the approval go by the saved message, so unsaved changes come first.
    if (dirty && (next === "test" || next === "approve")) {
      toast.show({ message: copy.saveFirst, tone: "warning" });
      return;
    }
    if (next === "approve") void current.refetch();
    setConfirming(next);
  };

  // Nothing goes to WhatsApp here, so nothing asks first: unsaved changes are saved, then the message moves on, at once
  // when WhatsApp has approved the ready templates.
  const continueToApproval = async () => {
    if (changing) {
      toast.show({ message: copy.stillSaving, tone: "warning" });
      return;
    }
    setSaving(true);
    const ready = !dirty || (await saveChanges());
    setSaving(false);
    if (!ready) return;
    run(submit, (after) => (afterSubmit(after) === "waiting" ? copy.submittedWaiting : copy.submitted), copy.submitFailed);
  };
```

Replace:

```tsx
              <GooButton size={size} onClick={() => ask("submit")} disabled={!(whatsapp.data?.connected ?? false) || pending || changing}>
```

with:

```tsx
              <GooButton size={size} onClick={() => void continueToApproval()} disabled={!(whatsapp.data?.connected ?? false) || pending || changing}>
```

Delete the submit dialog. Replace:

```tsx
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
```

with:

```tsx
      <ConfirmDialog
        open={confirming === "test"}
```

Nothing else in the card changes. `statusLine` already shows `copy.waiting` (now the contract's in-review note) for an `in-review` message, the awaiting-approval card (Send me a test, then Approve) stays as it is, and `pending` still includes `saving`, so the button is disabled while the save runs.

- [ ] **Step 4: Fix the doc comments that still speak of WhatsApp's review**

In `dashboard/src/screens/greetings/MediaField.tsx`, replace:

```tsx
/**
 * The message's one file: a picture, a video or a PDF. It attaches, or comes off, at once rather than with Save, and a
 * message past writing goes back to it, because WhatsApp reviews the file with the text.
 */
```

with:

```tsx
/**
 * The message's one file: a picture, a video or a PDF. It attaches, or comes off, at once rather than with Save, and a
 * message past writing goes back to it: the file picks the ready template, and the approval's test was of the old one.
 */
```

In `dashboard/src/data/services.ts`, replace:

```ts
  /** Sends the text to WhatsApp for review. */
  submit(id: string): Promise<CustomMessage>;
```

with:

```ts
  /** Continue to approval: the message takes the ready template that matches it; nothing goes to WhatsApp. */
  submit(id: string): Promise<CustomMessage>;
```

In `dashboard/src/data/http/messages.ts`, replace:

```ts
/**
 * Custom messages: written, sent for WhatsApp's review, tested and approved here; the server sends them through Zernio
 * within quiet times and WhatsApp's daily limit.
 */
```

with:

```ts
/**
 * Custom messages: written, taken on to approval in a ready WhatsApp template, tested and approved here; the server
 * sends them through Zernio within quiet times and WhatsApp's daily limit.
 */
```

- [ ] **Step 5: Typecheck, lint, the related tests, and a check for leftovers**

Run: `cd /d/work/Ronit-Project-ready-templates/dashboard && npm run typecheck && npm run lint`
Expected: no errors. A missed key in either copy file shows here, because `messages.en.ts` must match `messages.he.ts` key for key.

Run: `npx vitest run src/screens/greetings src/data/demo src/data/http/messages.test.ts`
Expected: PASS.

Run:

```bash
grep -rn "submitTitle\|submitBody\|submitConfirm\|savesFirst\|reviewedAtOnce\|rejectedAtOnce\|starts-with-placeholder\|ends-with-placeholder\|יבדוק אותה שוב\|review it again" src --include=*.ts --include=*.tsx | grep -v "src/content/greetings\.\|src/content/holidays\."
```

Expected: no output (the holiday greetings keep their own placeholder lines).

- [ ] **Step 6: Commit**

```bash
cd /d/work/Ronit-Project-ready-templates
git add dashboard/src/screens/greetings/MessageSendCard.tsx dashboard/src/screens/greetings/MediaField.tsx dashboard/src/content/messages.he.ts dashboard/src/content/messages.en.ts dashboard/src/data/services.ts dashboard/src/data/http/messages.ts
git commit -m "$(cat <<'EOF'
Continue to approval with no confirm, saving first, and word the messages for ready templates

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: The demo account follows the new flow

**Files:**
- Modify: `dashboard/src/data/demo/demoMessages.ts` (rules import, `Stored`, `sample`, the four samples, `tested`, `backToWriting`, one comment in `update`, `submit`)
- Test: `dashboard/src/data/demo/demoMessages.test.ts`

**Interfaces:**
- Consumes: `readyText(text: string): string` and `MESSAGE_TEXT_LIMIT` (800) from `data/rules.ts` (Task 1); `FRAMES` and `frame` in `full()` (Task 2, unchanged here).
- Produces (the demo's `MessagesService`, mirroring the server):
  - `submit(id)`: 409 `WRONG_STAGE` unless `draft`; 400 `EMPTY_MESSAGE` when `readyText(text)` is empty; 400 `TOO_LONG` when `readyText(text).length > 800`; 400 `EMPTY_AUDIENCE`; 400 `PLACEHOLDER_NOT_ALLOWED`. Otherwise `status: "awaiting-approval"`, `template: { status: "APPROVED", reason: null }`, at once. A text that starts or ends with a field goes through.
  - `testedByYou` is `lastTest` by the signed-in person at or after `contentAt`. `contentAt` is set on create and on every text, switch or file change, including `attach` and removing the file.
  - `stage` stays as the server's (`in-review` → `"review"`, …); the DTO is otherwise unchanged.

- [ ] **Step 1: Write the failing tests**

In `dashboard/src/data/demo/demoMessages.test.ts`, replace:

```ts
import { describe, expect, it } from "vitest";
```

with:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
```

Replace:

```ts
/** A message to the trip, through review, a test and approval. */
async function approvedMessage(service: MessagesService): Promise<string> {
```

with:

```ts
// The clock stands at 2026-10-28 13:30 UTC (src/test/setup.ts); a test that moves it puts it back.
afterEach(() => {
  vi.setSystemTime(new Date("2026-10-28T13:30:00Z"));
});

/** A message to the trip, through Continue to approval, a test and the approval: scheduled, tested at 13:30. */
async function approvedMessage(service: MessagesService): Promise<string> {
```

Add this test right after the test `"frames a message in its wording's ready template lines, and follows the saved switch"` (Task 2):

```ts
  it("writes its samples to sit inside the ready template, which greets by name", async () => {
    const { service } = setup();
    for (const { id } of await service.list()) expect((await service.get(id)).message).not.toMatch(/^שלום/);
  });
```

Rename the test `"goes from writing through review and a test to approval"`: replace its first line

```ts
  it("goes from writing through review and a test to approval", async () => {
```

with:

```ts
  it("goes from writing straight to approval, and approves only after a test", async () => {
```

(its body stays as it is).

Replace the whole test:

```ts
  it("sends an approved message back to approval for a new time, and back to writing for a new text", async () => {
    const { service } = setup();
    const id = await approvedMessage(service);
    expect(await service.update(id, { sendAt: "2026-11-02T08:00:00.000Z" })).toMatchObject({ status: "awaiting-approval", testedByYou: true, approvedAt: null });
    expect(await service.update(id, { isAd: false })).toMatchObject({ status: "draft", template: null, testedByYou: false });
    expect(await code(service.update(id, { sendAt: "2026-10-28T13:00:00.000Z" }))).toBe("SEND_TIME_PASSED");
  });
```

with these three tests:

```ts
  it("sends an approved message back to approval for a new time, and keeps its test", async () => {
    const { service } = setup();
    const id = await approvedMessage(service);
    expect(await service.update(id, { sendAt: "2026-11-02T08:00:00.000Z" })).toMatchObject({ status: "awaiting-approval", testedByYou: true, approvedAt: null });
    expect(await code(service.update(id, { sendAt: "2026-10-28T13:00:00.000Z" }))).toBe("SEND_TIME_PASSED");
  });

  it("sends a message back to writing for a new text, switch or file, and asks for a new test", async () => {
    const { service } = setup();
    const id = await approvedMessage(service);
    // The clock stands still in tests: move it, so the changes come after the test.
    vi.setSystemTime(new Date("2026-10-28T13:40:00Z"));
    expect(await service.update(id, { isAd: false })).toMatchObject({ status: "draft", template: null, testedByYou: false, frame: { footer: null } });
    expect(await service.submit(id)).toMatchObject({ status: "awaiting-approval", template: { status: "APPROVED" }, testedByYou: false });
    expect(await code(service.approve(id))).toBe("NEEDS_TEST");
    expect((await service.sendTest(id)).testedByYou).toBe(true);
    vi.setSystemTime(new Date("2026-10-28T13:50:00Z"));
    expect(await service.attach(id, new File(["%PDF-1.7"], "תוכנית.pdf", { type: "application/pdf" }))).toMatchObject({ status: "draft", testedByYou: false });
    expect((await service.submit(id)).testedByYou).toBe(false);
    expect((await service.sendTest(id)).testedByYou).toBe(true);
    expect(await service.approve(id)).toMatchObject({ status: "scheduled", sendAt: "2026-10-28T13:50:00.000Z" });
  });

  it("takes up to 800 characters, counted as one paragraph, and a text that opens or closes with a field", async () => {
    const { service } = setup();
    const trip: MessageAudience = { ...EMPTY_AUDIENCE, groupIds: ["g-trip"] };
    const { id } = await service.create({ title: "עדכון לנוסעים" });
    await service.update(id, { message: "א".repeat(801), audience: trip });
    expect(await code(service.submit(id))).toBe("TOO_LONG");
    await service.update(id, { message: "א".repeat(800) });
    expect(await service.submit(id)).toMatchObject({ status: "awaiting-approval" });
    const other = await service.create({ title: "לנוסעים" });
    await service.update(other.id, { message: `${firstName}, נתראה ב${groupName}`, audience: trip });
    expect(await service.submit(other.id)).toMatchObject({ status: "awaiting-approval", template: { status: "APPROVED" } });
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd /d/work/Ronit-Project-ready-templates/dashboard && npx vitest run src/data/demo/demoMessages.test.ts`

Expected: FAIL in two tests:
- `"writes its samples to sit inside the ready template…"`: `expected 'שלום {שם פרטי}, ביום חמישי…' not to match /^שלום/`.
- `"takes up to 800 characters…"`: `expected null to be 'TOO_LONG'`.

The new-test-after-a-change test already passes: on the demo's reachable paths the old `reviewedAt` rule gives the same answers. It stays as the guard for the switch to `contentAt`.

- [ ] **Step 3: Implement the demo's new flow**

In `dashboard/src/data/demo/demoMessages.ts`, replace the rules import:

```ts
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
```

with:

```ts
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
```

In `Stored`, replace:

```ts
  template: TemplateReview | null;
  /** When WhatsApp last approved the text: a test from before it doesn't count. */
  reviewedAt: string | null;
  media: MessageMedia | null;
```

with:

```ts
  template: TemplateReview | null;
  /** When the text, the advertisement switch or the file last changed: a test from before it doesn't count. */
  contentAt: string;
  media: MessageMedia | null;
```

In `sample`, replace:

```ts
    template: null,
    reviewedAt: null,
    media: null,
```

with:

```ts
    template: null,
    contentAt: fields.createdAt,
    media: null,
```

Replace the samples, from `const { firstName, groupName } = MESSAGE_TOKENS;` through the end of the `stored` array:

```ts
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
```

with:

```ts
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
```

Replace the tested rule:

```ts
  /** The signed-in person had a test of the text WhatsApp approved last, as approving asks. */
  const tested = (m: Stored) => m.lastTest !== null && m.lastTest.toUserId === me.id && m.reviewedAt !== null && m.lastTest.at >= m.reviewedAt;
```

with:

```ts
  /** The signed-in person had a test since the text, switch or file last changed, as approving asks (the server's testedBy). */
  const tested = (m: Stored) => m.lastTest !== null && m.lastTest.toUserId === me.id && m.lastTest.at >= m.contentAt;
```

Replace:

```ts
  /** A new text, advertisement switch or file: WhatsApp reviews it again, and any approval and test are gone. */
  const backToWriting = (m: Stored) => {
    m.status = "draft";
    m.template = null;
    m.reviewedAt = null;
    m.approvedAt = null;
    m.approvedByUserId = null;
  };
```

with:

```ts
  /** A new text, advertisement switch or file: back to writing without its template or approval, and older tests no longer count. */
  const backToWriting = (m: Stored) => {
    m.status = "draft";
    m.template = null;
    m.contentAt = iso(now());
    m.approvedAt = null;
    m.approvedByUserId = null;
  };
```

In `update`, replace the comment:

```ts
      // A reviewed text keeps {שם הקבוצה} only while the audience is one trip or group alone.
```

with:

```ts
      // A text past writing keeps {שם הקבוצה} only while the audience is one trip or group alone.
```

Replace `submit`:

```ts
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
```

with:

```ts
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
```

The demo's `update` keeps taking any length, as it does today. The live server's validator caps the saved text at 800, and the editor never sends more.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd /d/work/Ronit-Project-ready-templates/dashboard && npx vitest run src/data/demo/demoMessages.test.ts src/data/demo/demoServices.test.ts`
Expected: PASS, both files (the demo services still list the samples as `draft`, `awaiting-approval`, `sending`, `completed`).

- [ ] **Step 5: Typecheck and lint**

Run: `npm run typecheck && npm run lint`
Expected: no errors. `grep -rn "reviewedAt" src` prints nothing.

- [ ] **Step 6: Commit**

```bash
cd /d/work/Ronit-Project-ready-templates
git add dashboard/src/data/demo/demoMessages.ts dashboard/src/data/demo/demoMessages.test.ts
git commit -m "$(cat <<'EOF'
Mirror the ready templates in the demo's messages: straight to approval, 800 characters, tests after the last change

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Final check

**Files:** none changed, unless a check fails.

**Interfaces:**
- Consumes: everything from Tasks 1–4.
- Produces: a green typecheck and lint, and a dashboard test run whose only failures are the known ones.

- [ ] **Step 1: Typecheck and lint the whole dashboard**

Run: `cd /d/work/Ronit-Project-ready-templates/dashboard && npm run typecheck && npm run lint`
Expected: no errors.

- [ ] **Step 2: Run every dashboard test**

Run: `npx vitest run`
Expected: the only failures are the 5 known ones in `src/app/routes.test.tsx` and `src/app/desktop/DesktopShell.test.tsx`. If another file fails on a timeout, rerun it alone (`npx vitest run <file>`) before treating it as broken.

- [ ] **Step 3: Look for anything left of the old flow**

Run:

```bash
grep -rn "reviewedAt\|firstLine\|savesFirst\|submitTitle\|reviewedAtOnce\|rejectedAtOnce\|ask(\"submit\")" src --include=*.ts --include=*.tsx
grep -n "^ *review:" src/content/messages.he.ts src/content/messages.en.ts
```

Expected: no output from either. The second is scoped to the messages copy on purpose: the holiday greetings and the customers screen keep their own `review` keys, and `^ *` keeps `preview:` out.

- [ ] **Step 4: Check the branch holds only this plan's dashboard work**

Run: `cd /d/work/Ronit-Project-ready-templates && git status --short && git log --oneline -6`
Expected: a clean tree (no `.impeccable/`, `.superpowers/` or `.env` staged or committed), and the four commits from Tasks 1–4 on top of whatever the other plans committed.

- [ ] **Step 5: Commit only if a check needed a fix**

If Steps 1–3 needed a change, commit just the files you touched:

```bash
cd /d/work/Ronit-Project-ready-templates
git add <the exact files you fixed>
git commit -m "$(cat <<'EOF'
Fix what the dashboard's final check found for ready templates

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

Otherwise there is nothing to commit. The user checks the screens by eye: the steps pill (Write, Approve, Sending, Sent), the send card's Continue to approval with no dialog, the preview inside the template's lines with the note under the text, and the demo account clicking through the same flow.
