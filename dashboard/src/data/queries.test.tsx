import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TestProviders, createTestClient, createTestServices, signedInAs } from "../test/app";
import { queryKeys, useCopyNow, useImportRun, useOverview, useSession, useAddLead, useAddLeadNote, useAddLeadPhone, useAddLeadToGroup, useFreshLeads, useGroupParticipants, useLead, useLeads, useSetLeadStatus, useStartGoogle, useVerifyCode } from "./queries";
import type { LeadsService } from "./services";
import type { GroupParticipant, Lead, LeadEvent, MondayCopy } from "./types";
import { testLead } from "../test/leads";

function setup() {
  const services = createTestServices();
  const client = createTestClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TestProviders services={services} client={client}>
      {children}
    </TestProviders>
  );
  return { services, client, wrapper };
}

describe("query hooks", () => {
  it("signs in through the emailed code and updates the session", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => ({ session: useSession(), google: useStartGoogle(), verify: useVerifyCode() }), { wrapper });
    await waitFor(() => expect(result.current.session.isSuccess).toBe(true));
    expect(result.current.session.data).toBeNull();
    expect(await act(() => result.current.google.mutateAsync({ remember: false, returnTo: "/" }))).toEqual({ step: "code-required" });
    expect(result.current.session.data).toBeNull();
    await act(() => result.current.verify.mutateAsync("123456"));
    await waitFor(() => expect(result.current.session.data?.user.name).toBe("רונית ברש"));
  });

  it("loads the overview numbers", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useOverview(), { wrapper });
    await waitFor(() => expect(result.current.data?.openLeads).toBe(24));
  });

  it("shows a copy from Monday as running as soon as it starts", async () => {
    const { services, wrapper, client } = setup();
    // After the start, the server still answers with the last finished copy for a moment.
    services.imports.latest = async () => ({ ...(await createTestServices().imports.latest()) });
    const { result } = renderHook(() => ({ copy: useImportRun(), copyNow: useCopyNow() }), { wrapper });
    await waitFor(() => expect(result.current.copy.data?.lastRun?.status).toBe("completed"));
    let seen: string | undefined;
    const unsubscribe = client.getQueryCache().subscribe(() => {
      seen ??= client.getQueryData<MondayCopy>(queryKeys.importRun)?.lastRun?.status === "running" ? "running" : undefined;
    });
    await act(() => result.current.copyNow.mutateAsync());
    unsubscribe();
    expect(seen).toBe("running");
  });

  it("moves a lead to its new status at once, and puts it back if the change fails", async () => {
    const { services, client, wrapper } = setup();
    let stored = testLead();
    services.leads.list = async () => [stored];
    services.leads.get = async () => stored;
    services.leads.setStatus = async (_id, status) => {
      stored = { ...stored, status };
      return stored;
    };
    client.setQueryData(queryKeys.leads({}), [stored]);
    client.setQueryData(queryKeys.lead(stored.id), stored);
    const { result } = renderHook(() => useSetLeadStatus(), { wrapper });
    const detailStatus = () => client.getQueryData<Lead>(queryKeys.lead(stored.id))?.status;

    await act(() => result.current.mutateAsync({ id: stored.id, status: "no-answer" }));
    expect(client.getQueryData<Lead[]>(queryKeys.leads({}))?.[0].status).toBe("no-answer");

    let fail!: (error: Error) => void;
    services.leads.setStatus = () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      });
    act(() => {
      result.current.mutate({ id: stored.id, status: "registered" });
    });
    await waitFor(() => expect(client.getQueryData<Lead[]>(queryKeys.leads({}))?.[0].status).toBe("registered"));
    expect(detailStatus()).toBe("registered");
    await act(async () => fail(new Error("offline")));
    await waitFor(() => expect(client.getQueryData<Lead[]>(queryKeys.leads({}))?.[0].status).toBe("no-answer"));
    expect(detailStatus()).toBe("no-answer");
  });

  /** Two moves of one lead, each answered when the test says so. */
  function twoSlowMoves() {
    const ctx = setup();
    const lead = testLead({ status: "talking" });
    const calls: Array<{ resolve: (lead: Lead) => void; reject: (error: Error) => void }> = [];
    ctx.services.leads.setStatus = () =>
      new Promise<Lead>((resolve, reject) => {
        calls.push({ resolve, reject });
      });
    ctx.client.setQueryData(queryKeys.leads({}), [lead]);
    const shown = () => ctx.client.getQueryData<Lead[]>(queryKeys.leads({}))?.[0].status;
    const hook = renderHook(() => useSetLeadStatus(), { wrapper: ctx.wrapper });
    return { ...ctx, lead, calls, shown, hook };
  }

  it("keeps a later move when an earlier one fails", async () => {
    const { lead, calls, shown, hook } = twoSlowMoves();
    act(() => hook.result.current.mutate({ id: lead.id, status: "registered" }));
    await waitFor(() => expect(shown()).toBe("registered"));
    act(() => hook.result.current.mutate({ id: lead.id, status: "not-relevant" }));
    await waitFor(() => expect(shown()).toBe("not-relevant"));
    await act(async () => calls[0].reject(new Error("offline")));
    expect(shown()).toBe("not-relevant");
    await act(async () => calls[1].resolve({ ...lead, status: "not-relevant" }));
    expect(shown()).toBe("not-relevant");
  });

  it("refreshes the leads only after the last of several quick moves", async () => {
    const { client, lead, calls, shown, hook } = twoSlowMoves();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    act(() => hook.result.current.mutate({ id: lead.id, status: "registered" }));
    await waitFor(() => expect(shown()).toBe("registered"));
    act(() => hook.result.current.mutate({ id: lead.id, status: "not-relevant" }));
    await waitFor(() => expect(shown()).toBe("not-relevant"));
    await act(async () => calls[0].resolve({ ...lead, status: "registered" }));
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ["leads"] });
    await act(async () => calls[1].resolve({ ...lead, status: "not-relevant" }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["leads"] }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["overview"] });
  });

  it("shows a new note once it is saved, by refreshing the lead's detail", async () => {
    const { services, wrapper } = setup();
    let notes: LeadEvent[] = [];
    services.leads.get = async () => testLead({ history: notes });
    services.leads.addNote = async (_id, text) => {
      const note: LeadEvent = { id: "n1", at: "2026-11-24T08:00:00.000Z", text, byUserId: "u-ronit", author: null, mondayBoard: null, source: "crm", editedAt: null, mentions: [], category: "note" };
      notes = [note, ...notes];
      return note;
    };
    const { result } = renderHook(() => ({ lead: useLead("lead-1"), add: useAddLeadNote() }), { wrapper });
    await waitFor(() => expect(result.current.lead.data?.history).toEqual([]));
    await act(() => result.current.add.mutateAsync({ id: "lead-1", text: "שלום" }));
    await waitFor(() => expect(result.current.lead.data?.history.map((note) => note.text)).toEqual(["שלום"]));
  });

  it("refreshes a group's participants after a lead is added to it", async () => {
    const { services, wrapper } = setup();
    let members: GroupParticipant[] = [];
    services.groups.participants = async () => members;
    services.groups.addLead = async () => {
      members = [{ id: "p1", customerId: "c1", firstName: "יעל", lastName: "פרץ", phone: "0540000001", passport: "missing", passportExpiry: null, passportExpiringSoon: false, note: null, mondayPassport: null, mondayStatus: null, eventOn: null, addedInCrm: true }];
      return { customerId: "c1", alreadyMember: false };
    };
    const { result } = renderHook(() => ({ people: useGroupParticipants("g1"), add: useAddLeadToGroup() }), { wrapper });
    await waitFor(() => expect(result.current.people.data).toEqual([]));
    await act(() => result.current.add.mutateAsync({ id: "g1", leadId: "lead-1" }));
    await waitFor(() => expect(result.current.people.data).toHaveLength(1));
  });
});

describe("useFreshLeads", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** An open page with a leads list and the overview's numbers, for someone signed in. The test changes `counts`. */
  async function openPage({ leadAccess = "full" }: { leadAccess?: "full" | "none" } = {}) {
    const base = await signedInAs("sales");
    const page = { counts: { all: 3, new: 1, "no-answer": 0, talking: 2, "details-sent": 0, registered: 0, "not-relevant": 0 } };
    const counts = vi.fn(async () => ({ ...page.counts }));
    const list = vi.fn(async () => [testLead()]);
    const stats = vi.fn(base.overview.stats);
    const permissions = async () =>
      (await base.users.permissions()).map((row) => (row.area === "leads" ? { ...row, access: { ...row.access, sales: leadAccess } } : row));
    const services = {
      ...base,
      leads: { ...base.leads, counts, list },
      overview: { ...base.overview, stats },
      users: { ...base.users, permissions },
    };
    const client = createTestClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <TestProviders services={services} client={client}>
        {children}
      </TestProviders>
    );
    const hook = renderHook(
      () => {
        useFreshLeads();
        return { leads: useLeads(), overview: useOverview(), move: useSetLeadStatus() };
      },
      { wrapper },
    );
    await waitFor(() => expect(hook.result.current.leads.isSuccess && hook.result.current.overview.isSuccess).toBe(true));
    await waitFor(() => expect(client.getQueryData(queryKeys.permissions)).toBeDefined());
    return { page, services, counts, list, stats, hook, checkAgain: () => act(() => client.refetchQueries({ queryKey: queryKeys.leadCounts })) };
  }

  it("loads the leads and the overview again when a lead came in, and only then", async () => {
    const { page, counts, list, stats, checkAgain } = await openPage();
    await waitFor(() => expect(counts).toHaveBeenCalledTimes(1));
    await checkAgain();
    expect(counts).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledTimes(1);

    page.counts = { ...page.counts, all: 4, new: 2 };
    await checkAgain();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(stats).toHaveBeenCalledTimes(2));
    await checkAgain();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("asks again every minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { counts } = await openPage();
    await waitFor(() => expect(counts).toHaveBeenCalledTimes(1));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(counts).toHaveBeenCalledTimes(2);
  });

  it("leaves the lists alone while a status move is out, so the card doesn't jump back", async () => {
    const { page, services, counts, list, hook, checkAgain } = await openPage();
    await waitFor(() => expect(counts).toHaveBeenCalledTimes(1));
    let answer!: (lead: Lead) => void;
    services.leads.setStatus = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    act(() => hook.result.current.move.mutate({ id: testLead().id, status: "registered" }));
    await waitFor(() => expect(answer).toBeDefined());
    page.counts = { ...page.counts, all: 4, new: 2 };
    await checkAgain();
    expect(list).toHaveBeenCalledTimes(1);
    await act(async () => answer(testLead({ status: "registered" })));
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(1));
  });

  it("never asks for someone whose role doesn't open leads", async () => {
    const { counts } = await openPage({ leadAccess: "none" });
    await act(async () => {});
    expect(counts).not.toHaveBeenCalled();
  });
});

describe("adding leads and phones", () => {
  it("has a lead added by hand ready to open, and refreshes the leads and the overview", async () => {
    const { services, client, wrapper } = setup();
    const added = testLead({ id: "lead-7", phone: null, instagramUsername: "test.user1", source: "manual", status: "new" });
    const add = vi.fn<LeadsService["add"]>(async () => added);
    services.leads.add = add;
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useAddLead(), { wrapper });
    await act(() => result.current.mutateAsync({ name: "דנה טסט", instagramUsername: "test.user1" }));
    expect(add).toHaveBeenCalledWith({ name: "דנה טסט", instagramUsername: "test.user1" });
    expect(client.getQueryData(queryKeys.lead("lead-7"))).toEqual(added);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["leads"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["overview"] });
  });

  it("shows a phone given to a lead at once, and refreshes the leads and the message counts", async () => {
    const { services, client, wrapper } = setup();
    const saved = testLead({ id: "lead-7", phone: "0500000101" });
    const addPhone = vi.fn<LeadsService["addPhone"]>(async () => saved);
    services.leads.addPhone = addPhone;
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useAddLeadPhone(), { wrapper });
    await act(() => result.current.mutateAsync({ id: "lead-7", phone: "050-000-0101" }));
    expect(addPhone).toHaveBeenCalledWith("lead-7", "050-000-0101");
    expect(client.getQueryData(queryKeys.lead("lead-7"))).toEqual(saved);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["leads"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["messages", "count"] });
  });
});
