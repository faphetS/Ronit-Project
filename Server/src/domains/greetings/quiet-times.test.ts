import { describe, expect, it } from "vitest";
import { isWorkFreeHoliday } from "../../lib/hebrew-holidays.js";
import { israelMoment } from "../../lib/israel-time.js";
import { isQuietTime, quietEndsAt } from "./quiet-times.js";

const at = (day: string, time: string) => israelMoment(day, time);

describe("isWorkFreeHoliday", () => {
  it("knows the days work stops in 5787", () => {
    // Rosh Hashana (Shabbat and Sunday), Yom Kippur, Sukkot, Shemini Atzeret, Pesach's first and seventh days, Shavuot.
    for (const day of ["2026-09-12", "2026-09-13", "2026-09-21", "2026-09-26", "2026-10-03", "2027-04-22", "2027-04-28", "2027-06-11"]) {
      expect(isWorkFreeHoliday(day)).toBe(true);
    }
    // The eve of Rosh Hashana, the third of Tishrei, Hanukkah and an ordinary Tuesday are work days.
    for (const day of ["2026-09-11", "2026-09-14", "2026-12-05", "2026-12-08"]) expect(isWorkFreeHoliday(day)).toBe(false);
  });
});

describe("isQuietTime", () => {
  it("is quiet at night, from 22:00 to 08:00", () => {
    expect(isQuietTime(at("2026-12-08", "07:59"))).toBe(true);
    expect(isQuietTime(at("2026-12-08", "08:00"))).toBe(false);
    expect(isQuietTime(at("2026-12-08", "21:59"))).toBe(false);
    expect(isQuietTime(at("2026-12-08", "22:00"))).toBe(true);
  });

  it("is quiet from Friday 13:00 until Saturday 21:00", () => {
    expect(isQuietTime(at("2026-12-11", "12:59"))).toBe(false);
    expect(isQuietTime(at("2026-12-11", "13:00"))).toBe(true);
    expect(isQuietTime(at("2026-12-12", "12:00"))).toBe(true);
    expect(isQuietTime(at("2026-12-12", "20:59"))).toBe(true);
    expect(isQuietTime(at("2026-12-12", "21:00"))).toBe(false);
  });

  it("makes Rosh Hashana's two days one quiet time with the Shabbat they start on", () => {
    // 1 Tishrei 5787 is Shabbat 12 September 2026; 2 Tishrei is Sunday.
    expect(isQuietTime(at("2026-09-11", "13:00"))).toBe(true);
    expect(isQuietTime(at("2026-09-12", "21:30"))).toBe(true);
    expect(isQuietTime(at("2026-09-13", "20:59"))).toBe(true);
    expect(isQuietTime(at("2026-09-13", "21:00"))).toBe(false);
  });

  it("joins Shavuot on a Friday to the Shabbat after it", () => {
    // 6 Sivan 5787 is Friday 11 June 2027.
    expect(isQuietTime(at("2027-06-10", "12:59"))).toBe(false);
    expect(isQuietTime(at("2027-06-10", "13:00"))).toBe(true);
    expect(isQuietTime(at("2027-06-11", "21:30"))).toBe(true);
    expect(isQuietTime(at("2027-06-12", "21:00"))).toBe(false);
  });

  it("is quiet from 13:00 on the eve of Yom Kippur until 21:00 when it ends", () => {
    expect(isQuietTime(at("2026-09-20", "12:59"))).toBe(false);
    expect(isQuietTime(at("2026-09-20", "13:00"))).toBe(true);
    expect(isQuietTime(at("2026-09-21", "20:59"))).toBe(true);
    expect(isQuietTime(at("2026-09-21", "21:00"))).toBe(false);
  });

  it("leaves holidays when work goes on, like Hanukkah, alone", () => {
    expect(isQuietTime(at("2026-12-07", "13:30"))).toBe(false);
  });
});

describe("quietEndsAt", () => {
  it("is the moment itself when it isn't quiet", () => {
    const moment = at("2026-12-08", "10:00");
    expect(quietEndsAt(moment)).toBe(moment);
  });

  it("is 08:00 after a night, and 21:00 when Shabbat or a holiday ends", () => {
    expect(quietEndsAt(at("2026-12-08", "23:00"))).toEqual(at("2026-12-09", "08:00"));
    expect(quietEndsAt(at("2026-12-11", "14:00"))).toEqual(at("2026-12-12", "21:00"));
    expect(quietEndsAt(at("2026-09-11", "15:00"))).toEqual(at("2026-09-13", "21:00"));
    // A birthday on Shavuot is greeted when the Shabbat after it ends.
    expect(quietEndsAt(at("2027-06-11", "09:00"))).toEqual(at("2027-06-12", "21:00"));
  });
});
