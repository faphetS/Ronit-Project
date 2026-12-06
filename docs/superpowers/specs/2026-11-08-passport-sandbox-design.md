# Passport bot sandbox: design

- **Date:** 2026-11-08
- **Status:** approved in chat; not built yet
- **For:** Ronit Barash, אור הצדיק (built by Clix Solution)
- **Readers:** Justin (owner of `Server/`), and whoever builds or runs the sandbox

## 1. Goal

The passport bot reads the passport photos that customers send on WhatsApp ([passport design](2026-11-05-passport-whatsapp-design.md)). It can't be tried for real until Zernio is set up and Ronit connects her number. The sandbox lets us try the whole bot now, on a developer's computer:
- a customer's photo comes in the way Zernio will send it;
- the bot reads it, files it and replies;
- the reply and what the CRM saved show at once.

When the credentials arrive, the same bot runs on the VPS, with Zernio's address and keys in place of the sandbox's.

## 2. Decisions

| Question | Choice | Why |
|---|---|---|
| What gets built | The bot's WhatsApp part from the passport design, switched off on the live server, and the sandbox | The sandbox tests the bot, which doesn't exist yet |
| Where the sandbox runs | Only on a developer's computer | Nothing goes live, and it can't reach Ronit's CRM or her customers. The user's choice in chat. |
| What reads the photos | The live server's OpenRouter model, with its key copied into the sandbox's own settings file | It tests what matters: whether a real photo is clear enough to read. The user's choice. |
| What it shows | A test WhatsApp chat, and the dashboard on the sandbox's CRM | The user checks the bot, and the dashboard's new passport results, by eye |

## 3. How it fits together

```
test WhatsApp chat (http://localhost:3300)           dashboard (http://localhost:5180)
   │ you send a photo as a customer                      │ /api through Vite's proxy
   ▼                                                     ▼
stand-in Zernio (/zernio/api/v1/...)            the server's own app (/api/...)
   │ signed message.received ──────────────────► POST /api/zernio/webhook
   │ GET /v1/whatsapp/media/<id> (API key) ◄──── photo worker downloads
   │ POST /v1/inbox/conversations/<id>/messages ◄── the reply
   ▼
the bot: webhook → photo worker → AI read → MRZ check → match → save → reply
   │
throwaway CRM: PGlite in Server/sandbox/.data
```

One command, `npm run sandbox` in `Server/`, serves the chat, the stand-in Zernio and the server's own app on port 3300. It also starts the dashboard's dev server on 5180, pointed at it.

## 4. The stand-in Zernio

It answers on Zernio's own paths under `http://localhost:3300/zernio/api`, so the bot's `ZERNIO_API_URL` is `http://localhost:3300/zernio/api/v1`. Going live changes that address and the keys, nothing else.

- **A photo the customer sends** becomes a `message.received` event in the shape of [Zernio's docs](https://docs.zernio.com/webhooks/inbox#messagereceived):
  - a stable event `id`, and `account.accountId`;
  - a `message` with `conversationId`, `platform: "whatsapp"`, `platformMessageId` (a made-up wamid), `direction: "incoming"`, `sentAt` and `text`;
  - `message.sender` with `name` and `phoneNumber` (E.164, or none);
  - `message.attachments`, each with `type`, `mimeType` and `url: "/v1/whatsapp/media/<id>"`.

  It's posted to `/api/zernio/webhook` with `X-Zernio-Event-Id`, and signed with `X-Zernio-Signature`: the hex HMAC-SHA256 of the body, keyed by the webhook secret.
- **The photo:** `GET /v1/whatsapp/media/<id>` returns the bytes only with `Authorization: Bearer <the sandbox's API key>`. It answers 401 without the key, and 404 for an unknown id.
- **Replies:** `POST /v1/inbox/conversations/<conversationId>/messages` with `{ accountId, message }` and the key. It answers `{ success: true, data: { messageId, conversationId } }`, and the text shows in the chat.
- **Zernio's edge cases,** one click each in the chat:
  - deliver the last event again, with the same event id, as Zernio's retries do;
  - fail the next download with a 500, to see the bot retry;
  - fail the next reply with a 500;
  - date the next message 2 days back, outside WhatsApp's 24-hour window;
  - send a photo as a file (`type: "file"` with an image `mimeType`), as people do to keep it sharp.
- **What it keeps:** its conversations and photos stay in `Server/sandbox/.data`, so a restart keeps the chat and the CRM in step.

## 5. The test WhatsApp chat

A page at `http://localhost:3300` that looks like WhatsApp, in Hebrew, right to left. You play the customer.
- **Who's writing:** a name and a phone, or no phone, since some WhatsApp senders have none. "New customer" starts a fresh conversation.
- **Sending:** one or more photos, picked or dropped, as a photo or as a file; or text.
- **Sample photos,** drawn by the page itself, all made up:

| Sample | What the bot should do |
|---|---|
| The ICAO 9303 specimen passport (Utopia, ERIKSSON ANNA MARIA), with an expiry date in the future | file it on a new card, and thank |
| An Israeli-style passport, ישראל ישראלי / ISRAELI ISRAEL, whose card is in the sandbox CRM | file it on that card, and thank |
| The specimen, blurred | ask for a clearer photo |
| The specimen with its two bottom lines cut off | ask for a clearer photo |
| A made-up ID card | nothing |
| An ordinary photo | nothing |
| A passport, שרה לוי / LEVI SARA, whose name two cards share | keep it for the office, and thank |

- **The bot's replies** arrive as messages from Ronit.
- **Under each photo,** what the bot recorded: received, being read, then one of these:
  - filed, and on which card, with a link that opens the card in the dashboard;
  - asked for a clearer photo;
  - not a passport;
  - ignored, and why;
  - a download that failed, and when it's tried again.
- **Reset** empties the CRM and the chat, and puts the sample customers back.
- **How it's made:** plain HTML and JavaScript in `Server/sandbox/chat/`, with no build step. It asks the sandbox for news once a second.
- **Without the AI key,** a banner says so, and every photo ends as a reading failure.

## 6. The throwaway CRM and the dashboard

- **The database:** PGlite, the in-process Postgres the tests already use, saved in `Server/sandbox/.data/crm`. The server's migrations run on start, as on the VPS.
- **Sample customers,** all made up:
  - ישראל ישראלי;
  - two cards named שרה לוי, with phones the chat doesn't use;
  - a few others, so the lists aren't empty.
- **The dashboard:** its dev server on `http://localhost:5180`, with `VITE_API_PROXY=http://localhost:3300`.
- **Signed in automatically:**
  - `GET /api/sandbox/enter?to=<page>` opens a session for a sandbox admin who has passport access;
  - it sets the dashboard's session cookie and goes to that page;
  - the route exists only in the sandbox's app.

## 7. Settings

`start.ts` works in this order:
1. it moves the process into `Server/sandbox/` and loads `Server/sandbox/.env`, so that is the only `.env` the server ever reads;
2. it refuses to start if, by then, `NODE_ENV` is `production` or `DATABASE_URL` is set (section 8);
3. it sets every value below;
4. only then does it load the server's code, whose own settings loader finds every value already set.

| Setting | Sandbox value |
|---|---|
| `NODE_ENV`, `PORT` | `development`, `3300` |
| `PASSPORTS_ENABLED`, `PASSPORTS_WHATSAPP` | `true`, `live` |
| `PASSPORT_FILES_DIR`, `PASSPORT_FILES_KEY` | `.data/passports`, and a key made on first start and kept in `.data` |
| `ZERNIO_API_URL` | the stand-in's address |
| `ZERNIO_WHATSAPP_ACCOUNT_ID` | `acc_sandbox`, the same on every start, so an event delivered again after a restart still counts as Ronit's account |
| `ZERNIO_API_KEY`, `ZERNIO_WEBHOOK_SECRET` | random values, made on each start |
| `OPENROUTER_API_KEY` | from `Server/sandbox/.env`, copied from the live server. Git ignores the file. |
| `DASHBOARD_URL`, `AUTH_SECRET` | the local dashboard, and a random secret |
| The Google and mail sign-in settings | placeholders, which are never called |
| Greetings, the Monday copy, the lead sheet, every other integration | off or unset |

## 8. Safety

- **Never on the live server:**
  - the sandbox lives in `Server/sandbox/`, outside `src/`;
  - the build compiles only `src/`, so the Docker image holds no sandbox and no automatic sign-in.
- **Can't touch real data:**
  - it refuses to start when `NODE_ENV` is `production` or `DATABASE_URL` is set;
  - it never reads `Server/.env`;
  - it talks to no real Zernio, so nothing reaches a real customer.
- **Only this computer:** the app and the dashboard listen on `localhost` only.
- **Made-up passports:** use the samples or other made-up documents, not real passports.
- **The AI key** stays in the ignored file and is never printed.

## 9. Changes to the server

Two small changes let the sandbox run the server's own code:
- **`src/app.ts`:**
  - `createApp()` builds the Express app (middleware, the pages, the `/api` routes, the error handler), moved unchanged from `server.ts`;
  - `server.ts` keeps listening, the crons and the shutdown.
- **`src/db/startup.ts`:** `useCrmDatabase(db)` hands in a database in place of `DATABASE_URL`'s. `crmDatabase()` then returns it, after the migrations.

Everything else the sandbox runs is the bot's own code, as the passport design builds it: the webhook, the photo worker, the intake and the replies.

## 10. Files

| File | Holds |
|---|---|
| `Server/sandbox/start.ts` | the entry: settings, the CRM, the app, the dashboard's dev server, the addresses printed |
| `Server/sandbox/zernio.ts` | the stand-in Zernio (section 4) |
| `Server/sandbox/crm.ts` | the database, the sample customers, the automatic sign-in |
| `Server/sandbox/chat/` | the test chat and its sample photos (section 5) |
| `Server/sandbox/.env.example`, `Server/sandbox/README.md` | the one setting, and how to run it |
| `Server/tsconfig.sandbox.json` | type-checks `sandbox/` with `src/`, without emitting |

`Server/.gitignore` gains `sandbox/.data/`. It already ignores `.env` files.

## 11. Running it

`npm run sandbox` in `Server/`:
1. checks that ports 3300 and 5180 are free;
2. opens the CRM, and adds the sample customers on the first start;
3. starts the app, the stand-in Zernio, the chat and the photo worker on 3300, and the dashboard on 5180;
4. prints the two addresses.

Ctrl+C stops both.

## 12. Testing

- **The bot:** the automated tests in the passport design, section 11.
- **The sandbox:** type-checked and linted with the server, and tried by hand. It has no automated tests of its own.

## 13. Not in this step

- Running the sandbox on the VPS, or sharing it with Ronit.
- Going live. The passport design's section 10 still applies, once Zernio is set up.
