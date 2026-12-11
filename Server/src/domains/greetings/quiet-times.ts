import { isWorkFreeHoliday } from "../../lib/hebrew-holidays.js";
import { addDays, israelDay, israelMoment, weekdayOf } from "../../lib/israel-time.js";

/**
 * When no WhatsApp message goes out, in Israel time: at night (22:00 to 08:00), and from 13:00
 * on the day before Shabbat or a holiday when work stops until 21:00 on its last day. A holiday
 * next to Shabbat makes one quiet time. Every kind of message keeps to it.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 3.
 */

export const NIGHT_STARTS = "22:00";
export const DAY_STARTS = "08:00";
export const REST_EVE_FROM = "13:00";
export const REST_ENDS = "21:00";

/** Shabbat, or a holiday when work stops. */
function isRestDay(day: string): boolean {
  return weekdayOf(day) === 6 || isWorkFreeHoliday(day);
}

export function isQuietTime(at: Date): boolean {
  const day = israelDay(at);
  if (at < israelMoment(day, DAY_STARTS) || at >= israelMoment(day, NIGHT_STARTS)) return true;
  if (isRestDay(day) && at < israelMoment(day, REST_ENDS)) return true;
  // The day before a rest day, from 13:00. This also covers the evening between two rest days.
  return isRestDay(addDays(day, 1)) && at >= israelMoment(day, REST_EVE_FROM);
}

/**
 * The first moment at or after `at` that isn't quiet. A quiet time only ever ends at 08:00 or at
 * 21:00, and the longest (Rosh Hashana beside Shabbat) is under four days.
 */
export function quietEndsAt(at: Date): Date {
  if (!isQuietTime(at)) return at;
  const start = israelDay(at);
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = addDays(start, offset);
    for (const time of [DAY_STARTS, REST_ENDS]) {
      const candidate = israelMoment(day, time);
      if (candidate > at && !isQuietTime(candidate)) return candidate;
    }
  }
  throw new Error("No end to the quiet time within a week");
}
