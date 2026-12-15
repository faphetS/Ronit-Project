import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../data/http/client";
import type { LeadsService } from "../../data/services";
import { renderApp, signedInServices } from "../../test/app";
import { testLead } from "../../test/leads";
import { AddLeadSheet } from "./AddLeadSheet";

/** The form, open on the Leads page, with `add` as the leads service's; a lead opens at /leads/:id. */
async function renderForm(add: LeadsService["add"]) {
  const base = await signedInServices();
  const onClose = vi.fn();
  const view = renderApp(
    [
      { path: "/leads", element: <AddLeadSheet open onClose={onClose} leadHref={(id) => `/leads/${id}`} /> },
      { path: "/leads/:leadId", element: <p>lead page</p> },
    ],
    { path: "/leads", services: { ...base, leads: { ...base.leads, add } } },
  );
  const dialog = await screen.findByRole("dialog", { name: "ליד חדש" });
  return { ...view, dialog, onClose };
}

describe("AddLeadSheet", () => {
  it("says what's missing, in order, and sends nothing until the form is right", async () => {
    const add = vi.fn<LeadsService["add"]>();
    const { dialog } = await renderForm(add);
    const status = within(dialog).getByRole("status");
    const send = () => userEvent.click(within(dialog).getByRole("button", { name: "הוספה" }));
    await send();
    expect(status).toHaveTextContent("כתבו שם לליד");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "שם" }), "דנה טסט");
    await send();
    expect(status).toHaveTextContent("צריך טלפון או שם משתמש באינסטגרם");
    const phone = within(dialog).getByRole("textbox", { name: "טלפון" });
    await userEvent.type(phone, "050");
    await send();
    expect(status).toHaveTextContent("מספר הטלפון קצר מדי");
    await userEvent.clear(phone);
    await userEvent.type(within(dialog).getByRole("textbox", { name: "שם משתמש באינסטגרם" }), "דנה");
    await send();
    expect(status).toHaveTextContent(/רק אותיות באנגלית/);
    expect(add).not.toHaveBeenCalled();
  });

  it("sends the lead as the API takes it, and closes", async () => {
    const add = vi.fn<LeadsService["add"]>(async (input) =>
      testLead({ id: "lead-7", name: input.name, phone: null, instagramUsername: "test.user1", source: "manual", status: "new" }),
    );
    const { dialog, onClose } = await renderForm(add);
    await userEvent.type(within(dialog).getByRole("textbox", { name: "שם" }), "דנה טסט");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "שם משתמש באינסטגרם" }), "@test.user1");
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "שירות" }), "uman");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "הערה ראשונה" }), "פנתה בטלפון למשרד");
    await userEvent.click(within(dialog).getByRole("button", { name: "הוספה" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(add).toHaveBeenCalledWith({ name: "דנה טסט", instagramUsername: "test.user1", service: "uman", source: "manual", note: "פנתה בטלפון למשרד" });
  });

  it("offers to open the lead that already has these details", async () => {
    const add = vi.fn<LeadsService["add"]>(async () => {
      throw new ApiError(409, "LEAD_EXISTS", "A lead with these details already exists", { leadId: "lead-7" });
    });
    const { dialog, onClose, router } = await renderForm(add);
    await userEvent.type(within(dialog).getByRole("textbox", { name: "שם" }), "דנה טסט");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "טלפון" }), "050-000-0101");
    await userEvent.click(within(dialog).getByRole("button", { name: "הוספה" }));
    expect(await within(dialog).findByText("כבר יש ליד עם הפרטים האלה")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "פתיחת הליד" }));
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(router.state.location.pathname).toBe("/leads/lead-7"));
  });
});
