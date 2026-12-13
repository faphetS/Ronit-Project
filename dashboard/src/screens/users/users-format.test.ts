import { describe, expect, it } from "vitest";
import { COPY } from "../../content/copy";
import type { AuditEntry } from "../../data/types";
import { auditTitle } from "./users-format";

const { usersCopy, holidayNames } = COPY.he;
const BASE = { id: "a-1", at: "2026-10-28T12:00:00.000Z", byUserId: "u-ronit" };
const line = (entry: AuditEntry) => auditTitle(entry, usersCopy, holidayNames);

describe("security-log lines for custom messages", () => {
  it("names the message and what was done to it", () => {
    expect(line({ ...BASE, action: "message-edit", campaignId: "m-1", title: "עדכון טיסה" })).toBe("עריכת הודעה · עדכון טיסה");
    expect(line({ ...BASE, action: "message-approve", campaignId: "m-1", title: "עדכון טיסה" })).toBe("אישור הודעה לשליחה · עדכון טיסה");
    expect(line({ ...BASE, action: "message-test", campaignId: "m-1", title: "עדכון טיסה", to: "050-111-2233" })).toBe(
      "בדיקת הודעה בוואטסאפ · עדכון טיסה · 050-111-2233",
    );
    expect(line({ ...BASE, action: "message-stop", campaignId: "m-1", title: "עדכון טיסה" })).toBe("עצירת שליחה · עדכון טיסה");
    expect(line({ ...BASE, action: "message-resend", campaignId: "m-1", title: "עדכון טיסה" })).toBe("שליחה חוזרת למי שלא קיבלו · עדכון טיסה");
    expect(line({ ...BASE, action: "message-delete", campaignId: null, title: "טיוטה" })).toBe("מחיקת הודעה · טיוטה");
  });

  it("says when a number stopped, or started again, getting messages", () => {
    expect(line({ ...BASE, action: "message-opt-out", name: "שרה כהן", optedOut: true, customerId: "c-1", leadId: null })).toBe("לא לשלוח הודעות · שרה כהן");
    expect(line({ ...BASE, action: "message-opt-out", name: "שרה כהן", optedOut: false, customerId: null, leadId: "l-1" })).toBe("חזרה לקבלת הודעות · שרה כהן");
  });
});
