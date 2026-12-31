import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";

import { requireApprovedStoreManager } from "../src/middleware/auth.middleware.js";
import {
  registerManagerSchema,
  updateManagerApprovalSchema,
} from "../src/modules/store-managers/store-manager.validation.js";

function invokeMiddleware(session: unknown) {
  const req = {} as Request;
  const status = vi.fn().mockReturnThis();
  const json = vi.fn().mockReturnThis();
  const res = {
    locals: session !== undefined ? { authSession: session } : {},
    status,
    json,
  } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;

  requireApprovedStoreManager(req, res, next);
  return { status, json, next };
}

describe("requireApprovedStoreManager middleware", () => {
  it("returns 401 when unauthenticated", () => {
    const { status, next } = invokeMiddleware(undefined);
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows admin through on shared routes", () => {
    const { next } = invokeMiddleware({ user: { id: "a1", role: "admin" } });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("rejects customer with 403", () => {
    const { status, next } = invokeMiddleware({
      user: { id: "c1", role: "customer" },
    });
    expect(status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("allows approved active store_manager with assigned storeId", () => {
    const { next } = invokeMiddleware({
      user: {
        id: "m1",
        role: "store_manager",
        approvalStatus: "approved",
        banned: false,
        storeId: "507f1f77bcf86cd799439011",
      },
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("allows legacy store_manager without approvalStatus when active and assigned", () => {
    const { next } = invokeMiddleware({
      user: {
        id: "m2",
        role: "store_manager",
        banned: false,
        storeId: "507f1f77bcf86cd799439011",
      },
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("rejects pending store_manager with 403", () => {
    const { status, json, next } = invokeMiddleware({
      user: {
        id: "m3",
        role: "store_manager",
        approvalStatus: "pending",
        banned: false,
        storeId: "507f1f77bcf86cd799439011",
      },
    });
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        message: expect.stringContaining("pending"),
      })
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects rejected store_manager with 403", () => {
    const { status, next } = invokeMiddleware({
      user: {
        id: "m4",
        role: "store_manager",
        approvalStatus: "rejected",
        banned: false,
        storeId: "507f1f77bcf86cd799439011",
      },
    });
    expect(status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects inactive (banned) store_manager with 403", () => {
    const { status, next } = invokeMiddleware({
      user: {
        id: "m5",
        role: "store_manager",
        approvalStatus: "approved",
        banned: true,
        storeId: "507f1f77bcf86cd799439011",
      },
    });
    expect(status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects store_manager without assigned storeId with 403", () => {
    const { status, next } = invokeMiddleware({
      user: {
        id: "m6",
        role: "store_manager",
        approvalStatus: "approved",
        banned: false,
        storeId: null,
      },
    });
    expect(status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});

describe("store manager registration & approval schemas", () => {
  it("accepts valid registration payload and lowercases email", () => {
    const parsed = registerManagerSchema.parse({
      name: "  Store Owner  ",
      email: "  OWNER@Example.com ",
      password: "StrongPassword123",
    });
    expect(parsed.name).toBe("Store Owner");
    expect(parsed.email).toBe("owner@example.com");
  });

  it("rejects attempts to inject role, storeId, or approvalStatus", () => {
    expect(
      registerManagerSchema.safeParse({
        name: "Evil User",
        email: "evil@example.com",
        password: "StrongPassword123",
        role: "admin",
      }).success
    ).toBe(false);

    expect(
      registerManagerSchema.safeParse({
        name: "Evil User",
        email: "evil@example.com",
        password: "StrongPassword123",
        approvalStatus: "approved",
      }).success
    ).toBe(false);

    expect(
      registerManagerSchema.safeParse({
        name: "Evil User",
        email: "evil@example.com",
        password: "StrongPassword123",
        storeId: "507f1f77bcf86cd799439011",
      }).success
    ).toBe(false);
  });

  it("accepts only approved or rejected in updateManagerApprovalSchema", () => {
    expect(
      updateManagerApprovalSchema.safeParse({ approvalStatus: "approved" })
        .success
    ).toBe(true);
    expect(
      updateManagerApprovalSchema.safeParse({ approvalStatus: "rejected" })
        .success
    ).toBe(true);
    expect(
      updateManagerApprovalSchema.safeParse({ approvalStatus: "admin" }).success
    ).toBe(false);
  });
});
