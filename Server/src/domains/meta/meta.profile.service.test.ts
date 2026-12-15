import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./meta.token.service.js", () => ({ getCurrentIgToken: vi.fn(async () => "test-token") }));

import { fetchIgProfile } from "./meta.profile.service.js";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ id: "1", username: "test_profile" }), { status: 200 })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchIgProfile", () => {
  it("asks as before when no signal is given", async () => {
    expect(await fetchIgProfile("1")).toEqual({ id: "1", username: "test_profile" });
    expect(vi.mocked(fetch).mock.calls[0]).toHaveLength(1);
  });

  it("passes a given signal to the request, and a lookup that runs out of time gives null", async () => {
    const signal = AbortSignal.timeout(10);
    vi.mocked(fetch).mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );

    expect(await fetchIgProfile("1", { signal })).toBeNull();
    expect(vi.mocked(fetch).mock.calls[0][1]).toEqual({ signal });
  });
});
