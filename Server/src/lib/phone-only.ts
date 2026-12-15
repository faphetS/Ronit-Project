// A message that is little more than a phone number ("0546338010", "0527515761 טליה") comes from
// a woman answering Ronit's story or asking to be called. Anything longer with a number in it that
// the classifier calls not interested is a business pitch.
export const PHONE_ONLY_MAX_EXTRA_CHARS = 60;

// Israeli and Philippine mobiles, as extractPhoneFallback reads them, but with the separators
// people type between the digits ("054-350-4808", "+972 54 350 4808").
const IL_MOBILE = /(?:\+?\s*972|0)[\s().-]*5(?:[\s().-]*\d){8}/g;
const PH_MOBILE = /(?:\+?\s*63|0)[\s().-]*9(?:[\s().-]*\d){9}/g;

export function textWithoutPhone(text: string): string {
  return text.replace(IL_MOBILE, " ").replace(PH_MOBILE, " ").replace(/\s+/g, " ").trim();
}

// 0501234567, 050-123-4567 and +972 50 123 4567 are one number.
export function samePhone(a: string, b: string): boolean {
  const normal = (phone: string): string => phone.replace(/\D/g, "").replace(/^972/, "0");
  return normal(a) === normal(b);
}

// What the classifier calls a phone number is its own guess: an order number or a code must never
// become a lead, so a bare number is saved only when it has at least this many digits.
export const MIN_PHONE_DIGITS = 9;

export function hasEnoughDigits(phone: string | null): phone is string {
  return phone !== null && phone.replace(/\D/g, "").length >= MIN_PHONE_DIGITS;
}

export function isLittleMoreThanPhone(text: string): boolean {
  return [...textWithoutPhone(text)].length <= PHONE_ONLY_MAX_EXTRA_CHARS;
}
