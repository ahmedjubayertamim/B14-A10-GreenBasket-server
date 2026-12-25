
import { describe, it, expect } from "vitest";
import request from "supertest";

import app from "../src/app.js";

describe("GreenBasket API", () => {
  it("should return welcome message from root route", async () => {
    const response = await request(app).get("/");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe(
      "Welcome to GreenBasket REST API"
    );
  });

  it("should report database as disconnected when not connected", async () => {
    const response = await request(app).get("/api/health");

    expect(response.status).toBe(503);
    expect(response.body.success).toBe(false);
    expect(response.body.data.status).toBe("unavailable");
    expect(response.body.data.database).toBe("disconnected");
  });

  it("should return 404 for unknown routes", async () => {
    const response = await request(app).get("/api/unknown");

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toContain("Route not found");
  });

  it("should include security headers", async () => {
    const response = await request(app).get("/");

    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBeDefined();
  });

  it("should allow requests from the configured frontend origin", async () => {
    const response = await request(app)
      .get("/")
      .set("Origin", "http://localhost:3000");

    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://localhost:3000"
    );

    expect(response.headers["access-control-allow-credentials"]).toBe(
      "true"
    );
  });
});
