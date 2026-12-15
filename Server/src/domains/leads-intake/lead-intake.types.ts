/**
 * The one way into the CRM's leads (spec 2026-12-14). Every source (the forms sheet, the website form, Instagram,
 * Salestrail and Add lead) speaks these types.
 */
export type IntakeSource = "landing-page" | "instagram" | "facebook" | "whatsapp" | "referral" | "manual";
export type IntakeService = "uman" | "challah";
export interface InstagramRef { id: string; username?: string | null }
export interface ReceiveLeadInput {
  source: IntakeSource;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  service?: IntakeService | null;
  instagram?: InstagramRef | null;
  message?: string | null;
  note?: string | null;
  arrivedAt?: Date;     // default: now
  inquiry?: boolean;    // default: false
  quiet?: boolean;      // default: false; true skips the welcome check
}
export type ReceiveLeadResult = { queued: false; leadId: string; created: boolean } | { queued: true };
export interface CallInput {
  callId: string;
  phone: string;
  at: Date;
  inbound: boolean;
  answered: boolean;
  durationSec: number;
  agentName: string | null;
}
export type RecordCallResult = { queued: false; leadId: string | null } | { queued: true };
