# Passports already on WhatsApp: a one-off import

**Date:** 2026-12-10. **Builds on:** `2026-12-06-passport-greenapi-readonly-design.md` (the live, read-only intake).

## Why

The live intake reads passport photos from the moment GreenAPI was linked to Ronit's business WhatsApp.
Passports that customers sent before that are only in the chats' history. This import files them once,
through the same intake.

## What WhatsApp still has (checked 2026-12-10, read-only)

- GreenAPI's `getChats` lists the phone's chats, most recent first. `getChatHistory` reaches about three
  months back, for the chats that were active in that time.
- WhatsApp keeps a photo's file for about 30 days. `downloadFile` gave the file for every photo tried
  from 10 Nov 2026 on, and HTTP 500 for every photo tried from 5 Nov and earlier. The window moves a day
  each day, so the import runs as soon as it's live.
- Older passports exist only on the phone itself. They are out of scope.

## What the import does

- **Runs once, by hand,** inside the server's container:
  `node dist/scripts/backfill-whatsapp-passports.js --since <day> [--until <moment>] [--dry-run] [--chats N]`.
  `--since` is a day in Israel time. `--until` defaults to 10 minutes before the run: newer photos are the
  live intake's.
- **Reads only.** The read-only client gains two read methods, `getChats` and `getChatHistory`; it still
  names no method that sends, marks read or changes anything. Before reading, the import checks that the
  phone is linked and that GreenAPI's settings show nothing on WhatsApp (the live intake's own check).
  The sandbox's stand-in GreenAPI keeps its alarm on any call but the live intake's five: the live
  intake never lists chats or reads history; only this import does.
- **The same photos as the live intake:** a customer's incoming image, or a photo sent as a file (JPEG, PNG
  or WebP), in a private chat. Groups, statuses, outgoing messages and photos the customer deleted are left
  alone. In test mode, only the senders on the test list.
- **The same filing as the live intake:** the AI reading, the MRZ check, the match by name, a new card when
  nobody has the name, and the photo deleted when it isn't a readable passport.
- **Skips what's known:** a photo the live intake stored (`whatsapp_photos.message_key`) or filed
  (`passport_intakes`, source `whatsapp`, same external id) is not read again. The exception is a reading
  that failed and that the server no longer retries (three tries spent, left at least 5 minutes): the
  import reads it again, with its own rules.
- **Chat by chat,** in the list's order, oldest photo first within a chat. One GreenAPI call at a time,
  with a short pause; a chat whose history fails three times is counted and skipped. A chat's history is
  read up to 16,000 messages; a chat with more inside the window is counted as cut short.
- **Dry run:** lists and counts, with no download, no AI reading and no change.
- **Prints counts only,** never a name, a number or a passport's details.

## Changes to the intake (live too)

- **A passport keeps the time the customer sent it.** `passports.received_at` is the intake's
  `received_at` (the message's time) instead of the moment it was filed. For live photos the two are
  seconds apart; for imported ones the card says when the customer sent it, and the "today" counts stay right.
- **An older passport never replaces a newer one** on a card. Its photo is deleted and no
  `passport-received` entry is written; the intake still says whose passport it is.
- **A replaced passport's photo is deleted.** When a newer passport replaces a card's passport, the older
  photo is no longer shown anywhere, so its file goes and its intake's `photo_path` is emptied.
- **`fillSenderPhone`** (default true, the live rule): with false, a filed passport doesn't give its card
  the sender's number, and a new card has none.

## Phone numbers

One person often sends a whole family's passports. The import files without the sender's number. After a
chat, if every passport ever filed from that number (by the import or the live intake) belongs to one
person, that person's card gets the number when it has none, unless something from that number may
still be someone else's passport: a reading failed or under way, a photo the live intake hasn't read, a
photo this run couldn't download, or a passport waiting for the office to place. Then the number is held,
and a later run looks again. When several people's passports came from one number, no card gets it;
the WhatsApp passports list shows who sent each one.

## Bookkeeping and failures

- Each photo read gets a `whatsapp_photos` row (`done`, with its intake), as the live intake's do. The
  row is dated by when the photo was sent, so the live intake's limit of photos per chat per hour never
  counts imported ones.
- A photo whose file can't be downloaded is counted and not stored, so a second run tries it again.
- A reading that fails (the AI didn't answer) is tried twice more at once. If it still fails, it's left
  `failed`; the server's retries stop at three tries, so a later run of the import reads it again.
- Five readings in a row that still fail stop the run: the AI isn't answering. The counts say so, the
  script exits with an error, and a later run carries on where this one stopped.
- If the import is stopped in the middle of a reading, the server's retries finish that one photo, with
  the live rule for the number.

## Testing

- The client: only read methods, and only their URLs.
- The history filter: which messages are photos to read, inside the window, oldest first.
- The history filter also leaves out deleted photos.
- The intake: the message's time on the passport, filing without the number, an older passport not
  replacing a newer one, a replaced passport's photo deleted.
- The import, on a test database: a dry run changes nothing; a one-person chat's card gets the number and
  a family's cards don't; known photos are skipped; a failed download isn't stored; a failed reading is
  read again on a later run; five failed readings in a row stop the run; the number is held while a
  passport waits for the office (on a later run too) or a live photo waits to be read; groups are never
  read; test mode reads only the list; a long chat is read in full, and one over 16,000 messages is
  counted.

## Rollout

Branch `feat/passport-backfill`, PR, merge, then rebuild only `crm` (rollback image first; no database
change). Then a dry run, the real run with the user's OK, and the counts reported back.
