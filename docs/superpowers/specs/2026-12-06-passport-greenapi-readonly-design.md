# Passport photos from WhatsApp through GreenAPI, read-only (phase 1)

Date: 2026-12-06. Approved in chat. Builds on the 2026-11-05 passport design and the 2026-11-08 sandbox, on the branch `feat/passport-bot`.

## Why

Zernio can't connect Ronit's business number yet. Meta says the number is on a WhatsApp Business account in a business portfolio we don't manage (#3441067). Meanwhile, phase 1 reads passport photos through GreenAPI, which joins the number as a linked device the way WhatsApp Web does. Meta's block doesn't apply to linked devices. Replies come in a later phase, through whichever channel is allowed to send by then.

## Goal

Every passport photo a customer sends to Ronit's business WhatsApp is read and filed in the CRM, and **nothing ever goes out on WhatsApp**: no messages, no read receipts and no online status.

Out of scope: replies of any kind (thank-you, clearer-photo request), PDFs, HEIC files, group chats, and a review screen.

## Nothing goes out: the guarantees

1. **No sending code.** The GreenAPI client knows exactly five read methods: `receiveNotification`, `deleteNotification`, `downloadFile`, `getSettings` and `getStateInstance`. URLs are built only from that fixed list, and there is no generic "call any method" function. A test records every URL the client calls and fails on anything else.
2. **No replies queued.** In phase 1 the photo worker runs without a sender, and the intake records no reply (`passport_intakes.reply` stays null). So nothing sits waiting to go out if a sender is added later.
3. **GreenAPI's settings are checked at start, and the server never changes them.**

   | Setting | Must be | Why |
   |---|---|---|
   | `markIncomingMessagesReaded` | `no` | Otherwise customers see blue ticks that Ronit never gave. |
   | `keepOnlineStatus` | `no` | Otherwise Ronit shows as "online" all day. |
   | `webhookUrl` | empty | Otherwise GreenAPI pushes instead of queueing, and the pull finds nothing. |
   | `incomingWebhook` | `yes` | Otherwise no incoming message reaches the queue. |

   If any setting is wrong, the pull loop doesn't start, and the server logs which setting to fix. The settings are set once by hand in GreenAPI's console at setup. Turning off outgoing and status notifications there is recommended too, since we don't need them.
4. **Clearing GreenAPI's queue touches nothing in WhatsApp.** `deleteNotification` only removes GreenAPI's copy of the notification.
5. **Nothing else in the server sends through GreenAPI.** Commit f786eb6 removed the old GreenAPI sender in June 2026. On 2026-12-06 the live server had no WhatsApp sender configured: the Zernio key and account, the GreenAPI settings and the old gateway's send URL were all unset.
6. **Checked by eye before going live.** In test mode, a photo sent from a test phone must show two grey ticks, not blue. Ronit must not show as online, and nothing may arrive in that chat.

## How it works

1. **Pull.** A loop in the server calls `receiveNotification` with a 20 s wait.
   - An empty answer means it loops again.
   - For a notification, the loop applies the filter (step 2), stores what passes, and only then calls `deleteNotification`. If storing fails, for example because the database is down, the notification is not deleted and comes back on a later pull. The photo's unique key stops it from being stored twice.
   - If GreenAPI can't be reached or answers 5xx, the loop waits 30 s, then 1, 2 and 5 minutes (5 at most) between tries. Notifications wait in GreenAPI's queue meanwhile (about a day).
2. **Filter.** A notification is kept only when all of these hold:
   - it is `incomingMessageReceived`;
   - the chat is private: `senderData.chatId` ends in `@c.us`, which leaves out groups and statuses;
   - it is an `imageMessage`, or a `documentMessage` whose `mimeType` is `image/jpeg`, `image/png` or `image/webp`;
   - it was sent within the last 24 hours;
   - in test mode, the sender's number is on the test list.

   Everything else is deleted from the queue without being stored. The log keeps a count per reason, never content or names. The existing cap of 20 photos per chat per hour stays.
3. **Store.** Each kept photo becomes a row in the photo queue. The row holds:
   - channel `greenapi`, the chat id and the message id;
   - the sender's number (the digits of the chat id) and their WhatsApp name;
   - GreenAPI's file link, the stated type and the time sent;
   - the key `greenapi:<idMessage>`.
4. **Read.** The existing worker downloads the file link and runs `receivePassportPhoto` with no reply.
   - **Download rules:** https only, no token sent, a 20 s timeout and a 10 MB cap. The file's bytes decide its type.
   - **Expired link:** if the link answers 403, 404 or 410, the worker asks `downloadFile` for a fresh link once and tries again.
   - **Retries:** a failed photo is retried after 1, 5, 15 and 60 minutes as now, and then marked failed.
5. **Results** are as today: matched, new card, needs review, unreadable or not a passport.
   - The photo of an unreadable passport, or of anything else, is deleted.
   - The CRM's passport inbox says "ask the customer for a clearer photo" when no reply was sent. It still says "we asked for a clearer photo" only when one really was.
6. **Link watch.** `getStateInstance` runs at start and then every 10 minutes. When the link stops being `authorized` (the phone unlinked, or offline for too long), the server logs an error once, and logs again when the link comes back.

## Code changes

- **Branch:** `feat/passport-bot`, rebased onto today's `main`. Main now holds migrations 006 to 012, so the branch's migration 006 becomes 013.
- **New files:**
  - `Server/src/domains/passports/greenapi-client.ts`: the five read methods, and nothing else.
  - `Server/src/domains/passports/greenapi-photos.ts`: the filter and the mapping from a notification to a photo row, and the photo download with its link refresh.
  - `Server/src/domains/passports/greenapi-puller.ts`: the pull loop, the settings check and the link watch, with `stop()` for tests and shutdown.
- **Migration 013:** the photo queue table `whatsapp_photos` becomes channel-neutral: `channel` (`greenapi` or `zernio`), `chat_id` (was `conversation_id`) and `media_ref` (was `media_path`). It has never run anywhere but the sandbox, so it is edited in place.
- **`photo-worker.ts`:** its dependencies become a photo source (download) and a sender that may be null. With no sender, the reply step never runs.
- **`passport.intake.service.ts`:** an option to record no reply.
- **Server start:** the puller starts when `PASSPORTS_WHATSAPP` is `test` or `live`, the photo key is set and the three GreenAPI settings are set. Zernio's photo path stays in the code but isn't wired in phase 1.
- **Dashboard:** the inbox gets an "asked" flag, true only when a reply was sent, with matching Hebrew and English wording.
- **Sandbox:** a fake GreenAPI, with a notification queue and file links, becomes the photo source, so the test chat drives the whole path.

## Settings

| Setting | What it is |
|---|---|
| `GREENAPI_API_URL` | The instance's API host, from GreenAPI's console. |
| `GREENAPI_INSTANCE_ID`, `GREENAPI_API_TOKEN` | Secrets, kept only in the server's `.env`. |
| `PASSPORTS_ENABLED`, `PASSPORTS_WHATSAPP` (`off` / `test` / `live`), `PASSPORT_FILES_KEY`, `RONIT_WA_ALLOWED_NUMBERS` | Existing. The last one is the test list. |

## Privacy

While linked, GreenAPI receives a copy of every message on the number. We keep only passport photos, encrypted. Any other photo is deleted after the AI check, and text is never stored. Each photo goes to the AI to be read, as in the original design. Ronit should agree to this before the number is linked.

## Testing

- **The filter and mapping:** a private photo, a photo sent as a file, a PDF, a group, an outgoing message, a status, an old message, a sender not on the test list, and the hourly cap.
- **The puller:**
  - it stores and then deletes;
  - a storing failure keeps the notification;
  - it backs off on 5xx and network errors;
  - an empty queue just loops;
  - each wrong setting stops the loop;
  - the link watch logs once per change.
- **The client:** a test checks that only the five methods are ever called.
- **The download:** the size cap, the type taken from the bytes, and one `downloadFile` refresh on an expired link.
- **The worker without a sender:** no reply is recorded and no send is attempted.
- **The sandbox:** a run with the made-up passports through the fake GreenAPI.
- **The full gate:** typecheck, lint and tests. GreenAPI doesn't report messages a number sends to itself, so live tests use other phones.

## Going live

1. A GreenAPI instance on a paid plan, either Ronit's old account or a new one. It is linked by QR on Ronit's phone, and its settings are set as above.
2. Migration 013 and `lockdown.sql` on Supabase, after a backup.
3. The server's `.env`:
   - the GreenAPI settings;
   - `PASSPORTS_ENABLED=true`, `PASSPORT_FILES_KEY` and `PASSPORTS_WHATSAPP=test`;
   - the test numbers.

   Then a deploy, with the user's OK and a rollback image first.
4. Tests from our own phones: a sample passport is filed in the CRM, the guarantee 6 checks pass, and nothing is sent.
5. Switch to `live`, with the user's OK.
