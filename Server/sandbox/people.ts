/**
 * The sandbox's made-up people: customers, leads, a trip, and the sandbox user's WhatsApp number for
 * test sends. Their numbers are the only ones the sandbox opens for WhatsApp (RONIT_WA_ALLOWED_NUMBERS),
 * and even those only ever reach the stand-in Zernio on this computer. Imports nothing, so start.ts can
 * read it before the server's settings are set.
 */

export interface SampleCustomer {
  firstName: string;
  lastName: string;
  firstNameLatin: string | null;
  lastNameLatin: string | null;
  /** Digits with the country code, or null for a card without a number. */
  phone: string | null;
  /** The card's old "no greetings" switch: no messages of any kind. */
  optedOut: boolean;
}

export type SampleLeadStatus = "new" | "no-answer" | "talking" | "details-sent" | "registered" | "not-relevant";

export interface SampleLead {
  name: string;
  phone: string;
  status: SampleLeadStatus;
  archived: boolean;
}

/**
 * ישראל ישראלי owns the Israeli sample passport; two cards share שרה לוי's name. For messages: רחל has
 * no number, and אסתר asked for no messages.
 */
export const SAMPLE_CUSTOMERS: readonly SampleCustomer[] = [
  { firstName: "ישראל", lastName: "ישראלי", firstNameLatin: "ISRAEL", lastNameLatin: "ISRAELI", phone: "972500000101", optedOut: false },
  { firstName: "שרה", lastName: "לוי", firstNameLatin: null, lastNameLatin: null, phone: "972500000201", optedOut: false },
  { firstName: "שרה", lastName: "לוי", firstNameLatin: null, lastNameLatin: null, phone: "972500000202", optedOut: false },
  { firstName: "דוד", lastName: "כהן", firstNameLatin: null, lastNameLatin: null, phone: "972500000301", optedOut: false },
  { firstName: "מרים", lastName: "אברהם", firstNameLatin: null, lastNameLatin: null, phone: "972500000302", optedOut: false },
  { firstName: "יוסף", lastName: "מזרחי", firstNameLatin: null, lastNameLatin: null, phone: "972500000303", optedOut: false },
  { firstName: "רחל", lastName: "גולן", firstNameLatin: null, lastNameLatin: null, phone: null, optedOut: false },
  { firstName: "אסתר", lastName: "פרץ", firstNameLatin: null, lastNameLatin: null, phone: "972500000304", optedOut: true },
];

/**
 * A lead in each of the board's statuses, and the cases a message must handle: a lead who is also a
 * customer (דוד כהן), a number WhatsApp can't take, and an archived lead.
 */
export const SAMPLE_LEADS: readonly SampleLead[] = [
  { name: "אורי לביא", phone: "972500000401", status: "new", archived: false },
  { name: "נועה שמש", phone: "972500000402", status: "talking", archived: false },
  { name: "אבי רון", phone: "972500000403", status: "no-answer", archived: false },
  { name: "תמר גל", phone: "972500000404", status: "registered", archived: false },
  { name: "ענבל רז", phone: "972500000406", status: "not-relevant", archived: false },
  { name: "דוד כהן", phone: "972500000301", status: "details-sent", archived: false },
  { name: "ליאור", phone: "12345", status: "new", archived: false },
  { name: "גיל ברק", phone: "972500000405", status: "new", archived: true },
];

/** A trip with three of the customers on it, found by their numbers. */
export const SAMPLE_TRIP = {
  name: "טיסת בדיקה לאומן",
  startsOn: "2027-03-15",
  memberPhones: ["972500000101", "972500000201", "972500000302"],
} as const;

/** The sandbox user's own WhatsApp, where test sends go. */
export const SANDBOX_STAFF_PHONE = "972500000901";

/** Every made-up number above that WhatsApp could take: the only numbers the sandbox opens. */
export const SANDBOX_NUMBERS: readonly string[] = [
  ...new Set(
    [...SAMPLE_CUSTOMERS.map((customer) => customer.phone), ...SAMPLE_LEADS.map((lead) => lead.phone), SANDBOX_STAFF_PHONE].filter(
      (phone): phone is string => phone !== null && /^9725\d{8}$/.test(phone),
    ),
  ),
];
