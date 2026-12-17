# Ready templates for custom messages: design

Date: 2026-12-17. Status: approved by the user in chat. Builds on the custom messages feature (spec `2026-12-10-custom-messages-design.md`, live since 2026-12-13).

## Why

Today every custom message becomes its own WhatsApp template, and Meta reviews each one before it can be tested and approved. The first live test took 23 hours. The office can't wait a day for every announcement.

From now on, Meta approves 8 fixed "ready templates" once. Each has a slot for the office's text. A custom message uses the ready template that matches it, so it never waits on Meta again.

## The ready templates

**Variants and names.** There are two wordings, each in four versions: text only, picture, video and PDF. That makes 8 templates, all MARKETING, in `ZERNIO_TEMPLATE_LANGUAGE` (he):

| Wording | Text only | Picture | Video | PDF |
|---|---|---|---|---|
| Advertisement (`is_ad` true) | `ready_v1_ad_text` | `ready_v1_ad_image` | `ready_v1_ad_video` | `ready_v1_ad_document` |
| Plain update (`is_ad` false) | `ready_v1_plain_text` | `ready_v1_plain_image` | `ready_v1_plain_video` | `ready_v1_plain_document` |

**Body and footer.** `{sender}` is `MESSAGES_SENDER_NAME` (רונית ברש):

- **Advertisement:**
  - Body: `פרסומת\nשלום {{1}}, יש עדכון מ{sender} (אור הצדיק) על הנסיעות לאומן:\n{{2}}\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.`
  - Footer: `adFooter(sender)` = `{sender}. להסרה השיבו הסר`.
- **Plain update:**
  - Body: `שלום {{1}}, עדכון מ{sender} (אור הצדיק) לגבי הנסיעה לאומן:\n{{2}}\nלשאלות אפשר להשיב להודעה הזאת.`
  - No footer.

**Placeholders.**
- `{{1}}` is the first name, or `רב` when there is none ("שלום רב,").
- `{{2}}` is the office's text, with `{שם פרטי}` and `{שם הקבוצה}` filled in for the person, then flattened by `templateValue`: line breaks and tabs become one space, and runs of 4+ spaces become 3. Meta refuses line breaks inside a parameter.

**What Meta's reviewers see.**
- `{{1}}` = `שרה`.
- `{{2}}` = `ההרשמה לטיסה לראש השנה נפתחה, ומספר המקומות מוגבל.` for the advertisement wording.
- `{{2}}` = `שעת ההמראה עודכנה ל-06:30. נא להגיע לשדה שלוש שעות לפני.` for the plain wording.

**Header samples.** The picture, video and PDF versions have a header of that kind. Meta needs a sample file once, but each send carries the message's own file, as sends already do (`headerMedia.link`).
- The samples are three small files committed under `Server/public/ready-samples/`: a JPEG, an MP4 and a one-page PDF, all made-up content.
- The server stores each sample as a `message_media` row the first time it needs it, so it is served at `MEDIA_PUBLIC_URL/<token>` like any message file. The sandbox's stand-in Zernio only accepts those links.

**Who creates them.** The 5-minute "WhatsApp templates" job (`startTemplateChecks`, gated on the Zernio keys) gets a new first step, `ensureReadyTemplates`:
- **Creating.** For each variant with no `whatsapp_templates` row, it creates the template at Zernio and inserts the row: purpose `ready`, `ready_ad`, `header_kind`, `header_media_id` = the sample, `footer`, an empty `tokens`, and the status Zernio answered.
  - `tokens` is empty because a ready template's two values come from one helper, `readyParams(firstName, text)`, not from tokens. Every custom-message path uses that helper.
- **Picture, video and PDF versions** are skipped, with one log line per run, while `MEDIA_PUBLIC_URL` is unset.
- **Errors.** Zernio's real answer to a duplicate name isn't known; the stand-in answers 409. So on any creation error, the job asks `templateStatus` for that name. If Zernio knows it, the job adopts it with that status. Otherwise it logs the error, and the next run tries again.
- **Re-checks.** Approved templates are never polled today. The same step re-reads any ready template whose `checked_at` is over an hour old, so a PAUSED or DISABLED verdict lands even if the webhook missed it.
- **Changing a wording later** means `ready_v2_*` names and one new review. Code and data never edit a ready template in place.

**Never deleted.** `discardTemplate` refuses purpose `ready`. Today it deletes any template nothing references at Meta, which would remove a ready template the moment its last message changed.

## The message's steps

The states stay the same: `draft` → `in-review` → `awaiting-approval` → `scheduled` → `sending` → `completed` / `stopped`. What changes is what moves a message between them.

**Continue to approval** (`submitMessage`, route unchanged; the dashboard button stops saying "Send for WhatsApp review"):

1. **Checks.**
   - Zernio connected.
   - Status `draft`.
   - Text not empty after flattening.
   - At most 800 characters, counted on the text as written: flattened, with placeholders not yet filled. `MESSAGE_TEXT_LIMIT` and the validator move from 1000 to 800.
   - Audience not empty.
   - Placeholders allowed: `{שם פרטי}`, plus `{שם הקבוצה}` only for one trip or group, as today.
   - The starts- and ends-with-placeholder checks go: the text sits inside the template.
2. **The matching ready template** is picked by (`is_ad`, the file's kind, or none).
   - No row yet: 503 `READY_TEMPLATES_MISSING` ("WhatsApp isn't ready for messages yet, try again in a few minutes").
   - Status REJECTED, PAUSED, DISABLED or PENDING_DELETION: 409 `READY_TEMPLATE_UNUSABLE`.
3. **The same guarded claim as today** sets `template_name` to the ready template. The stage comes from its status: APPROVED → `awaiting-approval`, PENDING or IN_APPEAL → `in-review`.
   - A message in review moves on by itself. The existing `applyTemplateStatus` already moves every `in-review` campaign on that template when Meta approves it.
4. **No Zernio call and no discard.** Nothing goes to Meta per message.

**Editing.** These rules are unchanged:
- A change to the text, the advertisement switch or the file sends the message back to `draft` and clears `template_name`.
- A new audience or time after approval sends it back to `awaiting-approval`.
- The office presses Continue to approval again, which is instant once the templates are approved.

The new part:
- **`campaigns.content_at`** records when the text, switch or file last changed. It is set on create, on every content change, and on `attachMedia`.

**Send me a test** (`sendMessageTest`):
- **Values:** `{{1}}` = `שרה`, and `{{2}}` = the flattened text with the sample name and the group's name filled in.
- **The file** is the message's own (`c.media_id` → its token → `mediaLink`), not the template's sample. Today's code uses the template's header file, which would send Meta's sample.
- Limits, logging and the allow-list are unchanged.

**Approve** (`approveMessage`):
- **Tested rule:** `testedBy` becomes `last_test_by = approver AND last_test_at >= content_at`. Today it is anchored to the template's `created_at`, which never changes for a ready template, so a test from before an edit would still count.
- **Guarded update** requires all of:
  - The template is APPROVED.
  - `t.purpose = 'ready'`.
  - `t.ready_ad = c.is_ad`.
  - `t.header_kind` matches the file's kind, or both are null.
  - The test rule above.
  - The same text and switch as were read.

  Today it compares `source_text` and `header_media_id`, which can't match a shared template.

**Queueing** (`queueCampaign` / `customRecipients`):
- **The template check** is the same variant check as approval. A failure sends the campaign back to `draft`, as today.
- **Who is left out for having no first name** is decided by the text containing `{שם פרטי}`, at count, approval and queue time. Queueing no longer uses the template's tokens, because `{{1}}` always has a value now.
- **Params per person:** `[firstName ?? "רב", templateValue(fillMessage(text, {firstName, groupName}))]`. Both are stored on the `messages` row at queue time, as today.
- **`messages.body`** keeps the history of what went out: the ready template's body with both values filled, the same text the person received.
- **Length:** if the filled body would pass WhatsApp's 1,024 characters, which only happens with a very long name or group name, the row is `skipped` with failure `too-long`.
- **Unchanged:** pacing, quiet times, the daily limit, opt-outs and Send again.

**Existing messages.** Migration 017 moves any open custom campaign (`draft`, `in-review`, `awaiting-approval`, `scheduled`) back to `draft`, and does so whether or not it has a template.
- **What it clears:** its template and approval, and its `send_at` if that time has passed.
- **What it touches in production:** only the two test messages.
- **Their old per-message templates** stay at Meta unused.
- **Messages already queued** keep their stored template and params.

## Dashboard

**Steps.** The steps become Write → Approve → Sending → Sent.
- A message in `in-review` shows on the Approve step, with the note "WhatsApp is approving the message templates for the first time. This happens once and can take up to a day. The message moves on by itself."
- Its status tag reads "Waiting for WhatsApp" (he: "ממתינה ל-WhatsApp").

**Send card.**
- In `draft`, the button reads "Continue to approval" (he: "המשך לאישור"). It saves unsaved changes first and has no confirm dialog, since nothing goes to Meta.
- The awaiting-approval card is unchanged: Send me a test, then Approve.
- The REJECTED, PAUSED and DISABLED notices now speak about WhatsApp's message templates as a whole.

**Editor.**
- **Text box:** limited to 800 characters, with the note "WhatsApp sends the text as one paragraph: line breaks become spaces."
- **Advertisement switch note** describes the two wordings.
- **Preview:** the server adds `frame: { before, after, footer }` to the message DTO for the chosen wording, in place of `ad`.
  - `before` is the body's lines before `{{2}}`, with `{{1}}` written as `{שם פרטי}`, so the preview fills in the sample name the way it fills other placeholders.
  - `after` is the lines after `{{2}}`. `footer` is the footer, or null.
  - The preview shows the full message: the greeting with the sample name, the text flattened, the closing line, and the footer.

**Copy.**
- Update `messages.he.ts` / `messages.en.ts`: status, steps, send card, `savedBackToWriting`, the media "back to writing" lines, the advertisement note, and the notices.
- New errors: `ready-templates-missing`, `ready-template-unusable`.
- Remove `starts-with-placeholder`, `ends-with-placeholder` and the review dialog's lines.

**Demo account** (`demoMessages.ts`):
- Mirrors the new flow: Continue goes straight to `awaiting-approval`.
- `contentAt` replaces `reviewedAt` in the tested rule.
- Adds the `frame` lines and the 800 limit.

## Data

Migration `017_ready_templates`:
- **`whatsapp_templates`:**
  - The `purpose` CHECK adds `ready`.
  - New column `ready_ad boolean`, with CHECK `(purpose = 'ready') = (ready_ad IS NOT NULL)`.
- **`campaigns`:** new column `content_at timestamptz NOT NULL DEFAULT now()`, backfilled with `updated_at`.
- **Open custom campaigns:** the reset described above. Their `content_at` becomes the migration's time, so each needs a new test before it can be approved.
- **No new table**, so `lockdown.sql` needs no change.
- **Numbering:** feat/trip-update, which is not live, also uses 017. It moves to 018 and is rebuilt on top of this.

## Sandbox

- **Ready templates:** the sandbox's template job, every 10 s, creates them against the stand-in Zernio, which approves them after `reviewMs`.
- **After "Reset everything":** the samples and templates are made again. The stand-in's 409 for a name it already has goes through the adopt path.
- **The click-through** becomes: write → Continue to approval → test → approve → the message on the stand-in's page, filled into the template. The user does it, not agents.

## Errors and edge cases

- **Templates not approved yet** (the first day): messages wait in `in-review` and move on by themselves.
- **Meta rejects a ready template:** its campaigns go back to `draft` with the reason. The office can't use that variant until a developer ships `ready_v2_*` wording.
- **Meta pauses a ready template later:** queued messages on it are held (the claim requires APPROVED). A scheduled campaign goes back to `draft` at queue time. The send card shows the notice, and Send again works once it's lifted.
- **A name already taken at Meta** (for example, deleted within the last 30 days): it is adopted if Zernio still knows it. Otherwise it is logged, and the fix is a v2 name.
- **Policy:** the content in the slot must still follow WhatsApp's rules. Meta judges quality by people's blocks and reports. One shared template means one bad message can lower the quality of all messages on it.

## Out of scope

- Trip updates as UTILITY: branch feat/trip-update, to be rebuilt on top of this.
- Holiday and birthday greetings: they keep their own templates.
- Editing the wordings from the dashboard.
- Deleting the two old test templates at Meta.
- Real sending: `GREETINGS_ENABLED` and `GREETINGS_CHANNEL` stay unset, and `RONIT_WA_ALLOWED_NUMBERS` stays at the user's number only, until the user says otherwise.

## Testing

**Server** (vitest + PGlite, stand-in Zernio client):
- `ensureReadyTemplates`:
  - creates the 8 templates with the right body, footer, header and examples
  - skips media versions without `MEDIA_PUBLIC_URL`
  - adopts a template Zernio already knows after a creation error
  - stores each sample once
  - re-checks after an hour
- `discardTemplate` keeps ready templates.
- Submit: APPROVED → `awaiting-approval`; PENDING → `in-review`; unusable → 409; missing → 503; too long → 400.
- Test: values, and the message's own file.
- Approve: the `content_at` rule; the variant check.
- Queue: values and the `רב` fallback; who is left out; `too-long` skip; `messages.body`.
- Migration 017: the reset.

**Dashboard:**
- The messages model: steps and status mapping.
- Demo tests.
- Typecheck and lint.

**Sandbox:** the stand-in's tests, plus the user's click-through.

**Not allowed while building:** sending anything for real, and touching the live server.

## Going live (only with the user's OK)

1. Fetch main.
2. PR and merge.
3. Supabase dump and rollback image.
4. Rebuild `crm` (migration 017 runs).
5. Within 5 minutes the server submits the 8 templates to Meta. This is the only outward step. Nothing goes to customers.
6. Vercel deploy from a clean worktree.
7. Watch the 8 verdicts. Expect up to a day.
