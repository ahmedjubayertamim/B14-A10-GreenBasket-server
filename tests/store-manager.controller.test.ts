import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

import { StoreManagerController } from "../src/modules/store-managers/store-manager.controller.js";
import type { StoreManagerService } from "../src/modules/store-managers/store-manager.service.js";

const MANAGER_ID = "507f1f77bcf86cd799439012";
const STORE_ID = "507f1f77bcf86cd799439011";

const makeReq = (overrides: Partial<Request> = {}) =>
  ({
    body: {},
    params: {},
    query: {},
    headers: {},
    ...overrides,
  }) as Request;

const makeRes = (locals: Record<string, unknown> = {}) => {
  const res = {
    locals,
    statusCode: 200,
    status: vi.fn(),
    json: vi.fn(),
  };

  res.status.mockImplementation((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json.mockReturnValue(res);

  return res as unknown as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
  };
};

describe("StoreManagerController", () => {
  let service: {
    createManager: ReturnType<typeof vi.fn>;
    getManagers: ReturnType<typeof vi.fn>;
    getOwnProfile: ReturnType<typeof vi.fn>;
    getManagerById: ReturnType<typeof vi.fn>;
    reassignManager: ReturnType<typeof vi.fn>;
    updateManagerStatus: ReturnType<typeof vi.fn>;
    deleteManager: ReturnType<typeof vi.fn>;
  };
  let controller: StoreManagerController;
  let next: NextFunction;

  const manager = {
    id: MANAGER_ID,
    name: "Alice Manager",
    email: "alice@example.com",
    role: "store_manager",
    storeId: STORE_ID,
    status: "active",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };

  beforeEach(() => {
    service = {
      createManager: vi.fn().mockResolvedValue(manager),
      getManagers: vi.fn().mockResolvedValue({
        managers: [manager],
        total: 1,
        page: 1,
        limit: 10,
      }),
      getOwnProfile: vi.fn().mockResolvedValue(manager),
      getManagerById: vi.fn().mockResolvedValue(manager),
      reassignManager: vi.fn().mockResolvedValue(manager),
      updateManagerStatus: vi.fn().mockResolvedValue(manager),
      deleteManager: vi.fn().mockResolvedValue({
        message: "Store manager deleted successfully",
      }),
    };

    controller = new StoreManagerController(
      service as unknown as StoreManagerService
    );
    next = vi.fn();
  });

  const sessionLocals = {
    authSession: {
      user: { id: "507f1f77bcf86cd799439099", role: "admin", storeId: null },
    },
  };

  it("returns 401 via next(error) when the actor session is missing", async () => {
    const handlers = [
      controller.getManagers,
      controller.getOwnProfile,
      controller.getManagerById,
      controller.reassignManager,
      controller.updateManagerStatus,
      controller.deleteManager,
    ];

    for (const handler of handlers) {
      await handler(makeReq(), makeRes(), next);
    }

    expect(next).toHaveBeenCalledTimes(handlers.length);
    for (const call of next.mock.calls) {
      expect((call[0] as Error & { statusCode: number }).statusCode).toBe(401);
      expect((call[0] as Error).message).toBe("Authentication required");
    }
    expect(service.getManagers).not.toHaveBeenCalled();
  });

  it("returns standardized envelopes for create, list, get, reassign, status, and delete", async () => {
    const createRes = makeRes();
    await controller.createManager(
      makeReq({
        body: {
          name: "Alice Manager",
          email: "ALICE@example.com",
          password: "StrongPass123",
          storeId: STORE_ID,
        },
        headers: { cookie: "better-auth.session_token=admin" },
      }),
      createRes,
      next
    );
    expect(createRes.status).toHaveBeenCalledWith(201);
    expect(createRes.json).toHaveBeenCalledWith({
      success: true,
      message: "Store manager created successfully",
      data: manager,
    });
    expect(service.createManager).toHaveBeenCalledWith(
      expect.objectContaining({ email: "alice@example.com", storeId: STORE_ID }),
      expect.any(Headers)
    );

    const listRes = makeRes(sessionLocals);
    await controller.getManagers(makeReq({ query: { page: "2" } }), listRes, next);
    expect(listRes.status).toHaveBeenCalledWith(200);
    expect(listRes.json).toHaveBeenCalledWith({
      success: true,
      message: "Store managers retrieved successfully",
      data: [manager],
      pagination: { total: 1, page: 1, limit: 10, totalPages: 1 },
    });

    const profileRes = makeRes(sessionLocals);
    await controller.getOwnProfile(makeReq(), profileRes, next);
    expect(profileRes.json).toHaveBeenCalledWith({
      success: true,
      message: "Store manager profile retrieved successfully",
      data: manager,
    });

    const byIdRes = makeRes(sessionLocals);
    await controller.getManagerById(
      makeReq({ params: { id: MANAGER_ID } }),
      byIdRes,
      next
    );
    expect(byIdRes.json).toHaveBeenCalledWith({
      success: true,
      message: "Store manager retrieved successfully",
      data: manager,
    });

    const reassignRes = makeRes(sessionLocals);
    await controller.reassignManager(
      makeReq({
        params: { id: MANAGER_ID },
        body: { storeId: STORE_ID },
        headers: { cookie: "better-auth.session_token=admin" },
      }),
      reassignRes,
      next
    );
    expect(reassignRes.json).toHaveBeenCalledWith({
      success: true,
      message: "Store manager reassigned successfully",
      data: manager,
    });

    const statusRes = makeRes(sessionLocals);
    await controller.updateManagerStatus(
      makeReq({
        params: { id: MANAGER_ID },
        body: { status: "inactive", banReason: "Leave" },
      }),
      statusRes,
      next
    );
    expect(statusRes.json).toHaveBeenCalledWith({
      success: true,
      message: "Store manager status updated successfully",
      data: manager,
    });
    expect(service.updateManagerStatus).toHaveBeenCalledWith(
      expect.objectContaining({ role: "admin" }),
      MANAGER_ID,
      { status: "inactive", banReason: "Leave" },
      expect.any(Headers)
    );

    const deleteRes = makeRes(sessionLocals);
    await controller.deleteManager(
      makeReq({ params: { id: MANAGER_ID } }),
      deleteRes,
      next
    );
    expect(deleteRes.json).toHaveBeenCalledWith({
      success: true,
      message: "Store manager deleted successfully",
    });

    expect(next).not.toHaveBeenCalled();
  });

  it("forwards Zod validation errors and service errors to next", async () => {
    const validationRes = makeRes(sessionLocals);
    await controller.getManagerById(
      makeReq({ params: { id: "invalid" } }),
      validationRes,
      next
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeInstanceOf(Error);

    const serviceError = Object.assign(new Error("Manager not found"), {
      statusCode: 404,
    });
    service.getOwnProfile.mockRejectedValueOnce(serviceError);
    const errorRes = makeRes({
      authSession: {
        user: {
          id: MANAGER_ID,
          role: "store_manager",
          storeId: STORE_ID,
        },
      },
    });
    await controller.getOwnProfile(makeReq(), errorRes, next);

    expect(next).toHaveBeenCalledTimes(2);
    expect(next.mock.calls[1][0]).toBe(serviceError);
    expect(errorRes.json).not.toHaveBeenCalled();
  });
});
