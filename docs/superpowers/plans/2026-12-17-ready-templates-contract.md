# Ready templates: the contract shared by the plans

Spec: `docs/superpowers/specs/2026-12-17-ready-templates-design.md` (commit 49f18e0).

There are four plans:
- `…-server-foundation.md`
- `…-server-flow.md`
- `…-dashboard.md`
- `…-sandbox.md`

All four use exactly the names, shapes, strings and codes below. Anything a plan needs that isn't listed here stays private to that plan's files. Build order: server foundation → server flow → dashboard → sandbox.

## Files that already exist (committed with this contract)

Made from the already-public flyer `Server/public/uman-kislev.jpeg`:
- `Server/public/ready-samples/sample.jpg`: JPEG, 1001×1570, 301,790 bytes.
- `Server/public/ready-samples/sample.mp4`: H.264 Constrained Baseline, yuv420p, 720×1130, 2 s, no audio, about 204 KB.
- `Server/public/ready-samples/sample.pdf`: one page, about 320 KB.

## Migration `Server/src/db/migrations/017_ready_templates.ts` (server foundation)

Registered in `Server/src/db/migrations/index.ts` after 016. SQL, in this order:

```sql
ALTER TABLE whatsapp_templates DROP CONSTRAINT whatsapp_templates_purpose_check;
ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_purpose_check
  CHECK (purpose IN ('holiday', 'birthday', 'custom', 'ready'));
ALTER TABLE whatsapp_templates ADD COLUMN ready_ad boolean;
ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_ready_ad
  CHECK ((purpose = 'ready') = (ready_ad IS NOT NULL));
ALTER TABLE campaigns ADD COLUMN content_at timestamptz;
UPDATE campaigns SET content_at = COALESCE(updated_at, created_at);
ALTER TABLE campaigns ALTER COLUMN content_at SET DEFAULT now();
ALTER TABLE campaigns ALTER COLUMN content_at SET NOT NULL;
UPDATE campaigns
SET status = 'draft', template_name = NULL, approved_at = NULL, approved_by = NULL,
  send_at = CASE WHEN send_at <= now() THEN NULL ELSE send_at END, content_at = now(), updated_at = now()
WHERE kind = 'custom' AND status IN ('draft', 'in-review', 'awaiting-approval', 'scheduled');
```

The planner checks the real column and constraint names against migrations 001, 005 and 014 and keeps the effect identical.

The reset sets `content_at = now()` (changed 2026-12-17): a test never changes `updated_at`, so without it a test of a message's old template could count for the new wording. Every message the reset puts back needs a new test.

## New server module `Server/src/domains/greetings/ready-templates.ts` (server foundation)

### Pure helpers (no I/O)

```ts
export const READY_VERSION = "v1";
export const READY_TEXT_LIMIT = 800;
export const NO_NAME_GREETING = "רב";          // "שלום רב," when there's no first name
export const READY_SAMPLE_NAME = "שרה";
export interface ReadyVariant { isAd: boolean; kind: MediaKind | null }   // MediaKind from message-media.ts
export const READY_VARIANTS: readonly ReadyVariant[];
//   order: ad text, ad image, ad video, ad document, plain text, plain image, plain video, plain document
export function readyTemplateName(variant: ReadyVariant): string;
//   `ready_${READY_VERSION}_${isAd ? "ad" : "plain"}_${kind ?? "text"}` → e.g. ready_v1_ad_text, ready_v1_plain_document
export function readyBody(isAd: boolean, senderName: string): string;
export function readyFooter(isAd: boolean, senderName: string): string | null;   // ad: adFooter(senderName); plain: null
export function readyExamples(isAd: boolean): [string, string];
export function readyText(text: string): string;          // templateValue(text) ?? "": the text as it goes into {{2}}
export function readyParams(firstName: string | null | undefined, filledText: string): [string, string] | null;
//   [templateValue(firstName) ?? NO_NAME_GREETING, templateValue(filledText)]; null when the text flattens to nothing
export function readyFilledBody(isAd: boolean, senderName: string, params: readonly [string, string]): string;
//   readyBody with {{1}} and {{2}} replaced; no footer (this is messages.body, the history)
export interface ReadyFrame { before: string; after: string; footer: string | null }
export function readyFrame(isAd: boolean, senderName: string): ReadyFrame;
//   before = the body before "\n{{2}}", with "{{1}}" replaced by "{שם פרטי}"; after = the body after "{{2}}\n"; footer = readyFooter
```

### The bodies

`s` is `senderName.trim()`. The strings are exact, with `\n` meaning a line break:
- Advertisement: `פרסומת\nשלום {{1}}, יש עדכון מ${s} (אור הצדיק) על הנסיעות לאומן:\n{{2}}\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.`
- Plain update: `שלום {{1}}, עדכון מ${s} (אור הצדיק) לגבי הנסיעה לאומן:\n{{2}}\nלשאלות אפשר להשיב להודעה הזאת.`

### The examples

- Advertisement: `["שרה", "ההרשמה לטיסה לראש השנה נפתחה, ומספר המקומות מוגבל."]`
- Plain update: `["שרה", "שעת ההמראה עודכנה ל-06:30. נא להגיע לשדה שלוש שעות לפני."]`

### Functions with I/O

```ts
export const READY_SAMPLES_DIR: string;
//   join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public", "ready-samples"), resolved from the
//   module like app.ts's PUBLIC_DIR, never from process.cwd(): the sandbox moves the working directory.
//   This is Server/public/ready-samples in src/, and /app/public/ready-samples in the image.
export interface ReadyTemplateDeps {
  db: Db; zernio: ZernioClient; language: string; senderName: string;
  mediaDir: string; mediaPublicUrl: string | undefined; samplesDir: string; now: () => Date;
}
export async function ensureReadyTemplates(deps: ReadyTemplateDeps):
  Promise<{ created: string[]; adopted: string[]; skipped: string[]; failed: string[] }>;
export async function recheckReadyTemplates(deps: { db: Db; zernio: ZernioClient; now: () => Date }, olderThanMs?: number): Promise<number>;   // default 3_600_000
export async function readyTemplateFor(db: Queryable, isAd: boolean, kind: MediaKind | null):
  Promise<{ name: string; status: TemplateStatus } | null>;
export async function runTemplateChecks(deps: ReadyTemplateDeps): Promise<void>;
//   ensureReadyTemplates → recheckReadyTemplates → refreshWaitingTemplates.
//   Each step's error is caught and logged on its own, so one failure doesn't stop the next.
```

### Sample rows and template rows

- **Sample rows** are `message_media` rows created through `storeMedia` with `createdBy: null`, and file names:
  - `ready-sample.jpg`
  - `ready-sample.mp4`
  - `ready-sample.pdf`
- **They are found again** by `file_name` and `created_by IS NULL`, so each sample is stored only once.
- **Template rows** have:
  - `purpose = 'ready'` and `ready_ad = isAd`
  - `header_kind` = the variant's kind, and `header_media_id` = the sample (both NULL for text)
  - `footer = readyFooter(...)`
  - `tokens = '{}'`
  - `source_text` = `body` = `readyBody(...)`
- **Picture, video and PDF variants** are skipped while `mediaPublicUrl` is unset.
- **On any `createTemplate` error,** ask `templateStatus(name, language)`. If it isn't null, adopt it by inserting the row with that status. If it is null, the variant goes in `failed`, and the error is logged.

## Changes to existing server code

### Server foundation

- `whatsapp-templates.ts`:
  - `TemplatePurpose` gains `"ready"`.
  - `discardTemplate` never deletes a template whose purpose is `ready`, at Zernio or in the database.
- `greetings.cron.ts`: the 5-minute "WhatsApp templates" job calls `runTemplateChecks`, with deps from env:
  - `ZERNIO_TEMPLATE_LANGUAGE`
  - `MESSAGES_SENDER_NAME`
  - `MESSAGE_MEDIA_DIR`
  - `MEDIA_PUBLIC_URL`
  - `READY_SAMPLES_DIR`

  The gate on the Zernio keys is unchanged.

### Server flow

- **Errors**, as `AppError`:
  - `new AppError(503, "WhatsApp isn't ready for messages yet; try again in a few minutes", "READY_TEMPLATES_MISSING")`
  - `new AppError(409, "WhatsApp's message template can't be used right now", "READY_TEMPLATE_UNUSABLE")`
  - Text over `READY_TEXT_LIMIT` uses the existing `problemError("too-long")`, which is 400 `TOO_LONG`.
- **Validators** (`dashboard.validator.ts`): `MessagePatchSchema.message` and `AudienceCountSchema.message` are `.max(READY_TEXT_LIMIT)`.
- **The message DTO** (`MessageDto` in `messages.service.ts`):
  - `ad` is removed.
  - `frame: ReadyFrame` is added, computed from the row's `is_ad` and `deps.senderName`.
  - Nothing else in the DTO changes, and the routes don't change.
- **`campaigns.content_at`** is set to now:
  - on create
  - on every text, advertisement-switch or file change (`updateMessage` `contentChanged`, `attachMedia`)
- **`testedBy`** becomes `last_test_by === userId && last_test_at !== null && last_test_at >= content_at`.
- **Submit, test, approve and queueing** follow the spec's section "The message's steps" exactly.

## Dashboard (dashboard plan)

### Data and rules

- `dashboard/src/data/types.ts`: `CustomMessage.frame: { before: string; after: string; footer: string | null }` replaces `ad`.
- `dashboard/src/data/rules.ts`: `MESSAGE_TEXT_LIMIT = 800`.
- `messages-model.ts`:
  - `MESSAGE_STEPS = ["write", "approve", "sending", "sent"]`.
  - Step index by status:

    | Status | Step |
    |---|---|
    | `draft` | 0 |
    | `in-review` | 1 |
    | `awaiting-approval` | 1 |
    | `scheduled` | 2 |
    | `sending` | 2 |
    | `stopped` | 2 |
    | `completed` | 3 |

### Copy

- **New error keys**, in he and en: `"ready-templates-missing"`, `"ready-template-unusable"`.
- **Strings**, he / en:

| Where | he | en |
|---|---|---|
| `status["in-review"]` | ממתינה ל-WhatsApp | Waiting for WhatsApp |
| the submit button | המשך לאישור | Continue to approval |
| editor note under the text | WhatsApp שולח את הטקסט כפסקה אחת: ירידות שורה הופכות לרווחים. | WhatsApp sends the text as one paragraph: line breaks become spaces. |
| in-review note on the send card | WhatsApp מאשר את תבניות ההודעות בפעם הראשונה. זה קורה פעם אחת ויכול לקחת עד יום. ההודעה תתקדם לבד. | WhatsApp is approving the message templates for the first time. This happens once and can take up to a day. The message moves on by itself. |

### Demo account

The demo's frame strings are the real wording, with sender `רונית ברש`:
- **Advertisement:**
  - before: `פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:`
  - after: `לפרטים ולהרשמה אפשר להשיב להודעה הזאת.`
  - footer: `רונית ברש. להסרה השיבו הסר`
- **Plain update:**
  - before: `שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:`
  - after: `לשאלות אפשר להשיב להודעה הזאת.`
  - footer: `null`

## Sandbox (sandbox plan)

- `Server/sandbox/sending.ts` calls `runTemplateChecks` every 10 s, in place of `refreshWaitingTemplates`. It passes `samplesDir: READY_SAMPLES_DIR` and the sandbox's own media URL and directory.
- After "Reset everything", the ready templates must come back by themselves. Either the stand-in Zernio clears its templates on reset, or the names it keeps can be adopted, because its GET answers their status.
- The click-through steps are updated in the sandbox's docs.

## Rules for every plan

- **Nothing is sent for real.** Tests use the existing stand-ins and PGlite, with no network.
- **The repo is public:** made-up data only, and no real phone numbers.
- **Never commit** `.impeccable/`, `.superpowers/` or any `.env`.
- **Every commit message ends with** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Commands:**
  - Server: `cd Server && npx vitest run <file>`, and `npm run typecheck`.
  - Dashboard: `cd dashboard && npx vitest run <file>`, `npm run typecheck` and `npm run lint`.
- **Known failures that are already on main** and can be ignored:
  - Server: `src/domains/monday/monday.client.test.ts`, 11 tests, because there is no `Server/.env`.
  - Dashboard: 5 tests in `src/app/routes.test.tsx` and `src/app/desktop/DesktopShell.test.tsx`.
- **Running the full suites in parallel** with other heavy work can push a few tests past vitest's 5 s timeout. Rerun a file alone before treating it as broken.
