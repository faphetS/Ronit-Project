import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../data/http/client";
import type { LeadsService, Services } from "../../data/services";
import { renderApp, RoleKnown, signedInServices } from "../../test/app";
import { testLead } from "../../test/leads";
import { LeadAddPhone, LeadContactLinks, LeadExtras, LeadFacts, LeadOptOut } from "./LeadDetailParts";


describe("LeadExtras", () => {
  it("shows the next step and the last message, with no outside tool or link", () => {
    renderApp([{ path: "/", element: <LeadExtras lead={testLead({ nextStep: "לשלוח הצעת מחיר", lastMessage: "מתי הטיסה?" })} /> }]);
    expect(screen.getByText("לשלוח הצעת מחיר")).toBeInTheDocument();
    expect(screen.getByText("מתי הטיסה?")).toBeInTheDocument();
    expect(screen.queryByText(/Monday/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows nothing when there is neither", () => {
    renderApp([{ path: "/", element: <LeadExtras lead={testLead()} /> }]);
    expect(screen.queryByText("שלב הבא")).not.toBeInTheDocument();
    expect(screen.queryByText("הודעה אחרונה באינסטגרם")).not.toBeInTheDocument();
  });
});

describe("LeadFacts", () => {
  it("shows the phone when there is one, and no phone row without it", () => {
    const { unmount } = renderApp([{ path: "/", element: <LeadFacts lead={testLead({ phone: "0500000101" })} surface="card" /> }]);
    expect(screen.getByText("050-000-0101")).toBeInTheDocument();
    unmount();
    renderApp([{ path: "/", element: <LeadFacts lead={testLead({ phone: null, instagramUsername: "test.user1" })} surface="card" /> }]);
    expect(screen.queryByText("טלפון")).not.toBeInTheDocument();
  });
});

describe("LeadContactLinks", () => {
  it("offers WhatsApp and a call with a phone, her Instagram with only a username, and nothing with neither", () => {
    const first = renderApp([{ path: "/", element: <LeadContactLinks lead={{ phone: "0500000101", instagramUsername: "test.user1" }} /> }]);
    expect(screen.getByRole("link", { name: "וואטסאפ (נפתח בלשונית חדשה)" })).toHaveAttribute("href", "https://wa.me/972500000101");
    expect(screen.getByRole("link", { name: "שיחה" })).toHaveAttribute("href", "tel:+972500000101");
    expect(screen.queryByRole("link", { name: /אינסטגרם/ })).not.toBeInTheDocument();
    first.unmount();
    const second = renderApp([{ path: "/", element: <LeadContactLinks lead={{ phone: null, instagramUsername: "test.user1" }} /> }]);
    expect(screen.getByRole("link", { name: "פתיחה באינסטגרם (נפתח בלשונית חדשה)" })).toHaveAttribute("href", "https://instagram.com/test.user1");
    second.unmount();
    renderApp([{ path: "/", element: <LeadContactLinks lead={{ phone: null, instagramUsername: null }} /> }]);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("LeadFacts with Instagram", () => {
  it("shows her username", () => {
    renderApp([{ path: "/", element: <LeadFacts lead={testLead({ phone: null, instagramUsername: "test.user1" })} surface="card" /> }]);
    expect(screen.getByText("@test.user1")).toBeInTheDocument();
  });
});

describe("LeadOptOut", () => {
  it("shows the switch for a lead with a phone, and nothing for one without", () => {
    const first = renderApp([{ path: "/", element: <LeadOptOut lead={testLead({ messagesOptOut: false })} surface="card" /> }]);
    expect(screen.getByRole("switch")).toBeInTheDocument();
    first.unmount();
    renderApp([{ path: "/", element: <LeadOptOut lead={testLead({ phone: null, messagesOptOut: false })} surface="card" /> }]);
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});

describe("LeadAddPhone", () => {
  /** A lead who wrote only on Instagram. */
  const NO_PHONE = testLead({ id: "lead-ig", name: "דנה אינסטגרם", phone: null, instagramUsername: "test.user1" });

  /** Ronit signed in, with `addPhone` as the leads service's; with `viewOnly`, Leads is at view level for her role. */
  async function servicesWith(addPhone: LeadsService["addPhone"], viewOnly = false): Promise<Services> {
    const base = await signedInServices();
    const table = await base.users.permissions();
    const leadsAt = viewOnly ? table.map((row) => (row.area === "leads" ? { ...row, access: { ...row.access, admin: "view" as const } } : row)) : table;
    return { ...base, leads: { ...base.leads, addPhone }, users: { ...base.users, permissions: async () => leadsAt } };
  }

  it("saves her number, and closes", async () => {
    const addPhone = vi.fn<LeadsService["addPhone"]>(async (id, phone) => testLead({ ...NO_PHONE, id, phone }));
    renderApp([{ path: "/", element: <LeadAddPhone lead={NO_PHONE} surface="card" /> }], { services: await servicesWith(addPhone) });
    await userEvent.click(await screen.findByRole("button", { name: "הוספת טלפון" }));
    await userEvent.type(screen.getByRole("textbox", { name: "מספר טלפון" }), "050-000-0101");
    await userEvent.click(screen.getByRole("button", { name: "שמירת הטלפון" }));
    await waitFor(() => expect(addPhone).toHaveBeenCalledWith("lead-ig", "050-000-0101"));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "מספר טלפון" })).not.toBeInTheDocument());
  });

  it("says when the number is too short, and offers the lead that already has it", async () => {
    const addPhone = vi.fn<LeadsService["addPhone"]>(async () => {
      throw new ApiError(409, "LEAD_EXISTS", "A lead with these details already exists", { leadId: "lead-7" });
    });
    renderApp([{ path: "/", element: <LeadAddPhone lead={NO_PHONE} surface="card" /> }], { services: await servicesWith(addPhone) });
    await userEvent.click(await screen.findByRole("button", { name: "הוספת טלפון" }));
    const field = screen.getByRole("textbox", { name: "מספר טלפון" });
    await userEvent.type(field, "050");
    await userEvent.click(screen.getByRole("button", { name: "שמירת הטלפון" }));
    expect(screen.getByRole("status")).toHaveTextContent("מספר הטלפון קצר מדי");
    expect(addPhone).not.toHaveBeenCalled();
    await userEvent.type(field, "-000-0101");
    await userEvent.click(screen.getByRole("button", { name: "שמירת הטלפון" }));
    expect(await screen.findByRole("link", { name: "פתיחת הליד" })).toHaveAttribute("href", "/leads/lead-7");
    expect(screen.getByRole("status")).toHaveTextContent("כבר יש ליד עם הפרטים האלה");
  });

  it("sends once when the form is submitted twice while the request is pending", async () => {
    let finish: () => void = () => {};
    const addPhone = vi.fn<LeadsService["addPhone"]>(
      (id, phone) =>
        new Promise((resolve) => {
          finish = () => resolve(testLead({ ...NO_PHONE, id, phone }));
        }),
    );
    renderApp([{ path: "/", element: <LeadAddPhone lead={NO_PHONE} surface="card" /> }], { services: await servicesWith(addPhone) });
    await userEvent.click(await screen.findByRole("button", { name: "הוספת טלפון" }));
    await userEvent.type(screen.getByRole("textbox", { name: "מספר טלפון" }), "050-000-0101");
    const form = screen.getByRole("form", { name: "הוספת טלפון" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(addPhone).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(addPhone).toHaveBeenCalledTimes(1);
    finish();
  });

  it("isn't there for a lead who has a phone", async () => {
    const addPhone = vi.fn<LeadsService["addPhone"]>();
    const element = (
      <>
        <LeadAddPhone lead={testLead({ phone: "0500000101" })} surface="card" />
        <RoleKnown />
      </>
    );
    renderApp([{ path: "/", element }], { services: await servicesWith(addPhone) });
    await screen.findByText("role known");
    expect(screen.queryByRole("button", { name: "הוספת טלפון" })).not.toBeInTheDocument();
  });

  it("isn't there for people who may only look", async () => {
    const addPhone = vi.fn<LeadsService["addPhone"]>();
    const element = (
      <>
        <LeadAddPhone lead={NO_PHONE} surface="card" />
        <RoleKnown />
      </>
    );
    renderApp([{ path: "/", element }], { services: await servicesWith(addPhone, true) });
    await screen.findByText("role known");
    expect(screen.queryByRole("button", { name: "הוספת טלפון" })).not.toBeInTheDocument();
  });
});
