import { toMsisdn } from "../whatsapp/whatsapp.gateway.js";

/**
 * A phone as WhatsApp takes it: digits with the country code (972501234567), or null when it
 * can't be a number. Every message's number, and every opt-out, is written this way.
 */
export function numberOf(phone: string | null | undefined): string | null {
  if (!phone) return null;
  // 0 and 10 more digits is a mistyped Israeli number here. toMsisdn would read it as a Philippine
  // mobile (63...) and a stranger abroad would get the greeting, so it is never a number.
  const digits = phone.replace(/\D/g, "");
  if (/^0[1-9]\d{9}$/.test(digits)) return null;
  const msisdn = toMsisdn(phone);
  return /^\d{8,15}$/.test(msisdn) ? msisdn : null;
}

/** A number a message can go to: an Israeli mobile (9725 and 8 digits), or 10 to 15 digits elsewhere. */
export function isMessageable(msisdn: string): boolean {
  if (msisdn.startsWith("972")) return /^9725\d{8}$/.test(msisdn);
  return /^[1-9]\d{9,14}$/.test(msisdn);
}
