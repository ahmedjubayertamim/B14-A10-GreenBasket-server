import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

import {
  requireAuth,
  requireRole,
} from "../src/middleware/auth.middleware.js";

type AuthInstance = Parameters<typeof requireAuth>[0];

const makeRes = (locals: Record<string, unknown> = {}) =>
  ({
    locals,
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  }) as unknown as Response;

const req = {
  headers: { cookie: "better-auth.session_token=test" },
} as Request;

describe("auth middleware", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("requireAuth", () => {
    it("returns 401 when no session is found", async () => {
      const getSession = vi.fn().mockResolvedValue(null);
      const auth = { api: { getSession } } as unknown as AuthInstance;
      const res = makeRes();
      const next = vi.fn();

      await requireAuth(auth)(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Authentication required",
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("attaches the session and continues for authenticated callers", async () => {
      const session = { user: { id: "u1", role: "admin" }, session: { id: "s1" } };
      const getSession = vi.fn().mockResolvedValue(session);
      const auth = { api: { getSession } } as unknown as AuthInstance;
      const res = makeRes();
      const next = vi.fn();

      await requireAuth(auth)(req, res, next);

      expect(res.locals.authSession).toEqual(session);
      expect(next).toHaveBeenCalledWith();
    });

    it("forwards unexpected session errors to next", async () => {
      const error = new Error("session store unavailable");
      const getSession = vi.fn().mockRejectedValue(error);
      const auth = { api: { getSession } } as unknown as AuthInstance;
      const res = makeRes();
      const next = vi.fn();

      await requireAuth(auth)(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe("requireRole", () => {
    it("returns 401 when a session is missing from res.locals", () => {
      const res = makeRes();
      const next = vi.fn();

      requireRole("admin")(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it("allows comma-separated roles consistent with Better Auth", () => {
      const res = makeRes({
        authSession: { user: { id: "u1", role: "admin,store_manager" } },
      });
      const next = vi.fn();

      requireRole("admin")(req, res, next);
      requireRole("store_manager")(req, res, next);
      requireRole("admin", "store_manager")(req, res, next);

      expect(next).toHaveBeenCalledTimes(3);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("rejects roles that are not present with 403", () => {
      const res = makeRes({
        authSession: { user: { id: "u1", role: "store_manager" } },
      });
      const next = vi.fn();

      requireRole("admin")(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "You do not have permission to access this resource",
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("does not match substrings inside role names", () => {
      const res = makeRes({
        authSession: { user: { id: "u1", role: "super_admin" } },
      });
      const next = vi.fn();

      requireRole("admin")(req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(next).not.toHaveBeenCalled();
    });
  });
});
