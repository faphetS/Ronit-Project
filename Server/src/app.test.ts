import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "./app.js";

describe("app", () => {
  it("answers the health check, and 404 for an unknown route", async () => {
    expect((await request(app).get("/health").expect(200)).body.status).toBe("ok");
    await request(app).get("/nowhere").expect(404);
  });
});
