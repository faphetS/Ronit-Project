import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

vi.mock("../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn() },
}));

import { AppError, globalErrorHandler } from "./errors.js";

/** A small app whose only route throws this error. */
function failingWith(error: Error) {
  const app = express();
  app.get("/boom", () => {
    throw error;
  });
  app.use(globalErrorHandler);
  return app;
}

describe("globalErrorHandler", () => {
  it("adds an AppError's extra fields to the error's body", async () => {
    const error = new AppError(409, "A lead with these details already exists", "LEAD_EXISTS", true, { leadId: "lead-1" });
    const res = await request(failingWith(error)).get("/boom").expect(409);
    expect(res.body).toEqual({ status: "error", code: "LEAD_EXISTS", message: "A lead with these details already exists", leadId: "lead-1" });
  });

  it("never lets the extra fields replace the status, the code or the message", async () => {
    const error = new AppError(409, "Real message", "REAL_CODE", true, { status: "ok", code: "FAKE", message: "fake", leadId: "lead-2" });
    const res = await request(failingWith(error)).get("/boom").expect(409);
    expect(res.body).toEqual({ status: "error", code: "REAL_CODE", message: "Real message", leadId: "lead-2" });
  });

  it("answers as before without extra fields", async () => {
    const res = await request(failingWith(new AppError(404, "Lead not found", "NOT_FOUND"))).get("/boom").expect(404);
    expect(res.body).toEqual({ status: "error", code: "NOT_FOUND", message: "Lead not found" });
  });
});
