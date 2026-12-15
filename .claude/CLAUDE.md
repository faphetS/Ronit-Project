# Ronit Barash CRM Automation

Backend-only automation for an Israeli religious-influencer client. Ingests leads from Instagram DMs, classifies them with an LLM, routes to the right Monday.com service board, transcribes sales calls, runs weekly follow-ups, and orchestrates holiday-greeting campaigns. **Monday.com is the UI — there is no frontend in this repo.**

## Tech stack

- Node.js 22 LTS, TypeScript strict, ES modules (`"type": "module"`, imports use `.js` suffix)
- Express 5
- Zod (validation), Pino (logging), Helmet, HPP, cors, cookie-parser, express-rate-limit, dotenv
- Vitest + Supertest (tests)
- ESLint flat config, typescript-eslint
- Planned (not yet wired): Supabase Postgres + Storage, pg-boss (queue on Postgres, no Redis), node-cron

## Where things live

- [Server/](Server/) — the Express service (only deployable here)
- [Server/src/server.ts](Server/src/server.ts) — entry point, full middleware stack
- [Server/src/config/](Server/src/config/) — env, logger (and supabase when added)
- [Server/src/lib/](Server/src/lib/) — `errors.ts` (AppError + global handler), `classify.ts` (OpenRouter lead classifier)
- [Server/src/middleware/](Server/src/middleware/) — `requestId`, `validate` (Zod)
- [Server/src/routes/index.ts](Server/src/routes/index.ts) — domain routers mount here, served at `/api`
- [Server/src/domains/](Server/src/domains/) — one folder per integration; pattern is `{name}.controller.ts`, `{name}.service.ts`, `{name}.routes.ts`, `{name}.validator.ts`
  - `meta/` — Instagram DM webhook ingest, HMAC verification, lead classification (fully implemented)
  - `monday/` — GraphQL client + lead-row creation service (partially implemented — no webhook handler yet)
  - `passports/`, `greetings/` — the dashboard's automations on the Postgres CRM database (see Database and "Passports + greetings" below)
  - `auth/` — staff sign-in for the dashboard, at `/api/auth` (see "Staff sign-in" below)
- [Server/src/db/](Server/src/db/) — Postgres CRM database: migrations, runner, startup, PGlite test helper
- [Server/scripts/](Server/scripts/) — utility scripts (`inspect-monday.ts`, `restructure-monday.ts`)
- [rawNote.md](rawNote.md) — original business requirements notes
- [PLAN.md](PLAN.md) — full domain plan (flows, board structure, env vars, Hebrew column values)
- [.claude/agents/](.claude/agents/) — `backend-expert`, `supabase-expert`
- [.claude/skills/](.claude/skills/) — `nodejs-backend-typescript`, `supabase`

## Architecture rules (CRITICAL — follow these)

- **Domain-driven structure** — new features go in [Server/src/domains/{name}/](Server/src/domains/) and mount in [Server/src/routes/index.ts](Server/src/routes/index.ts).
- **Env access** — always import `env` from [Server/src/config/env.ts](Server/src/config/env.ts). Never read `process.env` directly. New vars go through the Zod schema.
- **Logging** — always use `logger` from [Server/src/config/logger.ts](Server/src/config/logger.ts). Never `console.log`.
- **Errors** — throw `AppError` from [Server/src/lib/errors.ts](Server/src/lib/errors.ts). Never throw a generic `Error`. The global handler catches `AppError` and `ZodError` automatically.
- **Validation** — use the `validate({ body?, params?, query? })` middleware with Zod schemas, not ad-hoc parsing in controllers.
- **Webhook signature verification** — verify HMAC BEFORE parsing the body. See "Pitfalls" below.
- **No `any`** — strict mode is on; use `unknown` and narrow.

## Implemented data flow

**Instagram DM → Classification → Monday.com CRM**

1. Meta sends POST to `/api/meta/webhook` with raw body
2. `meta.controller.ts` verifies HMAC-SHA256 against raw bytes (timing-safe)
3. Parses JSON, validates against `MetaWebhookPayloadSchema`
4. For each text message, calls `handleIncomingMessage()` in `meta.service.ts`
5. `classify.ts` sends message to OpenRouter LLM → returns `{interested, service, extractedName, extractedPhone, confidence}`
6. If interested, `monday.service.ts` creates a lead row in the CRM board via GraphQL
7. Always returns 200 to Meta (prevents retries)

## Middleware order (do not change without reason)

requestId → CORS → Helmet → pino-http (autoLogging skips `/health`) → `express.raw` (on `/api/meta/webhook` only, 1 MB) → `express.json` (1 MB) → `express.urlencoded` (1 MB) → cookie-parser → HPP → `/api` rate limit → routes → 404 → globalErrorHandler

Graceful SIGTERM/SIGINT shutdown is wired; do not bypass it.

## Subagents — when to use which

- **backend-expert** — any Express / Node / TS work: routes, controllers, services, validators, middleware, error handling, tests. Reads the `nodejs-backend-typescript` skill before acting.
- **supabase-expert** — any Postgres / migration / RLS / Storage / Edge Function / type-generation work. Reads the `supabase` skill before acting.
- **NOTE:** the project-local agent files in [.claude/agents/](.claude/agents/) may not be auto-discovered by every Claude Code session. If `subagent_type: "backend-expert"` errors with "agent type not found", invoke via `general-purpose` and instruct it to read the agent file + skill file before acting.

Parallelize independent subagent work — single message, multiple Agent calls.

## Commands (from `Server/`)

| Command | What it does |
|---|---|
| `npm install` | install deps |
| `npm run dev` | nodemon + tsx, port 3000, reloads on change |
| `npm run build` | `tsc` → `dist/` |
| `npm start` | run compiled `dist/server.js` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | eslint |
| `npm test` | vitest run (one-shot) |
| `npm run test:watch` | vitest watch mode |

## Integrations

Status of each integration. When a new decision is made, update this section and create the matching domain folder in [Server/src/domains/](Server/src/domains/).

### Instagram DMs (inbound + outbound)
- **Decision:** Implemented — Meta Cloud API
- **What's done:** Webhook ingest at `POST /api/meta/webhook` with HMAC-SHA256 signature verification (timing-safe). GET handshake at same path echoes `hub.challenge`. Dev-only `POST /api/meta/test-inject` for end-to-end testing. Incoming messages are classified via OpenRouter and routed to Monday.com CRM. **Auto-reply templates (2026-07 copy update — short, link-free except where noted).** Routing in `pickReplyTemplate` (`meta.outbound.service.ts`) is (service) × (phone?) × (first contact vs. answer to the service question):
  - **📵 SAVED IN MONDAY ONLY WITH A PHONE (2026-12-15, per the client).** Someone interested whose phone we don't have is a **held lead**: remembered in SQLite (`held_leads`: name, service, her messages, when she first wrote), with no Monday call at all. Her phone, in any later message and whatever the classifier says, creates her row in לידים חדשים with the service, the first-contact date and her messages. No number, no row, ever. A message that is little more than a phone number is saved even from someone the bot has no record of (the team asks for numbers by hand): at most 60 characters besides the number, knife-DM recipients excluded; service = uman if she was ever sent the Uman message. The old group ללא מספרי טלפון is **not used by any code**: its older rows stay where they are, a number that arrives later moves the row to לידים חדשים, and if the group or a row is deleted she is simply saved again when her number comes. Why: on 2026-12-06 that group was deleted, every create for a no-phone lead failed, the bot kept no memory of those women, and the bare numbers they sent later were dropped (about 20 women, found 2026-12-15).
  - **⏸️ TRIP PROMOTION PAUSED since 2026-12-02 per Ronit** ("האוטומציה עדיין עובדת, תעצרו אותה עד שנסיים עם העריכה של הפרויקט הבא"). Two switches, both `false` on the VPS: `IG_TRIP_REPLIES_ENABLED` (DM side, added for this) and `IG_COMMENT_TRIP_ENABLED` (comment side). While paused: no "which trip?" question, no trip reply or flyer, no owed comment flyer, no trip-word comment replies (and those comments are NOT recorded in Monday). Still running: Monday lead creation and phone capture, challah replies, "challah or uman?", the phone thank-you (also for a trip-word + phone message, which the trip reply used to carry). An open "which trip?" conversation is closed on her next message without asking again, and none is opened, so nothing stale fires when the pause lifts. **The Uman message while paused (2026-12-15):** every uman DM gets the client's own text `IG_MSG_COMMENT_UMAN` (the one "אומן" commenters get), no trip details and no flyer, **also when we already have her phone** (returning customers, per the client). A phone in that very message gets the plain thank-you instead, and a woman who gave us her phone by DM in the last 7 days is not asked for it again. At most once per person per 7 days, shared with the comment flow (`claimUmanPhoneAsk`, source `ig_uman_comment_dm`). Off switch: `IG_UMAN_PHONE_ASK_ENABLED` (default true; no effect while trip replies are on). Why: a story reply is a DM, so on 2026-12-14 @eliya_viz answered Ronit's story with "אומן" and got silence. Both trips are still in code: Kislev (11-15/11) departed 2026-11-11, Hanukkah (6-10/12) departs 2026-12-06. **To resume for the next trip:** add its text, flyer and keywords (see "Seasonal trip pitch + flyers"), retire the departed ones, set both switches to `true`, then `cd /root && docker compose up -d --force-recreate crm`. Pause-switch checks live in `meta.service.ts` only (`safeSendTripAsk` / `safeSendTripReply` / `safeSendFlyer` / `safeSendUmanPhoneAsk`, the two pending-open sites, the service-stage uman answer, `resolvePendingTripStage`).
  - **⚠️ TWO-TRIP UMAN FLOW (2026-09-16).** The client sells two Uman flights in parallel — `kislev` (ר"ח כסלו 11-15/11/26) and `hanukkah` (חנוכה 6-10/12/26) — so the uman path now asks WHICH before replying. `pending_clarifications` carries a second axis (`stage` = `service`|`trip`, plus `trip`), and `detectTrip()` ([Server/src/lib/trip.ts](Server/src/lib/trip.ts)) resolves her answer by keyword, NOT the LLM (the classifier only knows `uman|challah`). Detection accepts names (`חנוכה` / `כסלו` and the spellings `כסליו` / `כיסלו`, niqqud ignored / `ר"ח כסלו`) and dates (`נובמבר` / `דצמבר` / `11-15` / `6-10`); **hanukkah is tested first** because that trip also falls in the month of Kislev, and bare `כסלו` means the Rosh Chodesh trip per the client's own flyer caption. Ordinals ("הראשון") return null from `detectTrip` — the keyword layer never guesses. Date ranges must carry the right month when one is written (`6-10` only with `/12`, `11-15` only with `/11`; `6-10/10` is October, not Hanukkah).
  - **Answer to the trip question (2026-10-12): keywords first, then an AI judge.** In `resolvePendingTripStage` the keyword fast path decides only an answer that names exactly ONE trip and has no negation word (`tripMentions` + `hasNegationWord` in trip.ts; a comment's `tripHint` also decides). Anything else goes to `judgeTripAnswer` ([Server/src/lib/trip-answer.ts](Server/src/lib/trip-answer.ts)) — one OpenRouter call that sees the exact question we sent and returns `kislev` / `hanukkah` / `both` / `unclear` / `declined` (confidence < 0.7 → `unclear`; 8s timeout; any failure → `unclear`). It reads weekday ranges (`רביעי עד ראשון` → kislev, `ראשון עד חמישי` → hanukkah), month numbers (`לחודש 11`), ordinals (`הראשון` → kislev, `השני` → hanukkah), day/month dates (`06/10` = 6 October → unclear), and "Hanukkah in Kislev" (`חנוכה בכסלו` → hanukkah). `both` → both trip replies + both flyers; `declined` → clear + silent; `unclear` → re-ask up to `MAX_REASKS`, never silent — the context-free classifier's `interested` flag no longer decides here. A bare restated `אומן` within 120s of the question is not re-asked (she double-sent; uses `pending.updated_at`). Why: on 2026-10-11 @lior.masuri answered `רביעי עד ראשון` and @lihi_lugasi `לחודש 11`; both missed the keywords, the classifier called them not interested, and the bot went silent until Ronit answered by hand. Live-evaluated against the real model before deploy (26/26 incl. both real answers and unseen October dates).
  - **A date is not a service (2026-10-28).** A message that asks about a date or month but names no service — `פנויה ב30/11?`, `יהיה בסוף דצמבר?`, `חודש 11`, or a Hebrew-calendar day like `כ״ה בכסלו` — gets "challah or Uman?" first: Ronit books challah events on dates too. Only the word Uman or a trip's NAME (`detectTripName()`: חנוכה / כסלו / ר"ח כסלו; a `<day> בכסלו` calendar date is not a name) makes it uman by itself. The trip that date points at is remembered in `pending_clarifications.trip`; if she answers Uman it picks the reply, and only with no usable date is she asked which trip. Date → trip: Kislev = any day 11-15/11, `נובמבר`, `חודש 11`; Hanukkah = any day 6-10/12, `דצמבר`, `חודש 12`. Someone already asked which trip who says she wants challah is switched to challah (the trip stage's challah exit) and never re-asked. Why: the 2026-10-22 prompt wording "trips are named by their date" made the classifier call date questions uman — @anaelbar asked `פנויה ב30/11?` for a challah event and got the trip question three times, never an answer; @dorel.shkori's `פנויה בתאריך 11.11` got nothing. Live-evaluated before deploy: 25/25 real date messages, the 31-case set 3/3, 18 end-to-end local scenarios.
  - **uman opener** → `IG_MSG_UMAN_TRIP_ASK` (the two-date question; no flyer — she hasn't chosen). Her answer → `IG_MSG_UMAN_{KISLEV,HANUKKAH}_PHONE_{PRESENT,MISSING}` + that trip's flyer. A trip named up front ("מעוניינת בחנוכה") skips the question entirely and is treated as uman even when the classifier returns `service: null` — a NAME only; a date alone asks the service first (above). Trip re-asks are capped at 3 (`MAX_REASKS`, same as the service axis) with a **fresh counter** via `advanceToTripStage()`; at the cap the pending row is KEPT, so a later clear trip word is still answered.
  - **Trip trigger word (2026-10-04).** A message that is ONLY a trip's name — `כסלו` / `כסליו` / `כיסלו` / `ר"ח כסלו` / `חנוכה`, with emoji, punctuation and a phone number ignored (`detectTripTrigger()` in trip.ts) — gets that trip's reply + flyer on EVERY path: new sender, existing lead, mid-clarification, queued sender, a sender already on the active Uman board (row skipped, reply still sent), and even when Monday errors (`processTripTrigger` sends it in a `finally`). It skips the classifier entirely: a bare month name classifies not-interested, and an OpenRouter 429 dropped 2 such messages. Why: Ronit's story CTA "רשמי לי כסלו ואשלח לך את כל הפרטים" drew 96 bare-word replies on 2026-10-03/04, the bot answered none, and the team pasted the template by hand. Exact on purpose — `חנוכה שמח`, `לא כסלו` and anything longer still go through the classifier. Every trip reply is capped at once per person per trip per 24h (`processed_webhooks` source `ig_trip_reply:<trip>`); when the trigger reply goes out it replaces the separate phone-thanks bubble (the phone-present copy already thanks her). The same word as a *comment* is handled by the comment flow's `trip` kind below. ⏰ After a trip departs (Kislev 11/11, Hanukkah 6/12) its word keeps pitching it — swap or retire the trip before then.
  - **challah opener** → `IG_MSG_SERVICE_PHONE_PRESENT` / `IG_MSG_SERVICE_PHONE_MISSING`. Challah is untouched by the two-trip work — trips are uman-only.
  - **vague opener** (interested, no service named) → `IG_MSG_ASK_SERVICE` ("challah or uman?"), re-asked up to 3× via `pending_clarification`; answering `חלה` routes to `IG_MSG_CHALLAH_ANSWER_PHONE_PRESENT` / `IG_MSG_CHALLAH_ANSWER_PHONE_MISSING`, answering `אומן` advances to the trip stage above. `IG_MSG_PHONE_*` and `IG_MSG_UMAN_ANSWER_PHONE_*` are **DEPRECATED** — no longer read by the DM path, kept defined in `env.ts` only because the VPS still sets them (deleting the schema entries would be a silent deploy trap). Strip those 4 lines from the VPS `.env` on deploy.
  - **Phone thank-you** — `IG_MSG_PHONE_THANKS` (תודה , ניצור קשר בהקדם💕) fires ONCE when a known **uman** lead without a stored phone hands one over (known-sender branch only; works even when the bare number classifies not-interested; challah stays silent; pending branch re-asks instead). Best-effort: skipped permanently if Monday 429s that exact message.
  - A missing phone always selects the ask-for-phone variant. Not-interested and already-known senders get no opener DM — except the trip trigger word above.
  - **Seasonal trip pitch + flyers (two trips live, revisit Kislev after 2026-11-15 and Hanukkah after 2026-12-10):** the trip copy now lives in **code defaults**, not VPS overrides — `IG_MSG_UMAN_TRIP_ASK` + the 4 `IG_MSG_UMAN_{KISLEV,HANUKKAH}_PHONE_*` templates in `env.ts` carry the client's verbatim Hebrew. This deliberately reverses the old override-pile pattern: the repo is now authoritative, a copy change is a PR, and nothing has to be remembered and unwound on the VPS. Each trip reply is followed by a second bubble — that trip's flyer, an `image` attachment at `https://api.ronitbarash.site/static/uman-kislev.jpeg` / `uman-hanukkah-v3.jpeg` (served via `express.static` from [Server/public/](Server/public/), `COPY public ./public` in the Dockerfile; v3 since 2026-10-29 — the client took the 5,500 ₪ price off the flyer and changed the no-phone Hanukkah text to her own "היי תודה שהתעניינת בנסיעה שלנו..." (+ both booking phones), which also goes out as the private reply to a "חנוכה" comment; the phone-present Hanukkah text is unchanged; v2 (2026-09-29, flight times moved) and the original `uman-hanukkah.jpeg` are kept but unreferenced). Per-trip map in `meta.outbound.service.ts` (`FLYER_IMAGE_URLS`); `file.jpg` is no longer referenced anywhere. Best-effort: text-send failure skips the flyer; flyer failure retries once (~1s) then logs, never throws. NOT sent for: challah, ask-service, phone-thanks, the trip QUESTION itself, comment private replies (Meta hard limit — **one private reply per comment, ever**; second bubble impossible there), WhatsApp/website paths. To add or swap a trip: drop the named original under `Server/public/`, add its `FLYER_IMAGE_URLS` entry + templates + `detectTrip()` keywords (and the `detectTripTrigger()` pattern if it has a trigger word), commit, then **`git pull && docker compose up -d --build crm`** — `public/` is baked into the image, so a plain restart ships the old image and the flyer 404s silently. History: hilula 27-30/9 (2026-08-04 → 2026-09-14), Kislev-only 11-15/11 (2026-09-14 → 2026-09-16), Kislev + Hanukkah (2026-09-16 →). ⚠️ The code defaults for `IG_MSG_UMAN_ANSWER_PHONE_MISSING` / `IG_MSG_COMMENT_UMAN` still carry the stale `{form_link}` teaser killed 2026-09-01 — the first is deprecated and unreachable; the second was replaced on 2026-12-06 by the client's own text (see the אומן comment flow).
  - **Known product trade-off of the two-trip flow:** a woman who writes "אומן" used to get details + flyer + phone ask in ONE reply, so her details landed even if she never wrote again. She now gets a question first, and details/phone ask arrive only if she answers — 3 re-asks soften this but do not remove it. Accepted deliberately (two trips cannot both be pitched in one bubble, and the old single bubble mis-sold Hanukkah leads on Kislev copy). The lever that would remove the downside is putting the phone ask into `IG_MSG_UMAN_TRIP_ASK` as well — a client decision, not taken as of 2026-09-16.
  - **Comment → private-reply DM flows** (`meta.comment.service.ts`, gated by `IG_COMMENT_HANDLER_ENABLED`, paced via `ig_comment_queue` + shared cap `IG_COMMENT_REPLY_MAX_PER_HOUR`, cron drain every 1 min, ≤5/tick, 6-day queue expiry, one private reply per comment ever). **Queue backoff (2026-10-07):** rows carry `next_attempt_at`; the drain only takes due rows, a transient failure is retried with exponential backoff (60s → 1h cap, dropped after 8 tries; unknown 4xx after 5), permanent failures leave at once, and Meta 368 / rate limits / token trouble pause the whole drain (24h / 1h / 15m, in memory). Before this a failing DM was re-fetched every minute for 6 days and five of them starved everything behind. The migration adds the column with a CONSTANT default (`'1970-01-01 00:00:00'`) — SQLite rejects `DEFAULT (datetime('now'))` in `ADD COLUMN` once the table has rows — and the index on it is created after the migration, never in `SCHEMA`. Three keyword flows, `kind` column routes the drain:
    - **Trip word (any post, 2026-10-07)** — a comment that is ONLY a trip word (`detectTripTrigger`, the DM trigger's exact rule; precedence knife → trip → אומן; gated by `IG_COMMENT_TRIP_ENABLED`, default true) gets ONE private reply = that trip's no-phone template, then a public reply under her comment (`IG_MSG_COMMENT_REPLY_SENT` = `נשלחה אלייך הודעה פרטית❤️`, fixed text), then Monday bookkeeping via `recordTripCommentLead` (reuses the DM lead path inside an `AsyncLocalStorage` DM-suppression scope: she is held until she sends a phone, or her existing row is updated). An "owed flyer" mark (`processed_webhooks` `ig_comment_flyer:<trip>`, 7 days) puts her in **follow-up mode**: every DM from her skips the classifier and gets NO reply, except one carrying a phone → that trip's flyer, then `IG_MSG_PHONE_THANKS`, once (the mark is consumed); a trigger word for the OTHER trip goes through the normal trigger. A second comment for the same trip inside the window gets the public reply only. If her DM is blocked by her settings (Graph 551, or 100/2534025 on a FIRST attempt — later attempts may mean an earlier try landed), she gets the public `IG_MSG_COMMENT_REPLY_BLOCKED` (`לא ניתן לשלוח לך הודעות תוכלי ליצור איתנו קשר 0502696862`, gated by `IG_COMMENT_BLOCKED_REPLY_ENABLED`) and no row. Meta reports "already private-replied" with the same 2534025, so **the team must not answer trip comments by hand** while this is on. One-time backfill for comments that predate the flow: `docker exec root-crm-1 node dist/scripts/backfill-trip-comments.js --media <id>` (dry run) then `--apply [--limit N]` — skips comments Ronit's account replied to or whose author already got a business DM, enqueues with the real comment time (default window 140h, inside the 144h queue expiry).
    - **אומן (any post) — ✅ ON again since 2026-12-06 per Shahar** ("כל מי שמגיבה אומן ... תקבל את ההודעה הזאת בפרטי"). Any comment CONTAINING "אומן" (`/אומן/`, final nun, so לאומן / באומן match; any post, not scoped; precedence knife → trip → אומן) gets ONE private reply, `IG_MSG_COMMENT_UMAN`, the client's own text (code default, their corrected wording since 2026-12-15, ends 🫶; no link). **Everyone** gets it, existing leads included (they used to be skipped), but **at most once per person per 7 days** (`processed_webhooks` source `ig_uman_comment_dm`, `wasUmanCommentDmSentRecently` / `markUmanCommentDm` in db.ts): a repeat comment inside the window gets no DM, only her row refreshed. Monday after the send (never throws, so a Monday failure can never cause a second DM): new person → held as a uman lead until she sends a phone, no Monday call; existing live lead → no duplicate, last-IG-message updated, moved to לידים חדשים when she has a phone (left in place when she doesn't), service filled with uman if empty. No public reply under the comment. Her later phone DM creates (or completes) her row and gets the uman phone thank-you. History: OFF 2026-09-01 → 2026-12-06 because the old teaser linked to orhazadik.online, which pitched the departed ט"ו באב trip; the VPS `.env` override of `IG_MSG_COMMENT_UMAN` was deleted at re-enable, so the code default is what goes out. The team must not private-reply to these comments by hand (one private reply per comment, ever).
    - **פרנסה (knife-sale reel ONLY, 2026-08-26)** → `IG_MSG_COMMENT_KNIFE` (price/delivery/wa.me pitch, no link substitution) — **no Monday row, no sender registration by design** (sale closes in Ronit's WhatsApp). Post-scoped by `IG_COMMENT_KNIFE_MEDIA_ID` (default `18109858310601054`, empty = flow off; knife wins over אומן on that media). Recipients get a 14-day `ig_knife_recipient` mark that suppresses ONLY the vague ask-service question on their DM replies (explicit uman/challah still flows). For a future knife post: change the media-ID env var.
- **Not yet done:** 24-hour window enforcement, business verification (long-pole, 3–10 business days).
- **Env in use:** `META_APP_SECRET`, `META_VERIFY_TOKEN`, `IG_ACCESS_TOKEN`. IG message templates (all defaulted in `env.ts`, overridable per var): the 9 `IG_MSG_*` templates listed above + `IG_MSG_COMMENT_UMAN` / `IG_MSG_COMMENT_KNIFE`; comment flow: `IG_COMMENT_HANDLER_ENABLED`, `IG_COMMENT_UMAN_ENABLED` (true on VPS since 2026-12-06; was false 2026-09-01 → 2026-12-06), `IG_COMMENT_REPLY_MAX_PER_HOUR`, `IG_COMMENT_KNIFE_MEDIA_ID`, `IG_COMMENT_TRIP_ENABLED`, `IG_COMMENT_BLOCKED_REPLY_ENABLED`, `IG_MSG_COMMENT_REPLY_SENT`, `IG_MSG_COMMENT_REPLY_BLOCKED`.
- **Env to add later:** `META_APP_ID`, `IG_PROFESSIONAL_ACCOUNT_ID`.

### WhatsApp (custom Supabase edge-function gateway)
- **Decision:** Custom gateway — a Supabase Edge Function (Deno) bridges WhatsApp ↔ this backend. **Replaces GreenAPI** (GreenAPI is being retired). Lives in a *separate* Supabase project, not this repo.
- **Outbound — send a message.** POST to the `ronit-send` edge function:
  ```
  POST https://gctijcljpjtmpyuzaohm.supabase.co/functions/v1/ronit-send
  Authorization: Bearer <RONIT_WA_SEND_TOKEN>
  Content-Type: application/json

  { "to": "<country code + number, NO plus sign>", "text": "<message>" }
  ```
  - `to` = digits only, country code prefixed, no `+` (e.g. `+63 960 391 3514` → `"639603913514"`; Israeli `0XXXXXXXXX` → `"972XXXXXXXXX"`).
  - Success response: `{"ok":true,"gateway":{"status":"sent"}}` with HTTP 200.
  - The Bearer token is a **secret** — it is NOT stored in this committed file. It lives in the gateway project + Ronit's `.env` on the VPS. When wiring outbound from this backend, add it to `env.ts` as `RONIT_WA_SEND_TOKEN` (+ `RONIT_WA_SEND_URL`) and read via `env`, never hardcode.
- **Inbound — receive a message.** The gateway POSTs to `POST /api/whatsapp/webhook` on THIS backend (`https://api.ronitbarash.site/api/whatsapp/webhook`).
  - As of 2026-06-18 the route is a **plain receiver**: no schema validation, accepts ANY JSON body, logs it (`"Inbound webhook received"`), returns 200. GreenAPI parsing/file-upload/owner-text logic was stripped out ([whatsapp.controller.ts](Server/src/domains/whatsapp/whatsapp.controller.ts), [whatsapp.routes.ts](Server/src/domains/whatsapp/whatsapp.routes.ts)). No auth/signature check on it yet.
  - **Real inbound payload shape** (flat, much simpler than GreenAPI):
    ```json
    {
      "customerId": "ronit-id",
      "type": "incoming",
      "chatType": "private",
      "from": "639603913514",
      "pushName": "Yul",
      "message": "hey",
      "messageType": "text",
      "timestamp": 1781712601
    }
    ```
  - `from` = sender digits (country code, no `+`). `timestamp` = Unix epoch **seconds** (multiply by 1000 for JS `Date`).
- **Status:** Both directions verified end-to-end 2026-06-18 (outbound 200 `status:sent`, inbound 200 logged). Handling logic (classify → create/update Monday lead) **not yet rebuilt** — webhook currently only logs. The dormant GreenAPI holiday/follow-up flows, crons, client, env vars, and SQLite tables still exist but are unused and slated for removal.
- **Env to add when wiring outbound from this backend:** `RONIT_WA_SEND_URL`, `RONIT_WA_SEND_TOKEN`.

### Monday.com
- **Decision:** Partially implemented — GraphQL API (version 2025-04)
- **⚠️ CRM board migration (2026-08-09):** the live CRM board is now **`5101856136` "רונית - CRM"**. The old board `5094895163` was renamed **"רונית -CRM ישן"** and still holds all pre-migration leads. The new board is a Monday *duplicate*, so ALL group and column IDs are identical — no other env/code change was needed beyond the board ID (code default updated; VPS `.env` also sets it explicitly, backup `.env.bak-2026-08-09`). The 4 Monday webhooks were re-created on the new board (close 180612969, phone-change 180612971, service-change 180612972, create_item 180612973); the old board's 4 webhooks were **deliberately left active** so Ronit can still close leftover old-board leads (close flow works there because column IDs match) — delete them when the old board is archived. n8n "Ronit Leads Monday Entry" Create-item node updated to the new board. **Known gap:** phone lookups (calls webhook, website dedup, follow-up) search the new board only — calls to pre-migration leads no longer match a row; returning IG senders with an old-board row self-heal into a fresh new-board row (history stays behind on the old board).
- **What's done:** GraphQL client wrapper (`monday.client.ts`) with auth and error handling. Lead creation service (`monday.service.ts`) — creates rows in CRM board with phone (IL country code), service dropdown (uman→1, poland→2, challah→3), and notes. Column IDs are env-configurable with defaults.
- **Webhook endpoints (all live):** `POST /api/monday/webhook` (close flow — `moveClosedItem` routes to service boards), `POST /api/monday/lead-ready` (create_item → WA welcome, `verifyMondaySecret`-gated), `POST /api/monday/lead-fallback` (n8n FB-lead fallback → `monday_lead_queue`, same gate). Full domain: `monday.routes.ts`, `monday.controller.ts`, `monday.validator.ts`, `monday.service.ts`, `monday.webhook.service.ts`, `monday.queue.service.ts`, `monday.client.ts`, `monday.cron.ts`.
- **Env in use:** `MONDAY_API_TOKEN`, `MONDAY_BOARD_CRM_ID`, `MONDAY_GROUP_NEW_LEADS_ID`, `MONDAY_COL_PHONE_ID`, `MONDAY_COL_SERVICE_ID`, `MONDAY_COL_NOTES_ID`, `MONDAY_BOARD_UMAN_ID` (bootstrap flight board), `MONDAY_BOARD_CHALLAH_ID` (2026 board — template for future year boards), `MONDAY_UMAN_COL_DATE_ID` (per-row flight date column on Uman boards).
- **Two services only:** `uman` and `challah`. Poland was removed (board deleted upstream). The CRM service dropdown still has the legacy `טיסות לפורים` label; close flow ignores it (skip with `no_service`).
- **Close flow:** `moveClosedItem` reads `MONDAY_COL_INQUIRY_DATE_ID` (Monday-managed row-creation date) + service label, then routes:
  - **Challah (label 3) — year-aware boards.** `getOrCreateChallahYearBoard(year)` resolves `הפרשות חלה NN` via SQLite `settings` (key `challah_board_id:<year>`) → in-memory cache → name-search bootstrap → duplicate-template. Month group titles are Hebrew (`ינואר 2027`, …).
  - **Uman (label 1) — flight-aware boards.** `getActiveUmanBoard()` resolves the *currently active* Uman flight board: reads `current_uman_board_id` from `settings` (fallback env), inspects every row's `MONDAY_UMAN_COL_DATE_ID` value, picks `max(dates)` and compares to today. If today < max OR no dates set → that board is active. Otherwise → duplicate the current Uman board (structure only), name `טיסה לאומן <HE_MONTH> <YY>`, rename the lone group to match, persist new ID. **Uman boards never get month groups** — 1 board = 1 flight = 1 group.
  - There is no event-date column on CRM. Service boards have their own date columns that Ronit fills manually after closes.
- **Rename safety:** Both resolvers persist board IDs in SQLite `settings` and look up by ID on subsequent closes. Ronit can rename any board or group on Monday without breaking automation. Names are only used as (a) initial defaults on creation, (b) one-time bootstrap fallback for boards that pre-date this code.
- **Calendar view setup (manual, per year board):** Monday API has no view-creation mutation. On each new year board: `+` → **Calendar** → gear → Columns: **תאריך** / Groups: check all 12 Hebrew months (leave `ביטולים` off) / Time range: All time.
- **Board column structures:** Uman and Challah boards have custom column structures seeded from Google Sheets. The close flow uses dynamic title-based column matching with `TITLE_ALIASES` for known mismatches (e.g., `עיר` ↔ `עיר מגורים`).
- **Phone search scope:** `findLeadByPhoneAllBoards`, `getAllLeadsWithPhones`, and `getAllLeadsForFollowup` all search CRM only. Service boards are write-once at close + manually maintained.
- **Cross-board limitation — `הודעה אחרונה באינסטגרם` (Last IG message):** Lives on every board for visual consistency, but `updateLastIgMessage` only writes to CRM because `known_senders.monday_item_id` is CRM-only. After a close, the service-board copy of `lastIgMessage` is frozen.
- **CRM groups (as of 2026-08-09, new board):** 17 groups; the wired ones are לידים חדשים (`new_group29179`, where every lead is created) and נסגרו טו באב2026 (`group_mm2n54r9`, close-webhook trigger). The rest are manual working groups (פולו אפ, אין מענה, לא רלוונטי per trip, etc.). Group renames are safe (IDs persist); deleting one of those two breaks its flow. ללא מספרי טלפון (`group_mm469wrf`) has not been used by any code since 2026-12-15 and can be deleted. It was once: deleted 2026-12-06 with its 950 rows, restored from Monday's trash 2026-12-15.
- **Daily group watchdog:** `monday.cron.ts` (`startMondayCrons`, 07:00 Asia/Jerusalem) fetches CRM board groups via `getBoardGroups`, diffs against SQLite `settings` key `crm_groups_snapshot`, logs warn on add/remove/rename, logs error if the new-leads group ID disappears (lead creation would break). All other flows are group-agnostic (updates by item ID).
- **Returning-lead handling (live, E2E-verified 2026-06-11):** when a known IG sender writes an interested message: (a) live CRM row → moved back to the new-leads group from wherever it drifted; (b) stale `known_senders` mapping (item deleted/archived/off-board — checked via `state === "active"` in `getItemBoardAndGroup`, because trashed items still return from `items(ids)`) → mapping dropped, sender treated as new; (c) before creating the fresh row, if a service was named, the ACTIVE service board (`getCurrentUmanBoardState` / `challah_board_id:<yr>`+`<yr+1>` settings) is searched by phone-variants or IG username (`findLeadOnBoard`) — a hit means already booked → no CRM row. `moveClosedItem` deletes the `known_senders` row after deleting the CRM item. Cross-board duplicates are intended; per-board uniqueness holds because one service board is active at a time.
- **Any Monday failure on a new Instagram lead is deferred, not lost (2026-12-15):** the new-sender DM path and the "אומן" comment path put the lead in `monday_lead_queue` on ANY error (before: only a 429), and the DM reply still goes out. Why: the deleted group (from 2026-12-06) and a regenerated API token (2026-12-10 → 14, every call 401) dropped those leads and left them without a reply.
- **API rate-limit resilience (built 2026-07-08 — Monday Standard plan = 1,000 API calls/day, resets midnight UTC):** all lead paths are now lossless under 429s (`DAILY_LIMIT_EXCEEDED` / minute cap):
  - `monday.client.ts` classifies 429s into `MondayRateLimitError` (kind `daily`|`minute` + `retryInSeconds`), does one short inline retry max, and keeps a module-level circuit breaker (`rateLimitedUntilMs`) so webhook handlers fail fast during an outage instead of stacking latency.
  - **Durable retry queue** — SQLite `monday_lead_queue` (`UNIQUE(platform, sender_id)` upsert-merge, per-row `next_attempt_at` exponential backoff, 7-day expiry with error logging). `drainMondayLeadQueue` (`monday.queue.service.ts`, cron every minute, batch 5) dispatches by platform: `instagram` (dedup + create + known-sender), `website` (replays `submitWebsiteLeadToMonday`), `n8n` (see fallback below). A daily-limit error bumps by `retry_in_seconds + 60` and breaks the whole batch.
  - **Caching** — Uman board-state TTL cache (`MONDAY_UMAN_STATE_TTL_MS`, 15 min) + `ig_message_mirror` (6h freshness so Ronit's manual Monday edits win) cut read volume roughly in half.
  - **WA welcome single-fire** — drain-created rows get their welcome via Monday's `create_item` lead-ready webhook (itemId dedup key), never from the drain itself.
- **n8n FB lead-ad fallback:** `POST /api/monday/lead-fallback` (gated by `verifyMondaySecret`, same `?token=` as lead-ready; body = the n8n *Normalize phone* output validated by `N8nLeadFallbackSchema` — requires `phone972` OR `email`). Enqueues `platform:"n8n"`; `drainN8nRow` dedups by `findLeadByPhone` on CRM then creates with `sourceLabel: env.MONDAY_SOURCE_LABEL_PAID` (ממומן) + the **original** `inquiryDate`. Wired from workflow `IZa9wPTd87J6Ppno` ("Ronit Leads Monday Entry"): `Create Monday item` `onError: continueErrorOutput` → "Send to queue" HTTP node. n8n API access: `N8N_API_KEY`/`N8N_API_URL` in `Server/.env`.
- **Lead-source tag:** `createLeadRow` stamps מקור ליד (`MONDAY_COL_SOURCE_ID`) with `MONDAY_SOURCE_LABEL_ORGANIC` (אורגני) by default; `sourceLabel`/`inquiryDate` are overridable per call (used only by the n8n drain path).

### Meta lead-form sheet → Monday (built 2026-11-04)
- **Why:** Facebook leads from Ronit's Hanukkah lead form ("שאלון חנוכה -0.1-copy") had no route into Monday. The n8n "Ronit Leads Monday Entry" flow doesn't cover this form, and only some Instagram ones arrive, through the Instagram chat flow. The form fills a Google Sheet ("new leads ronit 0.2", anyone with the link can view).
- **How:** [domains/lead-sheet/](Server/src/domains/lead-sheet/).
  - Every 10 minutes the server reads the sheet's CSV export and goes through each row whose Meta lead id it hasn't handled (`processed_webhooks` source `lead_sheet`).
  - A row is skipped when it's Meta's test lead or has no phone.
  - A lead waits 15 minutes after the form is filled, so the Instagram chat flow can add her first.
  - A lead is added only when the live CRM board doesn't have her phone. That's checked first in the dashboard's copy (free), then in Monday with `findLeadByPhone`.
  - Monday's phone search matches only the stored format: asking for several formats in one `items_page_by_column_values` call returns nothing, so formats go one per call.
  - Added with `createLeadRow` to the new-leads group: Uman, ממומן (organic when Meta says so), the form's date as תאריך פנייה. A Monday update holds the form's answers, in the wording of the 26 leads added by hand on 2026-11-03/04, plus "פנייה חוזרת" when she has a card on the old board.
  - A lead is marked handled before its note, so it's never added twice.
  - A Monday rate limit stops the run, and the rest wait for the next one.
- **Checked before going live** with a dry run on the real sheet: 37 rows, 36 already in Monday, 1 test lead, 0 to add.
- **Several forms (2026-11-05):** a second Hanukkah form, "שאלון חנוכה -0.1-copy-copy", fills its own tab in another sheet ("ronit CRM"), with a third question. The server now reads a list of sheet tabs.
  - Meta's lead ids are the same everywhere, so a lead in two sheets is handled once.
  - A tab that fails to load doesn't stop the others; a Monday rate limit stops the run.
  - The "ronit CRM" sheet's first tab holds the summer Tu B'Av form (June–July, with its phone in a question column), and it is deliberately not read.
- **Env:** `LEAD_SHEET_ENABLED` (default `false`), `LEAD_SHEET_CSV_URL` (each form tab's `/export?format=csv&gid=<tab id>` link, separated by commas), `LEAD_SHEET_SERVICE` (`uman`).
- **A lead created here triggers Monday's `create_item` webhook like any other.** The Uman WhatsApp welcome still only goes to `RONIT_WA_ALLOWED_NUMBERS`.

### LLM (classification + summarization)
- **Decision:** Implemented — OpenRouter (default model: `anthropic/claude-haiku-4.5`)
- **What's done:** Lead classifier in `lib/classify.ts`. Takes message text + optional sender username, calls OpenRouter with Hebrew system prompt, returns `{interested, service, extractedName, extractedPhone, confidence, rawResponse}`. Handles JSON parsing (strips markdown backticks), validates response schema. Services: `uman` (pilgrimage flights) and `challah` (separation events).
- **Trip names + autocorrect (2026-10-22):** the prompt knows Uman trips are named by holiday (ר"ח כסלו, חנוכה) — a question about the Hanukkah/Kislev trip is uman, a holiday greeting is not — and reads "רומן" as אומן when it sits in a details/price/trip request (phone autocorrect). Why: @shelidanan wrote "פרטים ומחיר על רומן חנוכה" on 2026-10-21, the classifier said not interested (0.95), and she got nothing until she wrote again. Side effect, measured: a bare "אמן" (amen) is no longer read as uman — before, story replies of "amen" got the trip pitch (a man answering a livelihood blessing; a woman already registered). Offline eval 31/31 × 3 runs before deploy; keep that set when touching the prompt.
- **Dates (2026-10-28):** trips are named by their HOLIDAY, not their date. A question about a date or month with no service and no trip name (`פנויה ב-11.11?`, `יהיה בסוף דצמבר?`) is interested with `service: null`; a Hebrew-calendar day (`כ״ה בכסלו`, `ג׳ בכסלו`) is a date, not the Kislev trip. Routing then asks "challah or Uman?" (see the Instagram section).
- **Not yet done:** Call-summary extraction, fallback model support.
- **Env in use:** `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`.
- **Env to add later:** `OPENROUTER_FALLBACK_MODEL` (when fallback logic is added).

### Call recording + transcription
- **Decision:** Salestrail (Android background recorder) + Gemini 2.5 Flash audio transcription via OpenRouter. ~$20/mo total ($13 Salestrail + ~$7 Gemini).
- **How it works:** Salestrail Recorder runs in the background on Ronit's Samsung Galaxy A56 5G. Records WhatsApp + cellular calls automatically (no user action needed). Salestrail POSTs a webhook with call metadata (including the other party's phone number). Backend verifies Basic auth, looks up the phone in Monday CRM, downloads the recording via Pull API, transcribes via Gemini, and updates Monday.
- **What's done:**
  - Salestrail client at [src/domains/calls/salestrail.client.ts](Server/src/domains/calls/salestrail.client.ts) — downloads recordings via `GET https://standalone-api.salestrail.io/export/calls/{callId}/recording` with Basic auth.
  - Audio transcriber at [src/lib/transcribe.ts](Server/src/lib/transcribe.ts) — sends base64-encoded audio to Gemini 2.5 Flash via OpenRouter, returns `{ transcript, summary, customer_name, service_interest, key_points, follow_up_needed }`. Hebrew system prompt. (No event-date extraction — CRM has no event-date column.)
  - Webhook handler at `POST /api/calls/webhook` — HTTP Basic auth verification (timing-safe), parses Salestrail JSON payload, raw body mounted before `express.json()`.
  - Call service at [src/domains/calls/calls.service.ts](Server/src/domains/calls/calls.service.ts) — `handleSalestrailCall(payload)`: phone lookup via `formattedNumber` (no LLM extraction needed), download recording (non-fatal), transcribe (non-fatal), then Monday updates **in place, wherever the row sits** (any group): increment calls + update last-call date + add summary note. The old move-to-Contacted step was removed 2026-06-11 — the "called" group was deleted in a board restructure and group moves are no longer part of this flow.
  - Monday.com CRM automation — `findLeadByPhone()` searches CRM board with multi-format normalization (Israeli +972/0-prefix, Philippine +63), `incrementCallsColumn()`, `updateLastCallDate()`, `addNoteToItem()`. **Tested and working via test-inject.** Note: Monday's `items_page_by_column_values` does not match a few stale May-2026 synthetic test rows (indexing quirk); all real leads match fine.
  - Dev test endpoint at `POST /api/calls/test-inject` — takes `{ phone }` to test the Monday.com matching + increment flow directly.
- **No-filter policy:** We accept every call Salestrail sends — WhatsApp, WhatsApp Business, cellular SIM, answered or not, any duration. No pre-filtering. Natural gates: (a) phone matches a Monday lead, (b) recording exists in Salestrail.
- **Salestrail push LIVE (verified 2026-06-14):** the leading-TAB password issue is resolved. Real SIM calls are flowing — 16 call webhooks processed with 0 auth 401s since the 2026-06-11 deploy (first 2026-06-12T01:05Z, e.g. callId b588eb00 +972503366416 SIM 139s answered). Pipeline ingesting end-to-end.
- **Not yet done:** Gemini Hebrew transcript quality verification on real recordings (calls are arriving; confirm summaries land well on the Monday rows).
- **Known risk:** Android restricts third-party mic access during VoIP calls. Samsung is more permissive than Xiaomi/MIUI (which blocks completely), but WhatsApp calls may produce one-sided audio. Cellular/SIM calls should work with full two-way audio on Samsung. Samsung is Salestrail's best-supported device family.
- **2nd Salestrail org (deployed 2026-08-24, E2E test pending):** a second phone runs under a SEPARATE Salestrail organisation (1 user each; org 1 owner = barashro@gmail.com). Both orgs' Push APIs point at the same `/api/calls/webhook` with identical Basic-auth credentials (webhook creds are owner-chosen, so shared deliberately). Pull API keys are per-org: `SALESTRAIL_API_USERNAME/PASSWORD` (org 1) + `SALESTRAIL_API_USERNAME_2/PASSWORD_2` (org 2, optional — unset = old behavior). `tryDownloadOnce` tries each org key in order (a recording 404s on the non-owning org) and Monday summaries are prefixed `משתמש 1:`/`משתמש 2:` per the owning org, baked in before caching. Per-org key scoping VERIFIED 2026-08-25 (each org's key 404s on the other's recordings), org-2 recordings flowed 26–30 Aug. Org 2 dashboard login: `rabanit.barash@gmail.com` (user "ortal"). See [research/salestrail-multi-user.md](research/salestrail-multi-user.md).
- **Backsync guard (2026-10-05):** Salestrail "backsync" replays weeks of old calls as fresh webhooks when a SIM is newly ticked in the app's Track SIM Cards (or on reinstall). On 2026-10-05 that pushed 369 calls in 5 min: 161 leads got the counter bumped + last-call date stamped TODAY (the code writes today, not the call date), then Monday's daily cap tripped and the breaker stayed open till 00:00 UTC. `handleSalestrailCall` now skips any call whose `startTime` is older than `SALESTRAIL_MAX_CALL_AGE_HOURS` (default 48) before touching Monday or the recording queue (`reason: "stale"`, warn log). Unparseable `startTime` fails open. The call log line now carries `startTime` / `userName` / `userPhone`, so logs can tell the two phones apart. Phone 2's 5-week cellular outage (31 Aug → 5 Oct) was the app tracking the wrong SIM slot: **Track SIM Cards shows the last number dialed per slot, never the phone's own number** — the client reads it as "our number isn't listed". Tick the slot whose last call is recent.
- **Env in use:** `SALESTRAIL_WEBHOOK_USERNAME`, `SALESTRAIL_WEBHOOK_PASSWORD`, `SALESTRAIL_API_USERNAME(_2)`, `SALESTRAIL_API_PASSWORD(_2)`, `SALESTRAIL_MAX_CALL_AGE_HOURS`, `OPENROUTER_AUDIO_MODEL`, `MONDAY_COL_CALLS_ID`.
- **Research:** See [research/call-recording-comparison.md](research/call-recording-comparison.md) for full market comparison (15+ apps analyzed) and [research/salestrail-multi-user.md](research/salestrail-multi-user.md) for the 2-org setup.

### Holiday calendar
- **Decision:** Hebcal (locked — free, no auth)
- **Notes:** REST API at `https://www.hebcal.com/hebcal?v=1&cfg=json&maj=on&min=on&i=on&year={year}`. Daily cron at 08:00 Asia/Jerusalem checks for holidays at `today + 3 days`.

### Database
- **Decision (2026-11-02):** two stores. SQLite (`DB_FILE_PATH`) keeps this server's own state as before: dedup, known senders, queues, settings. The dashboard's CRM data lives in **Postgres 17 on the VPS**:
  - It holds customers, passports, trips, passport intakes, greetings and their history.
  - It's the `postgres` service in `/root/docker-compose.yml`, on the private network only, with credentials in `/root/postgres.env`.
  - A nightly `pg_dump` (01:15 UTC, kept 14 days) writes to `/opt/ronit-backups` via `/usr/local/bin/ronit-pg-backup.sh`. Nothing is copied off the server yet.
  - Supabase was dropped.
  - Monday stays the source of truth for leads until the switch-over; the dashboard reads a copy of it (below).
- **Code:**
  - [config/pg.ts](Server/src/config/pg.ts): `getCrmDb()` returns null without `DATABASE_URL`.
  - [db/migrations/](Server/src/db/migrations/): TypeScript modules, since tsc copies only `.ts`.
  - [db/migrate.ts](Server/src/db/migrate.ts): runs at startup under an advisory lock.
  - [db/startup.ts](Server/src/db/startup.ts): `crmDatabase()` resolves once the migrations are applied, or to null when the database is off or broken. It never rejects, so a missing or broken database leaves every other flow untouched. `startCrmAutomations()` and sign-in both wait on it.
  - Tests run the SQL on PGlite ([db/test-db.ts](Server/src/db/test-db.ts)).
- **Env:** `DATABASE_URL=postgres://ronit:<password>@postgres:5432/ronit`. An empty value counts as unset.
- **Design:** [docs/superpowers/specs/2026-11-02-automation-foundation-design.md](docs/superpowers/specs/2026-11-02-automation-foundation-design.md).

### Passports + greetings (the dashboard's automations)
- **Status (2026-11-02):** built, and off by default (`PASSPORTS_ENABLED`, `GREETINGS_ENABLED`). The WhatsApp connection is undecided: the `ronit-send` gateway carries no photos, and the PRD names DualHook.
- **Passports** ([domains/passports/](Server/src/domains/passports/)):
  - Photos arrive on Ronit's WhatsApp and are read through GreenAPI, read-only ([spec](docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md)): the server pulls GreenAPI's queue ([greenapi-puller.ts](Server/src/domains/passports/greenapi-puller.ts)), files each passport photo, and sends nothing: no replies, no read receipts, no online status. Its client knows five read methods only. Off unless `PASSPORTS_WHATSAPP` is `test` or `live` and `GREENAPI_*` are set; it reads nothing while GreenAPI's settings would show activity. Zernio's photo path ([first design](docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md)) is built but not wired.
  - A photo is saved to `PASSPORT_FILES_DIR` (`/data/passports`), encrypted with `PASSPORT_FILES_KEY`.
  - `OPENROUTER_PASSPORT_MODEL` reads it, with `provider.data_collection: "deny"`.
  - The details are written only when the MRZ check digits hold ([lib/passport-mrz.ts](Server/src/lib/passport-mrz.ts)).
  - Matching is by name, as the PRD says: one namesake gets the passport; none gets a new card with the sender's number; ambiguous goes to review.
  - Ronit forwards customers' passports from her own phones. Those numbers (`PASSPORTS_OWN_NUMBERS`, set only on the server) never go on a card and never pick one.
  - Reasons are stored as codes.
  - A local sandbox runs the whole bot with a stand-in GreenAPI: `npm run sandbox` in `Server/` ([spec](docs/superpowers/specs/2026-11-08-passport-sandbox-design.md)).
  - To feed one by hand, use `docker exec root-crm-1 node dist/scripts/ingest-passport.js --file /data/inbox/x.jpg --phone 05…`.
- **Greetings** ([domains/greetings/](Server/src/domains/greetings/)):
  - Birthdays are queued hourly, by the Shabbat rule.
  - A `scheduled` holiday campaign is queued at its rate (50 every 10 minutes).
  - An outbox sends every minute through `GREETINGS_CHANNEL`: `dry-run`, which only logs and marks messages skipped (test data only), or `gateway`, which goes through `RONIT_WA_ALLOWED_NUMBERS` like the Uman flows.
  - Nothing is ever sent twice; an interrupted send is marked failed, never resent.

### The dashboard's data: a copy of Monday + the dashboard API
- **Decision (2026-11-02):** the dashboard shows only real data; the demo data is gone. Leads, trips and customers are a **read-only copy of Monday**, refreshed in full every 2 hours from 07:00 to 23:00 Israel time and on "sync now" (admins, 5 minutes apart); new and changed **leads** come over within seconds (see "Recent leads" below). The team keeps working in Monday and the flows here keep writing there, untouched; leads are edited in Monday until the switch-over.
- **The copy** ([domains/monday-copy/](Server/src/domains/monday-copy/)):
  - Boards: the live CRM board → leads (only rows with a phone; 828 IG chats without one stay out and are counted); the old CRM board (`MONDAY_BOARD_CRM_ARCHIVE_ID`) → archived leads, read once a day; a board named with "טיסה"/"אומן" → one trip; a board named "הפרשות חלה" → one event per month group (ביטולים skipped).
  - Columns are matched by **title** with aliases, so new year boards work unchanged. Statuses come from the group plus "נוצר קשר", with a new `no-answer` ("אין מענה"); sources from "מקור ליד" and the IG message. The rules are in [monday-copy.mapping.ts](Server/src/domains/monday-copy/monday-copy.mapping.ts), with tests.
  - Every Monday trip row is one entry on its trip (a seat, a booking: `group_members` has one row per `monday_item_id`). Customers are the people behind them: the same phone **and** the same name are one person; a phone shared under another name is someone else; a row keeps the customer it was first linked to. The copy only renames or removes customers it created (`customers.from_monday`).
  - Monday's board `updated_at` does **not** change when rows change, so every copy reads every board in full (about 9 calls; the old board once a day). Notes: each copy reads the board's feed down to the last copy; the feed also lists notes of rows deleted or moved off the board (dropped) and misses edits, deletions and notes of rows moved in, so once a day every row's notes are read from the rows themselves (`items(ids)`, about 23 calls). A run stops at 150 calls, reads everything before writing, and writes in one transaction. Runs are in `monday_copy_runs`.
  - **Recent leads (2026-12-15):** the live CRM board's 100 rows changed last, and its 100 newest notes, are copied in **one** Monday call (`copyRecentLeads`): 5 seconds after Monday's lead-ready notice (a new row, or its phone or service changed; notices that come together make one copy), and every 10 minutes day and night for the rest (144 calls a day of the account's 1,000). It only adds and updates; rows that left the board, trips and older changes wait for the full copy. It takes turns with the full copy, which hides the leads it didn't read. It isn't a run in `monday_copy_runs`; the log line is "Monday copy: recent leads done".
  - Checked against the real boards on 2026-11-02 (scratch database, dropped): every lead field, every note, every seat and booking, the customers and every API total matched Monday.
  - It goes through `monday.client.ts`, sharing its rate-limit breaker: a run during a Monday limit is recorded as skipped.
- **The API** ([domains/dashboard/](Server/src/domains/dashboard/), mounted at `/api/dashboard`): every screen's data, behind `requireStaff` and the role table in [dashboard.access.ts](Server/src/domains/dashboard/dashboard.access.ts) (passports also need the person's passport access). Answers are `{ status: "ok", data }`; writes are POST with `Origin: DASHBOARD_URL`. Passport numbers leave masked while the switch is on; revealing one is logged.
  - **The role table is editable** (`role_permissions`, migration 004; `loadAccess` reads it once per request, so a change applies from the next request). Admins aren't stored: they always have full access. Fixed cells, enforced by CHECKs too: sales never see passports, and only admins manage users. Admins change a cell with `POST /users/permissions`, and a person's role and passport access (an invite's too) with `POST /users/:id/access`; nobody changes their own role, the last admin stays an admin, sales never get passport access. Both are logged (`permission-change`, `staff-access-changed`).
  - The dashboard reads the same table (`useAccess` in `dashboard/src/data/queries.ts`): sections a role doesn't open show a "no access" page (`app/RequireAccess.tsx`), and the overview leaves their cards out.
  - Vercel passes `/api/dashboard/*` on like `/api/auth/*`. The global `/api` limiter skips `/api/dashboard/` (all users share Vercel's address); the dashboard router limits 600 requests a minute per session instead.
  - Users screen: invites (`inviteStaff`, emailed) and removal (`disableStaffById`) record which admin did it; inviting a removed email opens the account again. Nobody removes themself or the last admin.
- **The dashboard's cache** ([queryClient.ts](dashboard/src/data/queryClient.ts)): what a screen loaded stays for the whole visit and refreshes behind it once it's a minute old; after sign-in every section loads ahead ([prefetch.ts](dashboard/src/app/prefetch.ts)), so sections open with their data in place. It belongs to the signed-in person: when the session ends or someone else signs in, everything but the session is dropped.
- **Env:** `MONDAY_COPY_ENABLED` (default `false`; the schedule and "sync now" both need it), `MONDAY_BOARD_CRM_ARCHIVE_ID` (default `5094895163`), `MONDAY_ACCOUNT_SLUG` (default `ronit550418`, for "open in Monday" links).
- **Not yet:** passport photos wait for a WhatsApp channel that carries them; the switch-over off Monday.
- **Design:** [docs/superpowers/specs/2026-11-02-dashboard-data-design.md](docs/superpowers/specs/2026-11-02-dashboard-data-design.md).

### Greetings on WhatsApp: Zernio (built 2026-11-03, off until connected)

- **Zernio** (zernio.com) is WhatsApp's own Cloud API behind one key. Outside the 24 hours after a customer wrote, a business may only send a template Meta approved, so every greeting text becomes one (`whatsapp_templates`, migration 005; [domains/greetings/whatsapp-templates.ts](Server/src/domains/greetings/whatsapp-templates.ts), client in [zernio.client.ts](Server/src/domains/greetings/zernio.client.ts)).
- **Holidays:** `POST /api/dashboard/greetings` opens the next holiday without a greeting (noon on the eve; Friday noon when the eve is Shabbat). The text is written, sent for review (`/submit`, status `in-review`), tested to the person's own WhatsApp (`/test`, the number from `POST /users/me`) and approved (`/approve`). A new text goes back to `draft`; a new audience after approval goes back to `awaiting-approval`.
- **Birthdays:** saving a new text sends it for review; the approved one (`birthday_settings.template_name`) keeps going out until the pending one is approved.
- **Verdicts and receipts:** the signed webhook `POST /api/zernio/webhook` (raw body, HMAC-SHA256 with `ZERNIO_WEBHOOK_SECRET`; it skips the global `/api` limiter). Templates in review are also read back every 5 minutes. Meta's `131050` ("stopped marketing messages") opts the customer out.
- **Env:** `ZERNIO_API_KEY` and `ZERNIO_WHATSAPP_ACCOUNT_ID` (review and tests), `ZERNIO_WEBHOOK_SECRET`, `ZERNIO_TEMPLATE_LANGUAGE` (default `he`). Sending to customers also needs `GREETINGS_ENABLED=true` and `GREETINGS_CHANNEL=zernio`; every real send still passes `RONIT_WA_ALLOWED_NUMBERS`.
- **Design and the steps to connect:** [docs/superpowers/specs/2026-11-03-greetings-zernio-design.md](docs/superpowers/specs/2026-11-03-greetings-zernio-design.md).

### Staff sign-in (the dashboard)
- **Decision (2026-11-02):**
  - Staff accounts live in `staff_users` and are registered by the office. There's no sign-up and no passwords.
  - Sign-in is Google's own button (Google Identity Services: "Continue as …", Google's pop-up picker), and the server checks the ID token against Google's signing keys. A server-run OIDC code flow with PKCE is the fallback. Only a registered email gets in, and the first sign-in links that Google account.
  - On a device that isn't remembered, a 6-digit code is emailed over SMTP. "Remember me" skips it for 30 days.
  - Sessions are server-side, with an HttpOnly cookie. They end after 30 minutes without requests while the `auto_sign_out` switch is on.
  - The browser never calls this server directly. The dashboard's Vercel host passes `/api/auth/*` and `/api/dashboard/*` on to `api.ronitbarash.site` (`dashboard/vercel.json`), so the cookies are first-party on the dashboard's host. That's `or-hatzadik-dashboard.vercel.app` for now and `app.ronitbarash.site` once the DNS can be changed.
- **Code** ([domains/auth/](Server/src/domains/auth/), mounted at `/api/auth`):
  - [auth.service.ts](Server/src/domains/auth/auth.service.ts): the Google leg, the code, sessions and devices.
  - [staff-accounts.service.ts](Server/src/domains/auth/staff-accounts.service.ts): registering, resetting and disabling accounts.
  - [auth.emails.ts](Server/src/domains/auth/auth.emails.ts): the Hebrew emails.
  - `requireStaff` in [auth.middleware.ts](Server/src/domains/auth/auth.middleware.ts) guards the dashboard API.
  - Building blocks in `lib/`: [google-oidc.ts](Server/src/lib/google-oidc.ts), [mailer.ts](Server/src/lib/mailer.ts) (nodemailer), [secret-box.ts](Server/src/lib/secret-box.ts) (AES-GCM) and [tokens.ts](Server/src/lib/tokens.ts).
  - The database stores only token hashes, and codes as HMACs keyed with `AUTH_SECRET`.
- **Protection:**
  - 5 wrong codes lock the account for 15 minutes.
  - Each IP gets 30 code requests per 15 minutes.
  - Every state-changing `/api/auth` request must carry `Origin: DASHBOARD_URL`, because n8n on a sibling subdomain counts as the same site.
- **Accounts:** admins invite and remove people on the dashboard's users screen. From the console too:
  - `docker exec root-crm-1 node dist/scripts/staff-user.js invite --email … --name "…" --role admin|office|sales [--passport-access]`
  - also `reset-sign-in` (a replaced Google account or a lost phone) and `disable`.
- **Env:**
  - `AUTH_SECRET` is 64 hex characters.
  - `DASHBOARD_URL` is `https://or-hatzadik-dashboard.vercel.app` for now.
  - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are for the OAuth client, whose redirect URI is `<DASHBOARD_URL>/api/auth/google/callback`.
  - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM`: Gmail with an app password for now, Resend once its DNS records are in.
  - Sign-in answers 503 `SIGN_IN_UNAVAILABLE` until all of them and `DATABASE_URL` are set.
- **Design:** [docs/superpowers/specs/2026-11-02-staff-sign-in-design.md](docs/superpowers/specs/2026-11-02-staff-sign-in-design.md).

### Hosting
- **Decision:** Hostinger VPS (locked — client-provided)
- **Notes:** PM2 (cluster mode, auto-restart, log rotation) + Nginx (TLS via certbot/Let's Encrypt). `app.set("trust proxy", 1)` is already on for the rate-limiter to see real IPs through the proxy.

### Job queue + scheduling
- **Decision:** pg-boss (delayed/retried jobs) + node-cron (recurring schedules) — **planned**, not yet installed.
- **Notes:** Daily 08:00 (holiday), daily 09:00 (follow-up). pg-boss creates its own schema on first `boss.start()`.

## Pitfalls — read before adding a domain

- **Webhook signature verification needs raw bytes.** `express.json()` is mounted globally, which destroys the raw body. For routes that verify HMAC (Meta `x-hub-signature-256`, Twilio `x-twilio-signature`), mount `express.raw({ type: "application/json", limit: "1mb" })` on the specific webhook path **before** the JSON parser, then verify HMAC, then `JSON.parse(req.body)` manually. Apply per-domain in `server.ts`.
- **Meta GET verification handshake.** Meta requires `GET /webhook?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...` to echo `hub.challenge` as `text/plain`. Implement this alongside the POST handler.
- **Rate limiter is global on `/api`.** Meta retries aggressively; when the meta domain lands, narrow the limiter or add a `skip` predicate for `/api/meta/webhook`.
- **24-hour messaging window (Meta).** Outbound IG/WhatsApp messages outside the 24h window since the last inbound need approved templates. Follow-up flow must check + skip.
- **ESM imports need `.js` suffix.** TypeScript source imports each other as `./foo.js` even though the file is `foo.ts`. NodeNext requires this.
- **No `console.log`.** Use `logger`. Pino respects `LOG_LEVEL` and stays parseable in production.
- **No raw `process.env`.** Add the var to the Zod schema in `env.ts` first.
- **Strict timezone.** All date math must run in `Asia/Jerusalem` (`env.TZ`). Hebcal returns Israel-local dates; cron schedules use the TZ env.

## Build roadmap

**Completed:**
1. Express skeleton — middleware stack, health check, error handling, env validation, logging
2. Meta domain — Instagram DM webhook ingest with HMAC verification, GET handshake, outbound auto-reply, echo filtering, IG token auto-refresh
3. LLM classifier — OpenRouter integration for lead classification (uman/poland/challah)
4. Monday.com client — GraphQL client + lead-row creation/update in CRM board, form columns, cross-board search
5. Call recording domain — Salestrail webhook handler (Basic auth), recording download via Pull API, Gemini audio transcription, Monday.com lead matching + group move + calls increment + last-call date + summary note. Backend tested via test-inject.
6. Website domain — form submission endpoint with IG + phone dedup
7. WhatsApp domain — GreenAPI integration, holiday campaigns, follow-up campaigns, file upload to Monday
8. SQLite database — dedup, known senders, holiday campaigns (migrated from Supabase)

**Next up:**
- Salestrail end-to-end test on Ronit's Samsung A56 (see steps below)
- Monday.com webhook handler (item_moved_to_specific_group → service board routing)
- Weekly follow-up flow refinement

### Steps to connect Salestrail (for Ronit's phone)
1. Ronit signs up at https://callanalytics.salestrail.io/signup (free 5-day trial, no card).
2. Phone setup:
   - Install main Salestrail app from Play Store
   - Sideload Salestrail Recorder APK from https://salestrail.io/apk
   - Allow Play Protect bypass + "Allow restricted settings"
   - Enable Accessibility for Salestrail Recorder
   - Set BOTH apps to "Don't optimize" in Battery + Autostart ON
   - Grant Notification access to both apps
   - In main app: Settings → Recording Settings → toggle "Record WhatsApp Calls" ON
3. Dashboard: Integrations → Apps → Push API → Connect
   - Webhook URL: `https://api.ronitbarash.site/api/calls/webhook`
   - Username + Password: strong random values, also put into Hostinger env as `SALESTRAIL_WEBHOOK_USERNAME` / `SALESTRAIL_WEBHOOK_PASSWORD`
4. Make a real test call with a colleague whose phone is in the Monday CRM board.
5. Verify on the Salestrail dashboard: is the recording audible? Both sides?
   - If silent/one-sided on WhatsApp → try different Recording Source (Voice Recognition / Voice Communication / Default). Cellular/SIM calls should work regardless.
   - If nothing works → abort within 5-day trial (no charge) and pivot to PLAUD Note hardware (~$159 + $18/mo).
6. Check Hostinger server logs: webhook → auth OK → audio downloaded → Gemini transcript → Monday updated.

See [PLAN.md](PLAN.md) for full domain plan details.

## Temporary testing overrides (revert before production)

- **`RONIT_OWNER_WA_NUMBER` on Hostinger** is set to `639620616308` ("aj smrt") for testing the WhatsApp holiday flow. Revert to Ronit's real number `639219909210` before going live.
- **GreenAPI self-message limitation**: GreenAPI does not fire webhooks for messages sent to yourself (same phone as the instance). In production, the GreenAPI instance number must differ from the owner's personal number, OR the owner replies from a different device/number.
- **Supabase `holiday_campaigns`** has a test row (id=1, holiday_date=2026-04-26, status=pending_reply). Delete or reset test data before production.

## Audience risk note

User chose "all leads in CRM" for the holiday-greeting audience. Recommend revisiting after the first send — broad blast risks spam-flagging the IG/WhatsApp number. Safer alternative: gate to leads with at least one inbound message in the last 90 days.
