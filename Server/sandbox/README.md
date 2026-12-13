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
- Zernio's page can have WhatsApp reject the next template, skip the webhook for verdicts (the server then checks by itself), answer the next send "too many requests" (429), or have the next send blocked (131050). Each message sent has a "Reply הסר" button.
- To see the daily limit hold messages, put `GREETINGS_DAILY_LIMIT=3` in `Server/sandbox/.env`.

Use made-up photos, documents and files only, never real passports. Everything lives in `Server/sandbox/.data`, which git ignores. "Reset everything" in the chat empties it: the CRM (the sample people come back), the passport files, the messages and their files, and Zernio's page and switches.
