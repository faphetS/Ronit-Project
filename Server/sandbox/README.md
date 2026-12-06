# Passport bot sandbox

Try the WhatsApp passport bot without GreenAPI or a phone. It runs on this computer only: a stand-in for GreenAPI (read-only, like the server; any other call shows a red alarm in the chat), a test WhatsApp chat, a throwaway CRM, and the dashboard on that CRM. Designs: [2026-11-08-passport-sandbox-design.md](../../docs/superpowers/specs/2026-11-08-passport-sandbox-design.md), [2026-12-06-passport-greenapi-readonly-design.md](../../docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md).

1. Put the OpenRouter key in `Server/sandbox/.env`, as in `.env.example`. Git ignores that file.
2. Run `npm run sandbox` in `Server/`.
3. Open http://localhost:3300 for the chat. Its links open the dashboard on http://localhost:5180, signed in.

Use the sample photos or other made-up documents, never real passports. Everything lives in `Server/sandbox/.data`, which git ignores. "Reset everything" in the chat empties it.
