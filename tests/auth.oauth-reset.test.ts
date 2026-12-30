import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";
import request from "supertest";

import { env } from "../src/config/env.js";
import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import {
  getSmtpConfig,
  isSmtpConfigured,
  sendPasswordResetEmail,
} from "../src/utils/mailer.js";

type AuthInstance = ReturnType<typeof createAuth>;

describe("SMTP mailer (password reset safety)", () => {
  const originalHost = env.SMTP_HOST;
  const originalUser = env.SMTP_USER;
  const originalPassword = env.SMTP_PASSWORD;
  const originalFrom = env.SMTP_FROM;
  const originalPort = env.SMTP_PORT;
  const originalSecure = env.SMTP_SECURE;

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    env.SMTP_HOST = originalHost;
    env.SMTP_USER = originalUser;
    env.SMTP_PASSWORD = originalPassword;
    env.SMTP_FROM = originalFrom;
    env.SMTP_PORT = originalPort;
    env.SMTP_SECURE = originalSecure;
    vi.restoreAllMocks();
  });

  it("reports unconfigured when SMTP env vars are missing", () => {
    env.SMTP_HOST = undefined;
    env.SMTP_USER = undefined;
    env.SMTP_PASSWORD = undefined;
    env.SMTP_FROM = undefined;

    expect(isSmtpConfigured()).toBe(false);
    expect(getSmtpConfig()).toBeNull();
  });

  it("enables implicit TLS automatically on port 465", () => {
    env.SMTP_HOST = "smtp.example.com";
    env.SMTP_USER = "user@example.com";
    env.SMTP_PASSWORD = "secret";
    env.SMTP_FROM = "GreenBasket <no-reply@example.com>";
    env.SMTP_PORT = 465;
    env.SMTP_SECURE = false;

    const config = getSmtpConfig();
    expect(config).not.toBeNull();
    expect(config?.secure).toBe(true);
  });

  it("skips delivery safely and never logs reset tokens when SMTP is not configured", async () => {
    env.SMTP_HOST = undefined;
    env.SMTP_USER = undefined;
    env.SMTP_PASSWORD = undefined;
    env.SMTP_FROM = undefined;

    const secretToken = "SUPER_SECRET_RESET_TOKEN_987654";
    const resetUrl = `https://example.com/api/auth/reset-password/${secretToken}?callbackURL=/reset-password`;

    const result = await sendPasswordResetEmail("user@example.com", resetUrl);

    expect(result).toEqual({ sent: false, configured: false });
    expect(console.warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify((console.warn as ReturnType<typeof vi.fn>).mock.calls);
    expect(logged).not.toContain(secretToken);
    expect(logged).not.toContain(resetUrl);
  });
});

describe("Auth route rate limiting for password reset", () => {
  it("passes /api/auth/request-password-reset and /api/auth/reset-password to Better Auth handler", async () => {
    const handler = vi.fn(async () =>
      new globalThis.Response(
        JSON.stringify({ status: true, message: "If this email exists, a reset link has been sent." }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    const mockAuth = {
      handler,
      options: {},
      api: { getSession: vi.fn().mockResolvedValue(null) },
    } as unknown as AuthInstance;

    const app = createApp(mockAuth);

    const forgotRes = await request(app)
      .post("/api/auth/request-password-reset")
      .send({ email: "unknown@example.com", redirectTo: "http://localhost:3000/reset-password" });

    expect(forgotRes.status).toBe(200);
    expect(forgotRes.headers["ratelimit-limit"]).toBeDefined();
    expect(handler).toHaveBeenCalledTimes(1);

    const resetRes = await request(app)
      .post("/api/auth/reset-password")
      .send({ token: "sample-token", newPassword: "NewStrongPassword123" });

    expect(resetRes.status).toBe(200);
    expect(resetRes.headers["ratelimit-limit"]).toBeDefined();
    expect(handler).toHaveBeenCalledTimes(2);
  });
});
