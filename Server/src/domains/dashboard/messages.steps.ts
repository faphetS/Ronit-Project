import { AppError, NotFoundError } from "../../lib/errors.js";
import { isEmptyAudience, singleGroupId } from "../greetings/audience.js";
import { fillMessage, type MessageToken } from "../greetings/greetings.tokens.js";
import { mediaLink } from "../greetings/message-media.js";
import { optedOutNumbers } from "../greetings/opt-outs.js";
import { READY_SAMPLE_NAME, READY_TEXT_LIMIT, READY_USABLE_STATUSES, readyParams, readyTemplateFor, readyText } from "../greetings/ready-templates.js";
import { moveOnDecidedCampaigns, TEMPLATE_EXAMPLES, toTemplate } from "../greetings/whatsapp-templates.js";
import { localPhone } from "./dashboard.format.js";
import { problemError, testNumber, TEST_COOLDOWN_MS, TESTS_PER_DAY, whatsappFailed, whatsappOff } from "./greetings.service.js";
import {
  audienceOf,
  countAudience,
  filesOff,
  getMessage,
  messageRow,
  recordMessageAudit,
  testedBy,
  type MessageDto,
  type MessageRow,
  type MessagesDeps,
  type MessagesViewer,
  type MessageStatus,
} from "./messages.service.js";

/**
 * A custom message's steps after writing: going on to approval on one of the ready WhatsApp templates, a test to
 * the approver's own WhatsApp, the approval, and stopping or sending again once it goes out.
 * Specs: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 1, and
 * docs/superpowers/specs/2026-12-17-ready-templates-design.md, "The message's steps".
 */

/** The placeholders a message may hold: the group's name only when it goes to one trip or group. */
function tokensFor(row: MessageRow): MessageToken[] {
  return singleGroupId(audienceOf(row)) ? ["firstName", "groupName"] : ["firstName"];
}

/** The file's public link, which WhatsApp fetches; there is none without MEDIA_PUBLIC_URL. */
function fileLink(deps: MessagesDeps, token: string): string {
  const link = mediaLink(deps.mediaPublicUrl, token);
  if (!link) throw filesOff();
  return link;
}

function nobody(): AppError {
  return new AppError(400, "Nobody would get this message", "EMPTY_AUDIENCE");
}

/**
 * Continue to approval: the message goes on, at once, with the ready template for its wording and file. Nothing goes
 * to Meta: the 8 ready templates were reviewed once. Until Meta has approved that template, the message waits in
 * review and moves on by itself when it does (applyTemplateStatus).
 */
export async function submitMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  if (!deps.zernio) throw whatsappOff();
  const row = await messageRow(deps.db, id);
  if (row.status !== "draft") throw new AppError(409, "This message isn't being written", "WRONG_STAGE");
  // Counted as WhatsApp gets the text: one paragraph, with its placeholders not filled yet.
  const text = readyText(row.message);
  if (!text) throw new AppError(400, "A message needs some text", "EMPTY_MESSAGE");
  if (text.length > READY_TEXT_LIMIT) throw problemError("too-long");
  if (isEmptyAudience(audienceOf(row))) throw nobody();
  // A placeholder may open or close the text: the text sits inside the template's wording.
  const allowed = tokensFor(row);
  if (toTemplate(row.message).tokens.some((token) => !allowed.includes(token))) throw problemError("placeholder-not-allowed");

  const template = await readyTemplateFor(deps.db, row.is_ad, row.media_kind);
  if (!template) throw new AppError(503, "WhatsApp isn't ready for messages yet; try again in a few minutes", "READY_TEMPLATES_MISSING");
  if (!READY_USABLE_STATUSES.includes(template.status as (typeof READY_USABLE_STATUSES)[number])) throw new AppError(409, "WhatsApp's message template can't be used right now", "READY_TEMPLATE_UNUSABLE");

  // Only if the message is still the one that was checked, and only on the ready template for its wording and file.
  // The stage comes from the template as it stands now, not as it was read: Meta's verdict can land on the webhook
  // in between, and nothing would move the message on after it.
  const { rows: claimed } = await deps.db.query(
    `UPDATE campaigns c
     SET template_name = t.name, updated_at = $3,
       status = CASE t.status WHEN 'APPROVED' THEN 'awaiting-approval' ELSE 'in-review' END
     FROM whatsapp_templates t
     WHERE t.name = $2 AND t.purpose = 'ready' AND t.ready_ad = c.is_ad AND t.status = ANY($12::text[])
       AND t.header_kind IS NOT DISTINCT FROM (SELECT x.kind FROM message_media x WHERE x.id = c.media_id)
       AND c.id = $1 AND c.kind = 'custom' AND c.status = 'draft' AND c.message = $4 AND c.is_ad = $5
       AND c.media_id IS NOT DISTINCT FROM $6::uuid
       AND c.audience_all_customers IS NOT DISTINCT FROM $7::boolean
       AND c.audience_group_ids IS NOT DISTINCT FROM $8::uuid[]
       AND c.audience_lead_statuses IS NOT DISTINCT FROM $9::text[]
       AND c.audience_customer_ids IS NOT DISTINCT FROM $10::uuid[]
       AND c.audience_lead_ids IS NOT DISTINCT FROM $11::uuid[]
     RETURNING c.id`,
    [
      id,
      template.name,
      deps.now(),
      row.message,
      row.is_ad,
      row.media_id,
      row.audience_all_customers,
      row.audience_group_ids,
      row.audience_lead_statuses,
      row.audience_customer_ids,
      row.audience_lead_ids,
      READY_USABLE_STATUSES,
    ],
  );
  if (claimed.length === 0) throw new AppError(409, "The message changed meanwhile; look at it again", "CHANGED_MEANWHILE");
  // Meta's verdict can land between the claim's read of the template and its write: nothing else would move it on.
  await moveOnDecidedCampaigns(deps.db, deps.now(), { campaignId: id });
  return getMessage(deps, viewer, id);
}

/**
 * Sends the message, on its ready template, to the signed-in person's own WhatsApp: the sample name, the text with
 * the sample name and the group's name filled in, and the message's own file, never a customer's details. Only while
 * it waits to go out. Approving needs one. Each test is counted and logged, with the number, before it goes.
 */
export async function sendMessageTest(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const zernio = deps.zernio;
  if (!zernio) throw whatsappOff();
  const row = await messageRow(deps.db, id);
  if (row.status !== "awaiting-approval" && row.status !== "scheduled") {
    throw new AppError(409, "Tests go out while a message waits to be sent", "WRONG_STAGE");
  }
  const templateName = row.template_name;
  if (row.template_status !== "APPROVED" || !templateName) throw new AppError(409, "WhatsApp hasn't approved this message yet", "NOT_REVIEWED");
  const phone = await testNumber(deps, viewer.userId);

  const { rows } = await deps.db.query<{ language: string; group_name: string | null }>(
    `SELECT t.language, (SELECT g.name FROM groups g WHERE g.id = $2::uuid) AS group_name
     FROM whatsapp_templates t WHERE t.name = $1`,
    [templateName, singleGroupId(audienceOf(row))],
  );
  const template = rows[0];
  const params = readyParams(
    READY_SAMPLE_NAME,
    fillMessage(row.message, { firstName: READY_SAMPLE_NAME, groupName: template.group_name ?? TEMPLATE_EXAMPLES.groupName }),
  );
  if (!params) throw new AppError(400, "A value for the test is missing", "MISSING_VALUE");
  // The message's own file, never the sample Meta's reviewers saw.
  const headerLink = row.media_token ? fileLink(deps, row.media_token) : undefined;

  const now = deps.now();
  const { rows: today } = await deps.db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM audit_log WHERE action IN ('greeting-test', 'message-test') AND by_user_id = $1 AND at > $2",
    [viewer.userId, new Date(now.getTime() - 86_400_000)],
  );
  if (today[0].n >= TESTS_PER_DAY) throw new AppError(429, "That's today's tests", "TEST_LIMIT");
  // Claimed before it's sent, so two at once can't both go out. Only while the message is still what the test was built
  // from (its stage, template, text, switch and file): a change landing since can't take this test's place.
  const { rows: claimed } = await deps.db.query(
    `UPDATE campaigns SET last_test_at = $2, last_test_by = $3
     WHERE id = $1 AND (last_test_at IS NULL OR last_test_at <= $4)
       AND status IN ('awaiting-approval', 'scheduled') AND template_name = $5 AND message = $6 AND is_ad = $7
       AND media_id IS NOT DISTINCT FROM $8::uuid
     RETURNING id`,
    [id, now, viewer.userId, new Date(now.getTime() - TEST_COOLDOWN_MS), templateName, row.message, row.is_ad, row.media_id],
  );
  if (claimed.length === 0) {
    const current = await messageRow(deps.db, id).catch(() => null);
    const changed =
      !current ||
      (current.status !== "awaiting-approval" && current.status !== "scheduled") ||
      current.template_name !== templateName ||
      current.message !== row.message ||
      current.is_ad !== row.is_ad ||
      current.media_id !== row.media_id;
    if (changed) throw new AppError(409, "The message changed meanwhile; look at it again", "CHANGED_MEANWHILE");
    throw new AppError(429, "A test just went out; wait a moment", "TEST_TOO_SOON");
  }
  // In the log before it goes: a send that times out after reaching WhatsApp still counts and shows.
  await recordMessageAudit(deps.db, now, "message-test", viewer.userId, id, { title: row.title, to: localPhone(phone) });
  try {
    await zernio.sendTemplate({ to: phone, name: templateName, language: template.language, params, ...(headerLink ? { headerLink } : {}) });
  } catch (err) {
    // A test that didn't go is no test: it can't approve the message.
    await deps.db.query("UPDATE campaigns SET last_test_by = NULL WHERE id = $1 AND last_test_at = $2 AND last_test_by = $3", [id, now, viewer.userId]);
    throw whatsappFailed(err);
  }
  return getMessage(deps, viewer, id);
}

/**
 * The approval: it goes out at its time, or now. Only on the approved ready template for its wording and file, only
 * after the approver's own test sent since the text, the switch or the file last changed, and only while someone
 * would get it.
 */
export async function approveMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const now = deps.now();
  const row = await messageRow(deps.db, id);
  if (row.status === "scheduled" || row.status === "sending" || row.status === "completed" || row.status === "stopped") {
    throw new AppError(409, "This message has already been approved", "WRONG_STAGE");
  }
  if (row.status !== "awaiting-approval" || row.template_status !== "APPROVED") {
    throw new AppError(409, "WhatsApp hasn't approved this message yet", "NOT_REVIEWED");
  }
  if (!testedBy(row, viewer.userId)) throw new AppError(409, "Send yourself a test of this message first", "NEEDS_TEST");
  if (row.send_at && row.send_at <= now) throw new AppError(409, "Its time has passed; pick a new one", "SEND_TIME_PASSED");
  const { recipients } = await countAudience(deps.db, audienceOf(row), row.message);
  if (recipients === 0) throw nobody();
  // Checked again in the statement that schedules it: a change landing in between can't leave a message scheduled
  // on a template that isn't its own, or without a test of what it says now.
  const { rows } = await deps.db.query(
    `UPDATE campaigns c SET status = 'scheduled', send_at = COALESCE(c.send_at, $2), approved_at = $2, approved_by = $3, updated_at = $2
     FROM whatsapp_templates t
     WHERE c.id = $1 AND c.kind = 'custom' AND c.status = 'awaiting-approval'
       AND t.name = c.template_name AND t.status = 'APPROVED' AND t.purpose = 'ready' AND t.ready_ad = c.is_ad
       AND t.header_kind IS NOT DISTINCT FROM (SELECT x.kind FROM message_media x WHERE x.id = c.media_id)
       AND c.message = $4 AND c.is_ad = $5
       AND c.last_test_by = $3 AND c.last_test_at >= c.content_at
       AND (c.send_at IS NULL OR c.send_at > $2)
     RETURNING c.id`,
    [id, now, viewer.userId, row.message, row.is_ad],
  );
  if (rows.length === 0) throw new AppError(409, "The message changed meanwhile; look at it again", "CHANGED_MEANWHILE");
  await recordMessageAudit(deps.db, now, "message-approve", viewer.userId, id, { title: row.title, recipients });
  return getMessage(deps, viewer, id);
}

/** Stops it: whatever hasn't gone out is cancelled, and the message shows as Stopped. */
export async function stopMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const { rows } = await tx.query<{ title: string; status: MessageStatus }>(
      "SELECT title, status FROM campaigns WHERE id = $1 AND kind = 'custom' FOR UPDATE",
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("Message");
    if (row.status !== "scheduled" && row.status !== "sending") {
      throw new AppError(409, "Only a message waiting to go or going out can be stopped", "NOT_SENDING");
    }
    await tx.query("UPDATE campaigns SET status = 'stopped', stopped_at = $2, stopped_by = $3, updated_at = $2 WHERE id = $1", [id, now, viewer.userId]);
    const { rows: cancelled } = await tx.query(
      "UPDATE messages SET status = 'skipped', failure = 'stopped', updated_at = $2 WHERE campaign_id = $1 AND status = 'queued' RETURNING id",
      [id, now],
    );
    await recordMessageAudit(tx, now, "message-stop", viewer.userId, id, { title: row.title, cancelled: cancelled.length });
  });
  return getMessage(deps, viewer, id);
}

/**
 * Failures that sending again can't fix, or could double-send: not on WhatsApp, blocked the sender,
 * or the message may already have gone out (Zernio's answer was uncertain, or a restart cut the send off).
 */
const FINAL_FAILURES = ["invalid-number", "blocked", "zernio:NETWORK_UNCERTAIN", "interrupted"];

/**
 * Puts failed messages back in the queue at the message's pace, except to numbers that aren't on
 * WhatsApp, that blocked the sender, that may already have the message, or that have opted out since.
 */
export async function resendFailed(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const { rows } = await tx.query<{ title: string; status: MessageStatus; rate_messages: number; rate_every_minutes: number }>(
      "SELECT title, status, rate_messages, rate_every_minutes FROM campaigns WHERE id = $1 AND kind = 'custom' FOR UPDATE",
      [id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("Message");
    if (row.status !== "sending" && row.status !== "completed") {
      throw new AppError(409, "Only a message that went out can be sent again", "WRONG_STAGE");
    }
    const { rows: failed } = await tx.query<{ id: string; to_phone: string }>(
      `SELECT id, to_phone FROM messages
       WHERE campaign_id = $1 AND status = 'failed' AND (failure IS NULL OR NOT (failure = ANY($2::text[])))
       ORDER BY send_at, id`,
      [id, FINAL_FAILURES],
    );
    const optedOut = await optedOutNumbers(tx);
    const again = failed.filter((message) => !optedOut.has(message.to_phone));
    if (again.length === 0) throw new AppError(409, "None of the failed messages can be sent again", "NOTHING_TO_RESEND");
    for (const [index, message] of again.entries()) {
      const batch = Math.floor(index / row.rate_messages);
      await tx.query("UPDATE messages SET status = 'queued', failure = NULL, claimed_at = NULL, send_at = $2, updated_at = $3 WHERE id = $1", [
        message.id,
        new Date(now.getTime() + batch * row.rate_every_minutes * 60_000),
        now,
      ]);
    }
    await tx.query("UPDATE campaigns SET status = 'sending', completed_at = NULL, updated_at = $2 WHERE id = $1", [id, now]);
    await recordMessageAudit(tx, now, "message-resend", viewer.userId, id, { title: row.title, count: again.length });
  });
  return getMessage(deps, viewer, id);
}
