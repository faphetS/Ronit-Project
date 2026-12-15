import { describe, expect, it } from "vitest";
import { ApiError } from "../../data/http/client";
import { cleanUsername, EMPTY_DRAFT, existingLeadId, newLeadFrom, phoneLongEnough } from "./add-lead";

describe("newLeadFrom", () => {
  it("asks for a name, then a phone or a username, then a long enough phone, then a username Instagram takes", () => {
    expect(newLeadFrom({ ...EMPTY_DRAFT, name: "  ", phone: "050-000-0101" })).toEqual({ problem: "name" });
    expect(newLeadFrom({ ...EMPTY_DRAFT, name: "דנה טסט" })).toEqual({ problem: "contact" });
    expect(newLeadFrom({ ...EMPTY_DRAFT, name: "דנה טסט", phone: "050-12", instagramUsername: "דנה" })).toEqual({ problem: "phone" });
    expect(newLeadFrom({ ...EMPTY_DRAFT, name: "דנה טסט", instagramUsername: "דנה" })).toEqual({ problem: "username" });
  });

  it("sends the trimmed fields that are filled in, and always the source", () => {
    expect(newLeadFrom({ ...EMPTY_DRAFT, name: " דנה טסט ", phone: " 050-000-0101 " })).toEqual({ lead: { name: "דנה טסט", phone: "050-000-0101", source: "manual" } });
    expect(
      newLeadFrom({ name: "דנה טסט", phone: "", instagramUsername: " @test.user1 ", service: "uman", source: "instagram", note: " פנתה בטלפון למשרד " }),
    ).toEqual({ lead: { name: "דנה טסט", instagramUsername: "test.user1", service: "uman", source: "instagram", note: "פנתה בטלפון למשרד" } });
  });
});

describe("the Add lead form's small rules", () => {
  it("drops the spaces and the @ around a username, and counts a phone's digits", () => {
    expect(cleanUsername(" @test.user1 ")).toBe("test.user1");
    expect(phoneLongEnough("050-000")).toBe(false);
    expect(phoneLongEnough("+972 50-000-0101")).toBe(true);
  });

  it("finds the lead that already has the details only in a LEAD_EXISTS refusal", () => {
    expect(existingLeadId(new ApiError(409, "LEAD_EXISTS", "A lead with these details already exists", { leadId: "lead-7" }))).toBe("lead-7");
    expect(existingLeadId(new ApiError(409, "LEAD_EXISTS", "A lead with these details already exists"))).toBeNull();
    expect(existingLeadId(new ApiError(409, "HAS_PHONE", "This lead already has a phone", { leadId: "lead-7" }))).toBeNull();
    expect(existingLeadId(new Error("offline"))).toBeNull();
  });
});
