import { AppError, NotFoundError } from "../../lib/errors.js";
import { isEmptyAudience, singleGroupId } from "../greetings/audience.js";
import { adFooter, customTemplateText } from "../greetings/custom-text.js";
import type { MessageToken } from "../greetings/greetings.tokens.js";
import { mediaLink } from "../greetings/message-media.js";
import { optedOutNumbers } from "../greetings/opt-outs.js";
import { discardTemplate, submitTemplate, TEMPLATE_EXAMPLES, templateParams, templateProblem } from "../greetings/whatsapp-templates.js";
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
 * A custom message's steps after writing: WhatsApp's review of its text and file, a test to the
 * approver's own WhatsApp, the approval, and stopping or sending again once it goes out.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 1.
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

/** Sends the text, its file and the advertisement lines to WhatsApp for review. Meta usually answers within minutes, at most a day. */
export async function submitMessage(deps: MessagesDeps, viewer: MessagesViewer, id: string): Promise<MessageDto> {
  const zernio = deps.zernio;
  if (!zernio) throw whatsappOff();
  const row = await messageRow(deps.db, id);
  if (row.status !== "draft") throw new AppError(409, "This message isn't being written", "WRONG_STAGE");
  if (!row.message.trim()) throw new AppError(400, "A message needs some text", "EMPTY_MESSAGE");
  if (isEmptyAudience(audienceOf(row))) throw nobody();
  const sourceText = customTemplateText(row.message, row.is_ad);
  const problem = templateProblem(sourceText, tokensFor(row));
  if (problem) throw problemError(problem);
  const header = row.media_id ? { kind: row.media_kind!, mediaId: row.media_id, sampleLink: fileLink(deps, row.media_token!) } : undefined;

  const templates = { db: deps.db, zernio, now: deps.now };
  let template;
  try {
    template = await submitTemplate(
      { ...templates, language: deps.language },
      {
        purpose: "custom",
        sourceText,
        nameBase: "message",
        createdBy: viewer.userId,
        header,
        footer: row.is_ad ? adFooter(deps.senderName) : undefined,
      },
    );
  } catch (err) {
    throw whatsappFailed(err);
  }
  // Only if the message is still the one that went for review: a change meanwhile makes this
  // template no use, and it must never end up beside another text or file. The stage comes from the
  // template as it stands now, not as Zernio first answered: WhatsApp's verdict can arrive on the
  // webhook before this line, and nothing would move the message on after it.
  const { rows: claimed } = await deps.db.query(
    `UPDATE campaigns c
     SET template_name = t.name, updated_at = $3,
       status = CASE t.status WHEN 'APPROVED' THEN 'awaiting-approval' WHEN 'REJECTED' THEN 'draft' ELSE 'in-review' END
     FROM whatsapp_templates t
     WHERE t.name = $2 AND c.id = $1 AND c.kind = 'custom' AND c.status = 'draft' AND c.message = $4 AND c.is_ad = $5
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
    ],
  );
  if (claimed.length === 0) {
    await discardTemplate(templates, template.name);
    throw new AppError(409, "The message changed while it went for review; send it again", "CHANGED_MEANWHILE");
  }
  await discardTemplate(templates, row.template_name);
  return getMessage(deps, viewer, id);
}

/**
 * Sends the message, as WhatsApp approved it, to the signed-in person's own WhatsApp: the approved
 * text and file with a sample name and the group's name, never a customer's details. Only while it
 * waits to go out. Approving needs one. Each test is counted and logged, with the number, before it goes.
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

  const { rows } = await deps.db.query<{ language: string; tokens: MessageToken[]; header_token: string | null; group_name: string | null }>(
    `SELECT t.language, t.tokens, x.token AS header_token, (SELECT g.name FROM groups g WHERE g.id = $2::uuid) AS group_name
     FROM whatsapp_templates t LEFT JOIN message_media x ON x.id = t.header_media_id
     WHERE t.name = $1`,
    [templateName, singleGroupId(audienceOf(row))],
  );
  const template = rows[0];
  const params = templateParams(template.tokens, {
    firstName: TEMPLATE_EXAMPLES.firstName,
    groupName: template.group_name ?? TEMPLATE_EXAMPLES.groupName,
  });
  if (!params) throw new AppError(400, "A value for the test is missing", "MISSING_VALUE");
  const headerLink = template.header_token ? fileLink(deps, template.header_token) : undefined;

  const now = deps.now();
  const { rows: today } = await deps.db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM audit_log WHERE action IN ('greeting-test', 'message-test') AND by_user_id = $1 AND at > $2",
    [viewer.userId, new Date(now.getTime() - 86_400_000)],
  );
  if (today[0].n >= TESTS_PER_DAY) throw new AppError(429, "That's today's tests", "TEST_LIMIT");
  // Claimed before it's sent, so two at once can't both go out.
  const { rows: claimed } = await deps.db.query(
    "UPDATE campaigns SET last_test_at = $2, last_test_by = $3 WHERE id = $1 AND (last_test_at IS NULL OR last_test_at <= $4) RETURNING id",
    [id, now, viewer.userId, new Date(now.getTime() - TEST_COOLDOWN_MS)],
  );
  if (claimed.length === 0) throw new AppError(429, "A test just went out; wait a moment", "TEST_TOO_SOON");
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
 * The approval: it goes out at its time, or now. Only the text and file WhatsApp approved, only
 * after the approver's own test of them, and only while someone would get it.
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
  // Checked again in the statement that schedules it: a change landing in between can't leave an
  // unreviewed or untested message scheduled.
  const { rows } = await deps.db.query(
    `UPDATE campaigns c SET status = 'scheduled', send_at = COALESCE(c.send_at, $2), approved_at = $2, approved_by = $3, updated_at = $2
     FROM whatsapp_templates t
     WHERE c.id = $1 AND c.kind = 'custom' AND c.status = 'awaiting-approval'
       AND t.name = c.template_name AND t.status = 'APPROVED'
       AND c.message = $4 AND c.is_ad = $5 AND t.source_text = $6
       AND t.header_media_id IS NOT DISTINCT FROM c.media_id
       AND c.last_test_by = $3 AND c.last_test_at >= t.created_at
       AND (c.send_at IS NULL OR c.send_at > $2)
     RETURNING c.id`,
    [id, now, viewer.userId, row.message, row.is_ad, customTemplateText(row.message, row.is_ad)],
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
