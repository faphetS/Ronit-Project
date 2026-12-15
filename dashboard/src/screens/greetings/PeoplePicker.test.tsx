import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Services } from "../../data/services";
import { renderApp, signedInServices } from "../../test/app";
import { testLead } from "../../test/leads";
import { PeoplePicker } from "./PeoplePicker";

describe("PeoplePicker", () => {
  it("adds a lead who has only Instagram, with an empty number", async () => {
    const base = await signedInServices();
    const services: Services = {
      ...base,
      leads: { ...base.leads, list: async () => [testLead({ id: "lead-ig", name: "דנה אינסטגרם", phone: null, instagramUsername: "test.user1" })] },
    };
    const onAdd = vi.fn();
    renderApp([{ path: "/", element: <PeoplePicker customerIds={new Set<string>()} leadIds={new Set<string>()} onAdd={onAdd} /> }], { services });
    await userEvent.type(screen.getByRole("searchbox", { name: "חיפוש לקוחות ולידים" }), "דנה");
    await userEvent.click(await screen.findByRole("button", { name: "הוספת דנה אינסטגרם" }));
    expect(onAdd).toHaveBeenCalledWith("lead", { id: "lead-ig", name: "דנה אינסטגרם", phone: "" });
  });
});
