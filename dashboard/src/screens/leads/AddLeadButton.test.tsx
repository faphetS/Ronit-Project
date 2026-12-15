import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp, RoleKnown, signedInServices } from "../../test/app";
import { AddLeadButton } from "./AddLeadButton";
import { LeadsDesktopPage } from "./LeadsDesktopPage";

/** Ronit signed in, with Leads at view level for her role. */
async function viewOnlyServices() {
  const services = await signedInServices();
  const table = await services.users.permissions();
  services.users.permissions = async () => table.map((row) => (row.area === "leads" ? { ...row, access: { ...row.access, admin: "view" as const } } : row));
  return services;
}

describe("AddLeadButton", () => {
  it("opens the form for people with full Leads access", async () => {
    renderApp([{ path: "/leads", element: <AddLeadButton leadHref={(id) => `/leads/${id}`} /> }], { path: "/leads", services: await signedInServices() });
    const button = screen.getByRole("button", { name: "הוספת ליד" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByRole("dialog", { name: "ליד חדש" })).toBeInTheDocument();
  });

  it("is locked, and says why, for people who may only look", async () => {
    renderApp(
      [
        {
          path: "/leads",
          element: (
            <>
              <AddLeadButton leadHref={(id) => `/leads/${id}`} />
              <RoleKnown />
            </>
          ),
        },
      ],
      { path: "/leads", services: await viewOnlyServices() },
    );
    await screen.findByText("role known");
    expect(screen.getByRole("button", { name: "הוספת ליד" })).toBeDisabled();
    expect(screen.getByText("רק משתמשים עם הרשאה מלאה ללידים מוסיפים לידים.")).toBeInTheDocument();
  });

  it("sits at the top of the desktop Leads page", async () => {
    renderApp([{ path: "/leads", element: <LeadsDesktopPage /> }], { path: "/leads", services: await signedInServices() });
    await waitFor(() => expect(screen.getByRole("button", { name: "הוספת ליד" })).toBeEnabled());
  });
});
