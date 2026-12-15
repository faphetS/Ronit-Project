import { createHash } from "node:crypto";
import { logger } from "../../config/logger.js";
import { isMessageProcessed, markMessageProcessed } from "../../lib/dedup.js";
import { besideMonday, crmIntake } from "../leads-intake/lead-intake.beside.js";
import type { IntakeService, ReceiveLeadInput } from "../leads-intake/lead-intake.types.js";
import { formLabel, israelDate } from "./lead-sheet.note.js";
import { sheetLeads, type SheetLead } from "./lead-sheet.parse.js";

/**
 * The CRM's copy of the form leads in the sheets, beside the sync's Monday pass (lead-sheet.service.ts). A row goes to
 * the CRM once: when it is new to the sync (not in its memory of handled rows, lead_sheet) and to the CRM (crm_lead_sheet),
 * and has a phone. It doesn't wait the 15 minutes the Monday pass waits: the intake finds her by phone if the Instagram
 * chat brings her too. A row already on the live board goes in as well: the intake adds her returning note.
 *
 * Nothing old is replayed: a row the sync handled before counts as done (the copy of the board has her), and the first
 * read of a sheet, at go-live or when a sheet is added later, marks its rows older than 3 days done without writing them.
 */

/** The sync's own memory of handled rows (lead-sheet.cron.ts). */
const SYNC_MARK = "lead_sheet";
/** The rows the CRM has been given, so each goes in once. */
export const CRM_SHEET_MARK = "crm_lead_sheet";
/** The sheets the CRM has read once, by a hash of their link. */
export const CRM_SHEET_SEEN_MARK = "crm_lead_sheet_seen";
/** On a sheet's first read, rows older than this are history: marked, never written. */
export const FIRST_READ_MAX_AGE_MS = 3 * 24 * 60 * 60_000;

const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Her automatic note in plain text, one fact a line: the form and whether it was paid, where and when she filled it, her answers. */
export function leadNoteText(lead: SheetLead): string {
  const where = lead.platform === "fb" ? "בפייסבוק" : lead.platform === "ig" ? "באינסטגרם" : "במטא";
  return [
    `טופס "${formLabel(lead.formName)}" · ${lead.organic ? "אורגני" : "ממומן"}`,
    `מילא/ה את הטופס ${where} ב-${israelDate(lead.createdAt)} בשעה ${time.format(lead.createdAt)}.`,
    ...lead.answers.filter((a) => a.answer).map((a) => (/[?:.]$/.test(a.question) ? `${a.question} ${a.answer}` : `${a.question}: ${a.answer}`)),
  ].join("\n");
}

export function sheetLeadInput(lead: SheetLead, service: IntakeService): ReceiveLeadInput {
  return {
    source: lead.platform === "ig" ? "instagram" : "facebook",
    name: lead.fullName || null,
    phone: lead.phone,
    email: lead.email,
    service,
    arrivedAt: lead.createdAt,
    inquiry: true,
    note: leadNoteText(lead),
    quiet: true,
  };
}

function sheetKey(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 32);
}

function copyRows(url: string, csv: string, service: IntakeService, now: Date): number {
  const firstRead = !isMessageProcessed(CRM_SHEET_SEEN_MARK, sheetKey(url));
  let history = 0;
  for (const lead of sheetLeads(csv)) {
    if (lead.test || !lead.phone) continue;
    if (isMessageProcessed(SYNC_MARK, lead.leadId) || isMessageProcessed(CRM_SHEET_MARK, lead.leadId)) continue;
    if (firstRead && now.getTime() - lead.createdAt.getTime() > FIRST_READ_MAX_AGE_MS) {
      markMessageProcessed(CRM_SHEET_MARK, lead.leadId);
      history += 1;
      continue;
    }
    const input = sheetLeadInput(lead, service);
    // The writes run one after another. The row is marked once it is written or on the intake's retry list, so a
    // restart in between writes it again; a write a later run started for the same row finds the mark and stops. A
    // write that fails leaves the row unmarked, and the next run tries again.
    besideMonday("form lead", "lead-sheet", async () => {
      if (isMessageProcessed(CRM_SHEET_MARK, lead.leadId)) return;
      const { receiveLead } = await crmIntake();
      await receiveLead(input);
      markMessageProcessed(CRM_SHEET_MARK, lead.leadId);
    });
  }
  if (firstRead) markMessageProcessed(CRM_SHEET_SEEN_MARK, sheetKey(url));
  return history;
}

/**
 * Reads every sheet and starts the CRM write of each new row, before the Monday pass and whatever Monday does. Resolves
 * once the sheets are read; it doesn't wait for the writes. Never throws. The sheets it read are handed back, so the
 * Monday pass reads the same rows without fetching them again.
 */
export async function copySheetsToCrm(
  urls: readonly string[],
  fetchCsv: (url: string) => Promise<string>,
  service: IntakeService,
  now: () => Date = () => new Date(),
): Promise<Map<string, string>> {
  const read = new Map<string, string>();
  const results = await Promise.allSettled(urls.map(async (url) => fetchCsv(url)));
  results.forEach((result, index) => {
    const url = urls[index];
    if (result.status === "rejected") {
      logger.warn({ err: result.reason, sheet: index + 1 }, "Lead sheet: couldn't read a sheet for the CRM; the next run tries again");
      return;
    }
    read.set(url, result.value);
    try {
      const history = copyRows(url, result.value, service, now());
      if (history > 0) {
        logger.info({ sheet: index + 1, history }, "Lead sheet: first read for the CRM; rows older than 3 days marked done, not written");
      }
    } catch (err) {
      logger.error({ err, sheet: index + 1 }, "Lead sheet: copying a sheet's new rows to the CRM failed");
    }
  });
  return read;
}
