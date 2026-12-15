import { waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { queryKeys } from "../data/queries";
import { renderApp, signedInServices } from "../test/app";
import { Shell } from "./Shell";

describe("Shell", () => {
  it("keeps watching the lead counts on every page, so a new lead shows without a reload", async () => {
    const { client } = renderApp([{ path: "*", element: <Shell /> }], { services: await signedInServices() });
    // Loading ahead fills the same data once; only something on the page keeps watching it.
    await waitFor(() => expect(client.getQueryCache().find({ queryKey: queryKeys.leadCounts })?.getObserversCount()).toBeGreaterThan(0));
  });
});
