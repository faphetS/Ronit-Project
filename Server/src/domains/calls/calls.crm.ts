import { env } from "../../config/env.js";
import { isMessageProcessed, markMessageProcessed } from "../../lib/dedup.js";
import { besideMonday, crmIntake, crmRetryList } from "../leads-intake/lead-intake.beside.js";
import type { CallInput } from "../leads-intake/lead-intake.types.js";
import type { SalestrailWebhookPayload } from "./calls.validator.js";

/**
 * A Salestrail call's CRM write, beside its Monday write (calls.service.ts): one CRM note per call on the lead with
 * that number, whether or not Monday has her. Then the call's AI summary on that note when the recording pipeline
 * gets it, or "(ללא סיכום)" when the pipeline gives up. What the CRM can't take waits on the intake's retry list.
 */

/** The calls the CRM has, so each is written once (the recovery script uses it too). */
export const CRM_CALL_MARK = "crm_salestrail_call";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function salestrailCallInput(payload: SalestrailWebhookPayload, startMs: number | null): CallInput {
  return {
    callId: payload.callId,
    phone: payload.formattedNumber,
    at: new Date(startMs ?? Date.now()),
    inbound: payload.inbound,
    answered: payload.answered,
    durationSec: payload.duration,
    agentName: payload.userName.trim() || null,
  };
}

/**
 * Starts the call's CRM write. The webhook's own rules: a call Salestrail replays more than SALESTRAIL_MAX_CALL_AGE_HOURS
 * after it happened is history, and a second delivery of a call is the same call. The call is marked only once the CRM
 * has it or its retry list does, so a write cut off by a restart is written at the next delivery; deliveries of one
 * call run one after another, so one that comes in meanwhile finds the mark. A number no CRM lead has is left
 * unmarked, as the webhook leaves it, so a later delivery can still find her. Never throws, never waits.
 */
export function copyCallToCrm(payload: SalestrailWebhookPayload, startMs: number | null): void {
  try {
    if (startMs !== null && (Date.now() - startMs) / 3_600_000 > env.SALESTRAIL_MAX_CALL_AGE_HOURS) return;
    if (isMessageProcessed(CRM_CALL_MARK, payload.callId)) return;
    const call = salestrailCallInput(payload, startMs);
    besideMonday("salestrail call", `call:${call.callId}`, async () => {
      if (isMessageProcessed(CRM_CALL_MARK, call.callId)) return;
      const result = await (await crmIntake()).recordCall(call);
      if (result.queued || result.leadId !== null) markMessageProcessed(CRM_CALL_MARK, call.callId);
    });
  } catch {
    // A CRM write must never stop the Monday one.
  }
}

/** The summaries the CRM has, so a job main runs again for Monday's sake writes its summary once. */
export const CRM_SUMMARY_MARK = "crm_call_summary";

/**
 * Puts the summary under the call's note. A call still waiting on the retry list has no note yet: its summary waits
 * behind it. Marked only once the CRM has the summary or its retry list does; if not even the retry list takes it, the
 * job's next run tries again.
 */
export function copyCallSummaryToCrm(callId: string, summary: string): void {
  try {
    if (isMessageProcessed(CRM_SUMMARY_MARK, callId)) return;
    besideMonday("call summary", `call:${callId}`, async () => {
      if (isMessageProcessed(CRM_SUMMARY_MARK, callId)) return;
      const { isCallQueued, queueIntake } = await crmRetryList();
      if (isCallQueued(callId)) {
        queueIntake("summary", { callId, summary }, "Its call waits on the retry list");
      } else {
        try {
          await (await crmIntake()).addCallSummary(callId, summary);
        } catch (err) {
          queueIntake("summary", { callId, summary }, errorText(err));
        }
      }
      markMessageProcessed(CRM_SUMMARY_MARK, callId);
    });
  } catch {
    // A CRM write must never stop the Monday one.
  }
}

/** The pipeline gave up on the recording: the note says there is no summary. */
export function copyMissingSummaryToCrm(callId: string): void {
  try {
    besideMonday("missing call summary", `call:${callId}`, async () => {
      const { isCallQueued, queueIntake } = await crmRetryList();
      if (isCallQueued(callId)) {
        queueIntake("no-summary", { callId }, "Its call waits on the retry list");
        return;
      }
      try {
        await (await crmIntake()).markCallSummaryMissing(callId);
      } catch (err) {
        queueIntake("no-summary", { callId }, errorText(err));
      }
    });
  } catch {
    // A CRM write must never stop the Monday one.
  }
}
