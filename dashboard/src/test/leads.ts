import type { Lead } from "../data/types";

/** A made-up lead for tests: the name and number are invented. */
export function testLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: "lead-1",
    name: "יעל פרץ",
    phone: "0540000001",
    instagramUsername: null,
    source: "instagram",
    status: "talking",
    service: "uman",
    groupId: null,
    assigneeId: null,
    createdAt: "2026-11-20T08:00:00.000Z",
    updatedAt: "2026-11-20T08:00:00.000Z",
    lastNote: "",
    lastNoteCategory: "note",
    archived: false,
    calls: 0,
    lastCallOn: null,
    inquiryOn: "2026-11-20",
    lastMessage: null,
    nextStep: null,
    history: [],
    customerId: null,
    tagged: [],
    ...overrides,
  };
}
