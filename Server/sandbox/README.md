# Sandbox

Try the CRM's WhatsApp parts on this computer, with no phone and no real service: the passport bot (photos in through GreenAPI), and custom messages and greetings (out through Zernio). It runs:

- the server and the dashboard on a throwaway CRM, with made-up customers, leads and a trip;
- a stand-in for GreenAPI, read-only like the server, and a test WhatsApp chat that sends it photos;
- a stand-in for Zernio: WhatsApp's review answers in about 5 seconds, and every message the server sends lands on its page, then turns "delivered" and "read".

Either stand-in refuses any call it doesn't know and shows a red alarm. Designs: [the passport sandbox](../../docs/superpowers/specs/2026-11-08-passport-sandbox-design.md), [GreenAPI read-only](../../docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md), [custom messages, part 7](../../docs/superpowers/specs/2026-12-10-custom-messages-design.md), [ready templates](../../docs/superpowers/specs/2026-12-17-ready-templates-design.md).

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
- A custom message goes out on one of 8 ready templates: two wordings (advertisement and plain update), each as text only, with a picture, a video or a PDF. WhatsApp approves them once. The sandbox makes them at the stand-in by itself, about 10 seconds after it starts and again after "Reset everything", and the stand-in approves them about 5 seconds later. Zernio's page lists them under "Templates", with their sample files.
- The server's sending runs every 5 seconds here, and its WhatsApp templates job every 10 seconds. On the server: every minute and every 5 minutes, and WhatsApp's first review of the 8 templates can take a day.
- Like WhatsApp, the stand-in refuses a value that is empty or has a line break, a tab or more than 4 spaces in a row: that send shows in red, "Not sent". The server makes the office's text one paragraph first, so it shouldn't happen.
- Israel's quiet times are off unless "Keep to Israel's quiet times" is on, on Zernio's page, so messages can be tried at any hour.
- Zernio's page can have WhatsApp reject the next template, skip the webhook for verdicts (the server then checks by itself), answer the next send "too many requests" (429), or have the next send blocked (131050). Each message sent has a "Reply הסר" button.
- To see the daily limit hold messages, put `GREETINGS_DAILY_LIMIT=3` in `Server/sandbox/.env`.

### Try a message

1. On Zernio's page, wait until the 8 `ready_v1_…` templates say "Approved".
2. **Write.** "Messages in the dashboard" opens Greetings → Messages. Press "New message", write the text (`{שם פרטי}` is the first name; `{שם הקבוצה}` is the trip's name when the message goes to one trip), choose who gets it, and add a made-up picture, video or PDF if you like.
3. **Continue to approval.** Nothing goes to WhatsApp: the message moves to Approve at once. (Pressed before the templates are ready, the dashboard says WhatsApp isn't ready yet, or the message waits as "Waiting for WhatsApp" and moves on by itself.)
4. **Send me a test.** On Zernio's page, a card to +972500000901 shows the ready template with your text filled in: the greeting with the sample name שרה, your text as one paragraph, the closing line, an advertisement's footer, and your own file above it.
5. **Approve sending.** A card for each person shows the same, with their own first name ("שלום רב," when there's none), then turns "Delivered" and "Read".

Use made-up photos, documents and files only, never real passports. Everything lives in `Server/sandbox/.data`, which git ignores. "Reset everything" in the chat empties it: the CRM (the sample people come back), the passport files, the messages and their files, and Zernio's page and switches. The ready templates and their samples come back by themselves within about 15 seconds.
