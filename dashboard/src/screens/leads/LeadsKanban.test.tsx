import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Lead } from "../../data/types";
import { renderApp } from "../../test/app";
import { testLead } from "../../test/leads";
import { LeadsKanban } from "./LeadsKanban";

type Settled = Parameters<typeof LeadsKanban>[0]["open"];
const settled = (data: Lead[]) => ({ data, isPending: false, isError: false, isUpdating: false, refetch: async () => undefined }) as unknown as Settled;

function renderBoard(open: Lead[], closed: Lead[], canMove: boolean) {
  return renderApp(
    [{ path: "/leads", element: <LeadsKanban open={settled(open)} closed={settled(closed)} leadHref={(id) => `/leads/${id}`} canMove={canMove} /> }],
    { path: "/leads" },
  );
}

describe("LeadsKanban", () => {
  it("lays the open and not-relevant leads out by status, once each", () => {
    renderBoard(
      [testLead({ id: "a", name: "יעל דהן", status: "details-sent" }), testLead({ id: "c", name: "חנה פרץ", status: "not-relevant" })],
      [testLead({ id: "b", name: "מאיה לוי", status: "not-relevant" })],
      true,
    );
    expect(within(screen.getByRole("region", { name: /בטיפול/ })).getByText("יעל דהן")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /לא רלוונטי/ })).toHaveTextContent("2");
  });

  it("lets cards drag only for people who may change statuses", () => {
    const { unmount } = renderBoard([testLead({ id: "a", name: "יעל דהן" })], [], true);
    expect(screen.getByText("יעל דהן").closest("li")).toHaveAttribute("data-draggable", "true");
    unmount();
    renderBoard([testLead({ id: "a", name: "יעל דהן" })], [], false);
    expect(screen.getByText("יעל דהן").closest("li")).not.toHaveAttribute("data-draggable");
  });

  it("shows each card's latest note, a question or an answer labelled", () => {
    renderBoard([testLead({ id: "a", name: "יעל דהן", lastNote: "מתי הטיסה?", lastNoteCategory: "question" }), testLead({ id: "b", name: "מאיה לוי", lastNote: "התקשרתי" })], [], true);
    expect(screen.getByText("מתי הטיסה?").closest("p")).toHaveTextContent(/^שאלה/);
    expect(screen.getByText("התקשרתי").closest("p")).toHaveTextContent(/^התקשרתי$/);
  });

  it("while picking, a press picks a card, the heading's check picks the column's cards, and nothing drags", async () => {
    const picks: Array<[readonly string[], boolean]> = [];
    renderApp(
      [
        {
          path: "/leads",
          element: (
            <LeadsKanban
              open={settled([testLead({ id: "a", name: "יעל דהן" }), testLead({ id: "b", name: "מאיה לוי" })])}
              closed={settled([])}
              leadHref={(id) => `/leads/${id}`}
              canMove
              picking={{ picked: new Set(["b"]), onPick: (ids, on) => picks.push([ids, on]) }}
            />
          ),
        },
      ],
      { path: "/leads" },
    );
    expect(screen.getByRole("checkbox", { name: "בחירת מאיה לוי" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("checkbox", { name: "בחירת יעל דהן" }));
    expect(picks).toEqual([[["a"], true]]);
    const column = screen.getByRole("checkbox", { name: "בחירת כל הכרטיסים בעמודה בטיפול" });
    expect(column).toHaveAttribute("aria-checked", "mixed");
    await userEvent.click(column);
    expect(picks[1]).toEqual([["a", "b"], true]);
    expect(screen.getByText("יעל דהן").closest("li")).not.toHaveAttribute("data-draggable");
    expect(screen.queryByRole("link", { name: "יעל דהן" })).not.toBeInTheDocument();
  });
});

describe("LeadsKanban cards without a phone", () => {
  it("shows the username in place of the phone, and WhatsApp and a call only with a phone", () => {
    renderBoard(
      [
        testLead({ id: "a", name: "יעל דהן", phone: null, instagramUsername: "test.user1" }),
        testLead({ id: "b", name: "מאיה לוי", phone: "0500000102" }),
        testLead({ id: "c", name: "פנייה מאינסטגרם", phone: null }),
      ],
      [],
      true,
    );
    const card = (name: string) => screen.getByText(name).closest("li") as HTMLElement;
    expect(within(card("יעל דהן")).getByText("@test.user1")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "וואטסאפ ליעל דהן" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "שיחה ליעל דהן" })).not.toBeInTheDocument();
    expect(within(card("מאיה לוי")).getByText("050-000-0102")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "וואטסאפ למאיה לוי" })).toHaveAttribute("href", "https://wa.me/972500000102");
    // With neither, the card has only the link that opens it.
    expect(within(card("פנייה מאינסטגרם")).getAllByRole("link")).toHaveLength(1);
  });
});

describe("LeadsKanban Instagram link", () => {
  it("links a lead who has only Instagram to her profile, in a new tab", () => {
    renderBoard([testLead({ id: "a", name: "יעל דהן", phone: null, instagramUsername: "test.user1" })], [], true);
    const link = screen.getByRole("link", { name: "פתיחה באינסטגרם: יעל דהן" });
    expect(link).toHaveAttribute("href", "https://instagram.com/test.user1");
    expect(link).toHaveAttribute("target", "_blank");
  });
});

describe("LeadsKanban notes the CRM writes", () => {
  it("marks a call with a phone and an automatic note with its label", () => {
    renderBoard(
      [
        testLead({ id: "a", name: "יעל דהן", lastNote: "שיחה יוצאת · 4:12", lastNoteCategory: "call" }),
        testLead({ id: "b", name: "מאיה לוי", lastNote: "התעניינה בטיסה חנוכה", lastNoteCategory: "auto" }),
      ],
      [],
      true,
    );
    expect(screen.getByText("שיחה יוצאת · 4:12").querySelector('[data-note-kind="call"] svg')).not.toBeNull();
    expect(screen.getByText("התעניינה בטיסה חנוכה").closest("p")).toHaveTextContent(/^אוטומטי/);
  });
});
