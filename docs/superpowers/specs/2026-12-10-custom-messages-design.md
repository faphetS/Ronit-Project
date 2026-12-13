# Custom messages: bulk WhatsApp messages the office writes

**Date:** 2026-12-10. **Builds on:** `2026-11-03-greetings-zernio-design.md` (holiday and birthday greetings
through Zernio). Agreed with the user section by section on 2026-12-10.

## Why

The office wants to send its own WhatsApp message to many people at once: a new trip, the last seats, a
change for one trip's travellers. Holiday and birthday greetings already go out this way, with a review,
an approval and delivery tracking. A custom message works the same way, with the office's own title, text
and recipients, and an optional picture, video or PDF.

## Decided

- **Recipients:** any mix of all customers, trips and groups, leads by status, and people picked by hand.
- **Content:** text, plus at most one picture, video or PDF.
- **The sending number:** WhatsApp's own API through Zernio, on a **second phone number used only for
  sending**, connected to Zernio by coexistence. Ronit's business number and GreenAPI are not touched:
  GreenAPI stays read-only on the business number and is never disconnected. The holiday and birthday
  greetings also go out from the second number, since they send through Zernio too.
- **Approach:** built on the holiday greetings' machinery (`campaigns`, `whatsapp_templates`, `messages`,
  the outbox sender, Zernio's receipts). It is not a separate system, and it does not use Zernio's own
  broadcasts. Zernio's broadcasts show no way to send a file, would need every person copied into
  Zernio's contacts, and would keep receipts and opt-outs outside the CRM.

## 1. The screen and the steps

A third tab in Greetings, after Holidays and Birthdays: **Messages / הודעות**, at `/greetings/messages`.

- **The list,** newest first. Each row shows the title, who it went to (for example "Uman Rosh Hashana
  + new leads + 3 people"), its stage, and how many were sent, read and failed. Drafts and messages in
  WhatsApp's review can be deleted.
- **New message** makes a draft and opens it at `/greetings/messages/:id`. The editor has four parts:
  1. **Title:** 1 to 80 characters, seen only by the office.
  2. **Who gets it:** see part 2.
  3. **The message:** the text, with a button that adds `{שם פרטי}`. `{שם הקבוצה}` is offered only when
     the recipients are exactly one trip or group and nothing else. There is an **Advertisement** switch
     (see part 2) and one optional file. A WhatsApp-style preview shows the file above the text, and the
     advertisement lines when the switch is on.
  4. **When:** "as soon as it's approved" (the default), or a date and time in Israel. If that time
     falls in a quiet time (part 3), the editor says when sending will really start.
- **The steps,** shown with the same `Steps` bar as holidays: Write, WhatsApp review, Approve, Sending,
  Sent. Approving needs a test to the approver's own WhatsApp, sent since the text, file or advertisement
  switch last changed. Holidays don't need this test; custom messages carry files, and the test catches a
  video WhatsApp can't play before hundreds of people get it.
- **Changes:**
  - New text, a new file or the advertisement switch flipped sends the message back to Write: WhatsApp
    reviews it again.
  - New recipients or a new time after approval send it back to Approve.
  - Nothing can change once sending starts.
  - **Stop sending** (with a confirmation) cancels whatever hasn't gone out. The message shows as Stopped.
  - **Send again to the ones that failed** puts failed messages back in the queue, except where the
    failure can't change (part 3).
- **Who can do what:** anyone with Greetings access sees the list and each message. Full Greetings access
  is needed to write, delete, send for review, test, approve, stop and send again. The picker and the
  recipient lists show leads only to roles that can see leads, and customers only to roles that can see
  customers.
- **The leads board:** the bar that appears when several leads are picked gets **Send a message** (for
  full Greetings access). It makes a draft with those leads picked and opens it.
- **Cards:** a **"Don't send messages"** switch on the lead card (full Leads access) and the customer card
  (full Customers access). See part 2.
- **A customer's message history** (`/customers/:id/messages`) lists custom messages too, by title.

## 2. Who gets a message

**Sources, in any mix:**
- **All customers:** customers with a phone.
- **Trips and groups:** the members of the chosen groups that aren't removed.
- **Leads by status:** any of new, no answer, talking, details sent, registered and not relevant. Archived
  and removed leads are never included.
- **Picked by hand:** customers and leads found by name or phone, the way the top-bar search finds them.

**Once each, by phone number.** Every number goes through `toMsisdn` (digits with the country code). An
Israeli number must be a mobile (`9725` and 8 digits). Other countries' numbers need 10 to 15 digits. A
person who is a lead and a customer, in two groups or picked twice gets one message.

**`{שם פרטי}`** is the customer's first name when the number belongs to a customer. When several customers
share the number (families), it's the oldest card's. Otherwise it's the first word of the lead's name that
has a letter in it. **`{שם הקבוצה}`** is the group's name.

**Left out, with a count for each on screen:** no phone, or a number that isn't valid; opted out; no first
name, when the text uses `{שם פרטי}`. People already on the list are counted as "already on the list".

**The list is fixed when sending starts.** Until then the editor's count is live. The approval step shows
the count as it stands then.

**Opting out is by phone number, for leads and customers alike.** A number is opted out when it's in the
new `message_opt_outs` list, or belongs to a customer whose old `greetings_opt_out` flag is set (still
honoured). Numbers get on the list three ways:
- WhatsApp's error 131050 (the person stopped marketing messages from the number), for any message. Today
  this marks only customers.
- A reply to the sending number that asks to stop and says nothing else, with greetings, "please" and
  "thanks" aside (`asksToStop`): a stop word such as הסר, הסרה, להסרה, stop or unsubscribe (any case), or a
  request in other words such as "תסירו אותי מהרשימה", "אל תשלחו לי יותר הודעות" or "לא מעוניינת לקבל
  הודעות". A reply with anything else in it ("תסירו אותי מהטיסה", "אל תסירו אותי", or "לא מעוניין" alone,
  which may be about one trip) is left to a person. Zernio passes every reply to the CRM as
  `message.received`.
- The **"Don't send messages"** switch on a lead or customer card. Turning it off takes the number off the
  list, whatever the reason it was put on. The security log records both.

Opted-out numbers get no custom messages, no holiday greetings and no birthday greetings.

**Israel's spam law** (section 30A of the Communications Law). Courts apply it to ads sent on WhatsApp. An
ad must open with "פרסומת", name the sender, say how to opt out, and go only to people who agreed to get
ads. Damages without proof of harm are up to ₪1,000 per message. So the **Advertisement** switch is on by
default. While it's on, the template's text starts with the line `פרסומת`, and its footer reads
`<sender name>. להסרה השיבו הסר`. The sender name is the server setting `MESSAGES_SENDER_NAME`, default
`רונית ברש`. WhatsApp allows footers of up to 60 characters. Neither line can be edited in the editor. The
switch is turned off only for plain updates, such as a flight time sent to a trip's travellers, and the
editor says so next to it. Which leads count as having agreed depends on the wording of Ronit's forms; her
lawyer confirms that before the first advertisement goes to leads.

## 3. When and how a message goes out

**The daily limit is shared.** Meta counts how many different numbers a sending number starts chats with
in any 24 hours. The server keeps to `GREETINGS_DAILY_LIMIT` (default 250, raised when Meta raises the
number's limit). It counts the numbers sent to in the last 24 hours across every kind of message. A
message to a number already in that window uses up no room.

**Order:** birthdays first, then holiday greetings, then custom messages, each in the order they were due.
Anything over the limit stays queued until the window has room. The editor estimates "about N days" as the
number of recipients divided by the daily limit, rounded up.

**Holiday greetings** go out only on the day they're due: the eve, or the Friday before when the eve is
Shabbat (`holidaySendAt`). They start at 12:00, or at 10:00 when that day goes quiet at 13:00 (a Friday, or
the eve of a holiday when work stops), which leaves three hours to send. Any still queued when that day
ends are dropped as `too-late`, not sent during or after the holiday, and approving is refused once no
sending time is left on that day. The Holidays screen warns before approval when a greeting's recipients
outnumber the daily limit.

**Birthday greetings** likewise go out only on their day: the birthday, or the Friday before when a
Shabbat birthday goes before Shabbat. Any still queued when that day ends are dropped as `too-late`.

**Pace:** 50 every 10 minutes, as for holidays (the campaign's `rate_messages` and `rate_every_minutes`).

**Quiet times, for every kind of message.** The sender sends nothing:
- between 22:00 and 08:00;
- from Friday 13:00 until Saturday 21:00;
- from 13:00 on the day before a holiday until 21:00 on its last day. The holidays here are the days when
  work stops, on Israel's calendar: 1 and 2 Tishrei, 10 Tishrei, 15 Tishrei, 22 Tishrei, 15 Nisan,
  21 Nisan and 6 Sivan. A holiday next to Shabbat makes one quiet time.

Messages due in a quiet time wait until it ends. For example, a birthday that falls on a one-day holiday
is greeted at 21:00 when the holiday ends; a holiday or birthday greeting whose day ends first is dropped. Times are Israel's, through `lib/israel-time.ts`. Hebrew dates come
from the same ICU calendar as `lib/hebrew-holidays.ts`.

**Files:** at most one per message.
- **Allowed:** a picture (JPEG or PNG, up to 5 MB), a video (MP4, up to 16 MB) or a PDF (up to 16 MB). The
  server checks the file's first bytes, not its name: `FF D8 FF` for JPEG, the PNG signature, `ftyp` at
  byte 4 for MP4, and `%PDF-` for PDF. WhatsApp plays MP4 with H.264 video and AAC sound; the server
  checks only the container, so a video WhatsApp can't play fails in the test send.
- **Uploaded** as the raw file to `POST /api/dashboard/messages/media`, with its type and name in the
  headers. The first task checks that a 16 MB upload passes the dashboard's Vercel rewrite (Vercel's docs
  give no body limit for external rewrites, only a 120-second time limit). If Vercel refuses it, the
  dashboard sends the file in parts of 4 MB that the server joins.
- **Stored** in `MESSAGE_MEDIA_DIR` (default `/data/message-media`), apart from the sealed passport files,
  one file per message, named by its id.
- **Served** to anyone with the link at `<MEDIA_PUBLIC_URL>/<token>`. The token is 32 random bytes in
  base64url. WhatsApp fetches the file from there for the review and for every send. These are files made
  to be sent to hundreds of people, so a public, unguessable link is fine. The response carries the type,
  the length and a day's caching, and there is no listing. Without `MEDIA_PUBLIC_URL`, files can't be
  attached, and the editor says why.
- **Removed** with the draft that holds it. A replaced file is removed when the new one is saved. A sent
  message keeps its file, so its page can still show it.

**The switches:**
- Custom messages only ever go out as templates through Zernio, on the account in
  `ZERNIO_WHATSAPP_ACCOUNT_ID`, which will be the second number. On the old gateway channel they are
  skipped as `needs-zernio`, never sent as plain text. They never go through GreenAPI.
- `GREETINGS_ENABLED`, `GREETINGS_CHANNEL` and `RONIT_WA_ALLOWED_NUMBERS` work as for every greeting.
  While sending is off, the whole flow still works in test mode, and each message is marked `dry-run`.
- Test messages go only to staff numbers the allowed list opens.
- Events from any other Zernio account are ignored, as now.

**When something goes wrong:**
- Zernio answers "too many requests" (HTTP 429): nothing went out, so the message goes back in the queue
  10 minutes later. No other failure is retried by itself, as now: a double message can't be undone.
- Any other failure is final and shows its reason. **Send again to the ones that failed** re-queues them,
  except numbers that aren't on WhatsApp, that blocked the sender, that have opted out since, or that may
  already have the message because Zernio's answer was uncertain (a timeout, a dropped connection, a 5xx
  or a 408).
- A send cut off by a server restart is marked `interrupted` (as now). It may have gone out, so Send again
  skips it too.
- WhatsApp pauses or disables a text while it's sending, for example when many people block it: the sender
  only takes messages whose template is approved, so the rest wait. The message page says WhatsApp paused
  it, and it can be stopped. If WhatsApp approves the text again, sending carries on.
- The queue lives in the database, so a restart picks up where sending left off.

## 4. Data: migration `014_custom_messages.ts`

**`campaigns`** holds both kinds:
- `kind text NOT NULL DEFAULT 'holiday' CHECK (kind IN ('holiday', 'custom'))`.
- `title text`: required for custom (1 to 80 characters), null for holidays.
- `holiday`, `hebrew_year` and `eve` become nullable, with a check that holidays have all three.
- `send_at` becomes nullable: required for holidays. For a custom message, null means "as soon as it's
  approved", and approving sets it to that moment. A chosen time already past at approval is refused.
- `audience_kind` also allows `'mixed'`, which every custom message uses, with new columns
  `audience_all_customers boolean`, `audience_lead_statuses text[]`, `audience_customer_ids uuid[]` and
  `audience_lead_ids uuid[]`, beside the existing `audience_group_ids`. All default to empty or false.
- `is_ad boolean NOT NULL DEFAULT true`.
- `media_id uuid` referencing `message_media`, set null on delete.
- `status` also allows `'stopped'`. `stopped_at` and `stopped_by` say when and by whom.

**`message_media`** (new): `id`, `token` (unique), `kind` (`image`, `video` or `document`), `mime_type`
(`image/jpeg`, `image/png`, `video/mp4` or `application/pdf`), `file_name` (at most 120 characters,
shown on PDFs), `size_bytes`, `created_by`, `created_at`.

**`whatsapp_templates`:** `purpose` also allows `'custom'`. New columns `header_kind` (`image`, `video` or
`document`), `header_media_id` (referencing `message_media`) and `footer`. The `פרסומת` line is part of
`source_text` and `body`.

**`messages`:** `kind` also allows `'custom'`. New columns `lead_id` (referencing `leads`, set null on
delete) and `media_id`. A partial index on `sent_at` serves the 24-hour count. The dedup key is
`custom:<campaign id>:<number>`.

**`message_opt_outs`** (new): `phone` (primary key, digits with the country code), `reason`
(`whatsapp-block`, `replied-stop` or `office`), `by_user_id`, `at`.

After the migration, `lockdown.sql` runs on Supabase for the two new tables, as for every new table.

## 5. Server

New, each with one job:
- `domains/greetings/audience.ts`: turns an audience into recipients and counts of who's left out. The
  editor's live count and the queue both use it.
- `domains/greetings/opt-outs.ts`: the list, the card switch, and the stop-word check.
- `domains/greetings/quiet-times.ts`: whether a moment is quiet, and when the quiet time ends.
- `domains/greetings/daily-limit.ts`: the room left in the 24-hour window.
- `domains/greetings/message-media.ts`: checking, storing, removing and serving files. The public route
  is `GET /api/media/:token`, outside the signed-in dashboard routes. It has its own rate limit, high
  enough for WhatsApp to fetch the file once per send. The `/api` limiter in `app.ts` skips it, as it
  skips the Zernio webhook.
- `domains/dashboard/messages.service.ts`: the screens' actions, alongside `greetings.service.ts`.

Changed:
- `holidays.service.ts`: `queueCampaign` builds custom recipients through `audience.ts`; holiday greetings
  are dropped as `too-late`; holiday and birthday recipients skip opted-out numbers (`birthdays.service.ts`
  too).
- `outbox.repository.ts`: `claimDueMessages` claims nothing in a quiet time, orders by kind and then due
  time, keeps to the daily limit, takes only messages whose template is approved, and returns the file of
  a template that has one.
- `outbox.sender.ts`: a template message can carry a header file. Custom messages need a channel that sends
  templates. A 429 re-queues.
- `zernio.client.ts`: `createTemplate` takes a header file (format and the file's public link as the
  sample) and a footer. `sendTemplate` takes the header file's link. Zernio's create-template page lists
  header formats image, video and document, with the sample as a public URL. Its send pages name a
  `headerMedia` field on sends into an open conversation, but show no file field on the call that opens a
  conversation, which `sendTemplate` uses today. The exact request shapes are confirmed against Zernio's
  docs while building, and then with one real review and one test send when the number is connected.
- `zernio.webhook.ts`: 131050 adds the number to the opt-out list. `message.received` asking to stop
  (`asksToStop`) does too. Photos sent to the second number are still ignored, because Zernio's passport path stays off
  (`photoIntake: () => null`).
- `env.ts`: `GREETINGS_DAILY_LIMIT` (default 250), `MESSAGE_MEDIA_DIR`, `MEDIA_PUBLIC_URL` (optional) and
  `MESSAGES_SENDER_NAME`.

**Routes** under `/api/dashboard`, with Greetings access (view to read, full to change):
- `GET /messages`, `GET /messages/:id`.
- `POST /messages`, `POST /messages/:id` (title, text, advertisement switch, audience, time, file), and
  `POST /messages/:id/delete`.
- `POST /messages/:id/submit`, `/test`, `/approve`, `/stop` and `/resend-failed`.
- `POST /messages/audience-count`.
- `POST /messages/media`.
- `POST /leads/:id/opt-out` (full Leads access) and `POST /customers/:id/opt-out` (full Customers access).

The server already refuses demo sessions on every dashboard route.

## 6. Dashboard

- `screens/greetings/`: `MessagesScreen` (the list), `MessageEditor`, `AudienceBuilder`, `PeoplePicker`,
  `MediaField`, `MessagePreview` and `messages-model.ts`. They reuse the holiday screens' parts where those
  fit: `Steps`, the stage tags and tones, the history rows, and the WhatsApp preview.
- `GreetingsSwitch` gets the third tab. `app/routes.tsx` gets the two routes. The copy is in Hebrew and
  English.
- `data/`: types, services and query hooks. `data/demo/demoServices.ts` gets made-up messages, so the demo
  account's Messages tab works without errors.
- `screens/leads/LeadsSelectionBar.tsx`: **Send a message**.
- The lead and customer cards get the **"Don't send messages"** switch.

## 7. Testing

- **Server tests** in the existing style (vitest, against the test database):
  - recipients: each source alone and mixed; one per number; the family-name rule; invalid numbers; opted
    out; no first name;
  - queueing and its dedup key;
  - claiming: the order; the daily limit, including numbers already messaged; quiet-time edges (Friday
    12:59 and 13:00, Saturday 20:59 and 21:00, 21:59 and 22:00, 07:59 and 08:00); a holiday next to
    Shabbat; Rosh Hashana's two days;
  - a paused template holds its messages;
  - 429 re-queues; other failures are final; send again by hand; stop;
  - files: first-byte checks, size limits, the token, the served headers, removal with the draft;
  - Zernio request shapes, through a fake `fetch`;
  - the webhook: 131050 for a lead and for a customer, stop-word variants, other texts ignored, other
    accounts ignored;
  - access, by role and by area;
  - holidays: `too-late` and opt-outs honoured.
- **Safety tests:**
  - custom messages never go out on the gateway channel;
  - in dry-run, everything is skipped;
  - the allowed list is respected;
  - the passports code still has no call that sends.
- **Dashboard:** one type-check and lint. The user checks the screens by eye.
- **Sandbox:** a stand-in Zernio for `npm run sandbox`. It approves templates after a few seconds, accepts
  sends, posts receipts, and shows each message "sent" on a page of its own, so the whole flow can be
  clicked through on this computer. Like the GreenAPI stand-in, it raises an alarm on any call it doesn't
  know.
- **One upload check:** 16 MB through the Vercel rewrite, on a preview deployment.

## 8. Switching on

Each step needs the user's OK.

1. **Deploy with sending off.**
   - First, a Supabase dump and the rollback image `root-crm:pre-custom-messages`.
   - Run migration 014, then `lockdown.sql`.
   - Give `MESSAGE_MEDIA_DIR` a place on the data volume. Back up the compose file first if it changes.
   - Set `MEDIA_PUBLIC_URL` (`https://srv2142532.hstgr.cloud/api/media`), after checking that Traefik
     routes that path.
   - Deploy the dashboard to Vercel.

   Messages can then be written. Nothing can be reviewed until Zernio is connected.
2. **Connect the second number.** It must be active in the WhatsApp Business app (version 2.24.17 or later)
   on its own phone. Connect it to Zernio with coexistence, Zernio's default, and set its display name.
   Ronit's business number is never put through this.
3. **Fill in the server's `.env`** (back it up first): the Zernio key, the second number's
   `ZERNIO_WHATSAPP_ACCOUNT_ID` and the webhook secret. Point Zernio's webhook at `/api/zernio/webhook`.
   Sending stays off.
4. **First reviews and tests.** Send three short drafts for review: one with a picture, one with a video
   and one with a PDF. Send tests to one staff number on the allowed list. This confirms Zernio's request
   shapes for real.
5. **Check that nothing else would go out.** Setting the allowed list to `all` opens every WhatsApp send,
   so check first:
   - no holiday or birthday greeting is approved and waiting, unless it's meant to go;
   - the birthday switch is where it should be;
   - `WA_FOLLOWUP_ENABLED` is off;
   - the old gateway (`RONIT_WA_SEND_URL`) is unset.
6. **Turn sending on:** `GREETINGS_ENABLED=true` and `GREETINGS_CHANNEL=zernio`.
   - Send one real message to a few staff picked by hand, with only their numbers on the allowed list.
   - Then set the allowed list to `all`.
7. **Ronit's lawyer** confirms consent before the first advertisement goes to leads.

## Not in this version

- An inbox in the CRM. Replies are on the second number's phone.
- Templates in the utility category, and buttons (links, quick replies).
- Repeating messages, test texts on part of the list, and a cost estimate.
- Reading passports sent to the second number. Zernio's passport path stays off.
- A message history on the lead card.
- Zernio's own broadcasts.
