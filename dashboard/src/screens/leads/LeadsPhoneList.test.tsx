import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Services } from "../../data/services";
import type { Lead } from "../../data/types";
import { renderApp, signedInServices } from "../../test/app";
import { testLead } from "../../test/leads";
import { LeadsPhoneList } from "./LeadsPhoneList";

/** The phone list over made-up `leads`, with Ronit signed in. */
async function renderList(leads: Lead[]) {
  const base = await signedInServices();
  const services: Services = { ...base, leads: { ...base.leads, list: async () => leads } };
  renderApp([{ path: "/leads", element: <LeadsPhoneList /> }], { path: "/leads", services });
}

/** A lead's row, found by her name. */
const rowOf = async (name: string) => (await screen.findByText(name)).closest("li") as HTMLElement;

describe("LeadsPhoneList", () => {
  it("shows a lead's phone, or her Instagram username when she has none, then the source", async () => {
    await renderList([
      testLead({ id: "a", name: "מאיה לוי", phone: "0500000102" }),
      testLead({ id: "b", name: "יעל דהן", phone: null, instagramUsername: "test.user1" }),
      testLead({ id: "c", name: "פנייה מאינסטגרם", phone: null, source: "manual" }),
    ]);
    expect(within(await rowOf("מאיה לוי")).getByText("050-000-0102")).toBeInTheDocument();
    expect(within(await rowOf("יעל דהן")).getByText("@test.user1")).toBeInTheDocument();
    expect(within(await rowOf("פנייה מאינסטגרם")).getByText("ידני")).toBeInTheDocument();
  });
});

describe("LeadsPhoneList's top and rows", () => {
  it("has Add lead under the title, and a row without a note shows only when she came in", async () => {
    await renderList([testLead({ id: "a", name: "מאיה לוי", lastNote: "", updatedAt: "2026-10-27T08:00:00.000Z" })]);
    expect(await screen.findByRole("button", { name: "הוספת ליד" })).toBeInTheDocument();
    expect(within(await rowOf("מאיה לוי")).getByText("אתמול")).toBeInTheDocument();
  });
});
